import type { ConfigService } from '@nestjs/config';
import { SecretBox } from '../../common/utils/secret-box.util';
import type { SessionUser } from '../session/session.service';
import { UserRole } from '../users/entities/user.entity';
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

/** Whether the user may see the e-mail of a mailbox and send from it. Its domain is checked by every query itself. */
export const mayUse = ({ user_ids }: Pick<EmailMailbox, 'user_ids'>, { role, userId }: Pick<SessionUser, 'role' | 'userId'>): boolean =>
  role === UserRole.ADMIN || !user_ids || user_ids.includes(userId);
