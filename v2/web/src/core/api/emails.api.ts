import { apiDownloadBlob, apiRequest } from './client';

export type EmailStatus = 'received' | 'queued' | 'sending' | 'sent' | 'unknown' | 'failed';

export interface EmailItem {
  id: string;
  domain_id: string;
  direction: 'in' | 'out';
  customer_id: string | null;
  customer_name: string | null;
  from_address: string;
  from_name: string | null;
  to_addresses: string[];
  subject: string;
  text: string;
  sent_at: string;
  status: EmailStatus;
  error: string | null;
  sender_name: string | null;
  has_source: boolean;
  attachments: { name: string; mime: string; size: number }[];
  can_reply: boolean;
}

export interface EmailCustomer {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  other_emails: string[];
}

export interface WaitingEmail extends EmailItem {
  /** Customers with this very address. */
  exact: EmailCustomer[];
  /** Customers with another address at the same company. */
  suggested: EmailCustomer[];
}

interface Page<T> {
  data: T[];
  meta: { total: number; page: number; pageSize: number; totalPages: number };
}

const paged = (page: number, pageSize: number) => new URLSearchParams({ page: String(page), pageSize: String(pageSize) });

export const getEmails = (page: number, pageSize: number) =>
  apiRequest<Page<EmailItem>>(`/emails?${paged(page, pageSize)}`);

export const getWaitingEmails = (page: number, pageSize: number) =>
  apiRequest<Page<WaitingEmail>>(`/emails/waiting?${paged(page, pageSize)}`);

/** A mailbox that a new message can leave from. */
export interface EmailSender {
  id: string;
  from_address: string;
  domain_id: string;
}

export interface CustomerEmails {
  customer: EmailCustomer;
  senders: EmailSender[];
  data: EmailItem[];
}

export const getCustomerEmails = (customerId: string) =>
  apiRequest<CustomerEmails>(`/emails/customers/${customerId}`);

export const linkEmail = (id: string, customer_id: string) =>
  apiRequest<{ linked: number }>(`/emails/${id}/link`, { method: 'POST', body: JSON.stringify({ customer_id }) });

/** `client_id` stays the same when a reply is tried again, so it is never sent twice. */
export const replyToEmail = (id: string, body: { client_id: string; text: string }) =>
  apiRequest<EmailItem>(`/emails/${id}/reply`, { method: 'POST', body: JSON.stringify(body) });

export const writeEmail = (
  customerId: string,
  body: { client_id: string; mailbox_id: string; to: string; subject: string; text: string },
) => apiRequest<EmailItem>(`/emails/customers/${customerId}`, { method: 'POST', body: JSON.stringify(body) });

/** `index` null: the original e-mail. */
export const downloadEmailFile = (id: string, index: number | null) =>
  apiDownloadBlob(`/emails/${id}/${index === null ? 'original' : `attachments/${index}`}`);

export async function searchEmailCustomers(query: string): Promise<EmailCustomer[]> {
  const { data } = await apiRequest<{ data: EmailCustomer[] }>('/customers/search', {
    method: 'POST', body: JSON.stringify({ query }),
  });
  return data;
}

export interface Mailbox {
  id: string;
  domain_id: string;
  imap_host: string;
  imap_port: number;
  smtp_host: string;
  smtp_port: number;
  username: string;
  from_name: string | null;
  from_address: string;
  is_active: boolean;
  /** The employees who use it, besides administrators. Null: everyone in its domain. */
  user_ids: string[] | null;
  error: 'login' | 'connection' | 'password_unreadable' | null;
  synced_at: string | null;
}

export type MailboxInput = Omit<Mailbox, 'id' | 'error' | 'synced_at' | 'from_name' | 'domain_id'> & {
  domain_id?: string;
  from_name: string;
  password?: string;
};

export const getMailboxes = () => apiRequest<Mailbox[]>('/email-mailboxes');

export const saveMailbox = (id: string | null, body: Partial<MailboxInput>) =>
  apiRequest<Mailbox>(id ? `/email-mailboxes/${id}` : '/email-mailboxes', { method: id ? 'PUT' : 'POST', body: JSON.stringify(body) });

export const deleteMailbox = (id: string) => apiRequest<void>(`/email-mailboxes/${id}`, { method: 'DELETE' });
