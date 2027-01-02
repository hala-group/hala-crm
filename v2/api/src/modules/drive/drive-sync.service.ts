import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { GoogleError } from '../../common/google/google-client';
import { SecretBox } from '../../common/utils/secret-box.util';
import { In, InjectRepository, LessThan, Repository, runAsSystem, runAsTenant } from '../../database';
import { DriveConnection, DriveItem } from './entities/drive.entities';
import { type DriveChange, FOLDER_TYPE, type GoogleFile, GoogleDriveClient } from './google-drive.client';

const EVERY_MS = 30_000;
const LEASE_MS = 5 * 60_000;
/** What is not read by then waits for the next round, well before the lease ends. */
const ROUND_MS = 60_000;
export const ROOT_NAME = 'ملفات Drive';

const is = (error: unknown, kind: GoogleError['kind']) => error instanceof GoogleError && error.kind === kind;

/** Keeps the index of the files at Google up to date. It only reads there; `DriveService` makes the changes. */
@Injectable()
export class DriveSyncService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DriveSyncService.name);
  private readonly workerId = randomUUID();
  private timer?: NodeJS.Timeout;

  constructor(
    @InjectRepository(DriveConnection) private readonly connections: Repository<DriveConnection>,
    @InjectRepository(DriveItem) private readonly items: Repository<DriveItem>,
    private readonly google: GoogleDriveClient,
    private readonly config: ConfigService,
  ) {}

  onModuleInit(): void {
    if (!this.google.isConfigured) return;
    this.timer = setInterval(() => void this.sync().catch(() => this.logger.warn('The Drive connections could not be read')), EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  async sync(): Promise<void> {
    const connections = await runAsSystem(() => this.connections.find());
    await Promise.allSettled(connections.map(({ id }) => this.syncOne(id)));
  }

  async syncOne(id: string): Promise<void> {
    const connection = await this.lease(id);
    if (!connection) return;
    await runAsTenant(connection.tenant_id, async () => {
      try {
        // Only an administrator can give the permission again.
        if (connection.problem !== 'access') await this.withAccess(connection, (access) => this.bringUpToDate(connection, access));
        await this.release(connection);
      } catch (error) {
        const kind = error instanceof GoogleError ? error.kind : 'connection';
        this.logger.warn(`Drive ${id} is not up to date: ${error instanceof GoogleError ? error.message : 'internal error'}`);
        await this.release(connection, { problem: kind === 'access' || kind === 'setup' ? kind : 'connection' });
      }
    });
  }

  /** Runs `work` with an access token, and once more with a new one when the first ended early. */
  async withAccess<R>(connection: DriveConnection, work: (access: string) => Promise<R>): Promise<R> {
    const refreshToken = this.tokenOf(connection);
    try {
      return await work(await this.google.accessToken(refreshToken));
    } catch (error) {
      if (!is(error, 'expired')) throw error;
      return work(await this.google.freshToken(refreshToken));
    }
  }

  /** Null while another round works on the connection. */
  async lease(id: string): Promise<DriveConnection | null> {
    const now = new Date();
    return runAsSystem(async () => {
      const { modifiedCount } = await this.connections.model.updateOne(
        { _id: id, $or: [{ lease_until: null }, { lease_until: { $lt: now } }] },
        { $set: { lease_owner: this.workerId, lease_until: new Date(now.getTime() + LEASE_MS) } },
      );
      return modifiedCount ? this.connections.findOne({ where: { id } }) : null;
    });
  }

  async release({ id, tenant_id }: DriveConnection, changes: Partial<DriveConnection> = {}): Promise<void> {
    await this.connections.update({ id, tenant_id, lease_owner: this.workerId }, { ...changes, lease_until: null });
  }

  tokenOf({ refresh_token }: DriveConnection): string {
    try {
      return new SecretBox(this.config.get<string>('WHATSAPP_ENCRYPTION_KEY')).decrypt(refresh_token);
    } catch {
      throw new GoogleError('access', 'the stored permission cannot be decrypted');
    }
  }

  /** Takes files over as Google sent them. */
  async store({ id: connection_id, tenant_id, listing }: DriveConnection, files: GoogleFile[]): Promise<void> {
    const found = await this.items.find({ where: { tenant_id, connection_id, drive_id: In(files.map(({ id }) => id)) } });
    const known = new Map(found.map((item) => [item.drive_id, item]));
    const entities = files.map((file) => {
      const values = { ...this.valuesOf(file), listing };
      const item = known.get(file.id);
      return item ? Object.assign(item, values) : this.items.create({ ...values, tenant_id, connection_id, drive_id: file.id });
    });
    await this.items.save(entities);
  }

  /** Forgets files, and what is in them. */
  async forget({ id: connection_id, tenant_id }: DriveConnection, driveIds: string[]): Promise<void> {
    const gone = new Set<string>();
    for (let level = driveIds; level.length; ) {
      level.forEach((id) => gone.add(id));
      const children = await this.items.find({ where: { tenant_id, connection_id, parent_id: In(level) }, select: { drive_id: true } });
      level = children.map(({ drive_id }) => drive_id).filter((id) => !gone.has(id));
    }
    if (gone.size) await this.items.delete({ tenant_id, connection_id, drive_id: In([...gone]) });
  }

  private valuesOf(file: GoogleFile): Partial<DriveItem> {
    return {
      parent_id: file.parents?.[0] ?? null,
      name: file.name ?? '',
      mime_type: file.mimeType ?? '',
      is_folder: file.mimeType === FOLDER_TYPE,
      size: file.size === undefined ? null : Number(file.size),
      modified_at: file.modifiedTime ? new Date(file.modifiedTime) : null,
      web_link: file.webViewLink ?? null,
      can_edit: file.capabilities?.canEdit ?? false,
      can_add: file.capabilities?.canAddChildren ?? false,
      can_trash: file.capabilities?.canTrash ?? false,
    };
  }

  private async bringUpToDate(connection: DriveConnection, access: string): Promise<void> {
    const deadline = Date.now() + ROUND_MS;
    try {
      if (!connection.is_listed && !(await this.listAll(connection, access, deadline))) return;
      if (!(await this.readChanges(connection, access, deadline))) return;
    } catch (error) {
      // Google no longer knows the place where the reading stopped.
      if (error instanceof GoogleError && /^(400|410)/.test(error.detail))
        await this.remember(connection, { is_listed: false, listing_token: null, change_token: null });
      throw error;
    }
    await this.remember(connection, { synced_at: new Date(), problem: null });
  }

  /** False when something is left for the next round. */
  private async listAll(connection: DriveConnection, access: string, deadline: number): Promise<boolean> {
    if (!connection.listing_token) {
      // First the place in the changes, so that nothing is missed that happens during the listing.
      const change_token = await this.google.changeToken(access);
      await this.remember(connection, { change_token, listing: connection.listing + 1 });
      // The Drive itself is not in its own list.
      const root = await this.google.file(access, 'root');
      await this.store(connection, [{ ...root, name: ROOT_NAME, parents: undefined }]);
      await this.remember(connection, { root_id: root.id });
    }
    do {
      if (Date.now() > deadline) return false;
      const { files, next } = await this.google.list(access, connection.listing_token);
      await this.store(connection, files);
      await this.remember(connection, { listing_token: next });
    } while (connection.listing_token);
    const { id: connection_id, tenant_id } = connection;
    await this.items.delete({ tenant_id, connection_id, listing: LessThan(connection.listing) });
    await this.remember(connection, { is_listed: true });
    return true;
  }

  private async readChanges(connection: DriveConnection, access: string, deadline: number): Promise<boolean> {
    for (;;) {
      if (Date.now() > deadline) return false;
      const { changes, next, isEnd } = await this.google.changes(access, connection.change_token!);
      await this.apply(connection, access, changes);
      await this.remember(connection, { change_token: next });
      if (isEnd) return true;
    }
  }

  private async apply(connection: DriveConnection, access: string, changes: DriveChange[]): Promise<void> {
    const { id: connection_id, tenant_id } = connection;
    const isGone = ({ removed, file }: DriveChange) => removed || !file || file.trashed;
    const known = new Set((await this.items.find({
      where: { tenant_id, connection_id, drive_id: In(changes.map(({ fileId }) => fileId)) }, select: { drive_id: true },
    })).map(({ drive_id }) => drive_id));
    const files = changes.filter((change) => !isGone(change) && change.fileId !== connection.root_id).map(({ file }) => file!);
    // First what stays: something may have left a folder that was then deleted.
    await this.store(connection, files);
    await this.forget(connection, changes.filter(isGone).map(({ fileId }) => fileId));
    // A folder that comes back from the trash, or is shared, brings contents that did not change themselves.
    const open = files.filter(({ id, mimeType }) => mimeType === FOLDER_TYPE && !known.has(id)).map(({ id }) => id);
    const seen = new Set(open);
    for (let folder = open.pop(); folder; folder = open.pop()) {
      let token: string | null = null;
      do {
        const page = await this.google.list(access, token, folder);
        await this.store(connection, page.files);
        for (const { id, mimeType } of page.files)
          if (mimeType === FOLDER_TYPE && !seen.has(id)) {
            seen.add(id);
            open.push(id);
          }
        token = page.next;
      } while (token);
    }
  }

  private async remember(connection: DriveConnection, changes: Partial<DriveConnection>): Promise<void> {
    Object.assign(connection, changes);
    await this.connections.update({ id: connection.id, tenant_id: connection.tenant_id }, changes);
  }
}
