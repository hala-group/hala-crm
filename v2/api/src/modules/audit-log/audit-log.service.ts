import { Injectable, Logger } from '@nestjs/common';
import {
  Contains,
  In,
  InjectRepository,
  LessThanOrEqual,
  MoreThanOrEqual,
  Not,
  Repository,
  Where,
} from '../../database';
import { AuditLog, AuditLogAction } from './entities/audit-log.entity';
import { User, UserRole } from '../users/entities/user.entity';
import { DEFAULT_TIMEZONE, Tenant } from '../tenants/entities/tenant.entity';
import { CreateAuditLogDto } from './dto/create-audit-log.dto';
import { SearchAuditLogsDto } from './dto/search-audit-logs.dto';
import { PaginatedResult } from '../../common/dto/pagination.dto';

export interface AuditLogStats {
  total_today: number;
  today_count: number;
  total_week: number;
  week_count: number;
  total_count: number;
  critical_count: number;
  critical_actions_count: number;
  active_users_today: number;
  active_users_count: number;
}

@Injectable()
export class AuditLogService {
  private readonly logger = new Logger(AuditLogService.name);

  constructor(
    @InjectRepository(AuditLog)
    private readonly auditLogRepository: Repository<AuditLog>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(Tenant)
    private readonly tenantRepository: Repository<Tenant>,
  ) {}

  private async getTenantTimezone(tenantId: string): Promise<string> {
    try {
      const tenant = await this.tenantRepository.findOne({
        where: { id: tenantId },
        select: { id: true, shift_timezone: true, timezone: true },
      });
      return tenant?.shift_timezone || DEFAULT_TIMEZONE;
    } catch {
      return DEFAULT_TIMEZONE;
    }
  }

  private getZonedDateStr(date: Date, timeZone: string): string {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone || DEFAULT_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const parts = formatter.formatToParts(date);
    const map: Record<string, string> = {};
    for (const part of parts) map[part.type] = part.value;
    return `${map.year}-${map.month}-${map.day}`;
  }

  private zonedWallTimeToUtc(dateStr: string, hour: number, minute: number, second: number, ms: number, timeZone: string): Date {
    const [y, m, d] = dateStr.split('-').map(Number);
    const utcGuess = new Date(Date.UTC(y, m - 1, d, hour, minute, second, ms));
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone || DEFAULT_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    const parts = formatter.formatToParts(utcGuess);
    const map: Record<string, string> = {};
    for (const part of parts) map[part.type] = part.value;
    const zonedHour = Number(map.hour) === 24 ? 0 : Number(map.hour);
    const asUtc = Date.UTC(
      Number(map.year),
      Number(map.month) - 1,
      Number(map.day),
      zonedHour,
      Number(map.minute),
      Number(map.second),
      ms,
    );
    const offset = asUtc - utcGuess.getTime();
    return new Date(utcGuess.getTime() - offset);
  }

  /** Any of these makes an entry a sensitive one. */
  private readonly sensitive: Where<AuditLog>[] = [
    { action: In([AuditLogAction.DELETE, AuditLogAction.FAILED_LOGIN, AuditLogAction.DEVICE_AUTH]) },
    { module: 'users', action: In([AuditLogAction.UPDATE, AuditLogAction.STATUS_CHANGE, AuditLogAction.ASSIGN]) },
    { module: In(['whatsapp', 'passwords']) },
    { description: Contains('إلغاء') },
  ];

  /** Supervisors only see what they and their team did. */
  private async visibleTo(tenantId: string, currentUser?: any): Promise<Where<AuditLog>> {
    if (String(currentUser?.role).toLowerCase() !== UserRole.SALES_SUPERVISOR) return { tenant_id: tenantId };
    const teamMembers = await this.userRepository.find({
      where: { tenant_id: tenantId, supervisor_id: currentUser.id },
      select: { id: true },
    });
    return { tenant_id: tenantId, user_id: In([currentUser.id, ...teamMembers.map((m) => m.id)]) };
  }

  async log(tenantId: string, dto: CreateAuditLogDto): Promise<AuditLog | null> {
    try {
      // Short-window deduplication guard (prevents double-click / duplicate submit duplicates)
      const dedupWindowStart = new Date(Date.now() - 3000);
      const duplicateCheckWhere: Record<string, any> = {
        tenant_id: tenantId,
        action: dto.action,
        entity_type: dto.entity_type,
        created_at: MoreThanOrEqual(dedupWindowStart),
      };
      if (dto.user_id) duplicateCheckWhere.user_id = dto.user_id;
      if (dto.entity_id) duplicateCheckWhere.entity_id = dto.entity_id;
      if (dto.description) duplicateCheckWhere.description = dto.description;

      const existingRecent = await this.auditLogRepository.findOne({
        where: duplicateCheckWhere,
        order: { created_at: 'DESC' },
      });
      if (existingRecent) {
        return existingRecent;
      }

      const auditLog = this.auditLogRepository.create({
        ...dto,
        tenant_id: tenantId,
      });
      return await this.auditLogRepository.save(auditLog);
    } catch (err: any) {
      this.logger.error(`Failed to record audit log: ${err?.message}`, err?.stack);
      return null;
    }
  }

  // Backward compatibility alias for logAction
  async logAction(tenantId: string, dto: CreateAuditLogDto): Promise<AuditLog | null> {
    return this.log(tenantId, dto);
  }

  async search(
    tenantId: string,
    searchDto: SearchAuditLogsDto,
    currentUser?: any,
  ): Promise<PaginatedResult<AuditLog>> {
    const tz = await this.getTenantTimezone(tenantId);
    const conditions: Where<AuditLog>[] = [await this.visibleTo(tenantId, currentUser)];

    if (searchDto.search?.trim()) {
      const matches = Contains(searchDto.search.trim());
      const users = await this.userRepository.find({
        where: { tenant_id: tenantId, name: matches },
        select: { id: true },
      });
      conditions.push({
        or: [
          { description: matches },
          { entity_name: matches },
          { user_id: In(users.map((user) => user.id)) },
          { ip_address: matches },
          { entity_id: matches },
        ],
      });
    }

    if (searchDto.user_id) conditions.push({ user_id: searchDto.user_id });
    if (searchDto.module && searchDto.module !== 'all') conditions.push({ module: searchDto.module });
    if (searchDto.action && searchDto.action !== 'all') conditions.push({ action: searchDto.action });
    if (searchDto.sensitive_only) conditions.push({ or: this.sensitive });

    // Default business view: hide routine successful LOGIN/LOGOUT unless auth module/action explicitly requested
    const isAuthExplicit =
      searchDto.module === 'auth' ||
      searchDto.action === AuditLogAction.LOGIN ||
      searchDto.action === AuditLogAction.LOGOUT ||
      searchDto.include_logins === true;

    if (!isAuthExplicit) {
      conditions.push({ action: Not(In([AuditLogAction.LOGIN, AuditLogAction.LOGOUT])) });
    }

    if (searchDto.entity_type) conditions.push({ entity_type: searchDto.entity_type });
    if (searchDto.entity_id) conditions.push({ entity_id: searchDto.entity_id });

    if (searchDto.from_date) {
      const fromDate =
        searchDto.from_date.length <= 10
          ? this.zonedWallTimeToUtc(searchDto.from_date, 0, 0, 0, 0, tz)
          : new Date(searchDto.from_date);
      conditions.push({ created_at: MoreThanOrEqual(fromDate) });
    }

    if (searchDto.to_date) {
      const toDate =
        searchDto.to_date.length <= 10
          ? this.zonedWallTimeToUtc(searchDto.to_date, 23, 59, 59, 999, tz)
          : new Date(searchDto.to_date);
      conditions.push({ created_at: LessThanOrEqual(toDate) });
    }

    const page = Math.max(1, searchDto.page || 1);
    const pageSize = Math.min(100, Math.max(1, searchDto.pageSize || 20));
    const skip = (page - 1) * pageSize;

    const [data, total] = await this.auditLogRepository.findAndCount({
      where: { tenant_id: tenantId, and: conditions },
      relations: { user: true },
      order: { created_at: 'DESC' },
      skip,
      take: pageSize,
    });

    return {
      data,
      meta: {
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize) || 1,
      },
    };
  }

  async getStats(tenantId: string, currentUser?: any): Promise<AuditLogStats> {
    const tz = await this.getTenantTimezone(tenantId);
    const now = new Date();
    const todayStr = this.getZonedDateStr(now, tz);
    const todayStartUtc = this.zonedWallTimeToUtc(todayStr, 0, 0, 0, 0, tz);

    const sevenDaysAgoRef = new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000);
    const weekAgoStr = this.getZonedDateStr(sevenDaysAgoRef, tz);
    const weekStartUtc = this.zonedWallTimeToUtc(weekAgoStr, 0, 0, 0, 0, tz);

    const visible = await this.visibleTo(tenantId, currentUser);
    const today = { ...visible, created_at: MoreThanOrEqual(todayStartUtc) };
    const count = (where: Where<AuditLog>) => this.auditLogRepository.count({ where });

    const [total_count, total_today, total_week, critical_count, activeUsers] = await Promise.all([
      count(visible),
      count(today),
      count({ ...visible, created_at: MoreThanOrEqual(weekStartUtc) }),
      count({ ...visible, or: this.sensitive }),
      this.auditLogRepository.aggregate<{ count: number }>(today, [
        { $match: { user_id: { $ne: null } } },
        { $group: { _id: '$user_id' } },
        { $count: 'count' },
      ]),
    ]);
    const active_users_today = activeUsers[0]?.count ?? 0;

    return {
      total_today,
      today_count: total_today,
      total_week,
      week_count: total_week,
      total_count,
      critical_count,
      critical_actions_count: critical_count,
      active_users_today,
      active_users_count: active_users_today,
    };
  }

  async exportCsv(
    tenantId: string,
    searchDto: SearchAuditLogsDto,
    currentUser?: any,
  ): Promise<string> {
    searchDto.page = 1;
    searchDto.pageSize = 1000;
    const result = await this.search(tenantId, searchDto, currentUser);

    const headers = ['التاريخ والوقت', 'الموظف', 'الدور', 'القسم', 'نوع الإجراء', 'الكيان', 'الوصف', 'عنوان IP'];
    const rows: string[] = [headers.join(',')];

    for (const log of result.data) {
      const dateStr = log.created_at ? new Date(log.created_at).toLocaleString('ar-EG') : '';
      const userName = (log.user?.name || 'غير معروف').replace(/,/g, ' ');
      const userRole = (log.user?.role || '').replace(/,/g, ' ');
      const moduleStr = (log.module || '').replace(/,/g, ' ');
      const actionStr = (String(log.action) || '').replace(/,/g, ' ');
      const entityStr = (log.entity_name || log.entity_type || '').replace(/,/g, ' ');
      const desc = `"${(log.description || '').replace(/"/g, '""')}"`;
      const ip = log.ip_address || '';

      rows.push([dateStr, userName, userRole, moduleStr, actionStr, entityStr, desc, ip].join(','));
    }

    return '\uFEFF' + rows.join('\r\n');
  }
}
