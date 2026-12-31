import { Injectable, Logger } from '@nestjs/common';
import { TenantsService } from '../../modules/tenants/tenants.service';
import { UsersService } from '../../modules/users/users.service';
import { UserRole } from '../../modules/users/entities/user.entity';

/** Creates the company and its first administrator. Safe to run again. */
@Injectable()
export class SeedService {
  private readonly logger = new Logger(SeedService.name);

  constructor(
    private readonly tenantsService: TenantsService,
    private readonly usersService: UsersService,
  ) {}

  async seed(): Promise<void> {
    const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim();
    const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;
    if (!email || !password || password.length < 12) {
      throw new Error('Set BOOTSTRAP_ADMIN_EMAIL and a BOOTSTRAP_ADMIN_PASSWORD of at least 12 characters');
    }

    const tenant =
      (await this.tenantsService.findAll())[0] ??
      (await this.tenantsService.create({
        name: process.env.BOOTSTRAP_TENANT_NAME?.trim() || 'Hala',
        slug: 'hala',
      }));

    if (await this.usersService.findByEmail(email)) {
      this.logger.log('Administrator already exists, skipping');
      return;
    }
    await this.usersService.create(tenant.id, {
      name: 'مدير النظام',
      email,
      password,
      role: UserRole.ADMIN,
    });
    this.logger.log('Company and administrator are ready');
  }
}
