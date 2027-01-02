import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { audienceOf, AudienceService, meantFor } from '../../common/audience/audience.service';
import { In, InjectRepository, MoreThan, Repository, type Where } from '../../database';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditLogAction } from '../audit-log/entities/audit-log.entity';
import { NotificationsService } from '../notifications/notifications.service';
import type { SessionUser } from '../session/session.service';
import type { AnnouncementDto } from './dto/announcement.dto';
import { Announcement, AnnouncementRead } from './entities/announcement.entity';

const SHOWN = 100;
/** The notifications that belong to an announcement. */
const REFERENCE = 'announcement';

@Injectable()
export class AnnouncementsService {
  constructor(
    @InjectRepository(Announcement) private readonly announcements: Repository<Announcement>,
    @InjectRepository(AnnouncementRead) private readonly reads: Repository<AnnouncementRead>,
    private readonly audiences: AudienceService,
    private readonly notifications: NotificationsService,
    private readonly auditLog: AuditLogService,
  ) {}

  /** What the management tells this user now, newest first. */
  async current(tenant_id: string, user: SessionUser) {
    const found = await this.announcements.find({
      where: this.visibleTo(tenant_id, user), relations: { author: true }, order: { created_at: 'DESC' }, take: SHOWN,
    });
    const reads = await this.reads.find({ where: { tenant_id, user_id: user.id, announcement_id: In(found.map(({ id }) => id)) } });
    const read = new Set(reads.map(({ announcement_id }) => announcement_id));
    return found.map(({ id, title, text, created_at, expires_at, author }) => ({
      id, title, text, created_at, expires_at, author_name: author?.name ?? null, is_read: read.has(id),
    }));
  }

  async markRead(tenant_id: string, user: SessionUser, id: string): Promise<{ is_read: true }> {
    const found = await this.announcements.findOne({ where: { ...this.visibleTo(tenant_id, user), id } });
    if (!found) throw new NotFoundException('الإعلان غير موجود أو انتهى');
    const key = { tenant_id, announcement_id: id, user_id: user.id };
    if (!(await this.reads.findOne({ where: key })))
      // A second click or tab may have been faster.
      await this.reads.save(this.reads.create(key)).catch(async (error) => {
        if (!(await this.reads.findOne({ where: key }))) throw error;
      });
    await this.notifications.markReferenceRead(tenant_id, user.id, REFERENCE, id);
    return { is_read: true };
  }

  /** All of them, for administrators, with how many were reached and how many of these read it. */
  async findAll(tenant_id: string) {
    const found = await this.announcements.find({ where: { tenant_id }, relations: { author: true }, order: { created_at: 'DESC' }, take: SHOWN });
    const [reached, reads] = await Promise.all([
      this.audiences.reachedBy(tenant_id, found),
      this.reads.find({ where: { tenant_id, announcement_id: In(found.map(({ id }) => id)) } }),
    ]);
    return found.map((announcement, index) => {
      const { id, title, text, created_at, expires_at, author } = announcement;
      const readers = new Map(reads.filter(({ announcement_id }) => announcement_id === id).map((read) => [read.user_id, read.created_at]));
      return {
        id, title, text, created_at, expires_at, author_name: author?.name ?? null, ...audienceOf(announcement),
        recipients: reached[index].map((user) => ({ id: user.id, name: user.name, read_at: readers.get(user.id) ?? null })),
      };
    });
  }

  async create(tenant_id: string, user: SessionUser, dto: AnnouncementDto): Promise<{ id: string }> {
    const values = await this.valuesOf(tenant_id, dto);
    const announcement = await this.announcements.save(this.announcements.create({ tenant_id, created_by: user.id, ...values }));
    await this.notify(tenant_id, user.id, announcement, []);
    this.record(tenant_id, user, announcement, AuditLogAction.CREATE, 'نشر إعلان');
    return { id: announcement.id };
  }

  /** Those who read it before are not asked again. */
  async update(tenant_id: string, user: SessionUser, id: string, dto: AnnouncementDto): Promise<{ id: string }> {
    const announcement = await this.find(tenant_id, id);
    const [before] = await this.audiences.reachedBy(tenant_id, [announcement]);
    Object.assign(announcement, await this.valuesOf(tenant_id, dto));
    await this.announcements.save(announcement);
    await this.notify(tenant_id, user.id, announcement, before.map((reached) => reached.id));
    this.record(tenant_id, user, announcement, AuditLogAction.UPDATE, 'تعديل إعلان');
    return { id };
  }

  async remove(tenant_id: string, user: SessionUser, id: string): Promise<{ deleted: true }> {
    const announcement = await this.find(tenant_id, id);
    await this.announcements.delete({ id, tenant_id });
    await this.notifications.removeReference(tenant_id, REFERENCE, id);
    this.record(tenant_id, user, announcement, AuditLogAction.DELETE, 'حذف إعلان');
    return { deleted: true };
  }

  private visibleTo(tenant_id: string, user: SessionUser): Where<Announcement> {
    return {
      tenant_id,
      and: [{ or: [{ expires_at: null }, { expires_at: MoreThan(new Date()) }] }, { or: meantFor(user) as Where<Announcement>[] }],
    };
  }

  private async valuesOf(tenant_id: string, { title, text, expires_at, ...audience }: AnnouncementDto) {
    const values = { title, text, expires_at: expires_at ? new Date(expires_at) : null, ...(await this.audiences.read(tenant_id, audience)) };
    if (!values.everyone && !values.user_ids.length && !values.roles.length && !values.domain_ids.length)
      throw new BadRequestException('اختر لمن يظهر الإعلان');
    return values;
  }

  /** Tells those who were not told before, and takes it back from those whom it is no longer for. */
  private async notify(tenant_id: string, authorId: string, announcement: Announcement, told: string[]): Promise<void> {
    const [reached] = await this.audiences.reachedBy(tenant_id, [announcement]);
    const ids = reached.map(({ id }) => id);
    await this.notifications.removeReference(tenant_id, REFERENCE, announcement.id, told.filter((id) => !ids.includes(id)));
    for (const user_id of ids.filter((id) => id !== authorId && !told.includes(id)))
      await this.notifications.create(tenant_id, {
        user_id, title: 'إعلان من الإدارة', description: announcement.title, reference_type: REFERENCE, reference_id: announcement.id,
      });
  }

  private async find(tenant_id: string, id: string): Promise<Announcement> {
    const announcement = await this.announcements.findOne({ where: { id, tenant_id } });
    if (!announcement) throw new NotFoundException('الإعلان غير موجود');
    return announcement;
  }

  private record(tenant_id: string, user: SessionUser, announcement: Announcement, action: AuditLogAction, what: string): void {
    void this.auditLog.log(tenant_id, {
      user_id: user.id, module: 'announcements', action, entity_type: 'announcement', entity_id: announcement.id,
      entity_name: announcement.title, description: `${what} (${announcement.title})`, new_values: audienceOf(announcement),
    });
  }
}
