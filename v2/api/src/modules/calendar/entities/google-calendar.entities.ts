import { Prop } from '@nestjs/mongoose';
import { BelongsTo, Entity, Hidden, Index, RefId } from '../../../database/entity';
import { TenantBaseEntity } from '../../../common/entities/tenant-base.entity';

/** Why the calendar is not up to date: the permission is gone, the Google project is not set up right, or no answer. */
export type CalendarProblem = 'access' | 'setup' | 'connection';

/** The Google account that an employee gets the follow-ups in. */
@Entity('google_calendar_connections')
@Index(['tenant_id', 'user_id'], { unique: true })
export class GoogleCalendarConnection extends TenantBaseEntity {
  /** Not a relation: the connection outlives a deleted employee until the calendar is removed from Google. */
  @RefId()
  user_id: string;

  @Prop({ type: String, required: true })
  google_email: string;

  /** Encrypted. Never leaves the server. */
  @Prop({ type: String, required: true })
  @Hidden()
  refresh_token: string;

  /** The calendar that the CRM made in this account. */
  @Prop({ type: String, default: null })
  calendar_id: string | null;

  /** The second calendar, in which the tasks can also be changed at Google. */
  @Prop({ type: String, default: null })
  tasks_calendar_id: string | null;

  /** Up to where the changes in it have been read. */
  @Prop({ type: String, default: null })
  tasks_sync_token: string | null;

  /** Address of the interface, for the links in the events. */
  @Prop({ type: String, required: true })
  app_origin: string;

  @Prop({ type: String, default: null })
  problem: CalendarProblem | null;

  @Prop({ type: Date, default: null })
  synced_at: Date | null;

  @Prop({ type: String, default: null })
  lease_owner: string | null;

  @Prop({ type: Date, default: null })
  lease_until: Date | null;
}

/** An event that shows the follow-up of a lead. */
@Entity('google_calendar_events')
@Index(['connection_id', 'lead_id'], { unique: true })
export class GoogleCalendarEvent extends TenantBaseEntity {
  @RefId()
  connection_id: string;

  @BelongsTo(() => GoogleCalendarConnection, 'connection_id', { onDelete: 'CASCADE' })
  connection: GoogleCalendarConnection;

  /** Not a relation: when the lead is deleted, this still tells which event has to go. */
  @RefId()
  lead_id: string;

  /** Chosen here before the event is made, so that a repeated attempt does not make a second one. */
  @Prop({ type: String, required: true })
  event_id: string;

  /** Hash of what Google was last given; empty while the event is not made yet. */
  @Prop({ type: String, default: '' })
  content_hash: string;
}

/** An event that stands for a task. */
@Entity('google_task_events')
@Index(['connection_id', 'task_id'], { unique: true })
@Index(['connection_id', 'event_id'], { unique: true })
export class GoogleTaskEvent extends TenantBaseEntity {
  @RefId()
  connection_id: string;

  @BelongsTo(() => GoogleCalendarConnection, 'connection_id', { onDelete: 'CASCADE' })
  connection: GoogleCalendarConnection;

  /** Not a relation: when the task is deleted, this still tells which event has to go. */
  @RefId()
  task_id: string;

  /** Of an event made here, chosen before it is made, so that a repeated attempt does not make a second one. */
  @Prop({ type: String, required: true })
  event_id: string;

  /** Hashes of the task and of the event when they were last equal. Two, because Google may store a text differently. */
  @Prop({ type: String, default: '' })
  task_hash: string;

  /** Empty while the event is not known to be there. */
  @Prop({ type: String, default: '' })
  event_hash: string;

  /** How long the event is, which a task does not know. */
  @Prop({ type: Number, default: null })
  length_ms: number | null;

  @Prop({ type: Boolean, default: false })
  is_all_day: boolean;
}
