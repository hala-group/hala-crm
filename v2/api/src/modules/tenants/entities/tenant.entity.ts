import { Prop } from '@nestjs/mongoose';
import { Entity, Index } from '../../../database/entity';

/** What a new company starts with; the administrator changes both in the settings. */
export const DEFAULT_COUNTRY = 'TR';
export const DEFAULT_TIMEZONE = 'Europe/Istanbul';

/** For a company that has not chosen its working days. */
export const DEFAULT_WORK_DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday'];
export const DEFAULT_ABSENCE_MINUTES = 30;

@Entity('tenants')
export class Tenant {
  id: string;

  @Prop({ type: String, maxlength: 255, required: true })
  name: string;

  @Index(undefined, { unique: true })
  @Prop({ type: String, maxlength: 100, required: true })
  slug: string;

  @Prop({ type: String, maxlength: 255, default: null })
  email: string;

  @Prop({ type: String, maxlength: 10, default: 'USD' })
  currency: string;

  @Prop({ type: String, maxlength: 50, default: DEFAULT_TIMEZONE })
  timezone: string;

  /** Two-letter code. Phone numbers entered without a country code are of this country. */
  @Prop({ type: String, maxlength: 2, default: DEFAULT_COUNTRY })
  country: string;

  @Prop({ type: [String], default: null })
  work_days: string[];

  @Prop({ type: String, maxlength: 10, default: '22:00' })
  shift_start_time: string;

  @Prop({ type: String, maxlength: 10, default: '07:00' })
  shift_end_time: string;

  @Prop({ type: Number, default: 15 })
  grace_period_minutes: number;

  @Prop({ type: Number, default: 180 })
  max_late_minutes: number;

  @Prop({ type: Number, default: 30 })
  min_session_minutes: number;

  /** Administrators are told about employees who are away this long during working hours; 0 means never. */
  @Prop({ type: Number, default: DEFAULT_ABSENCE_MINUTES })
  absence_alert_minutes: number;

  @Prop({ type: String, maxlength: 50, default: DEFAULT_TIMEZONE })
  shift_timezone: string;

  @Prop({ type: Boolean, default: true })
  require_company_device: boolean;

  @Prop({ type: Number, default: 60 })
  auto_logout_after_minutes: number;

  @Prop({ type: Boolean, default: false })
  enforce_shift_logout: boolean;

  @Prop({ type: Number, default: 30 })
  renewal_reminder_days: number;

  @Prop({ type: String, default: null })
  renewal_reminder_template: string;

  /** Printed on invoices; the Hala logo is used until one is uploaded. */
  @Prop({ type: String, maxlength: 500, default: null })
  logo_url: string | null;

  /** Printed on invoices; the name of the company when empty. Empty fields below are left out. */
  @Prop({ type: String, maxlength: 255, default: null })
  invoice_name: string | null;

  @Prop({ type: String, maxlength: 500, default: null })
  invoice_address: string | null;

  @Prop({ type: String, maxlength: 100, default: null })
  invoice_phone: string | null;

  @Prop({ type: String, maxlength: 255, default: null })
  invoice_email: string | null;

  @Prop({ type: String, maxlength: 255, default: null })
  invoice_website: string | null;

  @Prop({ type: String, maxlength: 100, default: null })
  invoice_tax_number: string | null;

  @Prop({ type: String, maxlength: 1000, default: null })
  invoice_footer: string | null;

  @Prop({ type: Boolean, default: true })
  is_active: boolean;

  @Prop({ type: Date })
  created_at: Date;

  @Prop({ type: Date })
  updated_at: Date;
}
