/** A label or list of the WhatsApp app on the phone of a number. */
export interface WhatsAppLabel {
  id: string;
  whatsapp_account_id: string;
  name: string;
  color: number;
  conversation_ids: string[];
}

/** WhatsApp numbers its colors from 0 to 19. These are close matches, not official values. */
const COLORS = [
  '#ff9485', '#64c4ff', '#ffd429', '#dfaef0', '#99b6c1', '#55ccb3', '#ff9dff', '#d3a91d', '#6d7cce', '#d7e752',
  '#00d0e2', '#ffc5c7', '#93ceac', '#f74848', '#00a0f2', '#83e422', '#ffaf04', '#b5ebff', '#9ba6ff', '#9368cf',
];
export const labelColor = (color: number): string => COLORS[color] ?? COLORS[0];

/** Several phones may use the same name, which the filter shows once. */
const keyOf = ({ name }: WhatsAppLabel) => name.trim().toLowerCase();

export function labelOptions(labels: WhatsAppLabel[], accountId: string | null): { value: string; label: string }[] {
  const names = new Map<string, string>();
  for (const label of labels)
    if ((!accountId || label.whatsapp_account_id === accountId) && !names.has(keyOf(label))) names.set(keyOf(label), label.name);
  return [...names].map(([value, label]) => ({ value, label }));
}

export function conversationsWithLabel(labels: WhatsAppLabel[], key: string): Set<string> {
  return new Set(labels.filter((label) => keyOf(label) === key).flatMap(({ conversation_ids }) => conversation_ids));
}

export function labelsByConversation(labels: WhatsAppLabel[]): Map<string, WhatsAppLabel[]> {
  const result = new Map<string, WhatsAppLabel[]>();
  for (const label of labels)
    for (const id of label.conversation_ids) result.set(id, [...(result.get(id) ?? []), label]);
  return result;
}
