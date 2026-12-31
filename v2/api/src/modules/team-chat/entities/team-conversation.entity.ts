import { Prop } from '@nestjs/mongoose';
import { BelongsTo, Entity, HasMany, Index, RefId } from '../../../database/entity';
import { Tenant } from '../../tenants/entities/tenant.entity';
import { User } from '../../users/entities/user.entity';
import { TeamMessage } from './team-message.entity';

@Entity('team_conversations')
@Index(['tenant_id'])
@Index(['tenant_id', 'user1_id', 'user2_id'])
export class TeamConversation {
  id: string;

  @RefId()
  tenant_id: string;

  @BelongsTo(() => Tenant, 'tenant_id', { onDelete: 'CASCADE' })
  tenant: Tenant;

  @RefId({ nullable: true })
  user1_id: string;

  @BelongsTo(() => User, 'user1_id', { onDelete: 'CASCADE' })
  user1: User;

  @RefId({ nullable: true })
  user2_id: string;

  @BelongsTo(() => User, 'user2_id', { onDelete: 'CASCADE' })
  user2: User;

  @Prop({ type: Boolean, default: false })
  is_group: boolean;

  @Prop({ type: String, maxlength: 150, default: null })
  title: string;

  @Prop({ type: String, default: null })
  member_ids: string;

  @RefId({ nullable: true })
  created_by_id: string;

  @BelongsTo(() => User, 'created_by_id', { onDelete: 'SET NULL' })
  created_by: User;

  @Prop({ type: String, default: null })
  last_message_text: string;

  @RefId({ nullable: true })
  last_message_sender_id: string | null;

  @Prop({ type: String, maxlength: 20, default: null })
  last_message_type: string | null;

  @Prop({ type: Date, default: null })
  last_message_at: Date;

  @Prop({ type: Number, default: 0 })
  user1_unread_count: number;

  @Prop({ type: Number, default: 0 })
  user2_unread_count: number;

  @Prop({ type: String, default: null })
  group_unread_counts: string | null;

  @HasMany(() => TeamMessage, 'conversation_id')
  messages: TeamMessage[];

  @Prop({ type: Date })
  created_at: Date;

  @Prop({ type: Date })
  updated_at: Date;
}
