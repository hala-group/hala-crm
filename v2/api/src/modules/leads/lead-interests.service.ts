import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { In, InjectRepository, Repository } from '../../database';
import { Service } from '../domains/entities/service.entity';
import { InterestStatus, LeadInterest } from './entities/lead-interest.entity';
import { Lead } from './entities/lead.entity';

/** The services that leads are interested in. Callers check first that the user may work on the lead. */
@Injectable()
export class LeadInterestsService {
  constructor(
    @InjectRepository(LeadInterest) private readonly interests: Repository<LeadInterest>,
    @InjectRepository(Service) private readonly services: Repository<Service>,
  ) {}

  /** The chosen services, which must be of the domain. A stopped one is only accepted if the lead already has it. */
  async choose(tenantId: string, domainId: string, ids: string[], leadId?: string): Promise<Service[]> {
    const wanted = [...new Set(ids)];
    if (wanted.length === 0) return [];
    const services = await this.services.find({
      where: { tenant_id: tenantId, domain_id: domainId, id: In(wanted) },
      order: { sort_order: 'ASC', name: 'ASC' },
    });
    if (services.length !== wanted.length) throw new BadRequestException('إحدى الخدمات المحددة لا تتبع مجال العميل');
    const stopped = services.filter(({ is_active }) => !is_active);
    if (stopped.length) {
      const known = leadId ? await this.interests.find({ where: { tenant_id: tenantId, lead_id: leadId } }) : [];
      const added = stopped.find(({ id }) => !known.some(({ service_id }) => service_id === id));
      if (added) throw new BadRequestException(`الخدمة "${added.name}" متوقفة`);
    }
    return services;
  }

  /** These services are the wanted ones from now on; others that were wanted before no longer are. Ordered ones stay ordered. */
  async set({ id: lead_id, tenant_id }: Lead, services: Service[], userId?: string): Promise<void> {
    const current = await this.interests.find({ where: { tenant_id, lead_id } });
    const wanted = new Set(services.map(({ id }) => id));
    for (const interest of current.filter(({ status }) => status !== InterestStatus.ORDERED))
      interest.status = wanted.has(interest.service_id) ? InterestStatus.INTERESTED : InterestStatus.NOT_INTERESTED;
    const known = new Set(current.map(({ service_id }) => service_id));
    const added = services
      .filter(({ id }) => !known.has(id))
      .map(({ id }) => this.interests.create({ tenant_id, lead_id, service_id: id, added_by: userId ?? null }));
    await this.interests.save([...current, ...added]);
  }

  /** The services that the lead wants now. */
  async wantedBy({ id: lead_id, tenant_id }: Lead): Promise<Service[]> {
    const interests = await this.interests.find({
      where: { tenant_id, lead_id, status: InterestStatus.INTERESTED },
      relations: { service: true },
      order: { created_at: 'ASC' },
    });
    return interests.map(({ service }) => service);
  }

  async namesOf(lead: Lead): Promise<string[]> {
    return (await this.wantedBy(lead)).map(({ name }) => name);
  }

  /** Does the domain have services to choose from? */
  areOffered(tenantId: string, domainId: string): Promise<boolean> {
    return this.services
      .count({ where: { tenant_id: tenantId, domain_id: domainId, is_active: true } })
      .then(Boolean);
  }

  hasAny({ id: lead_id, tenant_id }: Lead): Promise<boolean> {
    return this.interests.count({ where: { tenant_id, lead_id } }).then(Boolean);
  }

  /** For a service that was chosen by mistake. The history of contacts keeps its name. */
  async remove({ id: lead_id, tenant_id }: Lead, serviceId: string): Promise<string> {
    const interest = await this.interests.findOne({
      where: { tenant_id, lead_id, service_id: serviceId },
      relations: { service: true },
    });
    if (!interest) throw new NotFoundException('الخدمة غير مسجلة لهذا العميل');
    if (interest.status === InterestStatus.ORDERED) throw new BadRequestException('الخدمة مسجلة في طلب للعميل');
    await this.interests.remove(interest);
    return interest.service.name;
  }
}
