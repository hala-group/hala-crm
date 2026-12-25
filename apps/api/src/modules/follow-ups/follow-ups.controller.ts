import { Body, Controller, Get, Inject, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { followUpCloseSchema, followUpCreateSchema, followUpListQuerySchema, followUpUpdateSchema, idParamsSchema } from '@hala/shared';
import { CheckPolicy } from '../../common/check-policy.decorator.js';
import { type AuthenticatedRequest } from '../../common/auth.types.js';
import { FollowUpsService } from './follow-ups.service.js';

@ApiTags('follow-ups')
@ApiBearerAuth()
@Controller('follow-ups')
export class FollowUpsController {
  constructor(@Inject(FollowUpsService) private readonly followUps: FollowUpsService) {}

  @Get()
  @CheckPolicy('followups:read')
  @ApiOperation({ summary: 'List authorized follow-ups by due-date bucket' })
  list(@Req() request: AuthenticatedRequest, @Query({ schema: followUpListQuerySchema }) query: unknown) {
    return this.followUps.list(request.principal, query);
  }

  @Get('summary')
  @CheckPolicy('followups:read')
  @ApiOperation({ summary: 'Count today and overdue follow-ups the user can see' })
  summary(@Req() request: AuthenticatedRequest) { return this.followUps.summary(request.principal, 'visible'); }

  @Get('notifications')
  @CheckPolicy('followups:read')
  @ApiOperation({ summary: 'List current user follow-up reminders' })
  notifications(@Req() request: AuthenticatedRequest) { return this.followUps.notifications(request.principal); }

  @Patch('notifications/:id/read')
  @CheckPolicy('followups:read')
  @ApiOperation({ summary: 'Mark a follow-up reminder as read' })
  markReminderRead(@Req() request: AuthenticatedRequest, @Param({ schema: idParamsSchema }) params: { id: string }) {
    return this.followUps.markReminderRead(request.principal, params.id);
  }

  @Post()
  @CheckPolicy('followups:manage')
  @ApiOperation({ summary: 'Create a follow-up for an authorized contact and WhatsApp number' })
  create(@Req() request: AuthenticatedRequest, @Body({ schema: followUpCreateSchema }) input: unknown) {
    return this.followUps.create(request.principal, input);
  }

  @Patch(':id')
  @CheckPolicy('followups:manage')
  @ApiOperation({ summary: 'Reschedule, reassign, or update an authorized follow-up' })
  update(@Req() request: AuthenticatedRequest, @Param({ schema: idParamsSchema }) params: { id: string },
    @Body({ schema: followUpUpdateSchema }) input: unknown) {
    return this.followUps.update(request.principal, params.id, input);
  }

  @Post(':id/close')
  @CheckPolicy('followups:manage')
  @ApiOperation({ summary: 'Close an open follow-up with an outcome' })
  close(@Req() request: AuthenticatedRequest, @Param({ schema: idParamsSchema }) params: { id: string },
    @Body({ schema: followUpCloseSchema }) input: unknown) {
    return this.followUps.close(request.principal, params.id, input);
  }
}
