import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { auditListQuerySchema } from '@hala/shared';
import { CheckPolicy } from '../../common/check-policy.decorator.js';
import { type AuthenticatedRequest } from '../../common/auth.types.js';
import { AuditService } from './audit.service.js';

@ApiTags('audit')
@ApiBearerAuth()
@Controller('audit-logs')
export class AuditController {
  constructor(@Inject(AuditService) private readonly audit: AuditService) {}

  @Get()
  @CheckPolicy('audit:read')
  @ApiOperation({ summary: 'List tenant audit entries visible to the current role' })
  @ApiQuery({ name: 'category', required: false, type: String })
  @ApiQuery({ name: 'cursor', required: false, type: String })
  list(@Req() request: AuthenticatedRequest, @Query({ schema: auditListQuerySchema }) query: unknown) {
    return this.audit.list(request.principal, query);
  }
}
