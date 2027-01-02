import { BadRequestException, ConflictException } from '@nestjs/common';
import { Types } from 'mongoose';
import { openTestDatabase, TestDatabase } from '../../test/support/database';
import { Customer } from '../modules/customers/entities/customer.entity';
import { LeadNote, LeadNoteType } from '../modules/leads/entities/lead-note.entity';
import { Lead } from '../modules/leads/entities/lead.entity';
import { OrderItem } from '../modules/orders/entities/order-item.entity';
import { Order } from '../modules/orders/entities/order.entity';
import { Payment } from '../modules/orders/entities/payment.entity';
import { Tenant } from '../modules/tenants/entities/tenant.entity';
import { User } from '../modules/users/entities/user.entity';
import {
  Contains,
  In,
  LessThan,
  MoreThanOrEqual,
  Not,
  Repository,
  runAsSystem,
  runAsTenant,
  Where,
} from './index';

describe('the MongoDB layer', () => {
  let db: TestDatabase;
  let a: Tenant;
  let b: Tenant;
  let customers: Repository<Customer>;
  let leads: Repository<Lead>;
  let users: Repository<User>;
  let orders: Repository<Order>;

  beforeAll(async () => {
    db = await openTestDatabase();
    customers = db.repository(Customer);
    leads = db.repository(Lead);
    users = db.repository(User);
    orders = db.repository(Order);
  });
  afterAll(() => db?.close());
  beforeEach(async () => {
    a = await db.tenant();
    b = await db.tenant();
  });

  describe('keeps companies apart', () => {
    let own: Customer;
    let foreign: Customer;
    beforeEach(async () => {
      own = await db.customer(a.id, { name: 'Own' });
      foreign = await db.customer(b.id, { name: 'Foreign' });
    });

    it('in every read, even when the query forgets the company', async () => {
      await runAsTenant(a.id, async () => {
        expect((await customers.find()).map((item) => item.name)).toEqual(['Own']);
        expect(await customers.findOne({ where: { id: foreign.id } })).toBeNull();
        expect(await customers.count()).toBe(1);
        expect((await customers.findAndCount())[1]).toBe(1);
        const groups = await customers.aggregate<{ _id: string }>({}, [{ $group: { _id: '$name' } }]);
        expect(groups).toEqual([{ _id: 'Own' }]);
      });
    });

    it('when the query names the other company', async () => {
      await runAsTenant(a.id, async () => {
        expect(await customers.find({ where: { tenant_id: b.id } })).toEqual([]);
        expect(await customers.find({ where: [{ name: 'Own' }, { tenant_id: b.id }] })).toHaveLength(1);
      });
    });

    it('in every write', async () => {
      await runAsTenant(a.id, async () => {
        expect((await customers.update(foreign.id, { name: 'Taken' })).affected).toBe(0);
        expect((await customers.update({}, { city: 'Detroit' })).affected).toBe(1);
        expect((await customers.delete(foreign.id)).affected).toBe(0);
        foreign.name = 'Taken';
        await expect(customers.save(foreign)).rejects.toThrow();
        await expect(customers.save(customers.create({ ...own, id: undefined, tenant_id: b.id }))).rejects.toThrow();
        own.tenant_id = b.id;
        await expect(customers.save(own)).rejects.toThrow('another company');
      });
      const stored = await customers.findOne({ where: { id: foreign.id, tenant_id: b.id } });
      expect(stored).toMatchObject({ name: 'Foreign', city: 'Dearborn' });
    });

    it('when a record refers to one of another company', async () => {
      await expect(leads.save(leads.create({ tenant_id: a.id, customer_id: foreign.id }))).rejects.toThrow(
        BadRequestException,
      );
      const lead = await db.lead(a.id, own.id);
      await expect(leads.update({ tenant_id: a.id, id: lead.id }, { customer_id: foreign.id })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('and refuses queries that say nothing about the company', async () => {
      await expect(customers.find()).rejects.toThrow('must name one company');
      await expect(customers.delete(own.id)).rejects.toThrow('must name one company');
      await expect(customers.find({ where: [{ tenant_id: a.id }, { tenant_id: b.id }] })).rejects.toThrow();
      await expect(customers.model.find()).rejects.toThrow('runAsTenant');
      await expect(customers.clear()).rejects.toThrow();
      const both = await runAsSystem(() => customers.find({ where: { id: In([own.id, foreign.id]) } }));
      expect(both).toHaveLength(2);
    });
  });

  describe('finds records', () => {
    it('by the comparisons that services use', async () => {
      await db.customer(a.id, { name: 'Ahmad (VIP)', email: null, city: 'Dearborn' });
      await db.customer(a.id, { name: 'sara', email: 's@x.test', city: 'Warren' });
      const names = async (where: Where<Customer>) =>
        (await customers.find({ where: { tenant_id: a.id, ...where }, order: { name: 'ASC' } })).map(
          (item) => item.name,
        );
      expect(await names({ name: 'SARA' })).toEqual(['sara']);
      expect(await names({ name: Contains('(vip') })).toEqual(['Ahmad (VIP)']);
      expect(await names({ name: Contains('.') })).toEqual([]);
      expect(await names({ email: null })).toEqual(['Ahmad (VIP)']);
      expect(await names({ email: Not(null) })).toEqual(['sara']);
      expect(await names({ city: Not(In(['Warren'])) })).toEqual(['Ahmad (VIP)']);
      expect(await names({ city: In([]) })).toEqual([]);
      expect(await names({ or: [{ city: 'warren' }, { email: null }] })).toEqual(['Ahmad (VIP)', 'sara']);
      expect(await names({ or: [] })).toEqual([]);
      expect(await names({ created_at: [MoreThanOrEqual(new Date(0)), LessThan(new Date(1))] })).toEqual([]);
    });

    it('never by operators or objects that a client sends', async () => {
      const where = { tenant_id: a.id, name: { $ne: null } } as unknown as Where<Customer>;
      await expect(customers.find({ where })).rejects.toThrow('cannot be compared with an object');
      await expect(
        customers.find({ where: { tenant_id: a.id, name: undefined } }),
      ).rejects.toThrow('no value');
      await expect(
        customers.find({ where: { tenant_id: a.id, nme: 'x' } as unknown as Where<Customer> }),
      ).rejects.toThrow('Unknown field');
    });

    it('returns nothing for a malformed ID', async () => {
      expect(await customers.findOne({ where: { id: 'x', tenant_id: a.id } })).toBeNull();
      expect(await customers.count({ where: { tenant_id: a.id, id: In(['x']) } })).toBe(0);
    });

    it('in pages with a total and a stable order', async () => {
      for (let i = 0; i < 5; i++) await db.customer(a.id, { name: `N${i}`, city: 'Same' });
      const [page, total] = await customers.findAndCount({
        where: { tenant_id: a.id },
        order: { city: 'ASC' },
        skip: 2,
        take: 2,
      });
      expect(total).toBe(5);
      expect(page.map((item) => item.name)).toEqual(['N2', 'N3']);
    });

    it('with their relations in order, and without hidden fields', async () => {
      const user = await db.user(a.id, { name: 'Writer' });
      const customer = await db.customer(a.id);
      const lead = await db.lead(a.id, customer.id, { assigned_to: user.id });
      for (const [content, day] of [['second', 2], ['first', 1]] as const)
        await db.save(LeadNote, {
          tenant_id: a.id,
          lead_id: lead.id,
          author_id: user.id,
          type: LeadNoteType.GENERAL,
          content,
          created_at: new Date(day),
        });
      const found = await leads.findOne({
        where: { id: lead.id, tenant_id: a.id },
        relations: { notes: { author: true } },
        order: { notes: { created_at: 'ASC' } },
      });
      expect(found).toBeInstanceOf(Lead);
      expect(found!.notes.map((note) => note.content)).toEqual(['first', 'second']);
      expect(found!.notes[0].author!.name).toBe('Writer');
      expect(found!.customer).toMatchObject({ id: customer.id, name: customer.name });
      expect(found!.assignedTo!.name).toBe('Writer');
      expect(found!.assignedTo!.password_hash).toBeUndefined();
      expect(found!.closedByUser).toBeNull();
      expect(typeof found!.customer_id).toBe('string');
      expect((await users.findOne({ where: { id: user.id, tenant_id: a.id } }))!.password_hash).toBe('hash');
    });

    it('with only the selected fields', async () => {
      const { id } = await db.user(a.id, { name: 'Only' });
      const [user] = await users.find({ where: { id, tenant_id: a.id }, select: { id: true, name: true } });
      expect(user).toEqual({ id, name: 'Only' });
    });
  });

  describe('stores records', () => {
    it('with defaults, dates, text IDs and rounded amounts', async () => {
      const customer = await db.customer(a.id, { lat: 42.123456789 });
      expect(customer.id).toMatch(/^[0-9a-f]{24}$/);
      expect(customer).toMatchObject({ country: null, email: null, lat: 42.1234568 });
      expect(customer.created_at).toBeInstanceOf(Date);
      const order = await db.order(a.id, customer.id, { price: '10.005' as unknown as number });
      expect(order.price).toBe(10.01);
      expect((await orders.findOne({ where: { id: order.id, tenant_id: a.id } }))!.price).toBe(10.01);
      const raw = await runAsSystem(async () =>
        orders.model.findOne({ _id: order.id }).lean<Record<string, unknown>>().exec(),
      );
      expect(raw!.customer_id).toBeInstanceOf(Types.ObjectId);
    });

    it('writing only what changed, so that two people do not undo each other', async () => {
      const { id } = await db.customer(a.id, { name: 'Old', city: 'Old' });
      const load = () => customers.findOne({ where: { id, tenant_id: a.id } });
      const [first, second] = [(await load())!, (await load())!];
      first.name = 'New';
      second.city = 'New';
      await customers.save([first, second]);
      expect(await load()).toMatchObject({ name: 'New', city: 'New' });
      expect((await load())!.updated_at.getTime()).toBeGreaterThanOrEqual(first.created_at.getTime());
    });

    it('refusing missing, invalid and repeated values', async () => {
      await expect(db.customer(a.id, { name: undefined })).rejects.toThrow('name');
      const user = await db.user(a.id);
      await expect(users.update({ id: user.id, tenant_id: a.id }, { role: 'owner' as never })).rejects.toThrow();
      await expect(db.user(a.id, { email: user.email.toUpperCase() })).rejects.toMatchObject({ code: 11000 });
      await expect(db.user(b.id, { email: user.email })).resolves.toBeDefined();
    });
  });

  describe('deletes records', () => {
    it('together with what belongs to them', async () => {
      const customer = await db.customer(a.id);
      const order = await db.order(a.id, customer.id);
      const child = { tenant_id: a.id, order_id: order.id };
      await db.item(order, await db.service(a.id));
      await db.save(Payment, { ...child, amount: 5, payment_method: 'cash', invoice_number: 'I1' });
      await expect(customers.remove(customer)).rejects.toThrow(ConflictException);
      await orders.remove(order);
      expect(await db.repository(OrderItem).count({ where: { tenant_id: a.id } })).toBe(0);
      expect(await db.repository(Payment).count({ where: { tenant_id: a.id } })).toBe(0);
      await customers.remove(customer);
      expect(await customers.count({ where: { tenant_id: a.id } })).toBe(0);
    });

    it('finds a value among others in a list', async () => {
      const [first, second] = [await db.domain(a.id), await db.domain(a.id)];
      const many = await db.customer(a.id, { domain_ids: [first.id, second.id], other_emails: ['one@x.test', 'two@x.test'] });
      const found = async (where: object) => (await customers.find({ where: { tenant_id: a.id, ...where } })).map(({ id }) => id);
      for (const where of [
        { other_emails: 'two@x.test' }, { other_emails: In(['two@x.test', 'none']) }, { other_emails: Contains('two@') },
        { domain_ids: second.id }, { domain_ids: In([second.id]) },
      ]) expect(await found(where)).toEqual([many.id]);
      for (const where of [{ other_emails: 'three@x.test' }, { domain_ids: In([many.id, 'x']) }, { domain_ids: 'x' }]) expect(await found(where)).toEqual([]);
      expect(await found({ other_emails: Not(In(['two@x.test'])) })).not.toContain(many.id);
    });

    it('and clears references to a deleted user', async () => {
      const boss = await db.user(a.id);
      const lead = await db.lead(a.id, (await db.customer(a.id)).id, { assigned_to: boss.id });
      await users.remove(boss);
      expect((await leads.findOne({ where: { id: lead.id, tenant_id: a.id } }))!.assigned_to).toBeNull();
    });
  });

  describe('runs transactions', () => {
    it('that leave nothing behind when they fail, and can be tried again', async () => {
      const customer = await db.customer(a.id, { name: 'Before' });
      const change = (fail: boolean) =>
        customers.transaction(async () => {
          customer.name = 'After';
          await customers.save(customer);
          await db.order(a.id, customer.id);
          if (fail) throw new Error('stop');
        });
      await expect(change(true)).rejects.toThrow('stop');
      const stored = () => customers.findOne({ where: { id: customer.id, tenant_id: a.id } });
      expect((await stored())!.name).toBe('Before');
      expect(await orders.count({ where: { tenant_id: a.id } })).toBe(0);
      await change(false);
      expect((await stored())!.name).toBe('After');
      expect(await orders.count({ where: { tenant_id: a.id } })).toBe(1);
    });

    it('one after the other when they change the same record', async () => {
      const { id } = await db.customer(a.id, { name: '0' });
      const increase = () =>
        customers.transaction(async () => {
          const customer = (await customers.findOne({ where: { id, tenant_id: a.id } }))!;
          customer.name = String(Number(customer.name) + 1);
          await customers.save(customer);
        });
      await Promise.all([increase(), increase(), increase()]);
      expect((await customers.findOne({ where: { id, tenant_id: a.id } }))!.name).toBe('3');
    });
  });
});
