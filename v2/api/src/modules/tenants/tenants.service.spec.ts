import sharp from 'sharp';
import { openTestDatabase, TestDatabase } from '../../../test/support/database';
import { fileStore } from '../../common/storage';
import { AuditLogService } from '../audit-log/audit-log.service';
import { Order } from '../orders/entities/order.entity';
import { Domain } from '../domains/entities/domain.entity';
import { Tenant } from './entities/tenant.entity';
import { TenantsService } from './tenants.service';

describe('invoice data of a company', () => {
  let db: TestDatabase;
  let service: TenantsService;
  const log = vi.fn(async (..._args: unknown[]) => null);

  beforeAll(async () => {
    db = await openTestDatabase();
    service = new TenantsService(db.repository(Tenant), db.repository(Order), { log } as unknown as AuditLogService);
  });
  afterAll(() => db?.close());

  const noDomain = {} as Domain;

  it('takes what a domain has of its own, and the rest from the company', async () => {
    const { id } = await db.tenant({ invoice_name: 'هلا', invoice_address: 'القاهرة' });
    expect(await service.seller(id, { invoice_name: 'هلا للسفر', invoice_address: null, invoice_phone: '123' } as Domain))
      .toMatchObject({ name: 'هلا للسفر', address: 'القاهرة', phone: '123', email: null });
  });

  it('comes from the settings, and is the name and the Hala logo before anything is entered', async () => {
    const { id, name } = await db.tenant();
    const first = await service.seller(id, noDomain);
    expect(first).toMatchObject({ name, address: null, phone: null, footer: null });
    expect((await sharp(first.logo!).metadata()).format).toBe('png');

    await service.update(id, { invoice_name: 'هلا', invoice_address: 'القاهرة', invoice_footer: 'شكراً' }, 'u');
    expect(await service.seller(id, noDomain)).toMatchObject({ name: 'هلا', address: 'القاهرة', footer: 'شكراً' });
    expect(log.mock.lastCall![1]).toMatchObject({ module: 'settings', new_values: { invoice_name: 'هلا' } });
    log.mockClear();
    await service.update(id, { invoice_name: 'هلا' }, 'u');
    expect(log).not.toHaveBeenCalled();
  });

  it('takes a logo as PNG, and removes the file of the old one', async () => {
    const { id } = await db.tenant();
    const webp = await sharp({ create: { width: 1200, height: 300, channels: 3, background: '#123456' } }).webp().toBuffer();
    const { logo_url } = await service.setLogo(id, webp, 'u');
    const file = service.logoFile(logo_url!.split('/').pop()!);
    expect(await sharp((await service.seller(id, noDomain)).logo!).metadata()).toMatchObject({ format: 'png', width: 800, height: 200 });
    expect((await service.removeLogo(id, 'u')).logo_url).toBeNull();
    expect(await fileStore().read(file)).toBeNull();
    await expect(service.setLogo(id, Buffer.from('<svg/>'), 'u')).rejects.toThrow('PNG');
    expect(() => service.logoFile('../secret.png')).toThrow();
  });
});
