import type { WhatsAppConnection } from '../utils/whatsapp';
import { ENV } from '../config/env';
import { apiRequest } from './client';

export type ServiceType = 'one_time' | 'recurring';

export interface DomainService {
  id: string;
  domain_id: string;
  name: string;
  /** Explains the service to employees. */
  description?: string | null;
  /** A page about the service. */
  link?: string | null;
  type: ServiceType;
  duration_months?: number | null;
  default_price?: number | null;
  currency?: string | null;
  is_active: boolean;
}

export const INVOICE_FIELDS = [
  'invoice_name', 'invoice_address', 'invoice_phone', 'invoice_email', 'invoice_website', 'invoice_tax_number', 'invoice_footer',
] as const;

/** Printed on invoices of the domain; null for what the company has. */
export type DomainInvoice = Record<(typeof INVOICE_FIELDS)[number], string | null> & {
  /** The mailbox that invoices leave from by themselves. */
  invoice_mailbox_id: string | null;
};

export interface Domain extends Partial<DomainInvoice> {
  id: string;
  name: string;
  image_url?: string | null;
  invoice_logo_url?: string | null;
  color?: string | null;
  sort_order: number;
  is_active: boolean;
  services: DomainService[];
  /** Members of the domain. Admins reach every domain and are not listed here. */
  member_ids: string[];
}

/** WhatsApp numbers a user may work with inside one domain. */
export interface NumberAccess {
  all_accounts: boolean;
  account_ids: string[];
}

export interface UserDomainAccess extends NumberAccess {
  domain_id: string;
}

export interface DomainAccount {
  id: string;
  name: string;
  phone_number: string | null;
  status: 'active' | 'inactive';
  connection: WhatsAppConnection;
  is_default: boolean;
  /** Moved to another domain; its earlier conversations are still here. */
  moved: boolean;
  /** How many conversations it has in this domain. */
  conversations: number;
}

export interface DomainMember extends NumberAccess {
  user_id: string;
  name: string;
  role: string;
  is_active: boolean;
}

export interface DomainDetails extends Domain {
  accounts: DomainAccount[];
  members: DomainMember[];
}

export type DomainInput = Partial<Pick<Domain, 'name' | 'color' | 'sort_order' | 'is_active'>>;
export type ServiceInput = Partial<Omit<DomainService, 'id' | 'domain_id'>>;

function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  return apiRequest<T>(`/domains${path}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** Domains the current user can reach, with their services. */
export const getDomains = () => send<Domain[]>('GET', '');
export const getDomain = (id: string) => send<DomainDetails>('GET', `/${id}`);
export const createDomain = (dto: DomainInput) => send<Domain>('POST', '', dto);
export const updateDomain = (id: string, dto: DomainInput) => send<Domain>('PATCH', `/${id}`, dto);
export const deleteDomain = (id: string) => send<void>('DELETE', `/${id}`);

export function setDomainImage(id: string, file: File): Promise<Domain> {
  const body = new FormData();
  body.append('file', file);
  return apiRequest<Domain>(`/domains/${id}/image`, { method: 'POST', body });
}

export const setDomainInvoice = (id: string, dto: DomainInvoice) => send<Domain>('PUT', `/${id}/invoice`, dto);
export const removeDomainInvoiceLogo = (id: string) => send<Domain>('DELETE', `/${id}/invoice-logo`);
export function setDomainInvoiceLogo(id: string, file: File): Promise<Domain> {
  const body = new FormData();
  body.append('file', file);
  return apiRequest<Domain>(`/domains/${id}/invoice-logo`, { method: 'POST', body });
}

export const addDomainService = (id: string, dto: ServiceInput) =>
  send<DomainService>('POST', `/${id}/services`, dto);
export const updateDomainService = (id: string, serviceId: string, dto: ServiceInput) =>
  send<DomainService>('PATCH', `/${id}/services/${serviceId}`, dto);
export const deleteDomainService = (id: string, serviceId: string) =>
  send<void>('DELETE', `/${id}/services/${serviceId}`);

export const setDomainMember = (id: string, userId: string, { all_accounts, account_ids }: NumberAccess) =>
  send<unknown>('PUT', `/${id}/members/${userId}`, { all_accounts, account_ids });
export const removeDomainMember = (id: string, userId: string) =>
  send<void>('DELETE', `/${id}/members/${userId}`);

export const getUserDomains = (userId: string) => send<UserDomainAccess[]>('GET', `/users/${userId}`);
export const setUserDomains = (userId: string, domains: UserDomainAccess[]) =>
  send<UserDomainAccess[]>('PUT', `/users/${userId}`, { domains });

export function domainImageUrl(domain?: Pick<Domain, 'image_url'> | null): string | null {
  return domain?.image_url ? `${ENV.apiUrl}${domain.image_url}` : null;
}
