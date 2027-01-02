import type { DomainService } from '../api/domains.api';

type About = Pick<DomainService, 'name' | 'description' | 'link'>;

/** Is there anything to tell about the service? */
export const hasServiceInfo = (service?: About | null): boolean => Boolean(service?.description?.trim() || service?.link);

/** What goes to the customer. */
export const serviceMessage = ({ name, description, link }: About): string =>
  [name, description?.trim(), link].filter(Boolean).join('\n\n');

/** A link as people type it, with the protocol that they leave out. Null when it is not a link to a page. */
export function serviceLink(typed: string): string | null {
  const text = typed.trim();
  const full = /^[a-z][a-z\d+.-]*:/i.test(text) && !/^[^/:]+:\d/.test(text) ? text : `https://${text}`;
  try {
    const { protocol, hostname } = new URL(full);
    return ['http:', 'https:'].includes(protocol) && hostname.includes('.') && !/\s/.test(text) ? full : null;
  } catch {
    return null;
  }
}
