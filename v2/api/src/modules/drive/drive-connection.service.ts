import { BadRequestException, ConflictException, ForbiddenException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { setTimeout as wait } from 'node:timers/promises';
import { GoogleError, type GoogleProblem } from '../../common/google/google-client';
import { SecretBox } from '../../common/utils/secret-box.util';
import { corsOrigins } from '../../config/cors';
import { InjectRepository, Repository } from '../../database';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditLogAction } from '../audit-log/entities/audit-log.entity';
import type { SessionUser } from '../session/session.service';
import { CONTACTS_SCOPE } from '../google-contacts/google-contacts.client';
import { DriveSyncService } from './drive-sync.service';
import { isAdmin } from './drive-tree';
import { DriveConnection } from './entities/drive.entities';
import { GoogleDriveClient } from './google-drive.client';

/** The page of the interface that Google sends the administrator back to. It must be allowed in the Google project. */
const RETURN_PATH = '/files/google';
const CONSENT_MS = 15 * 60_000;

interface ConsentState {
  user_id: string;
  origin: string;
  expires: number;
}

export interface DriveStatus {
  /** Whether the server is set up for Google Drive at all. */
  is_available: boolean;
  /** Employees only learn whether there is a connection. */
  connection: {
    google_email?: string; problem: GoogleProblem | null; is_listed: boolean; synced_at: Date | null;
    /** For administrators. Null while customers are not put into the contacts. */
    contacts?: { problem: GoogleProblem | null; synced_at: Date | null } | null;
  } | null;
}

/** Connects the Google account of the company and disconnects it. */
@Injectable()
export class DriveConnectionService {
  constructor(
    @InjectRepository(DriveConnection) private readonly connections: Repository<DriveConnection>,
    private readonly google: GoogleDriveClient,
    private readonly syncService: DriveSyncService,
    private readonly auditLog: AuditLogService,
    private readonly config: ConfigService,
  ) {}

  async status(tenant_id: string, user: SessionUser): Promise<DriveStatus> {
    const found = await this.connections.findOne({ where: { tenant_id } });
    return {
      is_available: this.google.isConfigured,
      connection: found && {
        ...(isAdmin(user) ? {
          google_email: found.google_email,
          contacts: found.has_contacts ? { problem: found.contacts_problem, synced_at: found.contacts_synced_at } : null,
        } : {}),
        problem: found.problem, is_listed: found.is_listed, synced_at: found.synced_at,
      },
    };
  }

  /** The address of Google's page, on which the administrator allows the access. */
  start(user: SessionUser, origin: string, contacts = false): { url: string } {
    this.assertAvailable();
    if (!corsOrigins().includes(origin)) throw new BadRequestException('عنوان النظام غير مسموح به على الخادم');
    const state: ConsentState = { user_id: user.id, origin, expires: Date.now() + CONSENT_MS };
    return { url: this.google.consentUrl(origin + RETURN_PATH, this.box().encrypt(JSON.stringify(state)), contacts ? [CONTACTS_SCOPE] : []) };
  }

  async finish(tenant_id: string, user: SessionUser, code: string, state: string): Promise<DriveStatus> {
    this.assertAvailable();
    const { user_id, origin, expires } = this.read(state);
    // Otherwise someone could have the company's files put into an account of their own.
    if (user_id !== user.id) throw new ForbiddenException('بدأ مستخدم آخر هذا الربط. ابدأ الربط من حسابك.');
    if (expires < Date.now()) throw new BadRequestException('انتهت مهلة الربط. ابدأ من جديد.');

    const { refreshToken, email, isAllowed, scopes } = await this.google.exchange(code, origin + RETURN_PATH).catch((error) => {
      throw this.explained(error);
    });
    if (!isAllowed) throw new BadRequestException('لم تمنح النظام إذن Drive. أعد الربط وضع علامة على إذن Google Drive في صفحة جوجل.');
    if (!refreshToken || !email) throw new ServiceUnavailableException('لم يرسل جوجل بيانات الربط كاملة. حاول مرة أخرى.');

    const has_contacts = scopes.includes(CONTACTS_SCOPE);
    const changes = { refresh_token: this.box().encrypt(refreshToken), problem: null, has_contacts, contacts_problem: null };
    const current = await this.connections.findOne({ where: { tenant_id } });
    if (current && current.google_email.toLowerCase() !== email.toLowerCase())
      throw new ConflictException(`النظام مربوط بـ ${current.google_email}. افصله أولاً ثم اربط الحساب الآخر.`);
    const id = current?.id ?? (await this.connections.save(this.connections.create({ ...changes, tenant_id, google_email: email }))).id;
    if (current) await this.connections.update({ id, tenant_id }, changes);

    this.record(tenant_id, user.id, id, email, AuditLogAction.CREATE, current ? 'تجديد ربط Google Drive' : 'ربط Google Drive');
    if (has_contacts !== Boolean(current?.has_contacts))
      this.record(tenant_id, user.id, id, email, AuditLogAction.UPDATE, `${has_contacts ? 'تشغيل' : 'إيقاف'} إضافة العملاء إلى جهات اتصال Google`);
    void this.syncService.syncOne(id).catch(() => undefined);
    return this.status(tenant_id, user);
  }

  async stopContacts(tenant_id: string, user: SessionUser): Promise<DriveStatus> {
    const found = await this.connections.findOne({ where: { tenant_id, has_contacts: true } });
    if (found) {
      await this.connections.update({ id: found.id, tenant_id }, { has_contacts: false, contacts_problem: null });
      this.record(tenant_id, user.id, found.id, found.google_email, AuditLogAction.UPDATE, 'إيقاف إضافة العملاء إلى جهات اتصال Google');
    }
    return this.status(tenant_id, user);
  }

  /** The files stay at Google. `is_revoked` is false when Google did not confirm that the permission ended. */
  async disconnect(tenant_id: string, user: SessionUser): Promise<{ is_revoked: boolean }> {
    const found = await this.connections.findOne({ where: { tenant_id } });
    if (!found) return { is_revoked: true };
    const connection = await this.leased(found.id);
    if (!(await this.holdContacts(found.id))) {
      await this.syncService.release(connection);
      throw new ConflictException('يجري تحديث جهات الاتصال الآن. حاول بعد دقيقة.');
    }
    const is_revoked = await Promise.resolve()
      .then(() => this.google.revoke(this.syncService.tokenOf(connection)))
      .then(() => true, () => false);
    await this.connections.delete({ id: connection.id, tenant_id });
    this.record(tenant_id, user.id, connection.id, connection.google_email, AuditLogAction.DELETE, 'فصل Google Drive');
    return { is_revoked };
  }

  /** Waits for a round that is under way, which would otherwise go on writing. */
  private async leased(id: string): Promise<DriveConnection> {
    for (let attempt = 0; attempt < 20; attempt++) {
      const connection = await this.syncService.lease(id);
      if (connection) return connection;
      await wait(500);
    }
    throw new ConflictException('يجري تحديث الملفات الآن. حاول بعد دقيقة.');
  }

  /** Likewise for a round of the contacts, which has a lease of its own. */
  private async holdContacts(id: string): Promise<boolean> {
    for (let attempt = 0; attempt < 20; attempt++) {
      const now = new Date();
      const { modifiedCount } = await this.connections.model.updateOne(
        { _id: id, $or: [{ contacts_lease_until: null }, { contacts_lease_until: { $lt: now } }] },
        { $set: { contacts_lease_owner: 'disconnect', contacts_lease_until: new Date(now.getTime() + 60_000) } },
      );
      if (modifiedCount) return true;
      await wait(500);
    }
    return false;
  }

  private assertAvailable(): void {
    if (!this.google.isConfigured) throw new ServiceUnavailableException('ربط Google Drive غير مُعد على الخادم');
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
      user_id, module: 'files', action, entity_type: 'drive_connection', entity_id, entity_name: email, description: `${what} (${email})`,
    });
  }
}
