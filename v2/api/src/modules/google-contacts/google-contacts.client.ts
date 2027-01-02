import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GoogleClient, GoogleError } from '../../common/google/google-client';

export const CONTACTS_SCOPE = 'https://www.googleapis.com/auth/contacts';
export const MY_CONTACTS = 'contactGroups/myContacts';
/** As many new contacts as Google takes at once. */
export const BATCH = 200;
/** Tells which customer a contact stands for. */
const CUSTOMER_KEY = 'hala_crm_customer';

export interface PersonValue {
  value?: string;
  type?: string;
  canonicalForm?: string;
}

/** A contact as Google sends it. */
export interface Person {
  resourceName: string;
  metadata?: { sources?: { type?: string; id?: string; etag?: string }[] };
  names?: { givenName?: string }[];
  phoneNumbers?: PersonValue[];
  emailAddresses?: PersonValue[];
  memberships?: { contactGroupMembership?: { contactGroupResourceName?: string } }[];
  clientData?: { key?: string; value?: string }[];
}

export interface ContactGroup {
  resourceName: string;
  etag?: string;
  name?: string;
  groupType?: string;
}

export interface ContactValues {
  /** Left out to keep the name that is there. */
  name?: string;
  phones: PersonValue[];
  emails: PersonValue[];
  groups: string[];
}

export const customerOf = ({ clientData }: Person): string | undefined => clientData?.find(({ key }) => key === CUSTOMER_KEY)?.value;

const bodyOf = ({ name, phones, emails, groups }: ContactValues) => ({
  ...(name === undefined ? {} : { names: [{ givenName: name }] }),
  phoneNumbers: phones.map(({ value, type }) => ({ value, type })),
  emailAddresses: emails.map(({ value, type }) => ({ value, type })),
  memberships: groups.map((contactGroupResourceName) => ({ contactGroupMembership: { contactGroupResourceName } })),
});

/** The requests to Google Contacts, with the OAuth client of Drive. Nothing outside this class knows their addresses. */
@Injectable()
export class GoogleContactsClient extends GoogleClient {
  protected apiUrl = 'https://people.googleapis.com/v1';

  constructor(config: ConfigService) {
    super(config, { id: 'GOOGLE_DRIVE_CLIENT_ID', secret: 'GOOGLE_DRIVE_CLIENT_SECRET', scope: CONTACTS_SCOPE });
  }

  async groups(access: string): Promise<ContactGroup[]> {
    const found: ContactGroup[] = [];
    for (let pageToken = ''; ; ) {
      const page = await this.call(access, 'GET', `/contactGroups?${new URLSearchParams({ pageSize: '1000', ...(pageToken && { pageToken }) })}`);
      found.push(...(page.contactGroups ?? []));
      if (!page.nextPageToken) return found.filter(({ groupType }) => groupType === 'USER_CONTACT_GROUP');
      pageToken = page.nextPageToken;
    }
  }

  createGroup(access: string, name: string): Promise<ContactGroup> {
    return this.call(access, 'POST', '/contactGroups', { contactGroup: { name } });
  }

  renameGroup(access: string, { resourceName, etag }: ContactGroup, name: string): Promise<ContactGroup> {
    return this.call(access, 'PUT', `/${resourceName}`, { contactGroup: { resourceName, etag, name }, updateGroupFields: 'name' });
  }

  /** A page of all contacts of the account, with what is needed to recognize them. */
  async list(access: string, pageToken: string | null): Promise<{ people: Person[]; next: string | null }> {
    const query = new URLSearchParams({ personFields: 'clientData,phoneNumbers', pageSize: '1000', ...(pageToken ? { pageToken } : {}) });
    const page = await this.call(access, 'GET', `/people/me/connections?${query}`);
    return { people: page.connections ?? [], next: page.nextPageToken ?? null };
  }

  get(access: string, resourceName: string): Promise<Person> {
    return this.call(access, 'GET', `/${resourceName}?${new URLSearchParams({ personFields: 'metadata,names,phoneNumbers,emailAddresses,memberships' })}`);
  }

  /** Google does not say in which order it answers; `customerOf` tells which is which. */
  async create(access: string, contacts: (ContactValues & { customer_id: string })[]): Promise<Person[]> {
    const { createdPeople } = await this.call(access, 'POST', '/people:batchCreateContacts', {
      contacts: contacts.map(({ customer_id, ...values }) => ({
        contactPerson: { ...bodyOf(values), clientData: [{ key: CUSTOMER_KEY, value: customer_id }] },
      })),
      readMask: 'clientData',
    });
    return (createdPeople ?? []).map(({ person }: { person?: Person }) => person).filter(Boolean);
  }

  /** `current` must have just been read, because Google refuses changes to an older state. */
  update(access: string, current: Person, values: ContactValues): Promise<Person> {
    const body = bodyOf(values);
    const query = new URLSearchParams({ updatePersonFields: Object.keys(body).join(','), personFields: 'metadata' });
    return this.call(access, 'PATCH', `/${current.resourceName}:updateContact?${query}`, {
      ...body, resourceName: current.resourceName, metadata: { sources: current.metadata?.sources?.filter(({ type }) => type === 'CONTACT') },
    });
  }

  remove(access: string, resourceName: string): Promise<void> {
    return this.call(access, 'DELETE', `/${resourceName}:deleteContact`);
  }

  /** This service names its reasons differently from the older ones. */
  protected override errorOf(status: number, body: any): GoogleError {
    const reasons = [body?.error?.status, ...(body?.error?.details ?? []).map(({ reason }: { reason?: string }) => reason)].filter(Boolean);
    const detail = `${status} ${reasons.join(' ')}`.trim();
    if (status === 403 && reasons.includes('SERVICE_DISABLED')) return new GoogleError('setup', detail);
    if (status === 403 && reasons.includes('ACCESS_TOKEN_SCOPE_INSUFFICIENT')) return new GoogleError('access', detail);
    // Someone changed the contact since it was read.
    if (status === 400 && reasons.includes('FAILED_PRECONDITION')) return new GoogleError('connection', detail);
    if (status === 400) return new GoogleError('refused', detail);
    const error = super.errorOf(status, body);
    return new GoogleError(error.kind, detail);
  }
}
