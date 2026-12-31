import { countryOfPhone } from '../../common/utils/countries';
import { Injectable } from '@nestjs/common';
import { acrossDomains, In, InjectRepository, Repository } from '../../database';
import { addToDomain } from '../customers/customer-domains';
import { Customer } from '../customers/entities/customer.entity';
import { Conversation, ConversationChannelType, ConversationStatus } from '../inbox/entities/conversation.entity';
import { WhatsappAccount } from './entities/whatsapp-account.entity';

/** WhatsApp sometimes hides the number of a customer and gives only this identity. */
const hiddenNumber = /^lid:\d+$/;

/** Finds or starts the conversation of a customer with a number. Shared by the API and the engine. */
@Injectable()
export class ConversationOpener {
  constructor(
    @InjectRepository(Conversation)
    private readonly conversations: Repository<Conversation>,
    @InjectRepository(Customer)
    private readonly customers: Repository<Customer>,
  ) {}

  /** The conversation starts in the current domain of the number. */
  async open(account: WhatsappAccount, phone: string, contactName = ''): Promise<Conversation> {
    const tenantId = account.tenant_id;
    const digits = phone.replace(/[^0-9]/g, '');
    const address = hiddenNumber.test(phone) ? phone : `+${digits}`;
    const phoneNumbers = In(hiddenNumber.test(phone) ? [phone] : [digits, address]);
    const name = contactName.trim();
    const isPlaceholder = !name || name === '.';

    return acrossDomains(async () => {
      const find = () =>
        this.conversations.findOne({
          where: { tenant_id: tenantId, whatsapp_account_id: account.id, phone_number: phoneNumbers },
          relations: { customer: true },
        });
      const existing = await find();
      let customer =
        existing?.customer ??
        (await this.customers.findOne({ where: { tenant_id: tenantId, phone: phoneNumbers } }));

      if (!customer) {
        const country = countryOfPhone(address);
        customer = await this.customers.save(
          this.customers.create({
            tenant_id: tenantId,
            domain_ids: [account.domain_id],
            name: isPlaceholder ? address : name,
            phone: address,
            country: country?.code ?? null,
            timezone: country?.timezone ?? null,
            source: 'WhatsApp',
          }),
        );
      } else {
        const current = (customer.name || '').trim();
        if (!isPlaceholder && (!current || current.startsWith('عميل') || [address, digits].includes(current))) {
          customer.name = name;
          await this.customers.save(customer);
        }
        await addToDomain(this.customers, customer, existing?.domain_id ?? account.domain_id);
      }
      if (existing) return existing;

      try {
        return await this.conversations.save(
          this.conversations.create({
            tenant_id: tenantId,
            domain_id: account.domain_id,
            phone_number: address,
            customer_id: customer.id,
            channel_type: ConversationChannelType.WHATSAPP,
            whatsapp_account_id: account.id,
            status: ConversationStatus.OPEN,
            last_message_at: new Date(),
            unread_count: 0,
          }),
        );
      } catch (error: any) {
        // Another message of the same customer opened it a moment ago.
        const opened = error?.code === 11000 ? await find() : null;
        if (!opened) throw error;
        return opened;
      }
    });
  }
}
