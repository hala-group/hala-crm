import { Body, Controller, Get, Inject, Param, Post, Put, Query, Req, Res, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { emailMailboxUpdateSchema, emailReplySchema, emailReviewContactsQuerySchema, emailReviewLinkSchema,
  idParamsSchema, contactEmailAddressesSchema, emailMessageParamsSchema, emailAttachmentParamsSchema } from '@hala/shared';
import { CheckPolicy } from '../../common/check-policy.decorator.js';
import { type AuthenticatedRequest } from '../../common/auth.types.js';
import { EmailsService } from './emails.service.js';
import { type Response } from 'express';

@ApiTags('emails')
@ApiBearerAuth()
@Controller()
export class EmailsController {
  constructor(@Inject(EmailsService) private readonly emails: EmailsService) {}

  @Get('emails/capabilities')
  @ApiOperation({ summary: 'Get whether email synchronization is enabled for the current user' })
  capabilities(@Req() request: AuthenticatedRequest) { return this.emails.capabilities(request.principal); }

  @Get('emails/mailbox')
  @CheckPolicy('emails:manage')
  @ApiOperation({ summary: 'Get mailbox settings and synchronization health without credentials' })
  mailbox(@Req() request: AuthenticatedRequest) { return this.emails.mailbox(request.principal); }

  @Put('emails/mailbox')
  @CheckPolicy('emails:manage')
  @ApiOperation({ summary: 'Configure the tenant IMAP inbox and SMTP sender using TLS' })
  updateMailbox(@Req() request: AuthenticatedRequest, @Body({ schema: emailMailboxUpdateSchema }) input: unknown) {
    return this.emails.updateMailbox(request.principal, input);
  }

  @Get('conversations/:id/email-addresses')
  @CheckPolicy('contacts:read')
  @ApiOperation({ summary: 'List registered exact email addresses for an authorized contact conversation' })
  contactAddresses(@Req() request: AuthenticatedRequest, @Param({ schema: idParamsSchema }) params: { id: string }) {
    return this.emails.contactAddresses(request.principal, params.id);
  }

  @Put('conversations/:id/email-addresses')
  @CheckPolicy('contacts:update')
  @ApiOperation({ summary: 'Update exact email addresses for an authorized contact conversation' })
  updateContactAddresses(@Req() request: AuthenticatedRequest, @Param({ schema: idParamsSchema }) params: { id: string },
    @Body({ schema: contactEmailAddressesSchema }) input: unknown) {
    return this.emails.updateContactAddresses(request.principal, params.id, input);
  }

  @Get('conversations/:id/emails')
  @CheckPolicy('emails:read')
  @ApiOperation({ summary: 'List email messages in an authorized contact timeline' })
  timeline(@Req() request: AuthenticatedRequest, @Param({ schema: idParamsSchema }) params: { id: string }) {
    return this.emails.timeline(request.principal, params.id);
  }

  @Post('conversations/:id/emails/reply')
  @CheckPolicy('emails:send')
  @ApiOperation({ summary: 'Queue an idempotent SMTP reply to a registered contact address' })
  reply(@Req() request: AuthenticatedRequest, @Param({ schema: idParamsSchema }) params: { id: string },
    @Body({ schema: emailReplySchema }) input: unknown) {
    return this.emails.reply(request.principal, params.id, input);
  }

  @Get('emails/review/contacts')
  @CheckPolicy('emails:review')
  @ApiOperation({ summary: 'Search contacts visible to the reviewer for manual sender association' })
  reviewContacts(@Req() request: AuthenticatedRequest, @Query({ schema: emailReviewContactsQuerySchema }) query: { q: string }) {
    return this.emails.reviewContacts(request.principal, query.q);
  }

  @Get('emails/review')
  @CheckPolicy('emails:review')
  @ApiOperation({ summary: 'List unmatched and multiply matched inbound messages' })
  reviewQueue(@Req() request: AuthenticatedRequest) { return this.emails.reviewQueue(request.principal); }

  @Post('emails/review/:id/link')
  @CheckPolicy('emails:review')
  @ApiOperation({ summary: 'Manually associate an inbound email with an authorized contact' })
  linkReviewed(@Req() request: AuthenticatedRequest, @Param({ schema: idParamsSchema }) params: { id: string },
    @Body({ schema: emailReviewLinkSchema }) input: unknown) {
    return this.emails.linkReviewed(request.principal, params.id, input);
  }

  @Get('conversations/:conversationId/emails/:emailId/original')
  @CheckPolicy('emails:read')
  @ApiOperation({ summary: 'Download the original MIME source for a message in an authorized contact timeline' })
  async original(@Req() request: AuthenticatedRequest,
    @Param({ schema: emailMessageParamsSchema }) params: { conversationId: string; emailId: string },
    @Res({ passthrough: true }) response: Response) {
    const asset = await this.emails.openOriginal(request.principal, params.conversationId, params.emailId);
    response.setHeader('Content-Type', asset.mimeType);
    response.setHeader('Content-Disposition', `attachment; filename="${asset.fileName}"`);
    response.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(asset.stream);
  }

  @Get('conversations/:conversationId/emails/:emailId/attachments/:attachmentId')
  @CheckPolicy('emails:read')
  @ApiOperation({ summary: 'Download an attachment from an authorized contact email' })
  async attachment(@Req() request: AuthenticatedRequest,
    @Param({ schema: emailAttachmentParamsSchema }) params: { conversationId: string; emailId: string; attachmentId: string },
    @Res({ passthrough: true }) response: Response) {
    const asset = await this.emails.openAttachment(request.principal, params.conversationId, params.emailId, params.attachmentId);
    response.setHeader('Content-Type', asset.mimeType);
    response.setHeader('Content-Disposition', `attachment; filename="${asset.fileName.replace(/["\r\n]/g, '')}"`);
    response.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(asset.stream);
  }
}
