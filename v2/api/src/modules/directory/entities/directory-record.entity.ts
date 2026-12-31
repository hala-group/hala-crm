import { Prop } from '@nestjs/mongoose';
import { TenantBaseEntity } from '../../../common/entities/tenant-base.entity';
import { BelongsTo, Entity, InDomains, Index, RefId } from '../../../database/entity';
import { Domain } from '../../domains/entities/domain.entity';
import { User } from '../../users/entities/user.entity';

export enum DirectoryKind {
  COMPANY = 'company',
  INDIVIDUAL = 'individual',
}

/** A company or a person that the team means to contact. They become customers once they are written to. */
@Entity('directory_records')
@InDomains({ domain: 'domain_id' })
@Index(['tenant_id', 'domain_id', 'kind', 'created_at'])
@Index(['tenant_id', 'domain_id', 'whatsapp'])
@Index(['tenant_id', 'domain_id', 'email'])
@Index(['tenant_id', 'domain_id', 'name'])
@Index(['tenant_id', 'owner_id'])
export class DirectoryRecord extends TenantBaseEntity {
  @Prop({ type: String, enum: DirectoryKind, required: true })
  kind: DirectoryKind;

  @RefId()
  domain_id: string;

  @BelongsTo(() => Domain, 'domain_id')
  domain: Domain;

  @Prop({ type: String, maxlength: 160, required: true })
  name: string;

  /** As written in the file, unlike the country of a customer. */
  @Prop({ type: String, maxlength: 100, default: null })
  country: string | null;

  /** What a company works in, or the service that a person asked for. */
  @Prop({ type: String, maxlength: 120, default: null })
  detail: string | null;

  /** With "+" and the country code. */
  @Prop({ type: String, maxlength: 50, default: null })
  whatsapp: string | null;

  @Prop({ type: String, maxlength: 254, default: null })
  email: string | null;

  @Prop({ type: String, maxlength: 1000, default: null })
  notes: string | null;

  @RefId({ nullable: true })
  owner_id: string | null;

  @BelongsTo(() => User, 'owner_id', { onDelete: 'SET NULL' })
  owner: User | null;

  /** The file it came from or was last changed by. */
  @Prop({ type: String, maxlength: 255, default: null })
  source_name: string | null;
}

/** A finished import. Its ID is chosen before it runs, so that a repeated request does not add everything again. */
@Entity('directory_imports')
@InDomains({ domain: 'domain_id' })
export class DirectoryImport extends TenantBaseEntity {
  @RefId()
  domain_id: string;

  @BelongsTo(() => Domain, 'domain_id', { onDelete: 'CASCADE' })
  domain: Domain;

  @Prop({ type: Number, default: 0 })
  created: number;

  @Prop({ type: Number, default: 0 })
  updated: number;

  @Prop({ type: Number, default: 0 })
  ignored: number;

  @Prop({ type: Number, default: 0 })
  assigned: number;
}
