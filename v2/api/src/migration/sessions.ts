import type { SecretBox } from '../common/utils/secret-box.util';

/** The current system writes the parts of an encrypted key apart; `SecretBox` reads the same parts in one piece. */
export const sessionText = (value: string, secrets: SecretBox): string =>
  secrets.decrypt(Buffer.concat(value.split('.').map((part) => Buffer.from(part, 'base64'))).toString('base64'));

/** The phone that a session belongs to, or null while nobody has scanned its code. */
export function linkedPhoneOf(credentials: string): string | null {
  const digits = /^(\d+)(?::\d+)?@s\.whatsapp\.net$/.exec(JSON.parse(credentials).me?.id ?? '')?.[1];
  return digits ? `+${digits}` : null;
}

/** Names the keys of a session as v2 does; see `AuthStateStore`. */
export function sessionKeysOf(texts: Map<string, string>): Map<string, string> {
  const keys = new Map<string, string>();
  const add = (type: string, id: string, text: string) => keys.set(`${type}:${Buffer.from(id).toString('hex')}`, text);
  for (const [key, text] of texts) {
    const end = key.indexOf(':');
    if (end < 0) {
      keys.set(key, text);
      continue;
    }
    const [type, id] = [key.slice(0, end), key.slice(end + 1)];
    add(type, id, text);
    // Baileys 6 left out the "_1" of hidden identities. The current system looks under both names, v2 only under the new one.
    const hidden = type === 'session' ? id.replace(/^(\d+)\.(\d+)$/, '$1_1.$2')
      : type === 'sender-key' ? id.replace(/::(\d+)::(\d+)$/, '::$1_1::$2') : id;
    if (hidden !== id && !texts.has(`${type}:${hidden}`)) add(type, hidden, text);
  }
  return keys;
}
