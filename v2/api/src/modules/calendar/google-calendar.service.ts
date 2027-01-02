import { BadRequestException, ConflictException, ForbiddenException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { setTimeout as wait } from 'node:timers/promises';
import { GoogleError } from '../../common/google/google-client';
import { SecretBox } from '../../common/utils/secret-box.util';
import { corsOrigins } from '../../config/cors';
import { InjectRepository, Repository } from '../../database';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditLogAction } from '../audit-log/entities/audit-log.entity';
import type { SessionUser } from '../session/session.service';
import { CalendarSyncService } from './calendar-sync.service';
import { type CalendarProblem, GoogleCalendarConnection } from './entities/google-calendar.entities';
import { GoogleCalendarClient } from './google-calendar.client';

/** The page of the interface that Google sends the user back to. It must be allowed in the Google project. */
const RETURN_PATH = '/calendar/google';
const CONSENT_MS = 15 * 60_000;

interface ConsentState {
  user_id: string;
  origin: string;
  expires: number;
}

export interface CalendarStatus {
  /** Whether the server is set up for Google at all. */
  is_available: boolean;
  connection: { google_email: string; problem: CalendarProblem | null; synced_at: Date | null } | null;
}

/** Connects an employee's own Google account and disconnects it. */
@Injectable()
export class GoogleCalendarService {
  constructor(
    @InjectRepository(GoogleCalendarConnection) private readonly connections: Repository<GoogleCalendarConnection>,
    private readonly google: GoogleCalendarClient,
    private readonly syncService: CalendarSyncService,
    private readonly auditLog: AuditLogService,
    private readonly config: ConfigService,
  ) {}

  async status(tenant_id: string, user_id: string): Promise<CalendarStatus> {
    const found = await this.connections.findOne({ where: { tenant_id, user_id } });
    return {
      is_available: this.google.isConfigured,
      connection: found && { google_email: found.google_email, problem: found.problem, synced_at: found.synced_at },
    };
  }

  /** The address of Google's page, on which the user allows the access. */
  start(user: SessionUser, origin: string): { url: string } {
    this.assertAvailable();
    if (!corsOrigins().includes(origin)) throw new BadRequestException('عنوان النظام غير مسموح به على الخادم');
    const state: ConsentState = { user_id: user.id, origin, expires: Date.now() + CONSENT_MS };
    return { url: this.google.consentUrl(origin + RETURN_PATH, this.box().encrypt(JSON.stringify(state))) };
  }

  async finish(tenant_id: string, user: SessionUser, code: string, state: string): Promise<CalendarStatus> {
    this.assertAvailable();
    const { user_id, origin, expires } = this.read(state);
    // Otherwise someone could have the follow-ups of another employee put into an account of their own.
    if (user_id !== user.id) throw new ForbiddenException('بدأ مستخدم آخر هذا الربط. ابدأ الربط من حسابك.');
    if (expires < Date.now()) throw new BadRequestException('انتهت مهلة الربط. ابدأ من جديد.');

    const { refreshToken, email, isAllowed } = await this.google.exchange(code, origin + RETURN_PATH).catch((error) => {
      throw this.explained(error);
    });
    if (!isAllowed) throw new BadRequestException('لم تمنح النظام إذن التقويم. أعد الربط وضع علامة على إذن التقويم في صفحة جوجل.');
    if (!refreshToken || !email) throw new ServiceUnavailableException('لم يرسل جوجل بيانات الربط كاملة. حاول مرة أخرى.');

    const changes = { app_origin: origin, refresh_token: this.box().encrypt(refreshToken), problem: null };
    const current = await this.connections.findOne({ where: { tenant_id, user_id } });
    if (current && current.google_email.toLowerCase() !== email.toLowerCase())
      throw new ConflictException(`حسابك مربوط بـ ${current.google_email}. افصله أولاً ثم اربط الحساب الآخر.`);
    const id = current?.id
      ?? (await this.connections.save(this.connections.create({ ...changes, tenant_id, user_id, google_email: email }))).id;
    if (current) await this.connections.update({ id, tenant_id }, changes);

    this.record(tenant_id, user_id, id, email, AuditLogAction.CREATE, current ? 'تجديد ربط تقويم جوجل' : 'ربط تقويم جوجل');
    void this.syncService.syncOne(id).catch(() => undefined);
    return this.status(tenant_id, user_id);
  }

  /** `calendar_removed` is false when Google no longer let the CRM in and the user has to delete the calendar. */
  async disconnect(tenant_id: string, user_id: string): Promise<{ calendar_removed: boolean }> {
    const found = await this.connections.findOne({ where: { tenant_id, user_id } });
    if (!found) return { calendar_removed: true };
    const connection = await this.leased(found.id);
    let calendar_removed: boolean;
    try {
      calendar_removed = await this.syncService.cutOff(connection);
    } catch (error) {
      await this.syncService.release(connection);
      throw this.explained(error);
    }
    await this.connections.delete({ id: connection.id, tenant_id });
    this.record(tenant_id, user_id, connection.id, connection.google_email, AuditLogAction.DELETE, 'فصل تقويم جوجل');
    return { calendar_removed };
  }

  /** Waits for a round that is under way, which would otherwise go on writing. */
  private async leased(id: string): Promise<GoogleCalendarConnection> {
    for (let attempt = 0; attempt < 20; attempt++) {
      const connection = await this.syncService.lease(id);
      if (connection) return connection;
      await wait(500);
    }
    throw new ConflictException('يجري تحديث التقويم الآن. حاول بعد دقيقة.');
  }

  private assertAvailable(): void {
    if (!this.google.isConfigured) throw new ServiceUnavailableException('ربط تقويم جوجل غير مُعد على الخادم');
  }

  private box(): SecretBox {
    try {
      return new SecretBox(this.config.get<string>('WHATSAPP_ENCRYPTION_KEY'));
    } catch {
      throw new ServiceUnavailableException('مفتاح التشفير WHATSAPP_ENCRYPTION_KEY غير مضبوط على خادم الـ API');
    }
  }

  private read(state: string): ConsentState {
    const box = this.box();
    try {
      return JSON.parse(box.decrypt(state)) as ConsentState;
    } catch {
      throw new BadRequestException('رابط العودة من جوجل غير صالح. ابدأ الربط من جديد.');
    }
  }

  private explained(error: unknown): Error {
    if (!(error instanceof GoogleError)) return error as Error;
    if (error.kind === 'access') return new BadRequestException('انتهت صلاحية رد جوجل. ابدأ الربط من جديد.');
    if (error.kind === 'setup') return new ConflictException('رفض جوجل إعدادات النظام. راجع بيانات مشروع جوجل مع مدير النظام.');
    return new ServiceUnavailableException('لم يرد جوجل. حاول مرة أخرى بعد قليل.');
  }

  private record(tenant_id: string, user_id: string, entity_id: string, email: string, action: AuditLogAction, what: string): void {
    void this.auditLog.log(tenant_id, {
      user_id, module: 'calendar', action, entity_type: 'google_calendar', entity_id, entity_name: email, description: `${what} (${email})`,
    });
  }
}
