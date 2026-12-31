import { Injectable } from '@nestjs/common';
import { InjectRepository, Repository, runAsSystem, runAsTenant } from '../database';
import { WhatsappEvent, WhatsappEventType } from '../modules/whatsapp/entities/whatsapp-engine.entities';

/** The API reads events within a second. Older ones are of no use to anyone. */
const KEEP_MS = 10 * 60_000;

/** Tells the API what the engine has changed, so that open pages show it at once. */
@Injectable()
export class EngineEvents {
  constructor(
    @InjectRepository(WhatsappEvent)
    private readonly events: Repository<WhatsappEvent>,
  ) {}

  async publish(tenant_id: string, type: WhatsappEventType, record_id: string): Promise<void> {
    await runAsTenant(tenant_id, () => this.events.save(this.events.create({ tenant_id, type, record_id })));
  }

  async clean(): Promise<void> {
    const created_at = { $lt: new Date(Date.now() - KEEP_MS) };
    await runAsSystem(async () => await this.events.model.deleteMany({ created_at }));
  }
}
