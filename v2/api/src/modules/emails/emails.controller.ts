import { IsObjectIdPipe } from '@nestjs/mongoose';
import {
  Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Post, Put, Query, Res, UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { TenantId } from '../../common/decorators/tenant-id.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { sendStored } from '../../common/storage';
import type { SessionUser } from '../session/session.service';
import { UserRole } from '../users/entities/user.entity';
import { CreateMailboxDto, EmailLinkDto, EmailListDto, EmailReplyDto, NewEmailDto, UpdateMailboxDto } from './dto/email.dto';
import { EmailsService } from './emails.service';
import { MailboxesService } from './mailboxes.service';

/** Files that strangers sent are only ever saved, never shown as a page of this site. */
const send = (res: Response, { file, name }: { file: string; name: string }) =>
  sendStored(res, file, {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name.toWellFormed())}`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
  });

@ApiTags('emails')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('emails')
export class EmailsController {
  constructor(private readonly emails: EmailsService) {}

  @Get()
  @ApiOperation({ summary: 'E-mail that arrived from customers the user may see' })
  findLinked(@TenantId() tenantId: string, @Query() query: EmailListDto, @CurrentUser() user: SessionUser) {
    return this.emails.findLinked(tenantId, query, user);
  }

  @Get('waiting')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'E-mail that belongs to no customer yet, with customers it may belong to' })
  findWaiting(@TenantId() tenantId: string, @Query() query: EmailListDto) {
    return this.emails.findWaiting(tenantId, query);
  }

  @Get('customers/:customerId')
  @ApiOperation({ summary: 'All e-mail exchanged with a customer, and the mailboxes a new message can leave from' })
  findThread(@TenantId() tenantId: string, @Param('customerId', IsObjectIdPipe) customerId: string, @CurrentUser() user: SessionUser) {
    return this.emails.findThread(tenantId, customerId, user);
  }

  @Post('customers/:customerId')
  @ApiOperation({ summary: 'Write a new message to a customer. The engine sends it' })
  @ApiResponse({ status: 409, description: 'The mailbox is stopped' })
  write(
    @TenantId() tenantId: string, @Param('customerId', IsObjectIdPipe) customerId: string, @Body() dto: NewEmailDto,
    @CurrentUser() user: SessionUser,
  ) {
    return this.emails.write(tenantId, customerId, dto, user);
  }

  @Post(':id/link')
  @HttpCode(200)
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Link a waiting e-mail to a customer and remember its address' })
  @ApiResponse({ status: 200, description: 'How many e-mails from this address were linked' })
  link(@TenantId() tenantId: string, @Param('id', IsObjectIdPipe) id: string, @Body() dto: EmailLinkDto, @CurrentUser() user: SessionUser) {
    return this.emails.link(tenantId, id, dto.customer_id, user);
  }

  @Post(':id/reply')
  @ApiOperation({ summary: 'Answer an e-mail. The engine sends the reply' })
  @ApiResponse({ status: 409, description: 'The mailbox is stopped' })
  reply(@TenantId() tenantId: string, @Param('id', IsObjectIdPipe) id: string, @Body() dto: EmailReplyDto, @CurrentUser() user: SessionUser) {
    return this.emails.reply(tenantId, id, dto, user);
  }

  @Get(':id/original')
  @ApiOperation({ summary: 'The e-mail as it arrived (.eml)' })
  async original(@TenantId() tenantId: string, @Param('id', IsObjectIdPipe) id: string, @CurrentUser() user: SessionUser, @Res() res: Response) {
    await send(res, await this.emails.findFile(tenantId, id, null, user));
  }

  @Get(':id/attachments/:index')
  @ApiOperation({ summary: 'One attachment, by its place in the list' })
  async attachment(
    @TenantId() tenantId: string, @Param('id', IsObjectIdPipe) id: string, @Param('index', ParseIntPipe) index: number,
    @CurrentUser() user: SessionUser, @Res() res: Response,
  ) {
    await send(res, await this.emails.findFile(tenantId, id, index, user));
  }
}

@ApiTags('emails')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
@Controller('email-mailboxes')
export class MailboxesController {
  constructor(private readonly mailboxes: MailboxesService) {}

  @Get()
  @ApiOperation({ summary: 'The mailboxes of the company, without their passwords' })
  findAll(@TenantId() tenantId: string) {
    return this.mailboxes.findAll(tenantId);
  }

  @Post()
  @ApiOperation({ summary: 'Add a mailbox. E-mail that arrives from now on is read' })
  @ApiResponse({ status: 503, description: 'The server has no encryption key' })
  create(@TenantId() tenantId: string, @Body() dto: CreateMailboxDto, @CurrentUser() user: SessionUser) {
    return this.mailboxes.create(tenantId, dto, user.userId);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Change or stop a mailbox. A new server or user name needs the password again' })
  update(@TenantId() tenantId: string, @Param('id', IsObjectIdPipe) id: string, @Body() dto: UpdateMailboxDto, @CurrentUser() user: SessionUser) {
    return this.mailboxes.update(tenantId, id, dto, user.userId);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a mailbox that has no messages here' })
  @ApiResponse({ status: 409, description: 'It has messages; stop it instead' })
  async remove(@TenantId() tenantId: string, @Param('id', IsObjectIdPipe) id: string, @CurrentUser() user: SessionUser) {
    await this.mailboxes.remove(tenantId, id, user.userId);
    return { success: true };
  }
}
