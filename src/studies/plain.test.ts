import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { plainCriterion, plainPlace, postedLine } from './plain.ts';

describe('plain wording for volunteers', () => {
  it('rewrites the parser labels', () => {
    expect(plainCriterion('condition-gated: chronic pain')).toBe('For people with chronic pain');
    expect(plainCriterion('excludes pregnancy / lactation')).toBe('Not open if you are pregnant or breastfeeding');
    expect(plainCriterion('pregnancy is mentioned but not clearly a criterion - confirm with the study team')).toBe('Mentions pregnancy, so ask whether it matters');
    expect(plainCriterion('BMI 18.5-30 required')).toBe('BMI between 18.5 and 30');
    expect(plainCriterion('something new')).toBe('Something new');
  });

  it('leaves no parser wording in the current listings', () => {
    const { studies } = JSON.parse(readFileSync(new URL('../data/studies.json', import.meta.url), 'utf8')) as {
      studies: { eligibility: { flags: string[] } }[];
    };
    const lines = studies.flatMap((study) => study.eligibility.flags.map(plainCriterion));
    for (const line of lines) expect(line).not.toMatch(/condition-gated|criterion|confirm with|enrol/i);
  });

  it('shortens places and flags old postings', () => {
    expect(plainPlace('Bryan-College Station – on-campus')).toBe('On campus');
    expect(plainPlace('Dallas &amp; Fort Worth')).toBe('Dallas & Fort Worth');
    expect(plainPlace('Gilchrist Building — College Station, Texas, United States')).toBe('Gilchrist Building, College Station, Texas');
    expect(postedLine('2026-09-04T00:00:00.000Z', 'fresh')).toBe('Posted Sep 2026');
    expect(postedLine('2024-09-04T00:00:00.000Z', 'stale')).toBe('Posted Sep 2024, so ask if it’s still open');
  });
});
