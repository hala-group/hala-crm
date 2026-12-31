import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { acrossDomains, Contains, currentGrants, In, InjectRepository, Repository, Where } from '../../database';
import { addToDomain } from './customer-domains';
import { Customer } from './entities/customer.entity';
import { Order } from '../orders/entities/order.entity';
import { GeoService } from '../geo/geo.service';
import { CreateCustomerDto } from './dto/create-customer.dto';
import { UpdateCustomerDto } from './dto/update-customer.dto';
import { CustomerQueryDto } from './dto/customer-query.dto';
import { CustomerSearchDto } from './dto/customer-search.dto';
import { PaginatedResult } from '../../common/dto/pagination.dto';

function computeDeterministicSpread(id: string): { dLat: number; dLng: number } {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  const angle = ((hash % 360) * Math.PI) / 180;
  const radius = 0.0018 + ((hash % 17) / 17) * 0.0022;
  return {
    dLat: Math.sin(angle) * radius,
    dLng: Math.cos(angle) * radius,
  };
}

/** A customer as entered with an order. */
type OrderCustomer = Pick<CreateCustomerDto, 'phone'> & Partial<CreateCustomerDto>;

@Injectable()
export class CustomersService {
  constructor(
    @InjectRepository(Customer)
    private readonly customerRepository: Repository<Customer>,
    @Optional()
    @InjectRepository(Order)
    private readonly orderRepository?: Repository<Order>,
    @Optional()
    private readonly geoService?: GeoService,
  ) {}

  /**
   * إنشاء عميل جديد. يظهر في المجالات المحددة، أو في مجالات المستخدم إن لم تُحدد
   */
  async create(
    tenantId: string,
    createDto: CreateCustomerDto,
    domainIds: string[] = (currentGrants() ?? []).map(({ domainId }) => domainId),
  ): Promise<Customer> {
    if (currentGrants()?.length === 0)
      throw new BadRequestException('لا يوجد مجال متاح لك؛ يرجى مراجعة مدير النظام');
    const resolved =
      this.geoService && (createDto.lat == null || createDto.lng == null)
        ? await this.geoService.resolveLocation({
            address: createDto.address,
            city: createDto.city,
            country: createDto.country,
            phone: createDto.phone,
            lat: createDto.lat,
            lng: createDto.lng,
          })
        : null;

    const customer = this.customerRepository.create({
      ...createDto,
      ...(resolved?.resolved
        ? {
            city: createDto.city || resolved.city,
            country: resolved.country,
            timezone: resolved.timezone,
            lat: createDto.lat ?? resolved.lat,
            lng: createDto.lng ?? resolved.lng,
          }
        : {}),
      tenant_id: tenantId,
      domain_ids: domainIds,
    });
    return this.customerRepository.save(customer);
  }

  /**
   * استرجاع قائمة العملاء مع Pagination وفلترة اختيارية
   */
  async findAll(
    tenantId: string,
    query: CustomerQueryDto,
  ): Promise<PaginatedResult<Customer>> {
    const page = query.page || 1;
    const pageSize = query.pageSize || 20;
    const skip = (page - 1) * pageSize;

    const allowedSortFields = ['name', 'city', 'created_at', 'updated_at'];
    const sortBy = allowedSortFields.includes(query.sortBy)
      ? query.sortBy
      : 'created_at';
    const sortOrder = query.sortOrder || 'DESC';

    const where: Where<Customer> = { tenant_id: tenantId };
    if (query.city) where.city = query.city;
    if (query.source) where.source = query.source;

    const [data, total] = await this.customerRepository.findAndCount({
      where,
      order: { [sortBy]: sortOrder },
      skip,
      take: pageSize,
    });

    return {
      data,
      meta: {
        total,
        page,
        pageSize,
        totalPages: Math.ceil(total / pageSize) || 1,
      },
    };
  }

  /**
   * بحث آمن عن العملاء عبر POST body (لحماية أرقام الهواتف والعناوين الحساسة)
   */
  async search(
    tenantId: string,
    searchDto: CustomerSearchDto,
  ): Promise<Customer[]> {
    const limit = searchDto.limit || 20;
    const matches = Contains(searchDto.query.trim());

    return this.customerRepository.find({
      where: {
        tenant_id: tenantId,
        or: [{ name: matches }, { phone: matches }, { email: matches }, { other_emails: matches }, { address: matches }, { city: matches }],
      },
      order: { created_at: 'DESC' },
      take: limit,
    });
  }

  /**
   * استرجاع تفاصيل عميل بالـ UUID مع التحقق من نطاق المستأجر
   */
  async findOne(tenantId: string, id: string): Promise<Customer> {
    const customer = await this.customerRepository.findOne({
      where: { id, tenant_id: tenantId },
    });

    if (!customer) {
      throw new NotFoundException(`العميل ذو المعرف "${id}" غير موجود`);
    }

    return customer;
  }

  /**
   * تحديث بيانات عميل
   */
  async update(
    tenantId: string,
    id: string,
    updateDto: UpdateCustomerDto,
  ): Promise<Customer> {
    const customer = await this.findOne(tenantId, id);
    await this.change(customer, updateDto);
    return this.customerRepository.save(customer);
  }

  /** Changes a customer without storing it, and looks up where a new address is. */
  async change(customer: Customer, updateDto: UpdateCustomerDto): Promise<void> {
    const locationChanged =
      updateDto.address !== undefined ||
      updateDto.city !== undefined ||
      updateDto.country !== undefined ||
      updateDto.phone !== undefined;

    if (updateDto.phone && this.geoService) updateDto.phone = await this.geoService.phone(customer.tenant_id, updateDto.phone);
    // The country follows a new phone number unless it is given.
    if (updateDto.phone && updateDto.phone !== customer.phone && !updateDto.country) customer.country = null;
    Object.assign(customer, updateDto);

    if (
      this.geoService &&
      updateDto.lat == null &&
      updateDto.lng == null &&
      (locationChanged || customer.lat == null || customer.lng == null)
    ) {
      const resolved = await this.geoService.resolveLocation({
        address: customer.address,
        city: customer.city,
        country: customer.country,
        phone: customer.phone,
      });
      if (resolved.resolved) {
        customer.lat = resolved.lat;
        customer.lng = resolved.lng;
        customer.country = resolved.country;
        customer.timezone = resolved.timezone;
        customer.city ||= resolved.city;
      }
    }
  }

  /** The customer with this phone number in any domain, or a new one. What is entered replaces what is known, except the name. */
  async forOrder(tenantId: string, domainId: string, input: OrderCustomer, lookUpAddress = true): Promise<Customer> {
    const phone = this.geoService ? await this.geoService.phone(tenantId, input.phone) : input.phone.trim();
    const { name, email, city, country, address, lat, lng } = input;
    const customer = await acrossDomains(() =>
      this.customerRepository.findOne({ where: { tenant_id: tenantId, phone: In([phone, input.phone.trim()]) } }),
    );
    if (!customer) {
      const known = lat != null && lng != null ? null : await this.geoService?.resolveLocation({
        address, city, country, phone, allowOnlineGeocode: lookUpAddress,
      });
      return this.create(tenantId, {
        name: name?.trim() || 'عميل جديد', phone, email: email?.trim() || undefined, city: city?.trim() || known?.city || undefined,
        country: country ?? known?.country ?? undefined, address: address?.trim() || undefined,
        lat: lat ?? known?.lat ?? undefined, lng: lng ?? known?.lng ?? undefined,
      }, [domainId]);
    }
    await addToDomain(this.customerRepository, customer, domainId);
    const changes: UpdateCustomerDto = {};
    if (name?.trim() && (!customer.name || customer.name.startsWith('عميل'))) changes.name = name.trim();
    if (email?.trim() && email.trim() !== customer.email) changes.email = email.trim();
    if (city?.trim() && city.trim() !== customer.city) changes.city = city.trim();
    if (country && country !== customer.country) changes.country = country;
    if (address?.trim() && address.trim() !== customer.address) changes.address = address.trim();
    if (lat != null && lng != null) Object.assign(changes, { lat, lng });
    if (Object.keys(changes).length === 0) return customer;
    if (lookUpAddress) await this.change(customer, changes);
    else Object.assign(customer, changes);
    return this.customerRepository.save(customer);
  }

  /**
   * حذف عميل
   */
  async remove(tenantId: string, id: string): Promise<void> {
    const customer = await this.findOne(tenantId, id);
    const own = currentGrants()?.map(({ domainId }) => domainId);
    if (own && customer.domain_ids.some((domainId) => !own.includes(domainId)))
      throw new ConflictException('لا يمكن حذف عميل له سجلات في مجال آخر');
    await this.customerRepository.remove(customer);
  }

  async hasOrdersOfLead(tenantId: string, leadId: string): Promise<boolean> {
    return !!(await this.orderRepository?.count({ where: { tenant_id: tenantId, lead_id: leadId } }));
  }

  /**
   * جلب نقاط العملاء لخريطة العملاء مع حل الإحداثيات تلقائياً للطلبات/العملاء أصحاب العناوين
   */
  async getMapPins(tenantId: string): Promise<any[]> {
    const customers = await this.customerRepository.find({ where: { tenant_id: tenantId } });

    if (customers.length === 0) {
      return [];
    }

    const customerIds = customers.map((c) => c.id);
    const orders = this.orderRepository
      ? await this.orderRepository.find({
          where: { tenant_id: tenantId, customer_id: In(customerIds) },
          relations: { items: true },
          order: { created_at: 'DESC' },
        })
      : [];

    const latestOrderByCustomer = new Map<string, Order>();
    for (const order of orders) {
      if (!latestOrderByCustomer.has(order.customer_id)) {
        latestOrderByCustomer.set(order.customer_id, order);
      }
    }

    if (latestOrderByCustomer.size === 0) {
      return [];
    }

    const updatesToPersist: Customer[] = [];
    const coordUsageCount = new Map<string, number>();

    const mappableCustomers: Array<{ customer: Customer; lat: number; lng: number }> = [];
    let onlineBackfillBudget = 10;

    for (const c of customers) {
      if (!latestOrderByCustomer.has(c.id)) {
        continue;
      }

      const hasCoords =
        c.lat !== null &&
        c.lat !== undefined &&
        c.lng !== null &&
        c.lng !== undefined &&
        Number.isFinite(Number(c.lat)) &&
        Number.isFinite(Number(c.lng));

      if (hasCoords) {
        mappableCustomers.push({ customer: c, lat: Number(c.lat), lng: Number(c.lng) });
        continue;
      }

      if (!this.geoService) continue;

      const allowOnline = Boolean(c.address?.trim() || c.city?.trim()) && onlineBackfillBudget > 0;
      if (allowOnline) onlineBackfillBudget--;

      const resolved = await this.geoService.resolveLocation({
        address: c.address,
        city: c.city,
        country: c.country,
        phone: c.phone,
        allowOnlineGeocode: allowOnline,
      });

      if (resolved.resolved && resolved.lat !== null && resolved.lng !== null) {
        c.lat = resolved.lat;
        c.lng = resolved.lng;
        c.country ??= resolved.country;
        c.timezone ??= resolved.timezone;
        c.city ||= resolved.city;
        updatesToPersist.push(c);
        mappableCustomers.push({ customer: c, lat: resolved.lat, lng: resolved.lng });
      }
    }

    if (updatesToPersist.length > 0) {
      // Persist resolved coordinates back to DB so future requests require zero resolution
      await this.customerRepository.save(updatesToPersist).catch(() => {});
    }

    for (const item of mappableCustomers) {
      const key = `${item.lat.toFixed(4)},${item.lng.toFixed(4)}`;
      coordUsageCount.set(key, (coordUsageCount.get(key) || 0) + 1);
    }

    return mappableCustomers.map(({ customer: c, lat, lng }) => {
      const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
      let finalLat = lat;
      let finalLng = lng;
      if ((coordUsageCount.get(key) || 0) > 1) {
        const offset = computeDeterministicSpread(c.id);
        finalLat += offset.dLat;
        finalLng += offset.dLng;
      }

      const order = latestOrderByCustomer.get(c.id);
      return {
        id: c.id,
        name: c.name,
        phone: c.phone || '',
        city: c.city || '',
        country: c.country || '',
        address: c.address || '',
        lat: Number(finalLat.toFixed(6)),
        lng: Number(finalLng.toFixed(6)),
        status: order?.status || null,
        order_id: order?.id || null,
        order_number: order?.order_number || null,
        total_amount: order?.total_amount ?? null,
        currency: order?.currency ?? null,
        services: (order?.items ?? []).map(({ name }) => name),
        renewed: Boolean(order?.renewed_by_id),
        expires_at: order?.expires_at ? order.expires_at.toISOString() : null,
      };
    });
  }
}
