import type { ConfigService } from '@nestjs/config';
import { SecretBox } from '../../common/utils/secret-box.util';
import type { EmailMailbox } from './entities/email.entities';

export class UnreadablePasswordError extends Error {}

/** A mailbox with its password readable, for `MailTransport`. */
export function accessOf(mailbox: EmailMailbox, config: ConfigService) {
  try {
    return { ...mailbox, password: new SecretBox(config.get<string>('WHATSAPP_ENCRYPTION_KEY')).decrypt(mailbox.password) };
  } catch {
    throw new UnreadablePasswordError('The password cannot be decrypted with WHATSAPP_ENCRYPTION_KEY');
  }
}
