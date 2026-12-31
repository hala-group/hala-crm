import { Prop } from '@nestjs/mongoose';
import { BelongsTo, Entity, Index, RefId } from '../../../database/entity';
import { TenantBaseEntity } from '../../../common/entities/tenant-base.entity';
import { Lead } from './lead.entity';
import { User } from '../../users/entities/user.entity';

export enum ContactOutcome {
  INTERESTED = 'interested',
  NEGOTIATING = 'negotiating',
  CALL_LATER = 'call_later',
  NO_ANSWER = 'no_answer',
  NOT_INTERESTED = 'not_interested',
  WRONG_NUMBER = 'wrong_number',
}

export enum LeadNoteType {
  CALL = 'call',
  WHATSAPP = 'whatsapp',
  MEETING = 'meeting',
  EMAIL = 'email',
  STATUS_CHANGE = 'status_change',
  GENERAL = 'general',
}

@Entity('lead_notes')
@Index(['tenant_id', 'lead_id'])
export class LeadNote extends TenantBaseEntity {
  @RefId()
  lead_id: string;

  @BelongsTo(() => Lead, 'lead_id', { onDelete: 'CASCADE' })
  lead: Lead;

  @RefId({ nullable: true })
  author_id: string | null;

  @BelongsTo(() => User, 'author_id', { onDelete: 'SET NULL', eager: true })
  author: User | null;

  @Prop({ type: String, enum: LeadNoteType, default: LeadNoteType.GENERAL })
  type: LeadNoteType;

  @Prop({ type: String, required: true })
  content: string;

  /** What came out of a contact. Empty on plain notes. */
  @Prop({ type: String, enum: [...Object.values(ContactOutcome), null], default: null })
  outcome: ContactOutcome | null;

  /** The services this contact was about, by the names they had then. */
  @Prop({ type: [String], default: [] })
  service_names: string[];
}
