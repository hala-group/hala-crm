import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { In, InjectRepository, MoreThan, Repository, runAsSystem } from '../../database';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditLogAction } from '../audit-log/entities/audit-log.entity';
import { DomainsService } from '../domains/domains.service';
import { Conversation } from '../inbox/entities/conversation.entity';
import { CreateWhatsappAccountDto, UpdateWhatsappAccountDto } from './dto/whatsapp-account.dto';
import {
  linkedConnections, WhatsappAccount, WhatsAppAccountStatus, WhatsAppConnection,
} from './entities/whatsapp-account.entity';
import { WhatsappEngineHeartbeat } from './entities/whatsapp-engine.entities';

/** The engine reports every 10 seconds. */
const ENGINE_SILENCE_MS = 35_000;

/** The code to scan is only sent to the administrator who links the number. */
const accountView = ({ qr, ...account }: WhatsappAccount) => account;
export type WhatsappAccountView = ReturnType<typeof accountView>;

const settingsOf = ({ domain_id, name, is_default, status }: WhatsappAccount) => ({ domain_id, name, is_default, status });

/** The WhatsApp numbers of a company. The engine (`src/worker`) connects them. */
@Injectable()
export class WhatsappService {
  constructor(
    @InjectRepository(WhatsappAccount)
    private readonly accounts: Repository<WhatsappAccount>,
    @InjectRepository(Conversation)
    private readonly conversations: Repository<Conversation>,
    @InjectRepository(WhatsappEngineHeartbeat)
    private readonly engines: Repository<WhatsappEngineHeartbeat>,
    private readonly domainsService: DomainsService,
    private readonly auditLog: AuditLogService,
  ) {}

  async getAccounts(tenantId: string): Promise<WhatsappAccountView[]> {
    const accounts = await this.accounts.find({
      where: { tenant_id: tenantId },
      order: { is_default: 'DESC', created_at: 'DESC' },
    });
    return accounts.map(accountView);
  }

  /** Whether an engine runs that connects the numbers. */
  async isEngineRunning(): Promise<boolean> {
    const seen_at = MoreThan(new Date(Date.now() - ENGINE_SILENCE_MS));
    return (await runAsSystem(() => this.engines.count({ where: { seen_at } }))) > 0;
  }

  async createAccount(tenantId: string, dto: CreateWhatsappAccountDto, actorId: string): Promise<WhatsappAccountView> {
    const domainId = await this.domainsService.forNewRecord(tenantId, dto.domain_id);
    if (dto.is_default) await this.clearDefault(tenantId, domainId);
    const account = await this.accounts.save(this.accounts.create({
      tenant_id: tenantId,
      domain_id: domainId,
      name: dto.name.trim(),
      is_default: dto.is_default ?? false,
      status: dto.status ?? WhatsAppAccountStatus.ACTIVE,
    }));
    this.record(account, actorId, AuditLogAction.CREATE, 'إضافة رقم واتساب', { new_values: settingsOf(account) });
    return accountView(account);
  }

  async updateAccount(tenantId: string, id: string, dto: UpdateWhatsappAccountDto, actorId: string): Promise<WhatsappAccountView> {
    const account = await this.find(tenantId, id);
    const old_values = settingsOf(account);
    if (dto.domain_id && dto.domain_id !== account.domain_id) {
      // Older conversations stay in the domain they were held in, until ConversationMoveService brings them.
      await this.domainsService.forNewRecord(tenantId, dto.domain_id);
      account.is_default = false;
    }
    if (dto.is_default) await this.clearDefault(tenantId, dto.domain_id ?? account.domain_id);
    Object.assign(account, dto);
    const saved = await this.accounts.save(account);
    this.record(saved, actorId, AuditLogAction.UPDATE, 'تعديل رقم واتساب', { old_values, new_values: settingsOf(saved) });
    return accountView(saved);
  }

  async deleteAccount(tenantId: string, id: string, actorId: string): Promise<void> {
    const account = await this.find(tenantId, id);
    if (await this.conversations.count({ where: { tenant_id: tenantId, whatsapp_account_id: id } }))
      throw new ConflictException('لا يمكن حذف رقم له محادثات؛ يمكنك إيقافه بدلاً من ذلك');
    if (account.connection !== WhatsAppConnection.UNLINKED)
      throw new ConflictException('افصل الرقم عن واتساب أولاً، ثم احذفه');
    await this.accounts.delete({ id, tenant_id: tenantId });
    this.record(account, actorId, AuditLogAction.DELETE, 'حذف رقم واتساب');
  }

  /** Asks the engine for a code to scan. */
  async link(tenantId: string, id: string, actorId: string): Promise<void> {
    const account = await this.find(tenantId, id);
    if (account.status !== WhatsAppAccountStatus.ACTIVE) throw new ConflictException('فعّل الرقم أولاً، ثم اربطه');
    const { affected } = await this.accounts.update(
      { id, tenant_id: tenantId, connection: WhatsAppConnection.UNLINKED },
      { connection: WhatsAppConnection.LINKING, connection_error: null, qr: null },
    );
    if (affected) return this.record(account, actorId, AuditLogAction.STATUS_CHANGE, 'طلب ربط رقم واتساب بهاتف');
    if (account.connection === WhatsAppConnection.UNLINKING) throw new ConflictException('جاري فصل الرقم، حاول بعد لحظات');
    if (linkedConnections.includes(account.connection)) throw new ConflictException('الرقم مرتبط بالفعل');
  }

  /** Asks the engine to remove this system from the phone, or to stop showing codes. */
  async unlink(tenantId: string, id: string, actorId: string): Promise<void> {
    const account = await this.find(tenantId, id);
    const { LINKING } = WhatsAppConnection;
    const { affected } = await this.accounts.update(
      { id, tenant_id: tenantId, connection: In([LINKING, ...linkedConnections]) },
      { connection: WhatsAppConnection.UNLINKING, qr: null },
    );
    if (affected) this.record(account, actorId, AuditLogAction.STATUS_CHANGE, 'فصل رقم واتساب عن الهاتف');
  }

  async getLink(tenantId: string, id: string) {
    const { connection, connection_error, phone_number, qr } = await this.find(tenantId, id);
    return { connection, connection_error, phone_number, qr, engine_running: await this.isEngineRunning() };
  }

  /** The number a new conversation starts from: the chosen one or else the default of the user's domain. */
  async accountToStartFrom(tenantId: string, accountId?: string): Promise<WhatsappAccount> {
    const linked = await this.accounts.find({
      where: {
        tenant_id: tenantId, status: WhatsAppAccountStatus.ACTIVE, connection: In(linkedConnections), ...(accountId ? { id: accountId } : {}),
      },
    });
    const defaults = linked.filter(({ is_default }) => is_default);
    const [account, another] = linked.length > 1 && defaults.length ? defaults : linked;
    if (!account)
      throw new BadRequestException(accountId ? 'رقم واتساب المحدد غير متاح لك أو غير مرتبط بهاتف' : 'لا يوجد رقم واتساب مرتبط ومتاح لك');
    if (another) throw new BadRequestException('يرجى اختيار رقم واتساب الذي تبدأ منه المحادثة');
    return account;
  }

  private async find(tenantId: string, id: string): Promise<WhatsappAccount> {
    const account = await this.accounts.findOne({ where: { id, tenant_id: tenantId } });
    if (!account) throw new NotFoundException('رقم واتساب غير موجود');
    return account;
  }

  private async clearDefault(tenantId: string, domainId: string): Promise<void> {
    await this.accounts.update({ tenant_id: tenantId, domain_id: domainId }, { is_default: false });
  }

  private record(
    account: WhatsappAccount, actorId: string, action: AuditLogAction, what: string, values: { old_values?: object; new_values?: object } = {},
  ): void {
    void this.auditLog.log(account.tenant_id, {
      user_id: actorId, module: 'whatsapp', action, entity_type: 'WhatsappAccount', domain_id: account.domain_id,
      entity_id: account.id, entity_name: account.name, description: `${what} (${account.name})`, ...values,
    });
  }
}
