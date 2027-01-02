import { Injectable, Logger } from '@nestjs/common';
import { In, InjectRepository, LessThanOrEqual, MoreThanOrEqual, Repository, Where } from '../../database';
import { AttendanceRecord, AttendanceStatus } from './entities/attendance-record.entity';
import { DEFAULT_TIMEZONE, DEFAULT_WORK_DAYS, Tenant } from '../tenants/entities/tenant.entity';
import { UserDevice, UserDeviceStatus } from '../user-devices/entities/user-device.entity';
import { User, UserRole } from '../users/entities/user.entity';
import { QueryAttendanceDto } from './dto/query-attendance.dto';
import { companyRulesFor } from './working-hours';
import * as ExcelJS from 'exceljs';

export interface ShiftInfo {
  shiftDate: string; // YYYY-MM-DD
  dayNameAr: string;
  shiftStartDateTime: Date;
  shiftEndDateTime: Date;
  autoLogoutDateTime: Date;
  isOvernight: boolean;
  isInShiftWindow: boolean;
  isPastAutoLogout: boolean;
  timezone: string;
}

@Injectable()
export class AttendanceService {
  private readonly logger = new Logger(AttendanceService.name);

  constructor(
    @InjectRepository(AttendanceRecord)
    private attendanceRepo: Repository<AttendanceRecord>,
    @InjectRepository(Tenant)
    private tenantRepo: Repository<Tenant>,
    @InjectRepository(UserDevice)
    private userDeviceRepo: Repository<UserDevice>,
    @InjectRepository(User)
    private userRepo: Repository<User>,
  ) {}

  /**
   * Helper: Get zoned date parts safely
   */
  private getZonedParts(date: Date, timeZone: string) {
    const tz = timeZone || DEFAULT_TIMEZONE;
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    const parts = formatter.formatToParts(date);
    const p: Record<string, string> = {};
    for (const part of parts) {
      p[part.type] = part.value;
    }
    return {
      year: parseInt(p.year, 10),
      month: parseInt(p.month, 10),
      day: parseInt(p.day, 10),
      hour: parseInt(p.hour, 10),
      minute: parseInt(p.minute, 10),
      second: parseInt(p.second, 10),
      dateStr: `${p.year}-${p.month}-${p.day}`,
    };
  }

  /**
   * Helper: Get UTC timestamp for a specific YYYY-MM-DD and HH:mm in a target timezone
   */
  private getZonedTimestamp(dateStr: string, timeStr: string, timeZone: string): Date {
    const tz = timeZone || DEFAULT_TIMEZONE;
    const rough = new Date(`${dateStr}T${timeStr}:00Z`);
    const zoned = this.getZonedParts(rough, tz);
    const zonedAsUtc = new Date(Date.UTC(zoned.year, zoned.month - 1, zoned.day, zoned.hour, zoned.minute, zoned.second));
    const offsetMs = zonedAsUtc.getTime() - rough.getTime();
    return new Date(rough.getTime() - offsetMs);
  }

  /**
   * Helper: Format Arabic day name from date string YYYY-MM-DD
   */
  private getArabicDayName(dateStr: string): string {
    const [y, m, d] = dateStr.split('-').map(Number);
    const date = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    const dayIndex = date.getUTCDay();
    const daysAr = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
    return daysAr[dayIndex] || '';
  }

  /**
   * Calculate Shift details for a tenant at a specific point in time
   */
  public resolveShiftInfo(tenant: Tenant, now: Date = new Date()): ShiftInfo {
    const tz = tenant.shift_timezone || DEFAULT_TIMEZONE;
    const startStr = tenant.shift_start_time || '22:00';
    const endStr = tenant.shift_end_time || '07:00';
    const autoLogoutMins = tenant.auto_logout_after_minutes ?? 60;

    const [startH, startM] = startStr.split(':').map(Number);
    const [endH, endM] = endStr.split(':').map(Number);

    const isOvernight = startH > endH || (startH === endH && startM > endM);
    const zonedNow = this.getZonedParts(now, tz);

    let shiftDateStr: string;

    if (isOvernight) {
      // Overnight cutoff at noon 12:00 PM:
      // If hour < 12:00 (e.g. 02:00 AM, 06:30 AM, 08:15 AM), the shift started yesterday evening!
      if (zonedNow.hour < 12) {
        const yesterdayRough = new Date(now.getTime() - 24 * 3600 * 1000);
        shiftDateStr = this.getZonedParts(yesterdayRough, tz).dateStr;
      } else {
        // Shift starts tonight!
        shiftDateStr = zonedNow.dateStr;
      }
    } else {
      shiftDateStr = zonedNow.dateStr;
    }

    // Compute shift start datetime
    const shiftStartDateTime = this.getZonedTimestamp(shiftDateStr, startStr, tz);

    // Compute shift end datetime
    let shiftEndDateTime: Date;
    if (isOvernight) {
      // Shift ends on the next calendar day relative to shiftDateStr
      const [sy, sm, sd] = shiftDateStr.split('-').map(Number);
      const nextDay = new Date(Date.UTC(sy, sm - 1, sd + 1, 12, 0, 0));
      const nextDayStr = nextDay.toISOString().split('T')[0];
      shiftEndDateTime = this.getZonedTimestamp(nextDayStr, endStr, tz);
    } else {
      shiftEndDateTime = this.getZonedTimestamp(shiftDateStr, endStr, tz);
    }

    // Auto logout datetime = shiftEndDateTime + autoLogoutMins
    const autoLogoutDateTime = new Date(shiftEndDateTime.getTime() + autoLogoutMins * 60 * 1000);

    // Shift active window starts 2 hours before scheduled shift start, and ends at autoLogoutDateTime
    const preShiftBufferMs = 2 * 60 * 60 * 1000;
    const windowStart = new Date(shiftStartDateTime.getTime() - preShiftBufferMs);

    const isInShiftWindow = now.getTime() >= windowStart.getTime() && now.getTime() <= autoLogoutDateTime.getTime();
    const isPastAutoLogout = now.getTime() > autoLogoutDateTime.getTime() && now.getTime() < windowStart.getTime() + 24 * 3600 * 1000;

    return {
      shiftDate: shiftDateStr,
      dayNameAr: this.getArabicDayName(shiftDateStr),
      shiftStartDateTime,
      shiftEndDateTime,
      autoLogoutDateTime,
      isOvernight,
      isInShiftWindow,
      isPastAutoLogout,
      timezone: tz,
    };
  }

  /**
   * Check if session should be force-logged out (shift ended + 1 hour)
   */
  public shouldForceLogout(tenant: Tenant, userRole: string, now: Date = new Date()): { forceLogout: boolean; message?: string } {
    // If shift logout enforcement is disabled (default: false), never force logout
    if (!tenant || !tenant.enforce_shift_logout) {
      return { forceLogout: false };
    }

    // Admin is exempted from shift lockouts
    if (userRole === UserRole.ADMIN || String(userRole).toLowerCase() === 'admin') {
      return { forceLogout: false };
    }

    const shiftInfo = this.resolveShiftInfo(tenant, now);

    // If we are currently outside the shift window (i.e. past shift end + auto_logout_after_minutes)
    if (!shiftInfo.isInShiftWindow) {
      return {
        forceLogout: true,
        message: 'انتهت ساعات العمل الرسمية (مرور أكثر من ساعة على نهاية الدوام). تم تسجيل الخروج تلقائياً.',
      };
    }

    return { forceLogout: false };
  }

  /**
   * Record login event into Attendance
   */
  async recordLogin(
    user: User,
    loginDetails: {
      device_id?: string;
      device_name?: string;
      ip_address?: string;
      browser?: string;
      os?: string;
    },
  ): Promise<AttendanceRecord | null> {
    try {
      if (!user.tenant_id) return null;

      const company = await this.tenantRepo.findOne({ where: { id: user.tenant_id } });
      if (!company) return null;
      const tenant = companyRulesFor(company, user);

      const now = new Date();
      const shiftInfo = this.resolveShiftInfo(tenant, now);

      // Verify if the device is an approved company device
      let isCompanyDevice = false;
      let deviceName = loginDetails.device_name || 'جهاز غير معروف';

      if (loginDetails.device_id) {
        const userDevice = await this.userDeviceRepo.findOne({
          where: {
            tenant_id: user.tenant_id,
            user_id: user.id,
            device_id: loginDetails.device_id,
          },
        });

        if (userDevice) {
          isCompanyDevice = userDevice.is_company_device === true && userDevice.status === UserDeviceStatus.APPROVED;
          if (userDevice.device_name) deviceName = userDevice.device_name;
        }
      }

      // Check existing attendance record for this shift date
      let record = await this.attendanceRepo.findOne({
        where: {
          tenant_id: user.tenant_id,
          user_id: user.id,
          shift_date: shiftInfo.shiftDate,
        },
      });

      const graceMinutes = tenant.grace_period_minutes ?? 15;
      const maxLateMinutes = tenant.max_late_minutes ?? 180;

      const classifyCheckIn = (at: Date, prefix: string) => {
        const diffMs = at.getTime() - shiftInfo.shiftStartDateTime.getTime();
        const diffMinutes = Math.floor(diffMs / 60000);

        if (diffMinutes < -120 || diffMinutes > maxLateMinutes) {
          return {
            status: AttendanceStatus.OUT_OF_SHIFT,
            delayMinutes: 0,
            notes: 'تسجيل دخول خارج نافذة الوردية الرسمية',
          };
        }
        if (diffMinutes <= graceMinutes) {
          return {
            status: AttendanceStatus.ON_TIME,
            delayMinutes: 0,
            notes: `حضور منضبط في الموعد ${prefix}`.trim(),
          };
        }
        return {
          status: AttendanceStatus.LATE,
          delayMinutes: Math.max(0, diffMinutes),
          notes: `تأخير ${Math.max(0, diffMinutes)} دقيقة عن موعد بدء الدوام الرسمي (${tenant.shift_start_time || '22:00'})`,
        };
      };

      if (!record) {
        // First login of the shift date
        const newRecord = new AttendanceRecord();
        newRecord.tenant_id = user.tenant_id;
        newRecord.user_id = user.id;
        newRecord.shift_date = shiftInfo.shiftDate;
        newRecord.device_id = loginDetails.device_id || '';
        newRecord.device_name = deviceName;
        newRecord.is_company_device = isCompanyDevice;
        newRecord.shift_start_time = tenant.shift_start_time || '22:00';
        newRecord.shift_end_time = tenant.shift_end_time || '07:00';
        newRecord.timezone = tenant.shift_timezone || DEFAULT_TIMEZONE;
        newRecord.ip_address = loginDetails.ip_address || '';

        if (isCompanyDevice) {
          newRecord.check_in_time = now;
          newRecord.check_out_time = now;
          const res = classifyCheckIn(now, '');
          newRecord.status = res.status;
          newRecord.delay_minutes = res.delayMinutes;
          newRecord.notes = res.notes;
        } else {
          // Non-company device login
          newRecord.status = AttendanceStatus.NON_COMPANY_DEVICE;
          newRecord.delay_minutes = 0;
          newRecord.notes = 'تسجيل دخول من جهاز شخصي غير معتمد للدوام الرسمي';
        }

        return await this.attendanceRepo.save(newRecord);
      } else {
        // Record already exists for this shift
        if (isCompanyDevice) {
          // If previous login was from personal device and this is the first company device login:
          if (!record.check_in_time || !record.is_company_device) {
            record.check_in_time = now;
            record.check_out_time = now;
            record.is_company_device = true;
            record.device_id = loginDetails.device_id || record.device_id;
            record.device_name = deviceName;
            record.ip_address = loginDetails.ip_address || record.ip_address;

            const res = classifyCheckIn(now, 'عبر جهاز الشركة');
            record.status = res.status;
            record.delay_minutes = res.delayMinutes;
            record.notes = res.notes;
          } else {
            // Already checked in via company device, update check_out_time to current timestamp!
            record.check_out_time = now;
            if (loginDetails.ip_address) record.ip_address = loginDetails.ip_address;
          }

          return await this.attendanceRepo.save(record);
        } else {
          // If login from personal device, do NOT update check_out_time of company device!
          return record;
        }
      }
    } catch (err) {
      this.logger.error(`Error recording login attendance for user ${user.id}:`, err);
      return null;
    }
  }

  /**
   * Heartbeat to record last company device activity & enforce shift logout
   */
  async recordHeartbeat(
    user: User,
    deviceId?: string,
    clientIp?: string,
  ): Promise<{ success: boolean; force_logout: boolean; message?: string; check_out_time?: Date }> {
    try {
      if (!user.tenant_id) return { success: true, force_logout: false };

      const company = await this.tenantRepo.findOne({ where: { id: user.tenant_id } });
      if (!company) return { success: true, force_logout: false };
      const tenant = companyRulesFor(company, user);

      const now = new Date();

      // Check shift expiry (auto logout after 1 hour)
      const logoutCheck = this.shouldForceLogout(tenant, user.role, now);
      if (logoutCheck.forceLogout) {
        return {
          success: false,
          force_logout: true,
          message: logoutCheck.message,
        };
      }

      // If device is provided, check if it is a company device
      if (deviceId) {
        const userDevice = await this.userDeviceRepo.findOne({
          where: {
            tenant_id: user.tenant_id,
            user_id: user.id,
            device_id: deviceId,
          },
        });

        // Only update check_out_time if heartbeat is from an approved company device!
        if (userDevice && userDevice.is_company_device && userDevice.status === UserDeviceStatus.APPROVED) {
          const shiftInfo = this.resolveShiftInfo(tenant, now);
          const record = await this.attendanceRepo.findOne({
            where: {
              tenant_id: user.tenant_id,
              user_id: user.id,
              shift_date: shiftInfo.shiftDate,
            },
          });

          if (record && record.is_company_device) {
            record.check_out_time = now;
            if (clientIp) record.ip_address = clientIp;
            await this.attendanceRepo.save(record);
            return { success: true, force_logout: false, check_out_time: now };
          }
        }
      }

      return { success: true, force_logout: false };
    } catch (err) {
      this.logger.error(`Error in attendance heartbeat:`, err);
      return { success: true, force_logout: false };
    }
  }

  /**
   * Re-evaluates an attendance record against tenant policy (handles overnight boundary,
   * configurable max lateness cap, and minimum session duration cleanly for both live and legacy data).
   */
  public evaluateRecordForPolicy(
    r: AttendanceRecord,
    tenant: Tenant,
    currentShiftDate: string,
    now: Date = new Date(),
  ) {
    const tz = r.timezone || tenant.shift_timezone || DEFAULT_TIMEZONE;
    const startStr = r.shift_start_time || tenant.shift_start_time || '22:00';
    const endStr = r.shift_end_time || tenant.shift_end_time || '07:00';
    const [startH, startM] = startStr.split(':').map(Number);
    const [endH, endM] = endStr.split(':').map(Number);
    const isOvernight = startH > endH || (startH === endH && startM > endM);

    const shiftStartDt = this.getZonedTimestamp(r.shift_date, startStr, tz);
    let endDateStr = r.shift_date;
    if (isOvernight) {
      const [sy, sm, sd] = r.shift_date.split('-').map(Number);
      const nextDay = new Date(Date.UTC(sy, sm - 1, sd + 1, 12, 0, 0));
      endDateStr = nextDay.toISOString().split('T')[0];
    }
    const shiftEndDt = this.getZonedTimestamp(endDateStr, endStr, tz);
    const autoLogoutMins = tenant.auto_logout_after_minutes ?? 60;
    const autoLogoutDt = new Date(shiftEndDt.getTime() + autoLogoutMins * 60 * 1000);

    const graceMins = tenant.grace_period_minutes ?? 15;
    const maxLateMins = tenant.max_late_minutes ?? 180;
    const minSessionMins = tenant.min_session_minutes ?? 30;

    const checkInMs = r.check_in_time ? new Date(r.check_in_time).getTime() : null;
    const checkOutMs = r.check_out_time ? new Date(r.check_out_time).getTime() : null;
    const sessionDurationMinutes =
      checkInMs !== null && checkOutMs !== null && checkOutMs >= checkInMs
        ? Math.round((checkOutMs - checkInMs) / 60000)
        : null;

    let effectiveStatus: AttendanceStatus = r.status;
    let effectiveDelay = r.delay_minutes || 0;

    if (!r.is_company_device) {
      effectiveStatus = AttendanceStatus.NON_COMPANY_DEVICE;
      effectiveDelay = 0;
    } else if (checkInMs !== null) {
      const diffMinutes = Math.floor((checkInMs - shiftStartDt.getTime()) / 60000);
      const isFinished =
        r.shift_date !== currentShiftDate ||
        now.getTime() > autoLogoutDt.getTime() ||
        (checkOutMs !== null && now.getTime() - checkOutMs > 15 * 60 * 1000);

      const outsideWindow = diffMinutes < -120 || diffMinutes > maxLateMins;
      const tooShort =
        Boolean(isFinished && sessionDurationMinutes !== null && sessionDurationMinutes < minSessionMins);

      if (outsideWindow || tooShort) {
        effectiveStatus = AttendanceStatus.OUT_OF_SHIFT;
        effectiveDelay = 0;
      } else if (diffMinutes <= graceMins) {
        effectiveStatus = AttendanceStatus.ON_TIME;
        effectiveDelay = 0;
      } else {
        effectiveStatus = AttendanceStatus.LATE;
        effectiveDelay = Math.max(0, diffMinutes);
      }
    }

    return {
      ...r,
      status: effectiveStatus,
      delay_minutes: effectiveDelay,
      session_duration_minutes: sessionDurationMinutes,
      day_name_ar: this.getArabicDayName(r.shift_date),
    };
  }

  private computeAttendanceKpis(records: Array<{ status: AttendanceStatus; delay_minutes: number; is_company_device: boolean }>) {
    let onTimeCount = 0;
    let lateCount = 0;
    let nonCompanyCount = 0;
    let outOfShiftCount = 0;
    let totalDelayMinutes = 0;
    let companyDeviceLogins = 0;

    for (const r of records) {
      if (r.status === AttendanceStatus.ON_TIME) onTimeCount++;
      else if (r.status === AttendanceStatus.LATE) {
        lateCount++;
        totalDelayMinutes += r.delay_minutes || 0;
      } else if (r.status === AttendanceStatus.NON_COMPANY_DEVICE) {
        nonCompanyCount++;
      } else if (r.status === AttendanceStatus.OUT_OF_SHIFT) {
        outOfShiftCount++;
      }
      if (r.is_company_device && r.status !== AttendanceStatus.OUT_OF_SHIFT) {
        companyDeviceLogins++;
      }
    }

    const countedForPunctuality = onTimeCount + lateCount + nonCompanyCount;
    const onTimePercentage =
      countedForPunctuality > 0 ? Math.round((onTimeCount / countedForPunctuality) * 100) : 100;

    return {
      totalRecords: records.length,
      onTimeCount,
      lateCount,
      nonCompanyCount,
      outOfShiftCount,
      totalDelayMinutes,
      companyDeviceLogins,
      onTimePercentage,
      countedForPunctuality,
    };
  }

  private async fetchAndEvaluateRange(
    tenant: Tenant,
    tenantId: string,
    startDate: string,
    endDate: string,
    query: QueryAttendanceDto,
    scopedUserIds: string[],
    now: Date,
  ) {
    const where: Where<AttendanceRecord> = {
      tenant_id: tenantId,
      shift_date: [MoreThanOrEqual(startDate), LessThanOrEqual(endDate)],
    };
    if (query.userId) where.user_id = query.userId;
    else if (scopedUserIds.length > 0) where.user_id = In(scopedUserIds);

    const rawRecords = await this.attendanceRepo.find({
      where,
      relations: { user: { supervisor: true } },
      order: { shift_date: 'DESC', check_in_time: 'ASC' },
    });
    const excludeAdminsAndTest = query.excludeAdminsAndTest !== 'false';

    let hiddenCount = 0;
    const included = rawRecords.filter((r) => {
      if (!excludeAdminsAndTest) return true;
      const roleStr = String(r.user?.role || '').toLowerCase();
      const isExcluded = roleStr === UserRole.ADMIN || Boolean(r.user?.is_test_account);
      if (isExcluded) hiddenCount++;
      return !isExcluded;
    });

    /** The date of the present shift differs between someone who works by day and someone who works by night. */
    const shiftDates = new Map<string, string>();
    const evaluated = included.map((r) => {
      const rules = companyRulesFor(tenant, r.user);
      if (!shiftDates.has(r.user_id)) shiftDates.set(r.user_id, this.resolveShiftInfo(rules, now).shiftDate);
      return this.evaluateRecordForPolicy(r, rules, shiftDates.get(r.user_id)!, now);
    });

    const filtered =
      query.status && query.status !== 'all'
        ? evaluated.filter((r) => r.status === query.status)
        : evaluated;

    return { filtered, hiddenCount };
  }

  /**
   * Get Attendance Report and KPIs
   */
  async getAttendanceReport(tenantId: string, query: QueryAttendanceDto, currentUser: User) {
    const tenant = await this.tenantRepo.findOne({ where: { id: tenantId } });
    if (!tenant) throw new Error('Tenant not found');

    const now = new Date();
    const currentShift = this.resolveShiftInfo(tenant, now);

    // Build user scope based on role (Permissions check)
    let scopedUserIds: string[] = [];
    const isSupervisor = currentUser.role === UserRole.SALES_SUPERVISOR || String(currentUser.role).toLowerCase() === 'sales_supervisor';
    const isAdmin = currentUser.role === UserRole.ADMIN || String(currentUser.role).toLowerCase() === 'admin';

    if (isSupervisor) {
      // Supervisor sees ONLY their team members
      const teamMembers = await this.userRepo.find({
        where: { tenant_id: tenantId, supervisor_id: currentUser.id },
        select: { id: true },
      });
      scopedUserIds = teamMembers.map((m) => m.id);
      if (scopedUserIds.length === 0) {
        scopedUserIds = ['non_existent_id'];
      }
    } else if (isAdmin) {
      if (query.supervisorId) {
        const teamMembers = await this.userRepo.find({
          where: { tenant_id: tenantId, supervisor_id: query.supervisorId },
          select: { id: true },
        });
        scopedUserIds = teamMembers.map((m) => m.id);
      }
    } else {
      // Regular employees cannot access the report
      throw new Error('Access denied: Attendance report is restricted to Admin and Supervisors only.');
    }

    // Date range filter (default: last 7 shifts)
    let startDate = query.startDate;
    let endDate = query.endDate;

    if (!startDate || !endDate) {
      endDate = currentShift.shiftDate;
      const endD = new Date(Date.parse(`${endDate}T12:00:00Z`));
      const startD = new Date(endD.getTime() - 6 * 24 * 3600 * 1000);
      startDate = startD.toISOString().split('T')[0];
    }

    const { filtered: records, hiddenCount } = await this.fetchAndEvaluateRange(
      tenant,
      tenantId,
      startDate,
      endDate,
      query,
      scopedUserIds,
      now,
    );

    const kpis = this.computeAttendanceKpis(records);

    // Previous equal-length shift window comparison
    let previousKpis: ReturnType<typeof this.computeAttendanceKpis> | null = null;
    const startMs = Date.parse(`${startDate}T12:00:00Z`);
    const endMs = Date.parse(`${endDate}T12:00:00Z`);
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
      const daysSpan = Math.round((endMs - startMs) / (24 * 3600 * 1000)) + 1;
      const prevEnd = new Date(startMs - 24 * 3600 * 1000).toISOString().split('T')[0];
      const prevStart = new Date(startMs - daysSpan * 24 * 3600 * 1000).toISOString().split('T')[0];
      const prevRes = await this.fetchAndEvaluateRange(
        tenant,
        tenantId,
        prevStart,
        prevEnd,
        query,
        scopedUserIds,
        now,
      );
      if (prevRes.filtered.length > 0) {
        previousKpis = this.computeAttendanceKpis(prevRes.filtered);
      }
    }

    // Shift settings snapshot for UI
    const shiftConfig = {
      work_days: tenant.work_days || DEFAULT_WORK_DAYS,
      shift_start_time: tenant.shift_start_time || '22:00',
      shift_end_time: tenant.shift_end_time || '07:00',
      grace_period_minutes: tenant.grace_period_minutes ?? 15,
      max_late_minutes: tenant.max_late_minutes ?? 180,
      min_session_minutes: tenant.min_session_minutes ?? 30,
      shift_timezone: tenant.shift_timezone || DEFAULT_TIMEZONE,
      auto_logout_after_minutes: tenant.auto_logout_after_minutes ?? 60,
      current_shift_date: currentShift.shiftDate,
      current_day_ar: currentShift.dayNameAr,
    };

    return {
      records,
      kpis,
      previousKpis,
      hiddenCount,
      shiftConfig,
    };
  }

  /**
   * Export Attendance Report to Excel (.xlsx)
   */
  async exportExcel(tenantId: string, query: QueryAttendanceDto, currentUser: User): Promise<Buffer> {
    const data = await this.getAttendanceReport(tenantId, query, currentUser);
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Hala CRM';
    workbook.created = new Date();

    const sheet = workbook.addWorksheet('تقرير الحضور والانضباط', {
      views: [{ rightToLeft: true }],
    });

    // Title & Header info
    sheet.mergeCells('A1:I1');
    const titleCell = sheet.getCell('A1');
    titleCell.value = `تقرير الحضور والانضباط والتأخير - وردية العمل (${data.shiftConfig.shift_start_time} إلى ${data.shiftConfig.shift_end_time})`;
    titleCell.font = { name: 'Arial', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
    titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
    titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
    sheet.getRow(1).height = 35;

    // Subheader KPI summary
    sheet.mergeCells('A2:I2');
    const subCell = sheet.getCell('A2');
    subCell.value = `إجمالي الحضور: ${data.kpis.totalRecords} | في الموعد: ${data.kpis.onTimeCount} | متأخرين: ${data.kpis.lateCount} | إجمالي التأخير: ${data.kpis.totalDelayMinutes} دقيقة | نسبة الانضباط: ${data.kpis.onTimePercentage}%`;
    subCell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FF334155' } };
    subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    subCell.alignment = { horizontal: 'center', vertical: 'middle' };
    sheet.getRow(2).height = 25;

    sheet.addRow([]);

    // Table Headers
    const headers = [
      'اسم الموظف',
      'الدور الوظيفي',
      'المشرف المباشر',
      'تاريخ الوردية',
      'اليوم',
      'الدوام',
      'وقت الحضور الفعلي',
      'وقت الانصراف (جهاز الشركة)',
      'جهاز الدخول',
      'حالة الانضباط',
      'دقائق التأخير',
      'ملاحظات',
    ];
    const headerRow = sheet.addRow(headers);
    headerRow.height = 26;
    headerRow.eachCell((cell) => {
      cell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0284C7' } };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };
    });

    // Populate rows
    for (const r of data.records) {
      const checkInFormatted = r.check_in_time
        ? new Date(r.check_in_time).toLocaleTimeString('ar-EG', {
            timeZone: data.shiftConfig.shift_timezone,
            hour: '2-digit',
            minute: '2-digit',
            hour12: true,
          })
        : '-';

      const checkOutFormatted = r.check_out_time
        ? new Date(r.check_out_time).toLocaleTimeString('ar-EG', {
            timeZone: data.shiftConfig.shift_timezone,
            hour: '2-digit',
            minute: '2-digit',
            hour12: true,
          })
        : '-';

      let statusAr = 'منضبط في الموعد';
      if (r.status === AttendanceStatus.LATE) statusAr = `متأخر (${r.delay_minutes} د)`;
      if (r.status === AttendanceStatus.ABSENT) statusAr = 'غائب';
      if (r.status === AttendanceStatus.NON_COMPANY_DEVICE) statusAr = 'جهاز غير معتمد';
      if (r.status === AttendanceStatus.OUT_OF_SHIFT) statusAr = 'خارج الوردية';

      const deviceLabel = r.is_company_device ? `[شركة] ${r.device_name}` : `[شخصي] ${r.device_name}`;

      const row = sheet.addRow([
        r.user?.name || 'غير معروف',
        r.user?.role || '-',
        r.user?.supervisor?.name || '-',
        r.shift_date,
        r.day_name_ar || '',
        `${r.shift_start_time} - ${r.shift_end_time}`,
        checkInFormatted,
        checkOutFormatted,
        deviceLabel,
        statusAr,
        r.delay_minutes || 0,
        r.notes || '',
      ]);

      row.height = 22;
      row.eachCell((cell, colNumber) => {
        cell.alignment = { horizontal: colNumber === 1 || colNumber === 9 ? 'right' : 'center', vertical: 'middle' };
        cell.border = {
          bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        };
      });
    }

    // Column widths
    sheet.columns = [
      { width: 22 },
      { width: 16 },
      { width: 20 },
      { width: 14 },
      { width: 12 },
      { width: 15 },
      { width: 18 },
      { width: 22 },
      { width: 25 },
      { width: 18 },
      { width: 14 },
      { width: 30 },
    ];

    const buffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(buffer);
  }
}
