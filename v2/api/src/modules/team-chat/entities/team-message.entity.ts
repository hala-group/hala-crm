import { Prop } from '@nestjs/mongoose';
import { BelongsTo, Entity, Index, RefId } from '../../../database/entity';
import { Tenant } from '../../tenants/entities/tenant.entity';
import { User } from '../../users/entities/user.entity';
import { TeamConversation } from './team-conversation.entity';

export enum TeamMessageType {
  TEXT = 'text',
  IMAGE = 'image',
  FILE = 'file',
  AUDIO = 'audio',
}

@Entity('team_messages')
@Index(['tenant_id'])
@Index(['tenant_id', 'conversation_id'])
export class TeamMessage {
  id: string;

  @RefId()
  tenant_id: string;

  @BelongsTo(() => Tenant, 'tenant_id', { onDelete: 'CASCADE' })
  tenant: Tenant;

  @RefId()
  conversation_id: string;

  @BelongsTo(() => TeamConversation, 'conversation_id', { onDelete: 'CASCADE' })
  conversation: TeamConversation;

  @RefId()
  sender_id: string;

  @BelongsTo(() => User, 'sender_id', { onDelete: 'CASCADE' })
  sender: User;

  @Prop({ type: String, default: null })
  content: string;

  @Prop({ type: String, enum: TeamMessageType, default: TeamMessageType.TEXT })
  type: TeamMessageType;

  @Prop({ type: String, maxlength: 500, default: null })
  attachment_url: string | null;

  @Prop({ type: String, maxlength: 255, default: null })
  attachment_name: string | null;

  @Prop({ type: Number, default: null })
  attachment_size: number | null;

  @Prop({ type: String, maxlength: 150, default: null })
  attachment_mime: string | null;

  @Prop({ type: Boolean, default: false })
  is_read: boolean;

  @Prop({ type: Date, default: null })
  read_at: Date;

  @Prop({ type: Date })
  created_at: Date;

  @Prop({ type: Date })
  updated_at: Date;
}
