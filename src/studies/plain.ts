/**
 * Turns the parser's short criteria labels into sentences a volunteer can act on.
 * Labels it doesn't know pass through unchanged.
 */

const EXACT: Record<string, string> = {
  'English fluency required': 'Fluent English',
  'MRI / magnet safety screening': 'You must be able to have an MRI safely',
  'implanted medical device screening required (no MRI mentioned)': 'Implanted medical devices are checked',
  'involves blood draws': 'Includes blood draws',
  'allergy screening applies': 'Allergies are checked',
  'normal or corrected-to-normal vision required': 'Normal vision, with or without glasses',
  'normal colour vision required': 'Normal color vision',
  'must be right-handed': 'Right-handed people only',
  'must be able to walk unaided': 'Able to walk without help',
  'open to female participants only': 'Female participants only',
  'open to male participants only': 'Male participants only',
  'fasting required before a visit': 'Fasting before a visit',
  'involves non-invasive brain stimulation': 'Includes non-invasive brain stimulation',
  'non-students only': 'Not open to students',
  'SONA / subject-pool participation offered': 'Course credit through SONA is offered',
  'enrols children only - a parent or guardian must consent': 'For children, with a parent or guardian’s permission',
  'enrols minors - parental consent required for under-18s': 'Under 18s need a parent’s permission',
  'study text is about children - confirm who actually participates': 'About children, so ask who takes part',
  'study lists female-specific criteria - confirm with the study team': 'Some criteria are only for women, so ask the study team',
  'excludes pregnancy / lactation': 'Not open if you are pregnant or breastfeeding',
  'excludes neurological conditions': 'Not open if you have a neurological condition',
  'excludes seizure or epilepsy history': 'Not open if you have had seizures or epilepsy',
  'excludes cardiovascular conditions': 'Not open if you have a heart or blood pressure condition',
  'condition-gated: currently pregnant or expecting': 'For people who are pregnant',
  'condition-gated: current e-cigarette / vape use': 'For people who vape',
  'condition-gated: trauma exposure history': 'For people who have been through trauma',
};

export function plainCriterion(flag: string): string {
  const known = EXACT[flag];
  if (known !== undefined) return known;
  const condition = /^condition-gated: (.+)$/.exec(flag)?.[1];
  if (condition !== undefined) return `For people with ${condition}`;
  const unsure = /^(.+?) (?:is|are) mentioned but not clearly a criterion/.exec(flag)?.[1];
  if (unsure !== undefined) return `Mentions ${unsure}, so ask whether it matters`;
  const both = /^study appears to enrol both healthy volunteers and people with (.+?) - confirm/.exec(flag)?.[1];
  if (both !== undefined) return `Seems open to healthy volunteers and to people with ${both}`;
  const bmi = /^BMI (\S+?)-(\S+?) required$/.exec(flag);
  if (bmi !== null) return `BMI between ${bmi[1]} and ${bmi[2]}`;
  const excluded = /^excludes (.+)$/.exec(flag)?.[1];
  if (excluded !== undefined) return `Not open to people with ${excluded}`;
  if (/^occupational criterion/.test(flag)) return 'For people in a certain job, so read the listing';
  return flag.charAt(0).toUpperCase() + flag.slice(1);
}

/** The same criterion mid-sentence: "for people with chronic pain". */
export function whoItIsFor(condition: string): string {
  const line = plainCriterion(`condition-gated: ${condition}`);
  return line.charAt(0).toLowerCase() + line.slice(1);
}

/** Shorter names for the places the university's study board uses. */
export function plainPlace(label: string): string {
  const clean = label.replace(/&amp;/g, '&').replace(/, United States$/, '');
  if (/on-campus$/.test(clean)) return 'On campus';
  if (/off-campus$/.test(clean)) return 'Off campus in Bryan or College Station';
  if (clean === 'Online Only') return 'Online';
  return clean.replace(/ — /g, ', ');
}

/** "Posted Sep 2026" plus a nudge when the listing is old enough to be closed. */
export function postedLine(postedDate: string, staleness: string): string {
  const posted = new Date(postedDate);
  if (Number.isNaN(posted.getTime())) return '';
  const label = `Posted ${posted.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'America/Chicago' })}`;
  return staleness === 'stale' ? `${label}, so ask if it’s still open` : label;
}
