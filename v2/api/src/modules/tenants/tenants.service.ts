import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import sharp from 'sharp';
import { fileStore } from '../../common/storage';
import { imageExtension } from '../../common/utils/image.util';
import { acrossDomains, InjectRepository, Repository } from '../../database';
import { AuditLogService } from '../audit-log/audit-log.service';
import { AuditLogAction } from '../audit-log/entities/audit-log.entity';
import { Order } from '../orders/entities/order.entity';
import { InvoiceSeller } from '../pdf/invoice';
import { UpdateTenantDto } from './dto/update-tenant.dto';
import { Tenant } from './entities/tenant.entity';

@Injectable()
export class TenantsService {
  constructor(
    @InjectRepository(Tenant) private readonly tenantsRepository: Repository<Tenant>,
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    private readonly auditLog: AuditLogService,
  ) {}

  async findAll(): Promise<Tenant[]> {
    return this.tenantsRepository.find();
  }

  async findOne(id: string): Promise<Tenant> {
    const tenant = await this.tenantsRepository.findOne({ where: { id } });
    if (!tenant) {
      throw new NotFoundException(`Tenant with ID ${id} not found`);
    }
    return tenant;
  }

  async create(tenantData: Partial<Tenant>): Promise<Tenant> {
    const tenant = this.tenantsRepository.create(tenantData);
    return this.tenantsRepository.save(tenant);
  }

  async update(id: string, updateData: UpdateTenantDto, actorId?: string): Promise<Tenant> {
    const tenant = await this.findOne(id);
    if (updateData.currency && updateData.currency !== tenant.currency) await this.assertNoOrders(id);
    const changed = (Object.keys(updateData) as (keyof UpdateTenantDto)[]).filter(
      (key) => String(tenant[key] ?? '') !== String(updateData[key] ?? ''),
    );
    const old_values = Object.fromEntries(changed.map((key) => [key, tenant[key]]));
    const new_values = Object.fromEntries(changed.map((key) => [key, updateData[key]]));
    Object.assign(tenant, updateData);
    await this.tenantsRepository.save(tenant);
    if (changed.length) this.record(tenant, actorId, 'تعديل بيانات الشركة وإعداداتها', { old_values, new_values });
    return tenant;
  }

  /** Reports add up the amounts of all orders, so they must share one currency. */
  private async assertNoOrders(tenant_id: string): Promise<void> {
    if (await acrossDomains(() => this.orders.count({ where: { tenant_id } })))
      throw new ConflictException('لا يمكن تغيير العملة بعد تسجيل طلبات بالعملة الحالية');
  }

  // ---------------------------------------------------------------- Invoices

  /** Stored as PNG, because the PDF cannot show WEBP. */
  async setLogo(id: string, content: Buffer, actorId: string): Promise<Tenant> {
    if (!imageExtension(content)) throw new BadRequestException('الشعار يجب أن يكون بصيغة PNG أو JPG أو WEBP');
    let png: Buffer;
    try {
      png = await sharp(content, { limitInputPixels: 40_000_000 })
        .rotate()
        .resize(800, 800, { fit: 'inside', withoutEnlargement: true })
        .png()
        .toBuffer();
    } catch {
      throw new BadRequestException('تعذرت قراءة ملف الشعار؛ جرّب صورة أخرى');
    }
    const tenant = await this.findOne(id);
    const name = `${randomUUID()}.png`;
    await fileStore().write(`logos/${name}`, png);
    return this.changeLogo(tenant, `/tenants/logos/${name}`, actorId, 'تغيير شعار الفاتورة');
  }

  /** Back to the logo of Hala. */
  async removeLogo(id: string, actorId: string): Promise<Tenant> {
    return this.changeLogo(await this.findOne(id), null, actorId, 'إزالة شعار الفاتورة');
  }

  private async changeLogo(tenant: Tenant, logo_url: string | null, actorId: string, description: string): Promise<Tenant> {
    const old = tenant.logo_url;
    tenant.logo_url = logo_url;
    await this.tenantsRepository.save(tenant);
    if (old) await fileStore().remove(`logos/${path.basename(old)}`);
    this.record(tenant, actorId, description);
    return tenant;
  }

  /** The stored file of a logo. */
  logoFile(name: string): string {
    if (!/^[0-9a-f-]{36}\.png$/.test(name)) throw new NotFoundException('الشعار غير موجود');
    return `logos/${name}`;
  }

  /** The company as invoices show it. */
  async seller(id: string): Promise<InvoiceSeller> {
    const tenant = await this.findOne(id);
    const logo = tenant.logo_url && (await fileStore().read(`logos/${path.basename(tenant.logo_url)}`));
    return {
      name: tenant.invoice_name || tenant.name,
      address: tenant.invoice_address,
      phone: tenant.invoice_phone,
      email: tenant.invoice_email,
      website: tenant.invoice_website,
      tax_number: tenant.invoice_tax_number,
      footer: tenant.invoice_footer,
      logo: logo || (await readFile(path.join(__dirname, '../../assets/hala-logo.png'))),
    };
  }

  private record(tenant: Tenant, user_id: string | undefined, description: string, values: object = {}): void {
    void this.auditLog.log(tenant.id, {
      user_id, module: 'settings', action: AuditLogAction.UPDATE, entity_type: 'tenant', entity_id: tenant.id, entity_name: tenant.name,
      description, ...values,
    });
  }
}
