import { Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { audienceOf, AudienceService, meantFor } from '../../common/audience/audience.service';
import { SecretBox } from '../../common/utils/secret-box.util';
import { InjectRepository, Repository, type Where } from '../../database';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditLogAction } from '../audit-log/entities/audit-log.entity';
import type { SessionUser } from '../session/session.service';
import { User, UserRole } from '../users/entities/user.entity';
import type { CreatePasswordDto, UpdatePasswordDto } from './dto/password.dto';
import { PasswordView, SharedPassword } from './entities/password.entities';

@Injectable()
export class PasswordsService {
  constructor(
    @InjectRepository(SharedPassword) private readonly passwords: Repository<SharedPassword>,
    @InjectRepository(PasswordView) private readonly views: Repository<PasswordView>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly audiences: AudienceService,
    private readonly auditLog: AuditLogService,
    private readonly config: ConfigService,
  ) {}

  /** What the user may open, without the passwords. Administrators also see whom each is for. */
  async findAll(tenant_id: string, user: SessionUser) {
    const found = await this.passwords.find({ where: this.visibleTo(tenant_id, user), order: { name: 'ASC' } });
    const shown = ({ id, name, url, username, notes, changed_at }: SharedPassword) => ({
      id, name, url, username, has_notes: Boolean(notes), changed_at,
    });
    if (user.role !== UserRole.ADMIN) return found.map(shown);
    const [reached, views, admins] = await Promise.all([
      this.audiences.reachedBy(tenant_id, found),
      this.views.find({ where: { tenant_id }, order: { viewed_at: 'DESC' } }),
      this.users.find({ where: { tenant_id, is_active: true, role: UserRole.ADMIN }, select: { id: true } }),
    ]);
    return found.map((password, index) => {
      const allowed = new Set([...admins, ...reached[index]].map(({ id }) => id));
      const knowing = views.filter(({ password_id, viewed_at }) => password_id === password.id && viewed_at >= password.changed_at);
      return {
        ...shown(password),
        ...audienceOf(password),
        /** They saw the password as it is now, and may no longer open it. */
        known_by: knowing.filter(({ user_id }) => !user_id || !allowed.has(user_id)).map(({ user_name }) => user_name),
      };
    });
  }

  /** The password itself. Nobody gets it without an entry in the log. */
  async reveal(tenant_id: string, user: SessionUser, id: string): Promise<{ password: string; notes: string | null }> {
    const found = await this.find(tenant_id, user, id);
    const box = this.box();
    const secret = { password: box.decrypt(found.password), notes: found.notes && box.decrypt(found.notes) };
    const viewer = (await this.users.findOne({ where: { id: user.id, tenant_id } }))!;
    const entry = await this.auditLog.log(tenant_id, this.entry(user, found, AuditLogAction.VIEW, 'عرض كلمة مرور'));
    if (!entry) throw new ServiceUnavailableException('تعذر تسجيل العملية، لذلك لم تُعرض كلمة المرور. حاول مرة أخرى.');
    const key = { tenant_id, password_id: id, user_id: user.id };
    const viewed_at = new Date();
    const { affected } = await this.views.update(key, { viewed_at, user_name: viewer.name });
    if (!affected) await this.views.save(this.views.create({ ...key, viewed_at, user_name: viewer.name }));
    return secret;
  }

  async create(tenant_id: string, user: SessionUser, dto: CreatePasswordDto): Promise<{ id: string }> {
    const box = this.box();
    const saved = await this.passwords.save(this.passwords.create({
      tenant_id, ...(await this.detailsOf(tenant_id, dto)), password: box.encrypt(dto.password),
      notes: dto.notes?.trim() ? box.encrypt(dto.notes.trim()) : null, changed_at: new Date(),
    }));
    void this.auditLog.log(tenant_id, this.entry(user, saved, AuditLogAction.CREATE, 'إضافة كلمة مرور'));
    return { id: saved.id };
  }

  async update(tenant_id: string, user: SessionUser, id: string, dto: UpdatePasswordDto): Promise<{ id: string }> {
    const found = await this.find(tenant_id, user, id);
    const box = this.box();
    Object.assign(found, await this.detailsOf(tenant_id, dto));
    if (dto.notes !== undefined) found.notes = dto.notes?.trim() ? box.encrypt(dto.notes.trim()) : null;
    const isAnother = dto.password !== undefined && dto.password !== box.decrypt(found.password);
    if (isAnother) Object.assign(found, { password: box.encrypt(dto.password!), changed_at: new Date() });
    await this.passwords.save(found);
    void this.auditLog.log(tenant_id, this.entry(user, found, AuditLogAction.UPDATE, isAnother ? 'تغيير كلمة مرور' : 'تعديل بيانات كلمة مرور'));
    return { id };
  }

  async remove(tenant_id: string, user: SessionUser, id: string): Promise<{ deleted: true }> {
    const found = await this.find(tenant_id, user, id);
    await this.passwords.delete({ id, tenant_id });
    void this.auditLog.log(tenant_id, this.entry(user, found, AuditLogAction.DELETE, 'حذف كلمة مرور'));
    return { deleted: true };
  }

  private visibleTo(tenant_id: string, user: SessionUser): Where<SharedPassword> {
    return user.role === UserRole.ADMIN ? { tenant_id } : { tenant_id, or: meantFor(user) as Where<SharedPassword>[] };
  }

  private async find(tenant_id: string, user: SessionUser, id: string): Promise<SharedPassword> {
    const found = await this.passwords.findOne({ where: { ...this.visibleTo(tenant_id, user), id } });
    if (!found) throw new NotFoundException('كلمة المرور غير موجودة');
    return found;
  }

  private async detailsOf(tenant_id: string, { name, url, username, everyone, user_ids, roles, domain_ids }: CreatePasswordDto | UpdatePasswordDto) {
    const audience = await this.audiences.read(tenant_id, { everyone, user_ids, roles, domain_ids });
    return { name, url: url || null, username: username || null, ...audience };
  }

  /** Whom it is for is logged, the password never. */
  private entry(user: SessionUser, password: SharedPassword, action: AuditLogAction, what: string) {
    return {
      user_id: user.id, module: 'passwords', action, entity_type: 'password', entity_id: password.id, entity_name: password.name,
      description: `${what} (${password.name})`, new_values: audienceOf(password),
    };
  }

  private box(): SecretBox {
    try {
      return new SecretBox(this.config.get<string>('WHATSAPP_ENCRYPTION_KEY'));
    } catch {
      throw new ServiceUnavailableException('مفتاح التشفير غير مضبوط على الخادم، فلا يمكن حفظ كلمات المرور.');
    }
  }
}
