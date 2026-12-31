import { Module } from '@nestjs/common';
import { AppModule } from '../../app.module';
import { TenantsModule } from '../../modules/tenants/tenants.module';
import { UsersModule } from '../../modules/users/users.module';
import { SeedService } from './seed.service';

@Module({
  imports: [AppModule, TenantsModule, UsersModule],
  providers: [SeedService],
})
export class SeedModule {}
