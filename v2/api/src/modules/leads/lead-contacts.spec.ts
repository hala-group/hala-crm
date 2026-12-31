import * as ExcelJS from 'exceljs';
import { JwtService } from '@nestjs/jwt';
import { startTestApp } from '../../../test/support/app';
import { Service } from '../domains/entities/service.entity';
import { Domain } from '../domains/entities/domain.entity';
import { Conversation } from '../inbox/entities/conversation.entity';
import { AuditLog } from '../audit-log/entities/audit-log.entity';
import { User, UserRole } from '../users/entities/user.entity';
import { WhatsappAccount } from '../whatsapp/entities/whatsapp-account.entity';
import { Lead, LeadStage } from './entities/lead.entity';
import { LeadInterest } from './entities/lead-interest.entity';
import { LeadNote } from './entities/lead-note.entity';

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

describe('contacts, services and imports of leads', () => {
  let api: Awaited<ReturnType<typeof startTestApp>>;
  let tenant_id: string;
  let admin: User;
  let rep: User;
  let colleague: User;
  let visas: Domain;
  let software: Domain;
  let tourist: Service;
  let study: Service;
  let stopped: Service;
  let website: Service;

  beforeAll(async () => {
    api = await startTestApp();
  });
  afterAll(() => api?.close());
  beforeEach(async () => {
    const { db } = api;
    tenant_id = (await db.tenant()).id;
    admin = await db.user(tenant_id, { role: UserRole.ADMIN });
    [visas, software] = [await db.domain(tenant_id, { name: 'Visas' }), await db.domain(tenant_id, { name: 'Software' })];
    [rep, colleague] = [await db.user(tenant_id, {}, false), await db.user(tenant_id, {}, false)];
    for (const { id } of [rep, colleague]) await db.member(tenant_id, visas.id, id);
    const service = (domain: Domain, name: string, is_active = true) =>
      db.save(Service, { tenant_id, domain_id: domain.id, name, is_active });
    tourist = await service(visas, 'Tourist visa');
    study = await service(visas, 'Study visa');
    stopped = await service(visas, 'Old visa', false);
    website = await service(software, 'Website, basic');
  });

  const newLead = async (values: Partial<Lead> = {}) => {
    const customer = await api.db.customer(tenant_id, { domain_ids: [visas.id] });
    return api.db.lead(tenant_id, customer.id, { domain_id: visas.id, assigned_to: rep.id, ...values });
  };
  const contact = (lead: Lead, body: object, user = rep) =>
    api.request('POST', `/leads/${lead.id}/contacts`, user, { method: 'call', outcome: 'interested', ...body });
  const statuses = (lead: any) =>
    Object.fromEntries(lead.interests.map(({ service, status }: any) => [service.name, status]));

  it('stores a contact, two services and the next follow-up in one step, and keeps them in the history', async () => {
    const lead = await newLead({ follow_up_at: new Date(Date.now() - 1000), reminder_sent_at: new Date() });
    const follow_up_at = inDays(3);
    const { status, body } = await contact(lead, {
      note: ' Wants prices ', service_ids: [tourist.id, study.id], follow_up_at,
    });
    expect(status).toBe(201);
    expect(body.data).toMatchObject({
      stage: 'interested', follow_up_at, reminder_sent_at: null, reminder_note: 'Wants prices',
      notes: [{ type: 'call', outcome: 'interested', content: 'Wants prices', author_id: rep.id }],
    });
    expect(body.data.notes[0].service_names.toSorted()).toEqual(['Study visa', 'Tourist visa']);
    expect(statuses(body.data)).toEqual({ 'Tourist visa': 'interested', 'Study visa': 'interested' });
    expect(body.data.interests[0].added_by).toBe(rep.id);

    // The history keeps the old name, and one service was dropped.
    await api.request('PATCH', `/domains/${visas.id}/services/${study.id}`, admin, { name: 'University visa' });
    const second = (await contact(lead, { method: 'whatsapp', outcome: 'negotiating', service_ids: [study.id], follow_up_at: null })).body.data;
    expect(second).toMatchObject({ stage: 'negotiation', follow_up_at: null, reminder_note: null });
    expect(second.notes.map((note: LeadNote) => note.service_names.length)).toEqual([2, 1]);
    expect(second.notes[0].service_names).toContain('Study visa');
    expect(second.notes[1]).toMatchObject({ content: 'يتفاوض', service_names: ['University visa'] });
    expect(statuses(second)).toEqual({ 'Tourist visa': 'not_interested', 'University visa': 'interested' });

    // Without a list, services and follow-up stay.
    const third = (await contact(lead, { outcome: 'no_answer' })).body.data;
    expect(statuses(third)).toEqual(statuses(second));
    expect((await api.request('GET', '/leads', rep)).body.data[0].interests).toHaveLength(2);
    await vi.waitFor(async () =>
      expect(await api.database.repository(AuditLog).count({ where: { tenant_id, entity_id: lead.id } })).toBe(3));
  });

  it('asks for a service only when one was talked about and there is one to choose', async () => {
    const lead = await newLead();
    for (const outcome of ['no_answer', 'wrong_number', 'not_interested'])
      expect((await contact(lead, { outcome })).status).toBe(201);
    await api.request('PATCH', `/domains/${visas.id}/services/${tourist.id}`, admin, { is_active: false });
    await api.request('PATCH', `/domains/${visas.id}/services/${study.id}`, admin, { is_active: false });
    expect((await contact(lead, {})).status).toBe(201);
  });

  it('counts the open leads that wait for a follow-up', async () => {
    const past = { follow_up_at: new Date(Date.now() - 1000) };
    await newLead(past);
    await newLead({ ...past, stage: LeadStage.CLOSED });
    await newLead({ ...past, assigned_to: colleague.id });
    await newLead({ follow_up_at: new Date(inDays(1)) });
    await newLead();
    const total = async (user: User, due: string) =>
      (await api.request('GET', `/leads?due=${due}&pageSize=1`, user)).body.meta?.total;
    expect([await total(rep, 'true'), await total(admin, 'true'), await total(rep, 'false')]).toEqual([1, 2, 4]);
    expect((await api.request('GET', '/leads?due=maybe', rep)).status).toBe(400);
  });

  it('closes a lead that refuses, and opens it again when the interest returns', async () => {
    const lead = await newLead();
    await contact(lead, { service_ids: [tourist.id], follow_up_at: inDays(1) });
    const refused = (await contact(lead, { outcome: 'not_interested', note: 'Too expensive' })).body.data;
    expect(refused).toMatchObject({ stage: 'closed', close_reason: 'Too expensive', follow_up_at: null });
    expect(refused.notes.at(-1).service_names).toEqual(['Tourist visa']);
    expect(statuses(refused)).toEqual({ 'Tourist visa': 'not_interested' });
    const back = (await contact(lead, { service_ids: [tourist.id] })).body.data;
    expect(back).toMatchObject({ stage: 'interested', close_reason: null });
    expect(statuses(back)).toEqual({ 'Tourist visa': 'interested' });
  });

  it('refuses a contact that makes no sense, and stores nothing of it', async () => {
    const lead = await newLead();
    const refused = [
      {}, { outcome: 'negotiating', service_ids: [] }, { outcome: 'call_later', follow_up_at: inDays(1) },
      { service_ids: [website.id] }, { service_ids: [tourist.id, stopped.id] }, { service_ids: ['x'] },
      { outcome: 'call_later', service_ids: [tourist.id] }, { outcome: 'not_interested', follow_up_at: inDays(1) },
      { service_ids: [tourist.id], follow_up_at: inDays(-1) }, { outcome: 'happy' }, { method: 'status_change' },
    ];
    for (const body of refused) expect([body, (await contact(lead, body)).status]).toEqual([body, 400]);
    expect((await contact(lead, {}, colleague)).status).toBe(403);
    for (const entity of [LeadNote, LeadInterest])
      expect(await api.database.repository<LeadNote | LeadInterest>(entity).count({ where: { tenant_id } })).toBe(0);
    // A service that stopped later stays on the lead.
    await api.db.save(LeadInterest, { tenant_id, lead_id: lead.id, service_id: stopped.id });
    expect((await contact(lead, { service_ids: [stopped.id] })).status).toBe(201);
  });

  it('protects services in use, and removes one that was chosen by mistake', async () => {
    const lead = await newLead();
    await contact(lead, { service_ids: [tourist.id] });
    const path = `/domains/${visas.id}/services/${tourist.id}`;
    expect((await api.request('DELETE', path, admin)).status).toBe(409);
    expect((await api.request('PATCH', `/leads/${lead.id}`, admin, { domain_id: software.id, assigned_to: admin.id })).status).toBe(400);
    expect((await api.request('DELETE', `/leads/${lead.id}/services/${tourist.id}`, colleague)).status).toBe(403);
    const { body } = await api.request('DELETE', `/leads/${lead.id}/services/${tourist.id}`, rep);
    expect(body.data.interests).toEqual([]);
    expect(body.data.notes[0].service_names).toEqual(['Tourist visa']);
    expect((await api.request('DELETE', path, admin)).status).toBe(200);
  });

  it('makes a lead from a conversation in the domain of its number, once', async () => {
    const { db } = api;
    const account = await db.save(WhatsappAccount, { tenant_id, domain_id: visas.id, name: 'N' });
    const customer = await db.customer(tenant_id, { domain_ids: [visas.id], name: '+201000000001', phone: '+201000000001' });
    const conversation = await db.save(Conversation, {
      tenant_id, domain_id: visas.id, whatsapp_account_id: account.id, phone_number: customer.phone, customer_id: customer.id,
    });
    const start = (user: User, body: object = {}) =>
      api.request('POST', '/leads/from-conversation', user, { conversation_id: conversation.id, ...body });
    const outsider = await db.user(tenant_id, {}, false);
    await db.member(tenant_id, visas.id, outsider.id, []);
    expect((await start(outsider)).status).toBe(404);
    expect((await start(rep, { service_ids: [website.id] })).status).toBe(400);
    expect((await start(rep, { follow_up_at: inDays(-1) })).status).toBe(400);
    expect(await api.database.repository(Lead).count({ where: { tenant_id } })).toBe(0);

    const { body } = await start(rep, { name: 'Sara', service_ids: [tourist.id], note: 'Hi', follow_up_at: inDays(1) });
    expect(body).toMatchObject({
      is_new: true,
      data: {
        domain_id: visas.id, customer_id: customer.id, assigned_to: rep.id, stage: 'interested', source: 'whatsapp',
        customer: { name: 'Sara' }, notes: [{ content: 'Hi' }],
      },
    });
    expect(body.data.interests).toHaveLength(1);
    const { body: list } = await api.request('GET', '/inbox/conversations', rep);
    const [listed] = list.data;
    expect(listed.lead_id).toBe(body.data.id);

    expect((await start(rep)).body).toMatchObject({ is_new: false, data: { id: body.data.id } });
    // Whatever is entered the second time is added to the open lead.
    const more = (await start(rep, { service_ids: [study.id], note: 'Again' })).body;
    expect(more.is_new).toBe(false);
    expect(statuses(more.data)).toEqual({ 'Tourist visa': 'interested', 'Study visa': 'interested' });
    expect(more.data.notes.map(({ content }: LeadNote) => content)).toEqual(['Hi', 'Again']);
    expect(more.data.follow_up_at).toBe(body.data.follow_up_at);
    expect((await start(colleague)).status).toBe(409);
    await api.database.repository(Lead).update({ id: body.data.id, tenant_id }, { stage: LeadStage.CONVERTED });
    const next = (await start(colleague)).body;
    expect(next.is_new).toBe(true);
    expect(next.data.id).not.toBe(body.data.id);
  });

  describe('Excel', () => {
    const headers = 13;
    const upload = async (rows: (string | number)[][], user: User, fields: Record<string, string> = {}) => {
      const book = new ExcelJS.Workbook();
      const sheet = book.addWorksheet('x');
      sheet.addRow(Array.from({ length: headers }, (_, index) => `c${index}`));
      for (const [name, phone, domain = '', services = '', assignee = ''] of rows)
        sheet.addRow([name, phone, '', 'Cairo', 'مصر', '', '', '', assignee, '', '', domain, services]);
      const form = new FormData();
      form.append('file', new Blob([await book.xlsx.writeBuffer()]), 'leads.xlsx');
      for (const [key, value] of Object.entries(fields)) form.append(key, value);
      const token = new JwtService({ secret: process.env.JWT_SECRET }).sign({ sub: user.id, tenantId: tenant_id });
      const response = await fetch(`${api.url}/leads/bulk-import`, {
        method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form,
      });
      return { status: response.status, body: await response.json() };
    };
    const imported = async () =>
      Object.fromEntries((await api.request('GET', '/leads?pageSize=100', admin)).body.data.map((lead: any) => [
        lead.customer.name, [lead.domain_id, ...lead.interests.map(({ service }: any) => service.name).toSorted()],
      ]));

    it('puts each row into its domain with its services, and names the rows it refuses', async () => {
      const { status, body } = await upload([
        ['A', '+201000000011', ' visas ', 'tourist visa، Study  visa'],
        ['B', '+201000000012', 'Software', 'Website, basic'],
        ['C', '+201000000013', 'Visas', 'Website, basic'],
        ['D', '+201000000014', 'Cars'],
        ['E', '+201000000015'],
        ['F', '+201000000016', 'Visas', 'Old visa'],
        ['G', '+201000000017', 'Software', '', rep.name],
      ], admin);
      expect(status).toBe(201);
      expect(body).toMatchObject({ totalProcessed: 7, importedCount: 3, failedCount: 4 });
      expect(await imported()).toEqual({
        A: [visas.id, 'Study visa', 'Tourist visa'], B: [software.id, 'Website, basic'], G: [software.id],
      });
      for (const row of [4, 5, 6, 7]) expect(body.errors.filter((text: string) => text.startsWith(`الصف ${row}:`))).toHaveLength(1);
      expect(body.errors.some((text: string) => text.startsWith('الصف 8:') && text.includes('ليس عضواً'))).toBe(true);
    });

    it('uses the chosen domain for files made with the old template, and only domains of the user', async () => {
      const supervisor = await api.db.user(tenant_id, { role: UserRole.SALES_SUPERVISOR }, false);
      await api.db.member(tenant_id, visas.id, supervisor.id);
      const first = await upload([['A', '+201000000021'], ['B', '+201000000022', 'Software']], supervisor);
      expect(first.body).toMatchObject({ importedCount: 1, failedCount: 1 });
      expect((await upload([['C', '+201000000023']], admin, { domain_id: software.id })).body.importedCount).toBe(1);
      expect(await imported()).toEqual({ A: [visas.id], C: [software.id] });
      expect((await upload([['D', '+201000000024']], rep)).status).toBe(403);
    });

    it('offers a template that lists the domains and services in use', async () => {
      const token = new JwtService({ secret: process.env.JWT_SECRET }).sign({ sub: admin.id, tenantId: tenant_id });
      const response = await fetch(`${api.url}/leads/bulk-import-template`, { headers: { authorization: `Bearer ${token}` } });
      const book = new ExcelJS.Workbook();
      await book.xlsx.load(await response.arrayBuffer());
      const text = JSON.stringify(book.worksheets[1].getSheetValues());
      for (const name of ['Visas', 'Software', 'Tourist visa', 'Website, basic']) expect(text).toContain(name);
      expect(text).not.toContain('Old visa');
      expect(book.worksheets[0].getRow(1).cellCount).toBe(headers);
      // The samples can be imported as they are.
      const form = new FormData();
      form.append('file', new Blob([await book.xlsx.writeBuffer()]), 'leads.xlsx');
      const result = await fetch(`${api.url}/leads/bulk-import`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form });
      expect(await result.json()).toMatchObject({ importedCount: 2, failedCount: 0 });
    });
  });
});
