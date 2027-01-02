import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SecretBox } from '../../common/utils/secret-box.util';
import { In, InjectRepository, Repository } from '../../database';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditLogAction } from '../audit-log/entities/audit-log.entity';
import { DomainsService } from '../domains/domains.service';
import { User } from '../users/entities/user.entity';
import { cleanAddress } from './email-customers';
import { CreateMailboxDto, UpdateMailboxDto } from './dto/email.dto';
import { EmailMailbox, EmailMessage } from './entities/email.entities';

const settingsOf = ({
  domain_id, imap_host, imap_port, smtp_host, smtp_port, username, from_name, from_address, is_active, user_ids,
}: EmailMailbox) => ({ domain_id, imap_host, imap_port, smtp_host, smtp_port, username, from_name, from_address, is_active, user_ids });

const viewOf = (mailbox: EmailMailbox) => ({
  id: mailbox.id, ...settingsOf(mailbox), error: mailbox.error, synced_at: mailbox.synced_at,
});
export type MailboxView = ReturnType<typeof viewOf>;

/** The mailboxes of a company. The engine (`src/worker/email`) reads them. */
@Injectable()
export class MailboxesService {
  constructor(
    @InjectRepository(EmailMailbox) private readonly mailboxes: Repository<EmailMailbox>,
    @InjectRepository(EmailMessage) private readonly messages: Repository<EmailMessage>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly domains: DomainsService,
    private readonly auditLog: AuditLogService,
    private readonly config: ConfigService,
  ) {}

  async findAll(tenant_id: string): Promise<MailboxView[]> {
    return (await this.mailboxes.find({ where: { tenant_id }, order: { created_at: 'ASC' } })).map(viewOf);
  }

  async create(tenant_id: string, dto: CreateMailboxDto, actorId: string): Promise<MailboxView> {
    const domain_id = await this.domains.forNewRecord(tenant_id, dto.domain_id);
    await this.assertEmployees(tenant_id, dto.user_ids);
    const mailbox = await this.mailboxes.save(this.mailboxes.create({
      ...dto, tenant_id, domain_id, from_address: cleanAddress(dto.from_address), password: this.encrypt(dto.password),
    }));
    this.record(mailbox, actorId, AuditLogAction.CREATE, 'إضافة صندوق بريد', { new_values: settingsOf(mailbox) });
    return viewOf(mailbox);
  }

  async update(tenant_id: string, id: string, dto: UpdateMailboxDto, actorId: string): Promise<MailboxView> {
    const mailbox = await this.find(tenant_id, id);
    const old_values = settingsOf(mailbox);
    if (dto.domain_id && dto.domain_id !== mailbox.domain_id) await this.domains.forNewRecord(tenant_id, dto.domain_id);
    await this.assertEmployees(tenant_id, dto.user_ids);
    const isChanged = (keys: (keyof ReturnType<typeof settingsOf>)[]) =>
      keys.some((key) => dto[key] !== undefined && dto[key] !== mailbox[key]);
    // Otherwise someone could have the stored password sent to a server of their own.
    if (!dto.password && isChanged(['imap_host', 'imap_port', 'smtp_host', 'smtp_port', 'username']))
      throw new BadRequestException('أدخل كلمة المرور من جديد عند تغيير الخادم أو المنفذ أو اسم المستخدم');
    const isAnother = isChanged(['imap_host', 'username']);
    const { password, ...settings } = dto;
    // Only these fields are written, because the engine changes others at the same time.
    const { affected } = await this.mailboxes.update({ id, tenant_id, revision: mailbox.revision }, {
      ...settings,
      ...(dto.from_address ? { from_address: cleanAddress(dto.from_address) } : {}),
      ...(password ? { password: this.encrypt(password) } : {}),
      ...(isAnother ? { activated_at: null, uid_validity: null, last_uid: 0, synced_at: null } : {}),
      revision: mailbox.revision + 1, error: null, lease_until: null,
    });
    if (!affected) throw new ConflictException('عدّل شخص آخر الصندوق الآن. حدّث الصفحة ثم حاول مرة أخرى.');
    const saved = await this.find(tenant_id, id);
    this.record(saved, actorId, AuditLogAction.UPDATE, password ? 'تعديل صندوق بريد وكلمة مروره' : 'تعديل صندوق بريد', {
      old_values, new_values: settingsOf(saved),
    });
    return viewOf(saved);
  }

  async remove(tenant_id: string, id: string, actorId: string): Promise<void> {
    const mailbox = await this.find(tenant_id, id);
    if (await this.messages.count({ where: { tenant_id, mailbox_id: id } }))
      throw new ConflictException('لا يمكن حذف صندوق له رسائل؛ يمكنك إيقافه بدلاً من ذلك');
    await this.mailboxes.delete({ id, tenant_id });
    this.record(mailbox, actorId, AuditLogAction.DELETE, 'حذف صندوق بريد');
  }

  private async find(tenant_id: string, id: string): Promise<EmailMailbox> {
    const mailbox = await this.mailboxes.findOne({ where: { id, tenant_id } });
    if (!mailbox) throw new NotFoundException('صندوق البريد غير موجود');
    return mailbox;
  }

  private async assertEmployees(tenant_id: string, ids?: string[] | null): Promise<void> {
    if (ids?.length && (await this.users.count({ where: { tenant_id, id: In(ids) } })) !== ids.length)
      throw new BadRequestException('أحد الموظفين غير موجود');
  }

  private encrypt(password: string): string {
    let box: SecretBox;
    try {
      box = new SecretBox(this.config.get<string>('WHATSAPP_ENCRYPTION_KEY'));
    } catch {
      throw new ServiceUnavailableException('مفتاح التشفير WHATSAPP_ENCRYPTION_KEY غير مضبوط على خادم الـ API، ولا يمكن حفظ كلمة المرور بدونه');
    }
    return box.encrypt(password);
  }

  private record(mailbox: EmailMailbox, user_id: string, action: AuditLogAction, what: string, values: object = {}): void {
    void this.auditLog.log(mailbox.tenant_id, {
      user_id, domain_id: mailbox.domain_id, module: 'emails', action, entity_type: 'email_mailbox', entity_id: mailbox.id,
      entity_name: mailbox.from_address, description: `${what} (${mailbox.from_address})`, ...values,
    });
  }
}
