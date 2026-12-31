import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { InjectRepository, Repository, runAsSystem } from '../database';
import { WhatsappEngineHeartbeat } from '../modules/whatsapp/entities/whatsapp-engine.entities';
import { EmailRepliesService } from './email/email-replies.service';
import { EmailSyncService } from './email/email-sync.service';
import { EngineEvents } from './events.service';
import { LabelsService } from './labels.service';
import { LeaseService } from './lease.service';
import { OutboundService } from './outbound.service';
import { SessionManager } from './session-manager.service';

/** Keeps the engine going: each job runs again and again, and one that fails does not stop the others. */
@Injectable()
export class EngineService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(EngineService.name);
  private readonly timers: NodeJS.Timeout[] = [];

  constructor(
    @InjectRepository(WhatsappEngineHeartbeat)
    private readonly heartbeats: Repository<WhatsappEngineHeartbeat>,
    private readonly leases: LeaseService,
    private readonly sessions: SessionManager,
    private readonly outbound: OutboundService,
    private readonly labels: LabelsService,
    private readonly emails: EmailSyncService,
    private readonly emailReplies: EmailRepliesService,
    private readonly events: EngineEvents,
  ) {}

  onApplicationBootstrap(): void {
    this.every(10_000, () => this.beat());
    this.every(10_000, () => this.sessions.renewLeases());
    this.every(2_000, () => this.sessions.tick());
    this.every(1_000, () => this.sessions.work());
    this.every(5_000, () => this.sessions.readLabels());
    this.every(1_000, () => this.labels.publishChanges());
    this.every(60_000, () => this.emails.sync());
    this.every(5_000, () => this.emailReplies.sendPending());
    this.every(60_000, () => this.outbound.failStale());
    this.every(5 * 60_000, () => this.events.clean());
    this.logger.log('The WhatsApp engine is running');
  }

  /** Gives the numbers back at once, so that the next engine does not wait for the leases to end. */
  async onApplicationShutdown(): Promise<void> {
    this.timers.forEach(clearInterval);
    await this.sessions.stop();
    await runAsSystem(async () => await this.heartbeats.model.deleteOne({ worker_id: this.leases.workerId }));
  }

  private async beat(): Promise<void> {
    const worker_id = this.leases.workerId;
    await runAsSystem(async () => {
      await this.heartbeats.model.updateOne({ worker_id }, { $set: { seen_at: new Date() } }, { upsert: true });
      await this.heartbeats.model.deleteMany({ seen_at: { $lt: new Date(Date.now() - 24 * 60 * 60_000) } });
    });
  }

  private every(ms: number, job: () => Promise<void>): void {
    const run = () => void job().catch((error) => this.logger.error(error?.message));
    run();
    this.timers.push(setInterval(run, ms));
  }
}
