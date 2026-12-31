import { UserRole } from '../modules/users/entities/user.entity';

/** Only `domain` is an answer. The rest tells numbers with the same label apart. */
interface NumberChoice {
  label: string;
  domain: string | null;
  ends_with?: string | null;
  state?: string;
  conversations?: number;
}

/** What only the administrator can decide. `null` is a question without an answer yet. */
export interface Choices {
  /** The domain of each number, by the ID of the number. A domain that does not exist is created. */
  numbers: Record<string, NumberChoice>;
  /** The role in v2 for each old one, by its key or name. */
  roles: Record<string, UserRole | null>;
  mailbox_domain?: string | null;
  /** Where contacts without a conversation, a follow-up or e-mail go. They stay behind without it. */
  other_contacts_domain?: string;
}

const EQUAL_ROLES: Record<string, UserRole> = {
  owner: UserRole.ADMIN,
  admin: UserRole.ADMIN,
  supervisor: UserRole.SALES_SUPERVISOR,
  agent: UserRole.SALES_REP,
};

interface Asked {
  numbers: ({ id: string } & Omit<NumberChoice, 'domain'>)[];
  roles: string[];
  hasMailbox: boolean;
}

/** The answers given so far, with an empty place for each that is missing. */
export function completeChoices(given: Partial<Choices>, { numbers, roles, hasMailbox }: Asked): Choices {
  return {
    numbers: Object.fromEntries(numbers.map(({ id, ...shown }) => [id, { ...shown, domain: given.numbers?.[id]?.domain?.trim() || null }])),
    roles: Object.fromEntries(roles.map((role) => [role, given.roles?.[role] ?? EQUAL_ROLES[role] ?? null])),
    ...(hasMailbox && { mailbox_domain: given.mailbox_domain?.trim() || null }),
    ...(given.other_contacts_domain?.trim() && { other_contacts_domain: given.other_contacts_domain.trim() }),
  };
}

export function openQuestions({ numbers, roles, mailbox_domain }: Choices): string[] {
  const known = Object.values<string>(UserRole);
  return [
    ...Object.entries(numbers).filter(([, { domain }]) => !domain).map(([id]) => `numbers.${id}.domain`),
    ...Object.entries(roles).filter(([, role]) => !role || !known.includes(role)).map(([name]) => `roles.${name}`),
    ...(mailbox_domain === null ? ['mailbox_domain'] : []),
  ];
}
