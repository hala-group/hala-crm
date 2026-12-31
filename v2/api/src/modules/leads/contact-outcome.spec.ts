import { stageAfter } from './contact-outcome';
import { ContactOutcome } from './entities/lead-note.entity';
import { LeadStage } from './entities/lead.entity';

describe('stageAfter', () => {
  const { NEW, INTERESTED, NEGOTIATION, CONVERTED, CLOSED } = LeadStage;
  it.each([
    [NEW, ContactOutcome.INTERESTED, INTERESTED],
    [NEW, ContactOutcome.NO_ANSWER, NEW],
    [INTERESTED, ContactOutcome.CALL_LATER, INTERESTED],
    [INTERESTED, ContactOutcome.NEGOTIATING, NEGOTIATION],
    [NEGOTIATION, ContactOutcome.INTERESTED, NEGOTIATION],
    [NEGOTIATION, ContactOutcome.NOT_INTERESTED, CLOSED],
    [NEW, ContactOutcome.WRONG_NUMBER, CLOSED],
    [CLOSED, ContactOutcome.INTERESTED, INTERESTED],
    [CLOSED, ContactOutcome.NO_ANSWER, CLOSED],
    [CONVERTED, ContactOutcome.NOT_INTERESTED, CONVERTED],
  ])('%s after "%s" is %s', (stage, outcome, expected) => expect(stageAfter(stage, outcome)).toBe(expected));
});
