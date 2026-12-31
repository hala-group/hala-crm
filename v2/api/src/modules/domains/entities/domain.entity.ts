import { Prop } from '@nestjs/mongoose';
import { TenantBaseEntity } from '../../../common/entities/tenant-base.entity';
import { Entity, HasMany, InDomains, Index } from '../../../database/entity';
import { Service } from './service.entity';

/** A line of business of the company, such as software, visas or training. */
@Entity('domains')
@InDomains({ domain: '_id' })
@Index(['tenant_id', 'name'], { unique: true })
export class Domain extends TenantBaseEntity {
  @Prop({ type: String, maxlength: 100, required: true })
  name: string;

  /** Path of the image under the API address. */
  @Prop({ type: String, maxlength: 255, default: null })
  image_url: string | null;

  @Prop({ type: String, maxlength: 7, default: '#4F46E5' })
  color: string;

  @Prop({ type: Number, default: 0 })
  sort_order: number;

  /** A stopped domain keeps its data but takes no new leads or orders. */
  @Prop({ type: Boolean, default: true })
  is_active: boolean;

  @HasMany(() => Service, 'domain_id')
  services: Service[];
}
