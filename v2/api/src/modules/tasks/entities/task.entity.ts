import { Prop } from '@nestjs/mongoose';
import { BelongsTo, Entity, Index, RefId } from '../../../database/entity';
import { TenantBaseEntity } from '../../../common/entities/tenant-base.entity';
import { User } from '../../users/entities/user.entity';

export const TITLE_MAX = 300;
export const NOTES_MAX = 5000;

/** The colors that Google Calendar has for events, in the order of its IDs from 1 on. */
export const TASK_COLORS = [
  'lavender', 'sage', 'grape', 'flamingo', 'banana', 'tangerine', 'peacock', 'graphite', 'blueberry', 'basil', 'tomato',
] as const;
export type TaskColor = (typeof TASK_COLORS)[number];

/** Something an employee has to do. Only the employee and the one who made it may see it. */
@Entity('tasks')
@Index(['tenant_id', 'user_id', 'is_done'])
@Index(['tenant_id', 'created_by'])
export class Task extends TenantBaseEntity {
  /** Who has to do it. */
  @RefId()
  user_id: string;

  @BelongsTo(() => User, 'user_id', { onDelete: 'CASCADE' })
  user: User;

  /** Empty when that user was deleted; the task then belongs to the employee. */
  @RefId({ nullable: true })
  created_by: string | null;

  @BelongsTo(() => User, 'created_by', { onDelete: 'SET NULL' })
  creator: User | null;

  @Prop({ type: String, maxlength: TITLE_MAX, required: true })
  title: string;

  @Prop({ type: String, maxlength: NOTES_MAX, default: null })
  notes: string | null;

  /** When it starts. For a whole day, midnight UTC of that date. */
  @Prop({ type: Date, default: null })
  due_at: Date | null;

  /** Null without an end, and for a whole day. */
  @Prop({ type: Date, default: null })
  ends_at: Date | null;

  @Prop({ type: String, default: null })
  color: TaskColor | null;

  @Prop({ type: Boolean, default: false })
  is_all_day: boolean;

  @Prop({ type: Boolean, default: false })
  is_done: boolean;

  @Prop({ type: Date, default: null })
  done_at: Date | null;

  /** Written in Google Calendar first. */
  @Prop({ type: Boolean, default: false })
  is_from_google: boolean;
}

/** Whether someone else gave this task to the employee, who can then only say whether it is done. */
export const isGiven = ({ created_by, user_id }: Pick<Task, 'created_by' | 'user_id'>) => created_by !== null && created_by !== user_id;
