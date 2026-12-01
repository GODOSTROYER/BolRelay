import { describe, expect, it } from 'vitest';
import {
  compareHandover,
  createDemoHandover,
  DEMO_TRANSCRIPTS,
  restoreHandover,
  submitReadback,
} from '../../src/domain';
import { createReviewedHandover, draftInstructions } from '../../src/domain/draft';
import { NAME_SPELLINGS } from '../../src/domain/nameSpellings';
import { actionFromText, normalizeNumbers, normalizeText } from '../../src/domain/parser';
import type { Language } from '../../src/domain';

const english = DEMO_TRANSCRIPTS['en-IN'].outgoing;
const joshiOnly = 'Send two Joshi parcels after 3 PM.';

function check(instruction: string, language: Language, reply: string, replyLanguage: Language) {
  const state = createReviewedHandover(draftInstructions(instruction, language), {
    outgoingName: 'Asha',
    incomingName: 'Ravi',
    participantLanguages: { outgoing: language, incoming: replyLanguage },
  });
  return compareHandover(submitReadback(state, reply, { language: replyLanguage }));
}
const statuses = (...args: Parameters<typeof check>) => check(...args).map((item) => item.status);
const aliases = (text: string, language: Language = 'en-IN') =>
  draftInstructions(text, language).items.map((item) => item.aliases!);

describe('names in a new handover are matched across scripts', () => {
  it('reads a correct Marathi reply to a new English handover', () => {
    expect(
      statuses(
        english,
        'en-IN',
        'मी आठ नागपूर पार्सल दुपारी तीन नंतर पाठवेन. मी दोन जोशी पार्सल जोपर्यंत पत्त्याची पुष्टी होत नाही तोपर्यंत थांबवेन.',
        'mr-IN',
      ),
    ).toEqual(['agreement', 'agreement']);
  });

  const languages: Language[] = ['en-IN', 'hi-IN', 'mr-IN'];
  const pairs = languages.flatMap((from) => languages.map((to) => [from, to] as const));
  it.each(pairs)('%s instruction, %s reply: correct agrees, "all ten" is flagged', (from, to) => {
    const instruction = DEMO_TRANSCRIPTS[from].outgoing;
    expect(statuses(instruction, from, DEMO_TRANSCRIPTS[to].corrected, to)).toEqual([
      'agreement',
      'agreement',
    ]);
    expect(statuses(instruction, from, DEMO_TRANSCRIPTS[to].mistaken, to)).toEqual([
      'agreement',
      'contradiction',
    ]);
  });

  it('still flags the wrong Marathi reply', () => {
    const results = check(english, 'en-IN', 'मी सर्व दहा पार्सल दुपारी तीन नंतर पाठवेन.', 'mr-IN');
    expect(results[1]!.status).toBe('contradiction');
    expect(results[1]!.findings.some((finding) => finding.field === 'action')).toBe(true);
  });

  it.each([
    ['a different city', 'मी आठ पुणे पार्सल दुपारी तीन नंतर पाठवेन.'],
    ['a similar but different city', 'मी आठ कानपूर पार्सल दुपारी तीन नंतर पाठवेन.'],
    ['a part of the city', 'मी आठ नागपूर ईस्ट पार्सल दुपारी तीन नंतर पाठवेन.'],
    ['a second city', 'मी आठ नागपूर पार्सल पुणे ला दुपारी तीन नंतर पाठवेन.'],
    ['a wrong count', 'मी सात नागपूर पार्सल दुपारी तीन नंतर पाठवेन.'],
    ['an earlier time', 'मी आठ नागपूर पार्सल दुपारी दोन नंतर पाठवेन.'],
    ['a wrong action', 'मी आठ नागपूर पार्सल थांबवेन.'],
  ])('still flags %s', (_name, reply) => {
    expect(
      statuses('Send eight Nagpur parcels after 3 PM.', 'en-IN', reply, 'mr-IN'),
    ).not.toContain('agreement');
  });

  // The item is Joshi, but the second spelling is a person or a destination.
  it.each([
    ['जोशी will send two Joshi parcels after 3 PM.', 'en-IN'],
    ['जोशी will send two parcels after 3 PM.', 'en-IN'],
    ['जोशी दो पार्सल दोपहर तीन बजे के बाद भेजेंगे।', 'hi-IN'],
    ['दो Joshi पार्सल जोशी दोपहर तीन बजे के बाद भेजेगा।', 'hi-IN'],
    ['जोशी दोन जोशी पार्सल दुपारी तीन नंतर पाठवेल.', 'mr-IN'],
    ['मी दोन Joshi पार्सल जोशी ला दुपारी तीन नंतर पाठवेन.', 'mr-IN'],
    ['मी दोन जोशी पार्सल जोशी ला दुपारी तीन नंतर पाठवेन.', 'mr-IN'],
  ] satisfies [string, Language][])('never reads a person as the item: %s', (reply, language) => {
    expect(statuses(joshiOnly, 'en-IN', reply, language)).toEqual(['uncertainty']);
  });

  it('does not add two counts together when another name is only a destination', () => {
    expect(
      statuses(
        'Send eight Nagpur parcels after 3 PM. Send two Joshi parcels after 3 PM.',
        'en-IN',
        'मी दहा नागपूर पार्सल जोशी ला दुपारी तीन नंतर पाठवेन.',
        'mr-IN',
      ),
    ).not.toContain('agreement');
  });
});

describe('spellings added to a draft', () => {
  it('works in both directions and keeps the label first', () => {
    expect(aliases(english)).toEqual([
      ['Nagpur', 'नागपुर', 'नागपूर'],
      ['Joshi', 'जोशी'],
    ]);
    expect(aliases(DEMO_TRANSCRIPTS['hi-IN'].outgoing, 'hi-IN')).toEqual([
      ['नागपुर', 'Nagpur', 'नागपूर'],
      ['जोशी', 'Joshi'],
    ]);
    expect(aliases(DEMO_TRANSCRIPTS['mr-IN'].outgoing, 'mr-IN')).toEqual([
      ['नागपूर', 'Nagpur', 'नागपुर'],
      ['जोशी', 'Joshi'],
    ]);
  });

  it('leaves unknown names and longer labels as they were', () => {
    expect(aliases('Send two Fernandes parcels after 3 PM.')).toEqual([['Fernandes']]);
    expect(aliases('Send two blue Nagpur parcels after 3 PM.')).toEqual([['blue Nagpur']]);
    expect(
      statuses(
        'Send two Fernandes parcels after 3 PM.',
        'en-IN',
        'मी दोन फर्नांडिस पार्सल दुपारी तीन नंतर पाठवेन.',
        'mr-IN',
      ),
    ).toEqual(['uncertainty']);
  });

  it.each([
    'Send two Nashik parcels after 3 PM. Send three Nasik parcels after 4 PM.',
    'Send two Nagpur parcels after 3 PM. Send three नागपूर parcels after 4 PM.',
    'Send two Nagpur parcels after 3 PM. Send three Nagpur East parcels after 4 PM.',
  ])('adds nothing when the name is said more than once: %s', (text) => {
    for (const names of aliases(text)) expect(names).toHaveLength(1);
  });

  it('never gives two items in one plan the same alias', () => {
    const text = NAME_SPELLINGS.slice(0, 12)
      .map((row) => `Send two ${row[0]} parcels after 3 PM.`)
      .join(' ');
    const all = aliases(text).flat().map(normalizeText);
    expect(all.length).toBeGreaterThan(24);
    expect(new Set(all).size).toBe(all.length);
  });

  it('round-trips through saved state', () => {
    const state = createReviewedHandover(draftInstructions(english, 'en-IN'), {});
    expect(restoreHandover(JSON.parse(JSON.stringify(state)))).toEqual(state);
  });

  it('leaves the demo handover as it was', () => {
    expect(createDemoHandover().items.map((item) => item.aliases)).toEqual([
      ['Nagpur', 'नागपुर', 'नागपूर'],
      ['Joshi', 'जोशी', 'Joshi J1'],
      ['Joshi', 'जोशी', 'Joshi J2'],
    ]);
  });
});

describe('the spelling table', () => {
  it('gives every spelling to one name only', () => {
    const all = NAME_SPELLINGS.flat().map(normalizeText);
    expect(new Set(all).size).toBe(all.length);
  });

  it.each(NAME_SPELLINGS.flat())('%s is one word that is not an action or a number', (name) => {
    expect(name).toMatch(/^[\p{L}\p{M}]+$/u);
    expect(actionFromText(name)).toBeUndefined();
    expect(normalizeNumbers(name)).toBe(normalizeText(name));
  });

  it.each(NAME_SPELLINGS.map((row) => ({ name: row[0]!, row })))(
    'every spelling of $name is understood, and only for its own name',
    ({ name, row }) => {
      const other = name === 'Pune' ? 'Mumbai' : 'Pune';
      const send = (place: string) => `Send eight ${place} parcels after 3 PM.`;
      for (const spelling of row) {
        const reply = `मी आठ ${spelling} पार्सल दुपारी तीन नंतर पाठवेन.`;
        expect(statuses(send(name), 'en-IN', reply, 'mr-IN')).toEqual(['agreement']);
        expect(statuses(send(other), 'en-IN', reply, 'mr-IN')).toEqual(['uncertainty']);
      }
    },
  );
});
