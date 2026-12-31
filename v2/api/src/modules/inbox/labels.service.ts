import { Injectable } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { In, InjectRepository, Not, Repository } from '../../database';
import { WhatsappAccount } from '../whatsapp/entities/whatsapp-account.entity';
import { WhatsappLabel, WhatsappLabelChat } from '../whatsapp/entities/whatsapp-engine.entities';
import { Conversation } from './entities/conversation.entity';

export class LabelDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ description: 'The number whose phone has the label' })
  whatsapp_account_id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ description: 'One of the 20 colors of WhatsApp, from 0' })
  color: number;

  @ApiProperty({ type: [String] })
  conversation_ids: string[];
}

@Injectable()
export class LabelsService {
  constructor(
    @InjectRepository(WhatsappAccount) private readonly accounts: Repository<WhatsappAccount>,
    @InjectRepository(Conversation) private readonly conversations: Repository<Conversation>,
    @InjectRepository(WhatsappLabel) private readonly labels: Repository<WhatsappLabel>,
    @InjectRepository(WhatsappLabelChat) private readonly chats: Repository<WhatsappLabelChat>,
  ) {}

  /** The labels on the phones of the numbers that the user may open, with their conversations. */
  async findAll(tenant_id: string): Promise<LabelDto[]> {
    // Labels name no domain, so the numbers decide who may see them.
    const accounts = await this.accounts.find({ where: { tenant_id }, select: { id: true } });
    const own = { tenant_id, whatsapp_account_id: In(accounts.map(({ id }) => id)) };
    const labels = await this.labels.find({ where: { ...own, deleted: false, hidden: false, name: Not(null) }, order: { position: 'ASC' } });
    if (!labels.length) return [];
    const [chats, conversations] = await Promise.all([
      this.chats.find({ where: { ...own, label_id: In(labels.map(({ label_id }) => label_id)) } }),
      this.conversations.find({ where: own, select: { id: true, phone_number: true, whatsapp_account_id: true } }),
    ]);
    const place = (account: string, address: string) => `${account} ${address.replace(/^\+/, '')}`;
    const conversationAt = new Map(conversations.map((item) => [place(item.whatsapp_account_id, item.phone_number), item.id]));
    const chatsOf = Map.groupBy(chats, (chat) => `${chat.whatsapp_account_id} ${chat.label_id}`);
    return labels.map(({ id, whatsapp_account_id, label_id, name, color }) => {
      const found = (chatsOf.get(`${whatsapp_account_id} ${label_id}`) ?? [])
        .map(({ address }) => conversationAt.get(place(whatsapp_account_id, address)))
        .filter((conversation) => conversation !== undefined);
      return { id, whatsapp_account_id, name: name!, color, conversation_ids: [...new Set(found)] };
    });
  }
}
