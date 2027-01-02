import { runAsSystem } from '../../src/database';
import { AttendanceRecord } from '../../src/modules/attendance/entities/attendance-record.entity';
import { Announcement, AnnouncementRead } from '../../src/modules/announcements/entities/announcement.entity';
import { PasswordView, SharedPassword } from '../../src/modules/passwords/entities/password.entities';
import { AuditLog, AuditLogAction } from '../../src/modules/audit-log/entities/audit-log.entity';
import { GoogleCalendarConnection, GoogleCalendarEvent, GoogleTaskEvent } from '../../src/modules/calendar/entities/google-calendar.entities';
import { Task } from '../../src/modules/tasks/entities/task.entity';
import { DirectoryImport, DirectoryKind, DirectoryRecord } from '../../src/modules/directory/entities/directory-record.entity';
import { EmailMailbox, EmailMessage } from '../../src/modules/emails/entities/email.entities';
import { GoogleContact, GoogleContactLabel } from '../../src/modules/google-contacts/google-contact.entities';
import { DriveAccess, DriveConnection, DriveItem } from '../../src/modules/drive/entities/drive.entities';
import { UserFile } from '../../src/modules/files/entities/user-file.entity';
import { DomainMember } from '../../src/modules/domains/entities/domain-member.entity';
import { Service } from '../../src/modules/domains/entities/service.entity';
import { Conversation } from '../../src/modules/inbox/entities/conversation.entity';
import { Message, MessageDirection, MessageStatus } from '../../src/modules/inbox/entities/message.entity';
import { LeadDistribution } from '../../src/modules/leads/entities/lead-distribution.entity';
import { LeadQueueItem, QueueStatus } from '../../src/modules/leads/entities/lead-queue-item.entity';
import { LeadInterest } from '../../src/modules/leads/entities/lead-interest.entity';
import { LeadNote } from '../../src/modules/leads/entities/lead-note.entity';
import { DeviceToken } from '../../src/modules/notifications/entities/device-token.entity';
import { Notification } from '../../src/modules/notifications/entities/notification.entity';
import { OrderItem } from '../../src/modules/orders/entities/order-item.entity';
import { Payment } from '../../src/modules/orders/entities/payment.entity';
import { TeamConversation } from '../../src/modules/team-chat/entities/team-conversation.entity';
import { TeamMessage } from '../../src/modules/team-chat/entities/team-message.entity';
import { UserDevice } from '../../src/modules/user-devices/entities/user-device.entity';
import { UserRole } from '../../src/modules/users/entities/user.entity';
import { WhatsappAccount, WhatsAppConnection } from '../../src/modules/whatsapp/entities/whatsapp-account.entity';
import {
  WhatsappAuthKey, WhatsappEvent, WhatsappLabel, WhatsappLabelChat, WhatsappLease,
} from '../../src/modules/whatsapp/entities/whatsapp-engine.entities';
import type { Fixtures } from './database';

/**
 * A company with one record of every kind. `mark` appears in each of them.
 * With `companyId`, the records go into one more domain of that company.
 */
export async function fillCompany(db: Fixtures, mark: string, companyId?: string) {
  const tenant_id = companyId ?? (await db.tenant({ name: mark })).id;
  const domain = await db.domain(tenant_id, { name: mark });
  const domain_id = domain.id;
  const admin = await db.user(tenant_id, { name: `${mark} admin`, role: UserRole.ADMIN });
  const rep = await db.user(tenant_id, { name: `${mark} rep` }, false);
  const member: DomainMember = await db.member(tenant_id, domain_id, rep.id);
  const service = await db.save(Service, { tenant_id, domain_id, name: mark });
  const customer = await db.customer(tenant_id, {
    domain_ids: [domain_id],
    name: `${mark} customer`, lat: 42.3, lng: -83.1 });
  const lead = await db.lead(tenant_id, customer.id, { domain_id, assigned_to: rep.id, source: `${mark} source` });
  const order = await db.order(tenant_id, customer.id, {
    domain_id,
    lead_id: lead.id,
    assigned_to: rep.id,
    notes: `${mark} order`,
    expires_at: new Date(Date.now() + 5 * 86_400_000),
  });
  const own = { tenant_id };
  const user = { tenant_id, user_id: rep.id };
  const note = await db.save(LeadNote, { ...own, lead_id: lead.id, author_id: rep.id, content: mark });
  const interest = await db.save(LeadInterest, { ...own, lead_id: lead.id, service_id: service.id, added_by: rep.id });
  const distribution = await db.save(LeadDistribution, { ...own, domain_id, name: mark, batch_size: 1, created_by: admin.id });
  const listed = { ...own, domain_id, distribution_id: distribution.id, user_id: rep.id, name: mark };
  const queueItem = await db.save(LeadQueueItem, {
    ...listed, position: 0, phone: customer.phone, status: QueueStatus.OPEN, batch: 1, lead_id: lead.id,
  });
  await db.save(LeadQueueItem, { ...listed, position: 1, phone: '+905320009999' });
  const item: OrderItem = await db.item(order, service);
  const payment = await db.save(Payment, { ...own, order_id: order.id, invoice_number: `I-${mark}`, amount: 100, payment_method: mark });
  const notification = await db.save(Notification, { ...user, domain_id, title: mark });
  const token = await db.save(DeviceToken, { ...user, token: mark });
  const account = await db.save(WhatsappAccount, {
    ...own, domain_id, name: mark, phone_number: `+1 ${mark}`, connection: WhatsAppConnection.CONNECTED, qr: `code-${mark}`,
  });
  const number = { ...own, whatsapp_account_id: account.id };
  const authKey = await db.save(WhatsappAuthKey, { ...number, key: 'creds', value: mark });
  const lease = await db.save(WhatsappLease, { ...number, worker_id: mark, fencing_token: 1, expires_at: new Date(Date.now() + 1e8) });
  const label = await db.save(WhatsappLabel, { ...number, label_id: '1', name: mark });
  const labelChat = await db.save(WhatsappLabelChat, { ...number, label_id: '1', address: customer.phone });
  const conversation = await db.save(Conversation, {
    ...own, domain_id, phone_number: customer.phone, customer_id: customer.id, lead_id: lead.id, whatsapp_account_id: account.id, last_message_at: new Date(),
  });
  const message = await db.save(Message, {
    ...number, conversation_id: conversation.id, direction: MessageDirection.INBOUND, status: MessageStatus.DELIVERED, content: mark, whatsapp_message_id: `wamid-${mark}`,
  });
  const event = await db.save(WhatsappEvent, { ...own, type: 'message', record_id: message.id });
  const audit = await db.save(AuditLog, { ...user, domain_id, module: 'orders', action: AuditLogAction.DELETE, entity_type: 'order', entity_name: mark });
  const file = await db.save(UserFile, {
    ...own, owner_id: rep.id, original_name: mark, display_name: mark, stored_name: mark, mime_type: 'text/plain', extension: 'txt', size_bytes: 5, storage_rel_path: `none/${mark}`,
  });
  // A company has one, also when it is filled again for a second domain.
  const driveConnection =
    (await runAsSystem(() => db.repository(DriveConnection).findOne({ where: own }))) ??
    (await db.save(DriveConnection, { ...own, google_email: `${mark}@drive.test`, refresh_token: `secret-${mark}` }));
  const driveItem = await db.save(DriveItem, {
    ...own, connection_id: driveConnection.id, drive_id: mark, name: mark, is_folder: true, can_edit: true, can_add: true, can_trash: true,
  });
  const driveAccess = await db.save(DriveAccess, { ...own, drive_id: mark, grants: [{ user_id: rep.id, level: 'manage' }] });
  const userDevice = await db.save(UserDevice, { ...user, device_id: mark, device_name: mark });
  const attendance = await db.save(AttendanceRecord, {
    ...user, shift_date: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10), device_name: mark, check_in_time: new Date(),
  });
  const chat = await db.save(TeamConversation, {
    ...own, user1_id: admin.id, user2_id: rep.id, last_message_text: mark, last_message_at: new Date(),
  });
  const chatMessage = await db.save(TeamMessage, { ...own, conversation_id: chat.id, sender_id: rep.id, content: mark });
  const directory = await db.save(DirectoryRecord, { ...own, domain_id, kind: DirectoryKind.COMPANY, name: mark, country: mark, owner_id: rep.id });
  const directoryImport = await db.save(DirectoryImport, { ...own, domain_id, created: 1 });
  const calendar = await db.save(GoogleCalendarConnection, {
    ...own, user_id: admin.id, google_email: `${mark}@gmail.test`, refresh_token: `secret-${mark}`, app_origin: 'http://localhost:4300',
  });
  const calendarEvent = await db.save(GoogleCalendarEvent, { ...own, connection_id: calendar.id, lead_id: lead.id, event_id: 'event' });
  const task = await db.save(Task, { ...own, user_id: rep.id, created_by: admin.id, title: mark, notes: mark, due_at: new Date() });
  await db.save(Task, { ...own, user_id: admin.id, created_by: admin.id, title: mark });
  const taskEvent = await db.save(GoogleTaskEvent, { ...own, connection_id: calendar.id, task_id: task.id, event_id: 'task' });
  const contact = await db.save(GoogleContact, { ...own, connection_id: driveConnection.id, customer_id: customer.id, resource_name: `people/${mark}` });
  const contactLabel = await db.save(GoogleContactLabel, { ...own, connection_id: driveConnection.id, domain_id, resource_name: `contactGroups/${mark}` });
  const announcement = await db.save(Announcement, { ...own, title: mark, text: mark, domain_ids: [domain_id], user_ids: [admin.id], created_by: admin.id });
  const announcementRead = await db.save(AnnouncementRead, { ...own, announcement_id: announcement.id, user_id: rep.id });
  const password = await db.save(SharedPassword, {
    ...own, name: mark, username: mark, password: `secret-${mark}`, domain_ids: [domain_id], changed_at: new Date(),
  });
  const passwordView = await db.save(PasswordView, { ...own, password_id: password.id, user_id: rep.id, user_name: rep.name, viewed_at: new Date() });
  const mailbox = await db.save(EmailMailbox, {
    ...own, domain_id, imap_host: 'imap.test', imap_port: 993, smtp_host: 'smtp.test', smtp_port: 465, username: mark, password: `secret-${mark}`,
    from_address: `${mark}@hala.test`,
  });
  const incoming = {
    ...own, domain_id, mailbox_id: mailbox.id, direction: 'in' as const, status: 'received' as const, sent_at: new Date(), source_file: 'emails/none',
    from_address: `${mark}@customer.test`, subject: mark, text: mark,
  };
  const email = await db.save(EmailMessage, { ...incoming, key: 'linked', customer_id: customer.id });
  const waitingEmail = await db.save(EmailMessage, { ...incoming, key: 'waiting' });
  return {
    tenant_id,
    domain,
    admin,
    rep,
    records: {
      domains: domain, services: service, members: member,
      users: rep, customers: customer, leads: lead, 'lead-distributions': distribution, queueItem, orders: order, notes: note, interest, items: item, payments: payment,
      notifications: notification, tokens: token, accounts: account, conversations: conversation, messages: message,
      authKey, lease, event, label, labelChat,
      audit, files: file, drive: driveItem, driveConnection, driveAccess, contact, contactLabel, 'user-devices': userDevice, attendance, chat, chatMessage, directory, directoryImport, calendar, calendarEvent, tasks: task, taskEvent, announcements: announcement, announcementRead, passwords: password, passwordView, 'email-mailboxes': mailbox, emails: email, waitingEmail,
    },
  };
}
