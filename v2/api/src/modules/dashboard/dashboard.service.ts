import { Injectable } from '@nestjs/common';
import { In, InjectRepository, LessThanOrEqual, MoreThanOrEqual, Not, Repository, Where } from '../../database';
import { Order, OrderStatus } from '../orders/entities/order.entity';
import { Lead, LeadStage } from '../leads/entities/lead.entity';
import { renewable } from '../orders/orders.service';
import { TenantsService } from '../tenants/tenants.service';
import { PerformanceService } from '../performance/performance.service';
import { DashboardFilterDto } from './dto/dashboard-filter.dto';

@Injectable()
export class DashboardService {
  constructor(
    @InjectRepository(Order)
    private readonly orderRepository: Repository<Order>,
    @InjectRepository(Lead)
    private readonly leadRepository: Repository<Lead>,
    private readonly performanceService: PerformanceService,
    private readonly tenants: TenantsService,
  ) {}

  async getSummary(tenantId: string, filter: DashboardFilterDto, user?: any) {
    // 1. Get Top-Level KPIs from PerformanceService
    const kpis: any = await this.performanceService.getKpis(tenantId, { user_id: filter.user_id }, user);

    // Expiring orders count
    const now = new Date();
    const { renewal_reminder_days } = await this.tenants.findOne(tenantId);
    const expiringSoon = new Date(now.getTime() + renewal_reminder_days * 24 * 60 * 60 * 1000);

    const orders: Where<Order> = { tenant_id: tenantId };
    const leads: Where<Lead> = { tenant_id: tenantId };
    if (filter.user_id) {
      orders.assigned_to = filter.user_id;
      leads.assigned_to = filter.user_id;
    }
    const expiringOrders: Where<Order> = {
      ...orders,
      ...renewable,
      expires_at: [MoreThanOrEqual(now), LessThanOrEqual(expiringSoon)],
    };

    kpis.expiringOrders = await this.orderRepository.count({ where: expiringOrders });
    kpis.openOrders = await this.orderRepository.count({
      where: { ...orders, status: In([OrderStatus.NEW, OrderStatus.IN_PROGRESS]) },
    });

    // 2. Sales Funnel (Leads grouped by stage)
    const stages = await this.leadRepository.aggregate<{ _id: string; count: number }>(leads, [
      { $group: { _id: '$stage', count: { $sum: 1 } } },
    ]);
    const funnel: Record<string, number> = {
      new: 0,
      contacted: 0,
      interested: 0,
      negotiation: 0,
      converted: 0,
      closed: 0
    };
    for (const { _id, count } of stages) funnel[_id] = count;

    // 3. Recent Activity (Latest Orders)
    const recentOrders = await this.orderRepository.find({
      where: orders,
      relations: { customer: true, items: true },
      order: { created_at: 'DESC' },
      take: 5,
    });

    // 4. Followups (Leads in active stages + Expiring Renewals)
    // 4a. Active Leads needing follow-up
    const leadsRaw = await this.leadRepository.find({
      where: { ...leads, stage: Not(In([LeadStage.CONVERTED, LeadStage.CLOSED])) },
      relations: { customer: true },
      order: { created_at: 'DESC' },
      take: 10,
    });
    const leadFollowups = leadsRaw.map(lead => ({
      id: lead.id,
      name: lead.customer?.name || 'عميل محتمل',
      category: 'lead',
      statusType: lead.stage === 'negotiation' ? 'warning' : 'info',
      statusLabel: lead.stage === 'negotiation' ? 'مفاوضات' : lead.stage === 'interested' ? 'مهتم' : 'عميل جديد',
      phone: lead.customer?.phone || '',
      actionIcon: 'chat',
      actionTitle: 'مراسلة عبر واتساب',
      leadId: lead.id
    }));

    // 4b. Expiring Orders needing renewal
    const expiringOrdersRaw = await this.orderRepository.find({
      where: expiringOrders,
      relations: { customer: true },
      order: { expires_at: 'ASC' },
      take: 5,
    });
    const renewalFollowups = expiringOrdersRaw.map(order => ({
      id: order.id,
      name: order.customer?.name || 'عميل',
      category: 'renewal',
      statusType: 'expiring',
      statusLabel: 'تجديد خدمة',
      phone: order.customer?.phone || '',
      actionIcon: 'sync',
      actionTitle: 'تجديد الخدمة',
      orderId: order.id
    }));

    const allFollowups = [...renewalFollowups, ...leadFollowups];

    return {
      kpis,
      funnel,
      recentActivity: recentOrders,
      followups: allFollowups
    };
  }
}

