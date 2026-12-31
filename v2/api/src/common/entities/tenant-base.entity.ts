import { Prop } from '@nestjs/mongoose';
import { BelongsTo, Index, RefId } from '../../database/entity';
import { Tenant } from '../../modules/tenants/entities/tenant.entity';

export abstract class TenantBaseEntity {
  id: string;

  @RefId()
  @Index()
  tenant_id: string;

  @BelongsTo(() => Tenant, 'tenant_id', { onDelete: 'CASCADE' })
  tenant: Tenant;

  @Prop({ type: Date })
  created_at: Date;

  @Prop({ type: Date })
  updated_at: Date;
}
