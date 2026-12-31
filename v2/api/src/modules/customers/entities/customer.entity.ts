import { Prop } from '@nestjs/mongoose';
import { Decimal, Entity, InDomains, Index, RefIds } from '../../../database/entity';
import { TenantBaseEntity } from '../../../common/entities/tenant-base.entity';

/** One person for the whole company, with a lead of their own in each domain. */
@Entity('customers')
@InDomains({ domain: 'domain_ids' })
@Index(['tenant_id', 'domain_ids'])
@Index(['tenant_id', 'phone'])
@Index(['tenant_id', 'city'])
export class Customer extends TenantBaseEntity {
  /** The domains that have dealt with this customer. */
  @RefIds()
  domain_ids: string[];

  @Prop({ type: String, maxlength: 255, required: true })
  name: string;

  @Prop({ type: String, maxlength: 50, required: true })
  phone: string;

  @Prop({ type: String, maxlength: 255, default: null })
  email: string | null;

  /** Further addresses that this customer writes from, in lower case. */
  @Prop({ type: [String], default: [] })
  other_emails: string[];

  @Prop({ type: String, maxlength: 100, default: null })
  city: string | null;

  /** Two-letter code. */
  @Prop({ type: String, maxlength: 2, default: null })
  country: string | null;

  @Prop({ type: String, maxlength: 100, default: null })
  timezone: string | null;

  @Prop({ type: String, maxlength: 500, default: null })
  address: string | null;

  @Decimal(7, { nullable: true })
  lat: number | null;

  @Decimal(7, { nullable: true })
  lng: number | null;

  @Prop({ type: String, maxlength: 100, default: null })
  source: string | null;
}
