import { Prop } from '@nestjs/mongoose';
import { TenantBaseEntity } from '../../../common/entities/tenant-base.entity';
import { Entity, HasMany, InDomains, Index, RefId } from '../../../database/entity';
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

  /** Printed on invoices of this domain. What is empty here is taken from the company. */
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

  @Prop({ type: String, maxlength: 255, default: null })
  invoice_logo_url: string | null;

  /** The mailbox that invoices leave from, unless another is chosen. It may belong to another domain. */
  @RefId({ nullable: true })
  invoice_mailbox_id: string | null;

  @HasMany(() => Service, 'domain_id')
  services: Service[];
}
