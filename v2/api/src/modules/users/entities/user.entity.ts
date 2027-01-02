import { Prop } from '@nestjs/mongoose';
import { SchemaTypes } from 'mongoose';
import { BelongsTo, Entity, Hidden, Index, RefId } from '../../../database/entity';
import { Tenant } from '../../tenants/entities/tenant.entity';

/** The interface reports every minute while the CRM is open; one missed report is not an absence. */
const ONLINE_FOR_MS = 3 * 60_000;

export enum UserRole {
  ADMIN = 'admin',
  SALES_SUPERVISOR = 'sales_supervisor',
  SALES_REP = 'sales_rep',
  TECH_SUPPORT = 'tech_support',
}

/** Times are HH:mm in the timezone of the company's shifts; an end before the start is on the next day. */
export interface WorkingHours {
  work_days: string[];
  start_time: string;
  end_time: string;
}

@Entity('users')
@Index(['tenant_id'])
@Index(['tenant_id', 'supervisor_id'])
@Index(['tenant_id', 'email'], { unique: true })
export class User {
  id: string;

  @RefId()
  tenant_id: string;

  @BelongsTo(() => Tenant, 'tenant_id')
  tenant: Tenant;

  @RefId({ nullable: true })
  supervisor_id: string | null;

  @BelongsTo(() => User, 'supervisor_id', { onDelete: 'SET NULL' })
  supervisor: User | null;

  @Prop({ type: String, maxlength: 255, required: true })
  name: string;

  @Prop({ type: String, maxlength: 255, required: true })
  email: string;

  @Prop({ type: String, maxlength: 255, required: true })
  @Hidden()
  password_hash: string;

  @Prop({ type: String, maxlength: 50, default: null })
  phone: string;

  @Prop({ type: String, enum: UserRole, required: true })
  role: UserRole;

  @Prop({ type: Boolean, default: true })
  is_active: boolean;

  @Prop({ type: Boolean, default: false })
  is_test_account: boolean;

  /** Null while those of the company apply. */
  @Prop({ type: SchemaTypes.Mixed, default: null })
  working_hours: WorkingHours | null;

  /** When the CRM was last open on a device of this user. */
  @Prop({ type: Date, default: null })
  last_seen_at: Date | null;

  /** When this user last did something in the CRM; it can be open without being used. */
  @Prop({ type: Date, default: null })
  last_active_at: Date | null;

  /** When the administrators were last told that this user is absent. */
  @Prop({ type: Date, default: null })
  @Hidden()
  absence_alerted_at: Date | null;

  @Prop({ type: String, maxlength: 500, default: null })
  @Hidden()
  refresh_token: string;

  @Prop({ type: Date })
  created_at: Date;

  @Prop({ type: Date })
  updated_at: Date;

  /** Responses never contain what is needed to sign in as this user. */
  toJSON(): Partial<User> & { is_online: boolean } {
    const { password_hash, refresh_token, absence_alerted_at, ...shown } = this;
    return { ...shown, is_online: isOnline(this) };
  }
}

export function isOnline({ last_seen_at }: Pick<User, 'last_seen_at'>, now = Date.now()): boolean {
  return Boolean(last_seen_at) && now - new Date(last_seen_at!).getTime() < ONLINE_FOR_MS;
}
