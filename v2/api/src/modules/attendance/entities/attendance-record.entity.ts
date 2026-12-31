import { Prop } from '@nestjs/mongoose';
import { BelongsTo, Entity, Index, RefId } from '../../../database/entity';
import { DEFAULT_TIMEZONE } from '../../tenants/entities/tenant.entity';
import { TenantBaseEntity } from '../../../common/entities/tenant-base.entity';
import { User } from '../../users/entities/user.entity';

export enum AttendanceStatus {
  ON_TIME = 'on_time',
  LATE = 'late',
  ABSENT = 'absent',
  NON_COMPANY_DEVICE = 'non_company_device',
  OUT_OF_SHIFT = 'out_of_shift',
}

@Entity('attendance_records')
@Index(['tenant_id', 'shift_date'])
@Index(['tenant_id', 'user_id', 'shift_date'], { unique: true })
@Index(['tenant_id', 'status'])
export class AttendanceRecord extends TenantBaseEntity {
  @RefId()
  user_id: string;

  @BelongsTo(() => User, 'user_id', { onDelete: 'CASCADE' })
  user: User;

  @Prop({ type: String, maxlength: 20, required: true })
  shift_date: string; // YYYY-MM-DD

  @Prop({ type: Date, default: null })
  check_in_time: Date;

  @Prop({ type: Date, default: null })
  check_out_time: Date;

  @Prop({ type: String, maxlength: 100, default: null })
  device_id: string;

  @Prop({ type: String, maxlength: 255, default: null })
  device_name: string;

  @Prop({ type: Boolean, default: false })
  is_company_device: boolean;

  @Prop({ type: String, enum: AttendanceStatus, default: AttendanceStatus.ON_TIME })
  status: AttendanceStatus;

  @Prop({ type: Number, default: 0 })
  delay_minutes: number;

  @Prop({ type: String, maxlength: 10, default: '22:00' })
  shift_start_time: string;

  @Prop({ type: String, maxlength: 10, default: '07:00' })
  shift_end_time: string;

  @Prop({ type: String, maxlength: 50, default: DEFAULT_TIMEZONE })
  timezone: string;

  @Prop({ type: String, maxlength: 100, default: null })
  ip_address: string;

  @Prop({ type: String, default: null })
  notes: string;
}
