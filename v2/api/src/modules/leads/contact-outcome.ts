import { ContactOutcome } from './entities/lead-note.entity';
import { LeadStage } from './entities/lead.entity';

export const outcomeLabels: Record<ContactOutcome, string> = {
  [ContactOutcome.INTERESTED]: 'مهتم',
  [ContactOutcome.NEGOTIATING]: 'يتفاوض',
  [ContactOutcome.CALL_LATER]: 'طلب التواصل لاحقاً',
  [ContactOutcome.NO_ANSWER]: 'لم يرد',
  [ContactOutcome.NOT_INTERESTED]: 'غير مهتم',
  [ContactOutcome.WRONG_NUMBER]: 'رقم خاطئ',
};

const stages: Partial<Record<ContactOutcome, LeadStage>> = {
  [ContactOutcome.INTERESTED]: LeadStage.INTERESTED,
  [ContactOutcome.NEGOTIATING]: LeadStage.NEGOTIATION,
  [ContactOutcome.NOT_INTERESTED]: LeadStage.CLOSED,
  [ContactOutcome.WRONG_NUMBER]: LeadStage.CLOSED,
};

/** Every other outcome is about at least one service. */
export const outcomesWithoutService: readonly ContactOutcome[] = [
  ContactOutcome.NO_ANSWER, ContactOutcome.NOT_INTERESTED, ContactOutcome.WRONG_NUMBER,
];

/** The stage of a lead after a contact. Who has bought stays a buyer, and interest never undoes a negotiation. */
export function stageAfter(stage: LeadStage, outcome: ContactOutcome): LeadStage {
  if (stage === LeadStage.CONVERTED) return stage;
  if (stage === LeadStage.NEGOTIATION && outcome === ContactOutcome.INTERESTED) return stage;
  return stages[outcome] ?? stage;
}
