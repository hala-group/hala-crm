import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { InjectRepository, Repository, runAsSystem } from '../database';
import { WhatsappLease } from '../modules/whatsapp/entities/whatsapp-engine.entities';
import type { ProviderAccount } from './providers/whatsapp-provider';

export interface Lease {
  accountId: string;
  fencingToken: number;
}

/** Another engine has taken the number, so this one must not touch it any more. */
export class LeaseLostError extends Error {}

/** After this long without a sign of life, another engine may take the number. */
const LEASE_MS = 30_000;
const CHECK_MS = 1_000;

/** Makes sure that one engine at a time holds a number, because two would break its session. */
@Injectable()
export class LeaseService {
  readonly workerId = randomUUID();
  private readonly checked = new Map<string, number>();

  constructor(
    @InjectRepository(WhatsappLease)
    private readonly leases: Repository<WhatsappLease>,
  ) {}

  async acquire({ id, tenantId }: ProviderAccount): Promise<Lease | null> {
    this.checked.delete(id);
    const now = Date.now();
    try {
      const lease = await runAsSystem(async () =>
        await this.leases.model.findOneAndUpdate(
          { tenant_id: tenantId, whatsapp_account_id: id, expires_at: { $lt: new Date(now) } },
          { $set: { worker_id: this.workerId, expires_at: new Date(now + LEASE_MS) }, $inc: { fencing_token: 1 } },
          { upsert: true, returnDocument: 'after' },
        ).lean<WhatsappLease>());
      return { accountId: id, fencingToken: lease!.fencing_token };
    } catch (error: any) {
      // A lease that has not expired is not matched, and cannot be added a second time.
      if (error?.code === 11000) return null;
      throw error;
    }
  }

  /** False when another engine has taken the number. */
  async renew(lease: Lease): Promise<boolean> {
    return this.change(lease, new Date(Date.now() + LEASE_MS));
  }

  async release(lease: Lease): Promise<void> {
    this.checked.delete(lease.accountId);
    await this.change(lease, new Date(0));
  }

  /** Throws unless this engine still holds the number. The answer is reused for a second. */
  async assertOwned(lease: Lease): Promise<void> {
    if ((this.checked.get(lease.accountId) ?? 0) > Date.now()) return;
    const now = new Date();
    const held = await runAsSystem(async () =>
      await this.leases.model.countDocuments({ ...this.own(lease), expires_at: { $gte: now } }));
    if (!held) throw new LeaseLostError('This engine no longer holds the number');
    this.checked.set(lease.accountId, now.getTime() + CHECK_MS);
  }

  private async change(lease: Lease, expires_at: Date): Promise<boolean> {
    const result = await runAsSystem(async () =>
      await this.leases.model.updateOne(this.own(lease), { $set: { expires_at } }));
    return result.matchedCount === 1;
  }

  private own({ accountId, fencingToken }: Lease) {
    return { whatsapp_account_id: accountId, worker_id: this.workerId, fencing_token: fencingToken };
  }
}
