import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ConfigService } from '@nestjs/config';
import { type ContactGroup, GoogleContactsClient, MY_CONTACTS, type Person } from '../../src/modules/google-contacts/google-contacts.client';

/** Behaves like the parts of Google Contacts that the CRM uses, with two contacts a page. */
export async function googleContactsServer() {
  const people = new Map<string, Person>();
  const groups = new Map<string, ContactGroup>();
  const state = {
    requests: [] as string[],
    /** Answers the next request with this. */
    fail: null as { status: number; reason: string } | null,
    /** Makes the next contacts, but the answer does not arrive. */
    losesAnswer: false,
  };
  let count = 0;
  const touch = (person: Person) => {
    person.metadata = { sources: [{ type: 'CONTACT', id: person.resourceName, etag: `etag-${++count}` }, { type: 'PROFILE', id: 'x' }] };
    return person;
  };
  const store = (values: Partial<Person>) => {
    const resourceName = `people/c${++count}`;
    const person = touch({ memberships: [member(MY_CONTACTS)], ...values, resourceName });
    people.set(resourceName, person);
    return person;
  };
  const member = (contactGroupResourceName: string) => ({ contactGroupMembership: { contactGroupResourceName } });
  const addGroup = (name: string) => {
    const group = { resourceName: `contactGroups/g${++count}`, etag: `etag-${count}`, name, groupType: 'USER_CONTACT_GROUP' };
    groups.set(group.resourceName, group);
    return group;
  };

  const server = createServer((request, response) => {
    let text = '';
    request.on('data', (chunk) => (text += chunk));
    request.on('end', () => {
      const { method = '', url: path = '' } = request;
      const address = new URL(path, 'http://google.test');
      const answer = (status: number, content: unknown = {}) =>
        response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(content));
      const refuse = (status: number, reason: string) =>
        answer(status, { error: { code: status, status: reason, details: [{ reason }] } });
      if (path === '/token') return answer(200, { access_token: 'access', expires_in: 3600 });
      state.requests.push(`${method} ${path}`);
      if (state.fail) {
        const { status, reason } = state.fail;
        state.fail = null;
        return refuse(status, reason);
      }
      const body = text ? JSON.parse(text) : {};
      const name = address.pathname.slice(1).split(':')[0];

      if (address.pathname === '/contactGroups' && method === 'GET')
        return answer(200, { contactGroups: [{ resourceName: MY_CONTACTS, name: 'myContacts', groupType: 'SYSTEM_CONTACT_GROUP' }, ...groups.values()] });
      if (address.pathname === '/contactGroups') {
        if ([...groups.values()].some((group) => group.name === body.contactGroup.name)) return refuse(409, 'ALREADY_EXISTS');
        return answer(200, addGroup(body.contactGroup.name));
      }
      if (method === 'PUT') {
        const group = groups.get(name);
        if (!group || group.etag !== body.contactGroup.etag) return refuse(400, 'FAILED_PRECONDITION');
        return answer(200, Object.assign(group, { name: body.contactGroup.name, etag: `etag-${++count}` }));
      }
      if (address.pathname === '/people/me/connections') {
        const from = Number(address.searchParams.get('pageToken') ?? 0);
        const all = [...people.values()];
        return answer(200, { connections: all.slice(from, from + 2), ...(from + 2 < all.length ? { nextPageToken: String(from + 2) } : {}) });
      }
      if (address.pathname === '/people:batchCreateContacts') {
        const contacts = body.contacts.map(({ contactPerson }: { contactPerson: Person }) => contactPerson) as Person[];
        if (contacts.length > 200 || contacts.some(({ names }) => names?.[0]?.givenName === 'refused')) return refuse(400, 'INVALID_ARGUMENT');
        const made = contacts.map(store);
        if (state.losesAnswer) {
          state.losesAnswer = false;
          return request.socket.destroy();
        }
        return answer(200, { createdPeople: made.toReversed().map((person) => ({ person })) });
      }
      const person = people.get(name);
      if (!person) return refuse(404, 'NOT_FOUND');
      if (method === 'GET') return answer(200, person);
      if (method === 'DELETE') {
        people.delete(name);
        return answer(200);
      }
      if (body.metadata?.sources?.length !== 1 || body.metadata.sources[0].etag !== person.metadata!.sources![0].etag) return refuse(400, 'FAILED_PRECONDITION');
      const fields = address.searchParams.get('updatePersonFields')!.split(',') as (keyof Person)[];
      if (fields.includes('memberships') && !body.memberships.length) return refuse(400, 'INVALID_ARGUMENT');
      for (const field of fields) Object.assign(person, { [field]: body[field] });
      return answer(200, touch(person));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    state,
    client: (config: ConfigService): GoogleContactsClient =>
      new (class extends GoogleContactsClient {
        protected override apiUrl = url;
        protected override tokenUrl = `${url}/token`;
      })(config),
    add: store,
    people: () => [...people.values()].map((person) => ({
      ...person,
      labels: (person.memberships ?? []).map(({ contactGroupMembership }) => contactGroupMembership!.contactGroupResourceName!)
        .filter((group) => group === MY_CONTACTS || groups.has(group)).map((group) => groups.get(group)?.name ?? 'myContacts'),
    })),
    /** As a person would at Google. */
    edit(resourceName: string, values: Partial<Person>, label: string) {
      const person = people.get(resourceName)!;
      touch(Object.assign(person, values, { memberships: [...person.memberships!, member(addGroup(label).resourceName)] }));
    },
    remove: (resourceName: string) => people.delete(resourceName),
    removeGroup: (name: string) => groups.forEach((group, id) => group.name === name && groups.delete(id)),
    close: () => new Promise<void>((resolve) => void server.close(() => resolve())),
  };
}
