import { Injectable, Logger, Module, type OnModuleInit } from '@nestjs/common';
import { DatabaseModule, In, InjectRepository, Repository, runAsSystem, runAsTenant } from '../../database';
import type { AudienceEntity } from '../../common/audience/audience.entity';
import { Announcement } from '../announcements/entities/announcement.entity';
import { AuditLogModule } from '../audit-log/audit-log.module';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditLogAction } from '../audit-log/entities/audit-log.entity';
import { DriveAccess, DriveItem } from '../drive/entities/drive.entities';
import { SharedPassword } from '../passwords/entities/password.entities';
import { User, UserRole } from './entities/user.entity';

/** Roles that the CRM once had, by what people called them. */
const RETIRED: Record<string, string> = { sales_supervisor: 'مشرف مبيعات', tech_support: 'دعم فني' };
const retired = Object.keys(RETIRED) as unknown as UserRole[];
const isCurrent = (role: UserRole): boolean => !(role in RETIRED);

/** Turns accounts with a role that no longer exists into sales employees, and takes back what was shared with such a role. */
@Injectable()
export class RetiredRolesService implements OnModuleInit {
  private readonly logger = new Logger(RetiredRolesService.name);

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Announcement) private readonly announcements: Repository<Announcement>,
    @InjectRepository(SharedPassword) private readonly passwords: Repository<SharedPassword>,
    @InjectRepository(DriveAccess) private readonly access: Repository<DriveAccess>,
    @InjectRepository(DriveItem) private readonly items: Repository<DriveItem>,
    private readonly auditLog: AuditLogService,
  ) {}

  /** A start that fails here goes on: such accounts are treated as sales employees anyway, and the next start tries again. */
  async onModuleInit(): Promise<void> {
    await this.run().catch((error) => this.logger.error('Accounts with a former role could not be changed', error));
  }

  async run(): Promise<void> {
    await this.changeAccounts();
    await this.unshare(this.announcements, 'announcements', 'announcement', ({ title }) => `الإعلان «${title}»`);
    await this.unshare(this.passwords, 'passwords', 'shared_password', ({ name }) => `كلمة المرور «${name}»`);
    await this.unshareFolders();
  }

  private async changeAccounts(): Promise<void> {
    for (const { id, tenant_id, name, role } of await runAsSystem(() => this.users.find({ where: { role: In(retired) } })))
      await runAsTenant(tenant_id, async () => {
        const { affected } = await this.users.update({ id, tenant_id, role }, { role: UserRole.SALES_REP });
        if (!affected) return;
        await this.auditLog.log(tenant_id, {
          module: 'users', action: AuditLogAction.UPDATE, entity_type: 'user', entity_id: id, entity_name: name,
          description: `إلغاء دور ${RETIRED[role]}: أصبح (${name}) موظف مبيعات`, old_values: { role }, new_values: { role: UserRole.SALES_REP },
        });
      });
  }

  private async unshare<T extends AudienceEntity>(
    records: Repository<T>, module: string, entity_type: string, nameOf: (record: T) => string,
  ): Promise<void> {
    const shared = await runAsSystem(() => records.find({ where: { roles: In(retired) } as never }));
    for (const record of shared) {
      const { tenant_id, roles } = record;
      record.roles = roles.filter(isCurrent);
      await runAsTenant(tenant_id, async () => {
        await records.save(record);
        await this.report(tenant_id, module, entity_type, record.id, nameOf(record), roles);
      });
    }
  }

  private async unshareFolders(): Promise<void> {
    for (const access of await runAsSystem(() => this.access.find())) {
      const { tenant_id, drive_id, grants } = access;
      const roles = grants.flatMap(({ role }) => (role && !isCurrent(role) ? [role] : []));
      if (!roles.length) continue;
      access.grants = grants.filter(({ role }) => !role || isCurrent(role));
      await runAsTenant(tenant_id, async () => {
        await this.access.save(access);
        const folder = await this.items.findOne({ where: { tenant_id, drive_id } });
        await this.report(tenant_id, 'files', 'drive_access', folder?.id ?? access.id, `مجلد «${folder?.name ?? drive_id}»`, roles);
      });
    }
  }

  private async report(tenant_id: string, module: string, entity_type: string, entity_id: string, entity_name: string, roles: UserRole[]) {
    const former = roles.filter((role) => !isCurrent(role));
    await this.auditLog.log(tenant_id, {
      module, action: AuditLogAction.UPDATE, entity_type, entity_id, entity_name,
      description: `${entity_name} لم يعد متاحاً لدور ${former.map((role) => RETIRED[role]).join(' و')} بعد إلغائه`, old_values: { roles: former },
    });
  }
}

@Module({
  imports: [DatabaseModule.forFeature([User, Announcement, SharedPassword, DriveAccess, DriveItem]), AuditLogModule],
  providers: [RetiredRolesService],
  exports: [RetiredRolesService],
})
export class RetiredRolesModule {}
