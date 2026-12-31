import type { BadgeTone } from '../../ui/Badge';

export type ContactMethod = 'call' | 'whatsapp' | 'meeting' | 'email';
export type ContactOutcome =
  | 'interested'
  | 'negotiating'
  | 'call_later'
  | 'no_answer'
  | 'not_interested'
  | 'wrong_number';

export const CONTACT_METHODS: { value: ContactMethod; label: string }[] = [
  { value: 'call', label: 'مكالمة' },
  { value: 'whatsapp', label: 'واتساب' },
  { value: 'meeting', label: 'مقابلة' },
  { value: 'email', label: 'بريد إلكتروني' },
];

export const CONTACT_OUTCOMES: { value: ContactOutcome; label: string }[] = [
  { value: 'interested', label: 'مهتم' },
  { value: 'negotiating', label: 'يتفاوض' },
  { value: 'call_later', label: 'طلب التواصل لاحقاً' },
  { value: 'no_answer', label: 'لم يرد' },
  { value: 'not_interested', label: 'غير مهتم' },
  { value: 'wrong_number', label: 'رقم خاطئ' },
];

const labelIn = (list: { value: string; label: string }[], value: string | null | undefined) =>
  list.find((item) => item.value === value)?.label ?? '';

export const contactMethodLabel = (value?: string | null) => labelIn(CONTACT_METHODS, value);
export const contactOutcomeLabel = (value?: string | null) => labelIn(CONTACT_OUTCOMES, value);

/** When somebody last recorded a contact. Plain notes and changes of the lead are not contacts. */
export function lastContactAt(notes: { type?: unknown; created_at?: unknown }[]): string | null {
  const times = notes.filter(({ type }) => contactMethodLabel(String(type ?? ''))).map(({ created_at }) => String(created_at));
  return times.sort().at(-1) ?? null;
}

/** The leads for the list under the current batch, whose numbers are shown once. A search or filter covers them too. */
export function withoutBatch<T extends { id: string }>(leads: T[], batch: { id: string }[], isNarrowed: boolean): T[] {
  if (isNarrowed || !batch.length) return leads;
  const ids = new Set(batch.map(({ id }) => id));
  return leads.filter(({ id }) => !ids.has(id));
}

/** These outcomes end the follow-up, so no services or next date are asked for. */
export const endsFollowUp = (outcome: string): boolean =>
  outcome === 'not_interested' || outcome === 'wrong_number';

/** Every other outcome is about at least one service. */
export const needsService = (outcome: string): boolean => outcome !== 'no_answer' && !endsFollowUp(outcome);

/** With these outcomes nobody was talked to, so a number of a batch needs no words. */
export const needsText = (outcome: string): boolean => outcome !== 'no_answer' && outcome !== 'wrong_number';

export interface ServiceChoice {
  id: string;
  name: string;
  is_active: boolean;
}

/** What can be ticked for a lead: the services in use, and stopped ones that the lead already has. */
export function selectableServices<T extends ServiceChoice>(services: T[], chosenIds: string[]): T[] {
  return services.filter(({ id, is_active }) => is_active || chosenIds.includes(id));
}

/** Loads every page of a list, a few at a time. Records that move between pages meanwhile appear once. */
export async function loadAllPages<T extends { id: string }>(
  load: (page: number) => Promise<{ data: T[]; totalPages: number }>,
): Promise<T[]> {
  const first = await load(1);
  const records = [...first.data];
  for (let page = 2; page <= first.totalPages; page += 4) {
    const pages = Array.from({ length: Math.min(4, first.totalPages - page + 1) }, (_, index) => page + index);
    for (const { data } of await Promise.all(pages.map(load))) records.push(...data);
  }
  return [...new Map(records.map((record) => [record.id, record])).values()];
}

const STAGE_META: Record<string, { label: string; tone: BadgeTone }> = {
  new: { label: 'جديد', tone: 'neutral' },
  interested: { label: 'مهتم', tone: 'info' },
  negotiation: { label: 'تفاوض', tone: 'warning' },
  converted: { label: 'تم التحويل', tone: 'positive' },
  closed: { label: 'مغلق', tone: 'neutral' },
};

/** In the order in which a lead goes through them. */
export const LEAD_STAGES = Object.keys(STAGE_META);

export const getStageMeta = (stage: string): { label: string; tone: BadgeTone } =>
  STAGE_META[stage] ?? { label: stage || 'جديد', tone: 'neutral' };
