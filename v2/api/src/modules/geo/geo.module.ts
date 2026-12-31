import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database';
import { Tenant } from '../tenants/entities/tenant.entity';
import { GeoService } from './geo.service';

@Module({
  imports: [DatabaseModule.forFeature([Tenant])],
  providers: [GeoService],
  exports: [GeoService],
})
export class GeoModule {}
