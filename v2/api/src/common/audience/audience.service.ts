import { BadRequestException, Injectable, Module } from '@nestjs/common';
import { DatabaseModule, In, InjectRepository, Repository, type Where } from '../../database';
import { DomainMember } from '../../modules/domains/entities/domain-member.entity';
import { Domain } from '../../modules/domains/entities/domain.entity';
import type { SessionUser } from '../../modules/session/session.service';
import { User, UserRole } from '../../modules/users/entities/user.entity';
import type { AudienceDto } from './audience.dto';
import type { Audience, AudienceEntity } from './audience.entity';

/** The condition that a record is meant for this user. */
export const meantFor = ({ id, role, grants }: Pick<SessionUser, 'id' | 'role' | 'grants'>): Where<AudienceEntity>[] => [
  { everyone: true },
  { user_ids: In([id]) },
  { roles: In([role]) },
  { domain_ids: In((grants ?? []).map(({ domainId }) => domainId)) },
];

export const audienceOf = ({ everyone, user_ids, roles, domain_ids }: Audience): Audience => ({ everyone, user_ids, roles, domain_ids });

/** For administrators, who alone choose whom something is for. */
@Injectable()
export class AudienceService {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Domain) private readonly domains: Repository<Domain>,
    @InjectRepository(DomainMember) private readonly members: Repository<DomainMember>,
  ) {}

  /** The audience to store. Refuses employees and domains that do not exist. */
  async read(tenant_id: string, { everyone = false, user_ids = [], roles = [], domain_ids = [] }: AudienceDto): Promise<Audience> {
    if (everyone) return { everyone, user_ids: [], roles: [], domain_ids: [] };
    const [users, domains] = await Promise.all([
      this.users.count({ where: { tenant_id, id: In(user_ids) } }),
      this.domains.count({ where: { tenant_id, id: In(domain_ids) } }),
    ]);
    if (users !== user_ids.length) throw new BadRequestException('أحد الموظفين المحددين غير موجود');
    if (domains !== domain_ids.length) throw new BadRequestException('أحد المجالات المحددة غير موجود');
    return { everyone, user_ids, roles, domain_ids };
  }

  /** The active employees whom each of these records reaches. */
  async reachedBy(tenant_id: string, audiences: Audience[]): Promise<User[][]> {
    const [users, members] = await Promise.all([
      this.users.find({ where: { tenant_id, is_active: true }, order: { name: 'ASC' } }),
      this.members.find({ where: { tenant_id } }),
    ]);
    return audiences.map(({ everyone, user_ids, roles, domain_ids }) => {
      const inDomains = new Set(members.filter(({ domain_id }) => domain_ids.includes(domain_id)).map(({ user_id }) => user_id));
      return users.filter(({ id, role }) => everyone || user_ids.includes(id) || roles.includes(role) || (role !== UserRole.ADMIN && inDomains.has(id)));
    });
  }
}

@Module({
  imports: [DatabaseModule.forFeature([User, Domain, DomainMember])],
  providers: [AudienceService],
  exports: [AudienceService],
})
export class AudienceModule {}
