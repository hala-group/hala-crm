import { Prop } from '@nestjs/mongoose';
import { BelongsTo, Entity, Index, RefId } from '../../../database/entity';
import { Tenant } from '../../tenants/entities/tenant.entity';
import { User } from '../../users/entities/user.entity';

@Entity('user_files')
@Index(['tenant_id'])
@Index(['tenant_id', 'owner_id'])
export class UserFile {
  id: string;

  @RefId()
  tenant_id: string;

  @BelongsTo(() => Tenant, 'tenant_id', { onDelete: 'CASCADE' })
  tenant: Tenant;

  @RefId()
  owner_id: string;

  @BelongsTo(() => User, 'owner_id', { onDelete: 'CASCADE' })
  owner: User;

  @RefId({ nullable: true })
  uploaded_by_id: string | null;

  @BelongsTo(() => User, 'uploaded_by_id', { onDelete: 'SET NULL' })
  uploaded_by: User;

  @Prop({ type: String, maxlength: 255, required: true })
  original_name: string;

  @Prop({ type: String, maxlength: 255, required: true })
  display_name: string;

  @Prop({ type: String, maxlength: 255, required: true })
  stored_name: string;

  @Prop({ type: String, maxlength: 100, required: true })
  mime_type: string;

  @Prop({ type: String, maxlength: 20, required: true })
  extension: string;

  @Prop({ type: Number, required: true })
  size_bytes: number;

  @Prop({ type: Boolean, default: false })
  is_excel: boolean;

  @Prop({ type: String, maxlength: 500, required: true })
  storage_rel_path: string;

  @Prop({ type: Date })
  created_at: Date;

  @Prop({ type: Date })
  updated_at: Date;
}
