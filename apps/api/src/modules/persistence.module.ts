import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { tenantSchema } from './tenants/tenant.schema.js';
import { userSchema } from './users/user.schema.js';
import { roleSchema } from './roles/role.schema.js';
import { auditSchema } from './audit/audit.schema.js';
import { invitationSchema, refreshSessionSchema } from './auth/auth.schema.js';
import { accountSchema, accountMemberSchema, waAuthStateSchema } from './whatsapp-accounts/account.schema.js';
import { contactSchema, contactAvatarSchema, conversationSchema, messageSchema, mediaSchema, waLabelSchema, waLabelChatSchema } from './inbox/inbox.schema.js';
import { callSchema } from './calls/call.schema.js';
import { callPushSubscriptionSchema } from './calls/call-push.schema.js';
import { messagePushInstallationSchema } from './message-push/message-push.schema.js';
import { followUpSchema } from './follow-ups/follow-up.schema.js';
import { followUpDailySummarySchema } from './follow-ups/follow-up-summary.schema.js';
import { companySchema, companyImportBatchSchema } from './companies/company.schema.js';
import { individualSchema, individualImportBatchSchema } from './individuals/individual.schema.js';
import { reportSettingsSchema } from './reports/report-settings.schema.js';
import { emailMailboxSchema, emailMessageSchema } from './emails/email.schema.js';

export const modelDefinitions = [
  { name: 'Tenant', schema: tenantSchema },
  { name: 'User', schema: userSchema },
  { name: 'Role', schema: roleSchema },
  { name: 'AuditLog', schema: auditSchema },
  { name: 'Invitation', schema: invitationSchema },
  { name: 'RefreshSession', schema: refreshSessionSchema },
  { name: 'WhatsAppAccount', schema: accountSchema },
  { name: 'AccountMember', schema: accountMemberSchema },
  { name: 'WaAuthState', schema: waAuthStateSchema },
  { name: 'Contact', schema: contactSchema },
  { name: 'ContactAvatar', schema: contactAvatarSchema },
  { name: 'Conversation', schema: conversationSchema },
  { name: 'WaLabel', schema: waLabelSchema },
  { name: 'WaLabelChat', schema: waLabelChatSchema },
  { name: 'Message', schema: messageSchema },
  { name: 'Media', schema: mediaSchema },
  { name: 'Call', schema: callSchema },
  { name: 'CallPushSubscription', schema: callPushSubscriptionSchema },
  { name: 'MessagePushInstallation', schema: messagePushInstallationSchema },
  { name: 'FollowUp', schema: followUpSchema },
  { name: 'FollowUpDailySummary', schema: followUpDailySummarySchema },
  { name: 'Company', schema: companySchema },
  { name: 'CompanyImportBatch', schema: companyImportBatchSchema },
  { name: 'Individual', schema: individualSchema },
  { name: 'IndividualImportBatch', schema: individualImportBatchSchema },
  { name: 'ReportSettings', schema: reportSettingsSchema },
  { name: 'EmailMailbox', schema: emailMailboxSchema },
  { name: 'EmailMessage', schema: emailMessageSchema }
];

@Module({
  imports: [MongooseModule.forFeature(modelDefinitions)],
  exports: [MongooseModule]
})
export class PersistenceModule {}
