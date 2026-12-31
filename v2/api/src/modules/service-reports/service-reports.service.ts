import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { PipelineStage } from 'mongoose';
import { In, InjectRepository, Not, Repository, Where } from '../../database';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditLogAction } from '../audit-log/entities/audit-log.entity';
import { Service } from '../domains/entities/service.entity';
import { InterestStatus } from '../leads/entities/lead-interest.entity';
import { Lead, LeadStage } from '../leads/entities/lead.entity';
import { Order } from '../orders/entities/order.entity';
import { soldIn } from '../orders/sold-orders';
import { resolveLeadSourceMeta } from '../performance/performance.service';
import type { SessionUser } from '../session/session.service';
import { TenantsService } from '../tenants/tenants.service';
import { User, UserRole } from '../users/entities/user.entity';
import { ReportMetric, ServiceReportExportDto, ServiceReportFilterDto, ServiceReportListDto } from './dto/service-report.dto';
import { reportWorkbook } from './report-workbook';

export interface ServiceFigures {
  leads: number;
  stages: Record<LeadStage, number>;
  ordered: number;
  /** Share of the leads that ordered, in percent. */
  conversionRate: number;
  orders: number;
  sales: number;
}

export interface ServiceRow extends ServiceFigures {
  id: string;
  name: string;
  domain_id: string;
  domain_name: string;
  is_active: boolean;
}

export interface ServiceReport {
  currency: string;
  services: ServiceRow[];
  total: ServiceFigures;
  /** Leads who were contacted without choosing a service; null when the report is about one service. */
  withoutService: number | null;
}

/** One lead or one order behind a number of the report. */
export interface ReportRecord {
  id: string;
  lead_id: string | null;
  order_id: string | null;
  order_number: string | null;
  customer_name: string;
  phone: string;
  domain_name: string;
  employee: string | null;
  source: string | null;
  /** Stage of a lead or status of an order. */
  state: string;
  /** When the service was recorded or the order was made. */
  date: Date;
  /** `status` is that of a service of a lead, the other two belong to a service of an order. */
  services: { id: string; name: string; status?: InterestStatus; quantity?: number; total?: number }[];
  amount: number | null;
}

type Scope = { assigned_to?: ReturnType<typeof In>[] };
interface Found {
  _id: string;
  date: Date;
  services: { id: string; name?: string; status?: InterestStatus; quantity?: number; total?: number }[];
}
interface LeadCounts {
  _id: string | null;
  leads: number;
  ordered: number;
  [stage: `stage_${string}`]: number;
}
interface OrderCounts {
  _id: string | null;
  orders: number;
  sales: number;
}

const OTHER_SOURCE = 'other';
const stages = Object.values(LeadStage);
/** Takes away the rounding errors of adding fractions. */
const money = (value: number) => Math.round(value * 100) / 100;
const countIf = (condition: unknown) => ({ $sum: { $cond: [condition, 1, 0] } });
const join = (from: string, foreignField: string, as: string, localField = '_id'): PipelineStage.Lookup => ({
  $lookup: { from, localField, foreignField, as },
});
/** Only one service, when the report is about one. */
const isService = (path: string, id?: string): PipelineStage.Match[] =>
  id ? [{ $match: { $expr: { $eq: [`$${path}`, { $toObjectId: id }] } } }] : [];
const inPeriod = (path: string, { startDate, endDate }: ServiceReportFilterDto): PipelineStage.Match[] => {
  const dates = {
    ...(startDate ? { $gte: new Date(startDate) } : {}),
    ...(endDate ? { $lte: new Date(endDate) } : {}),
  };
  return Object.keys(dates).length ? [{ $match: { [path]: dates } }] : [];
};
const sourceIs = (source: string) => (source === OTHER_SOURCE ? { $in: [null, '', OTHER_SOURCE] } : source);

/**
 * What was asked for and sold of each service. The numbers and the lists behind them
 * go through the same stages, so that they cannot differ.
 */
@Injectable()
export class ServiceReportsService {
  constructor(
    @InjectRepository(Lead) private readonly leads: Repository<Lead>,
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    @InjectRepository(Service) private readonly services: Repository<Service>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly tenants: TenantsService,
    private readonly auditLog: AuditLogService,
  ) {}

  // ---------------------------------------------------------------- What the user may see

  /** The employees whose records the user sees; null means all of them. Domains are limited by every query itself. */
  private async employeesOf(tenantId: string, user: SessionUser): Promise<string[] | null> {
    if (user.role === UserRole.ADMIN) return null;
    if (user.role !== UserRole.SALES_SUPERVISOR) return [user.id];
    const team = await this.users.find({ where: { tenant_id: tenantId, supervisor_id: user.id }, select: { id: true } });
    return [user.id, ...team.map(({ id }) => id)];
  }

  private async scopeOf(tenantId: string, { user_id }: ServiceReportFilterDto, user: SessionUser): Promise<Scope> {
    const own = await this.employeesOf(tenantId, user);
    const assigned_to = [...(own ? [In(own)] : []), ...(user_id ? [In([user_id])] : [])];
    return assigned_to.length ? { assigned_to } : {};
  }

  private async servicesOf(tenantId: string, id?: string): Promise<Service[]> {
    const services = await this.services.find({
      where: { tenant_id: tenantId, ...(id ? { id } : {}) },
      relations: { domain: true },
      order: { sort_order: 'ASC', name: 'ASC' },
    });
    if (id && !services.length) throw new NotFoundException('الخدمة غير موجودة');
    return services.sort((a, b) => a.domain.sort_order - b.domain.sort_order || a.domain.name.localeCompare(b.domain.name, 'ar'));
  }

  // ---------------------------------------------------------------- The records that count

  private leadsWhere(tenant_id: string, scope: Scope, { source }: ServiceReportFilterDto, stage?: LeadStage): Where<Lead> {
    return {
      tenant_id,
      ...scope,
      ...(stage ? { stage } : {}),
      ...(source === OTHER_SOURCE ? { or: [{ source: null }, { source: '' }, { source }] } : source ? { source } : {}),
    };
  }

  /** One row per lead and service that was recorded for it in the period. */
  private interestStages(filter: ServiceReportFilterDto): PipelineStage[] {
    return [
      join('lead_interests', 'lead_id', 'interest'),
      { $unwind: '$interest' },
      ...isService('interest.service_id', filter.service_id),
      ...inPeriod('interest.created_at', filter),
    ];
  }

  private readonly orderedInterest = { $eq: ['$interest.status', InterestStatus.ORDERED] };

  private soldWhere(tenant_id: string, scope: Scope, { startDate, endDate }: ServiceReportFilterDto): Where<Order> {
    return { tenant_id, ...scope, ...soldIn({ from: startDate, to: endDate }) };
  }

  /** One row per service in an order. */
  private itemStages({ service_id, source }: ServiceReportFilterDto): PipelineStage[] {
    return [
      ...(source
        ? [join('leads', '_id', 'lead', 'lead_id'), { $unwind: '$lead' }, { $match: { 'lead.source': sourceIs(source) } }]
        : []),
      join('order_items', 'order_id', 'item'),
      { $unwind: '$item' },
      ...isService('item.service_id', service_id),
    ];
  }

  /** Leads who were contacted in the period and never had a service. */
  private withoutServiceStages(filter: ServiceReportFilterDto): PipelineStage[] {
    return [
      join('lead_interests', 'lead_id', 'interest'),
      { $match: { interest: { $size: 0 } } },
      join('lead_notes', 'lead_id', 'contact'),
      { $unwind: '$contact' },
      { $match: { 'contact.outcome': { $ne: null } } },
      ...inPeriod('contact.created_at', filter),
      { $group: { _id: '$_id', date: { $max: '$contact.created_at' } } },
    ];
  }

  // ---------------------------------------------------------------- The report

  async report(tenantId: string, filter: ServiceReportFilterDto, user: SessionUser): Promise<ServiceReport> {
    const [services, scope, { currency }] = await Promise.all([
      this.servicesOf(tenantId, filter.service_id),
      this.scopeOf(tenantId, filter, user),
      this.tenants.findOne(tenantId),
    ]);
    const byStage = (of: (stage: LeadStage) => unknown) =>
      Object.fromEntries(stages.map((stage) => [`stage_${stage}`, of(stage)]));

    const [[leads], [orders], without] = await Promise.all([
      this.leads.aggregate<{ each: LeadCounts[]; all: LeadCounts[] }>(this.leadsWhere(tenantId, scope, filter), [
        ...this.interestStages(filter),
        {
          $facet: {
            each: [
              {
                $group: {
                  _id: '$interest.service_id',
                  leads: { $sum: 1 },
                  ordered: countIf(this.orderedInterest),
                  ...byStage((stage) => countIf({ $eq: ['$stage', stage] })),
                },
              },
            ],
            all: [
              { $group: { _id: '$_id', stage: { $first: '$stage' }, ordered: { $max: { $cond: [this.orderedInterest, 1, 0] } } } },
              {
                $group: {
                  _id: null,
                  leads: { $sum: 1 },
                  ordered: { $sum: '$ordered' },
                  ...byStage((stage) => countIf({ $eq: ['$stage', stage] })),
                },
              },
            ],
          },
        } as PipelineStage,
      ]),
      this.orders.aggregate<{ each: OrderCounts[]; all: OrderCounts[] }>(this.soldWhere(tenantId, scope, filter), [
        ...this.itemStages(filter),
        // A service may stand in an order twice, at two prices.
        { $group: { _id: { order: '$_id', service: '$item.service_id' }, total: { $sum: '$item.total' } } },
        {
          $facet: {
            each: [{ $group: { _id: '$_id.service', orders: { $sum: 1 }, sales: { $sum: '$total' } } }],
            all: [
              { $group: { _id: '$_id.order', total: { $sum: '$total' } } },
              { $group: { _id: null, orders: { $sum: 1 }, sales: { $sum: '$total' } } },
            ],
          },
        },
      ]),
      filter.service_id
        ? null
        : this.leads.aggregate<{ count: number }>(this.leadsWhere(tenantId, scope, filter), [
            ...this.withoutServiceStages(filter),
            { $count: 'count' },
          ]),
    ]);

    const figures = (lead?: LeadCounts, order?: OrderCounts): ServiceFigures => ({
      leads: lead?.leads ?? 0,
      stages: Object.fromEntries(stages.map((stage) => [stage, lead?.[`stage_${stage}`] ?? 0])) as Record<LeadStage, number>,
      ordered: lead?.ordered ?? 0,
      conversionRate: lead?.leads ? Math.round((lead.ordered / lead.leads) * 1000) / 10 : 0,
      orders: order?.orders ?? 0,
      sales: money(order?.sales ?? 0),
    });
    const leadsOf = new Map(leads.each.map((row) => [row._id, row]));
    const ordersOf = new Map(orders.each.map((row) => [row._id, row]));
    return {
      currency,
      services: services
        // A stopped service is only of interest while it has figures.
        .filter(({ id, is_active }) => is_active || filter.service_id || leadsOf.has(id) || ordersOf.has(id))
        .map(({ id, name, domain, is_active }) => ({
          id, name, domain_id: domain.id, domain_name: domain.name, is_active,
          ...figures(leadsOf.get(id), ordersOf.get(id)),
        })),
      total: figures(leads.all[0], orders.all[0]),
      withoutService: without && (without[0]?.count ?? 0),
    };
  }

  /** What the filters offer: services, employees and sources that the user may see. */
  async options(tenantId: string, user: SessionUser) {
    const own = await this.employeesOf(tenantId, user);
    const [services, employees, sources] = await Promise.all([
      this.servicesOf(tenantId),
      user.role === UserRole.SALES_REP
        ? []
        : this.users.find({
            where: { tenant_id: tenantId, role: Not(UserRole.TECH_SUPPORT), ...(own ? { id: In(own) } : {}) },
            select: { id: true, name: true },
            order: { name: 'ASC' },
          }),
      this.leads.aggregate<{ _id: string | null }>(this.leadsWhere(tenantId, own ? { assigned_to: [In(own)] } : {}, {}), [
        { $group: { _id: '$source' } },
      ]),
    ]);
    const named = [...new Set(sources.map(({ _id }) => _id || OTHER_SOURCE))]
      .map((value) => ({ value, label: resolveLeadSourceMeta(value).label }))
      .sort((a, b) => a.label.localeCompare(b.label, 'ar'));
    return {
      services: services.map(({ id, name, domain, is_active }) => ({ id, name, domain_id: domain.id, domain_name: domain.name, is_active })),
      employees: employees.map(({ id, name }) => ({ id, name })),
      // Several stored spellings may read the same.
      sources: named.map(({ value, label }) => ({
        value,
        label: named.filter((other) => other.label === label).length > 1 ? `${label} (${value})` : label,
      })),
    };
  }

  // ---------------------------------------------------------------- The lists behind the numbers

  async list(tenantId: string, query: ServiceReportListDto, user: SessionUser) {
    const { page, pageSize } = query;
    const { records, total } = await this.recordsOf(tenantId, query, user, { skip: (page - 1) * pageSize, limit: pageSize });
    return { data: records, meta: { total, page, pageSize, totalPages: Math.ceil(total / pageSize) } };
  }

  private async recordsOf(
    tenantId: string,
    query: ServiceReportExportDto & { metric: ReportMetric },
    user: SessionUser,
    part?: { skip: number; limit: number },
  ): Promise<{ records: ReportRecord[]; total: number }> {
    const { metric, stage, service_id } = query;
    if (stage && metric !== ReportMetric.LEADS) throw new BadRequestException('المرحلة تخص قائمة العملاء المحتملين فقط');
    if (service_id && metric === ReportMetric.WITHOUT_SERVICE)
      throw new BadRequestException('هذه القائمة لا تخص خدمة بعينها');
    const scope = await this.scopeOf(tenantId, query, user);
    const services = new Map((await this.servicesOf(tenantId, service_id)).map((service) => [service.id, service]));
    const paged: PipelineStage[] = [
      {
        $facet: {
          rows: [{ $sort: { date: -1, _id: -1 } }, ...(part ? [{ $skip: part.skip }, { $limit: part.limit }] : [])],
          count: [{ $count: 'total' }],
        },
      },
    ];
    type Page = { rows: Found[]; count: { total: number }[] };

    if (metric === ReportMetric.ORDERS) {
      const [{ rows, count }] = await this.orders.aggregate<Page>(this.soldWhere(tenantId, scope, query), [
        ...this.itemStages(query),
        { $sort: { 'item.position': 1 } },
        {
          $group: {
            _id: '$_id',
            date: { $first: { $cond: ['$is_historical', '$historical_order_date', '$created_at'] } },
            services: {
              $push: { id: '$item.service_id', name: '$item.name', quantity: '$item.quantity', total: '$item.total' },
            },
          },
        },
        ...paged,
      ]);
      return { records: await this.orderRecords(tenantId, rows), total: count[0]?.total ?? 0 };
    }

    const chosen: PipelineStage[] =
      metric === ReportMetric.WITHOUT_SERVICE
        ? this.withoutServiceStages(query)
        : [
            ...this.interestStages(query),
            { $sort: { 'interest.created_at': 1 } },
            {
              $group: {
                _id: '$_id',
                date: { $max: '$interest.created_at' },
                services: { $push: { id: '$interest.service_id', status: '$interest.status' } },
              },
            },
            ...(metric === ReportMetric.ORDERED ? [{ $match: { 'services.status': InterestStatus.ORDERED } }] : []),
          ];
    const [{ rows, count }] = await this.leads.aggregate<Page>(this.leadsWhere(tenantId, scope, query, stage), [...chosen, ...paged]);
    return { records: await this.leadRecords(tenantId, rows, services), total: count[0]?.total ?? 0 };
  }

  private async leadRecords(tenant_id: string, rows: Found[], services: Map<string, Service>): Promise<ReportRecord[]> {
    const leads = await this.leads.find({
      where: { tenant_id, id: In(rows.map(({ _id }) => _id)) },
      relations: { domain: true },
    });
    const byId = new Map(leads.map((lead) => [lead.id, lead]));
    return rows.flatMap((row) => {
      const lead = byId.get(row._id);
      return lead
        ? [{
            id: lead.id, lead_id: lead.id, order_id: null, order_number: null,
            customer_name: lead.customer.name, phone: lead.customer.phone, domain_name: lead.domain.name,
            employee: lead.assignedTo?.name ?? null, source: resolveLeadSourceMeta(lead.source).label,
            state: lead.stage, date: row.date, amount: null,
            services: (row.services ?? []).map(({ id, status }) => ({ id, name: services.get(id)?.name ?? '', status })),
          }]
        : [];
    });
  }

  private async orderRecords(tenant_id: string, rows: Found[]): Promise<ReportRecord[]> {
    const orders = await this.orders.find({
      where: { tenant_id, id: In(rows.map(({ _id }) => _id)) },
      relations: { customer: true, assignedUser: true, domain: true, lead: true },
    });
    const byId = new Map(orders.map((order) => [order.id, order]));
    return rows.flatMap((row) => {
      const order = byId.get(row._id);
      return order
        ? [{
            id: order.id, lead_id: order.lead_id, order_id: order.id, order_number: order.order_number,
            customer_name: order.customer.name, phone: order.customer.phone, domain_name: order.domain.name,
            employee: order.assignedUser?.name ?? null,
            source: order.lead ? resolveLeadSourceMeta(order.lead.source).label : null,
            state: order.status, date: row.date,
            amount: money(row.services.reduce((sum, { total }) => sum + (total ?? 0), 0)),
            services: row.services.map((service) => ({ ...service, name: service.name ?? '' })),
          }]
        : [];
    });
  }

  // ---------------------------------------------------------------- Excel

  /** The whole report with the records behind it, or the list behind one number. */
  async workbook(tenantId: string, query: ServiceReportExportDto, user: SessionUser): Promise<Buffer> {
    const { metric } = query;
    const metrics = metric
      ? [metric]
      : [ReportMetric.LEADS, ReportMetric.ORDERS, ...(query.service_id ? [] : [ReportMetric.WITHOUT_SERVICE])];
    const [report, ...lists] = await Promise.all([
      this.report(tenantId, query, user),
      ...metrics.map(async (name) => ({ metric: name, ...(await this.recordsOf(tenantId, { ...query, metric: name }, user)) })),
    ]);
    const buffer = await reportWorkbook(metric ? null : report, report.currency, lists);
    await this.auditLog.log(tenantId, {
      user_id: user.id,
      module: 'reports',
      action: AuditLogAction.EXPORT,
      entity_type: 'service_report',
      description: `تصدير تقرير الخدمات إلى Excel (${lists.reduce((sum, { total }) => sum + total, 0)} سجل)`,
      new_values: { ...query },
    });
    return buffer;
  }
}
