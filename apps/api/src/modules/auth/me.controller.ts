import { Controller, Get, Inject, Req } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { type Model } from 'mongoose';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { enabledFeatures, type FeatureFlags } from '@hala/shared';
import { type AuthenticatedRequest } from '../../common/auth.types.js';
import { type UserRecord } from '../users/user.schema.js';

@ApiTags('auth')
@ApiBearerAuth()
@Controller()
export class MeController {
  constructor(@InjectModel('User') private readonly users: Model<UserRecord>,
    @Inject(ConfigService) private readonly config: ConfigService) {}

  @Get('me')
  @ApiOperation({ summary: 'Get current user, role, permissions, and account memberships' })
  async me(@Req() request: AuthenticatedRequest) {
    const { id, tenantId, email, name, status, role, accountMemberships } = request.principal;
    const user = await this.users.findById(id).select('preferences').lean();
    const features = enabledFeatures(this.config.get<FeatureFlags>('FEATURE_FLAGS_JSON') ?? {}, { tenantId, userId: id });
    return { id, tenantId, email, name, status, role, accountMemberships, features, preferences: user?.preferences };
  }
}
