/**
 * View helpers shared by every page.
 *
 * Pure formatting and selection. No fetching, no scoring - if something here
 * starts making a judgement about relevance, it belongs in a scorer instead.
 */

import type { CampusCategory, Digest, RadarItem, RadarSnapshot, ResearchBand } from '@/types.ts';
import { calendarDaysUntil, civilDate } from '@/core/text.ts';
import { byRelevance } from '@/core/rank.ts';
import { is12thManRewardsEligible, isIntramuralListing } from '@/campus/classify.ts';

/** Everything on campus happens in Central time; render it that way. */
const TZ = 'America/Chicago';

export function formatDateTime(iso: string | null): string {
  if (iso === null) return 'Date TBD';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Date TBD';
  return date.toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: TZ,
  });
}

export function formatDate(iso: string | null): string {
  if (iso === null) return 'Undated';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Undated';
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: TZ });
}

/** A compact time for an agenda card. */
export function formatTime(iso: string | null): string {
  if (iso === null) return 'Time TBD';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Time TBD';
  return date.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: TZ,
  });
}

/** Stable Central-time day key used to group campus events. */
export function campusDayKey(iso: string | null): string {
  if (iso === null) return 'undated';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'undated';
  const parts = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: TZ,
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((entry) => entry.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** Human date used by the chronological agenda headings. */
export function formatAgendaDate(iso: string | null): string {
  if (iso === null) return 'Date to be announced';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Date to be announced';
  return date.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    timeZone: TZ,
  });
}

/** Small contextual label beside an agenda date: Today, Tomorrow, This week. */
export function agendaDayContext(iso: string | null, now: string): string {
  const days = calendarDaysUntil(iso, now);
  if (days === null) return 'Open listing';
  if (days < -1) return 'Earlier';
  if (days === -1) return 'Yesterday';
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days <= 7) return 'This week';
  if (days <= 14) return 'Next week';
  return 'Coming up';
}

/** Campus lists are always time-first; relevance only breaks equal-time ties. */
export function byCampusDate(a: RadarItem, b: RadarItem): number {
  const aTime = a.campus?.startsAt ?? a.occurredAt;
  const bTime = b.campus?.startsAt ?? b.occurredAt;
  const aStamp = aTime === null ? Number.NaN : Date.parse(aTime);
  const bStamp = bTime === null ? Number.NaN : Date.parse(bTime);
  if (!Number.isFinite(aStamp) && Number.isFinite(bStamp)) return 1;
  if (!Number.isFinite(bStamp) && Number.isFinite(aStamp)) return -1;
  if (Number.isFinite(aStamp) && Number.isFinite(bStamp) && aStamp !== bStamp) return aStamp - bStamp;
  if (b.relevance !== a.relevance) return b.relevance - a.relevance;
  return a.id.localeCompare(b.id);
}

export const IN_PROGRESS_AGENDA_SUFFIX = '-in-progress';
/** Sorts after in-progress (`-in-progress` < `-wrapped-up`) and before tomorrow. */
export const ENDED_AGENDA_SUFFIX = '-wrapped-up';

/**
 * Agenda grouping instant for one campus item.
 *
 * Chronological "All" is the first screen of CampusRadar. A multi-week
 * intramural whose published start is already past (season Aug 30–Oct 11,
 * read on Sep 11) must not open that screen on the stale start date. Items
 * that started before yesterday are re-bucketed:
 *   still going  -> in-progress, after today and before tomorrow
 *   already over -> ended recently, after in-progress (KEEP_FINISHED leftovers
 *                   whose start is older than yesterday, e.g. Kickball Sep 1–10)
 * Yesterday's leftovers keep their real date.
 */
export function campusAgendaGroup(item: RadarItem, now: string): {
  key: string;
  startsAt: string | null;
  inProgress: boolean;
  ended: boolean;
} {
  const startsAt = item.campus?.startsAt ?? item.occurredAt;
  const endsAt = item.campus?.endsAt ?? null;
  const daysUntilStart = calendarDaysUntil(startsAt, now);
  const stillGoing = endsAt !== null && Number.isFinite(Date.parse(endsAt)) && Date.parse(endsAt) >= Date.parse(now);

  if (daysUntilStart !== null && daysUntilStart < -1) {
    const today = campusDayKey(now);
    if (stillGoing) {
      return {
        key: `${today}${IN_PROGRESS_AGENDA_SUFFIX}`,
        startsAt: now,
        inProgress: true,
        ended: false,
      };
    }
    return {
      key: `${today}${ENDED_AGENDA_SUFFIX}`,
      startsAt,
      inProgress: false,
      ended: true,
    };
  }

  return { key: campusDayKey(startsAt), startsAt, inProgress: false, ended: false };
}

export function compareCampusAgenda(a: RadarItem, b: RadarItem, now: string): number {
  const aGroup = campusAgendaGroup(a, now);
  const bGroup = campusAgendaGroup(b, now);
  if (aGroup.key !== bGroup.key) return aGroup.key.localeCompare(bGroup.key);
  return byCampusDate(a, b);
}

/**
 * A date range for a collapsed series: "Aug 23 – Aug 27".
 *
 * "Same day" is a College Station civil date. `Date.toDateString()` follows
 * the machine zone, so a UTC build both collapses a 10pm–1am Central span
 * and prints one Central day as two identical dates.
 */
export function formatRange(startIso: string | null, endIso: string | null): string {
  if (startIso === null) return 'Date TBD';
  if (endIso === null) return formatDateTime(startIso);
  const startDay = civilDate(startIso);
  const endDay = civilDate(endIso);
  if (startDay === null || endDay === null) return formatDateTime(startIso);
  if (startDay === endDay) {
    const startTime = formatTime(startIso);
    const endTime = formatTime(endIso);
    if (startTime === endTime) return formatDateTime(startIso);
    return `${formatDateTime(startIso)} – ${endTime}`;
  }
  return `${formatDate(startIso)} – ${formatDate(endIso)}`;
}

/**
 * When line for a campus card or event page.
 *
 * All-day listings (including in-season intramurals pinned to midnight so the
 * agenda can group them) must not show a clock or "hours ago". That instant
 * is a bucket, not a start time.
 */
export function formatCampusWhen(
  startsAt: string | null,
  endsAt: string | null,
  isAllDay: boolean,
  now: string,
  seriesCount = 1,
): string {
  if (startsAt === null) return 'Open listing';
  // Series collapse used to run first. An all-day series then went through
  // formatRange, which prints a clock whenever the civil dates match.
  if (isAllDay) {
    const startDay = civilDate(startsAt);
    const endDay = endsAt === null ? null : civilDate(endsAt);
    if (endDay !== null && startDay !== null && endDay !== startDay && endsAt !== null) {
      // Ongoing seasons are pinned to midnight today so the agenda can group
      // them. That pin is not a start time, so the line names the end only.
      const days = calendarDaysUntil(startsAt, now);
      if (days !== null && days <= 0) return `Through ${formatDate(endsAt)}`;
      return `${formatDate(startsAt)} – ${formatDate(endsAt)}`;
    }
    return `${formatDate(startsAt)} · All day`;
  }
  if (seriesCount > 1) return formatRange(startsAt, endsAt);
  const spansDays = endsAt !== null && civilDate(startsAt) !== civilDate(endsAt);
  if (spansDays) return `${formatRange(startsAt, endsAt)} · ${relative(startsAt, now)}`;
  if (endsAt !== null && formatTime(startsAt) !== formatTime(endsAt)) {
    return `${formatDateTime(startsAt)} – ${formatTime(endsAt)} · ${relative(startsAt, now)}`;
  }
  return `${formatDateTime(startsAt)} · ${relative(startsAt, now)}`;
}

/** Google Calendar `dates` value. All-day holds use exclusive civil end dates. */
export function googleCalendarDates(startsAt: string, endsAt: string | null, isAllDay: boolean): string | null {
  const stamp = (date: Date): string => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  if (isAllDay) {
    const startDay = civilDate(startsAt);
    if (startDay === null) return null;
    const endDay = endsAt === null ? startDay : civilDate(endsAt);
    if (endDay === null) return null;
    const exclusive = Date.parse(`${endDay}T00:00:00.000Z`);
    if (Number.isNaN(exclusive)) return null;
    const endExclusive = new Date(exclusive + 86_400_000).toISOString().slice(0, 10).replace(/-/g, '');
    return `${startDay.replace(/-/g, '')}/${endExclusive}`;
  }
  const start = new Date(startsAt);
  if (Number.isNaN(start.getTime())) return null;
  const end = endsAt !== null ? new Date(endsAt) : new Date(start.getTime() + 3_600_000);
  if (Number.isNaN(end.getTime())) return null;
  return `${stamp(start)}/${stamp(end)}`;
}

/** "2 days ago", "in 3 hours". Relative to a caller-supplied now, for testability. */
export function relative(iso: string | null, now: string): string {
  if (iso === null) return '';
  const then = Date.parse(iso);
  const reference = Date.parse(now);
  if (Number.isNaN(then) || Number.isNaN(reference)) return '';

  const diffMs = then - reference;
  const future = diffMs > 0;
  const minutes = Math.round(Math.abs(diffMs) / 60_000);

  if (minutes < 60) return future ? `in ${minutes} min` : `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return future ? `in ${hours}h` : `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return future ? `in ${days} day${days === 1 ? '' : 's'}` : `${days} day${days === 1 ? '' : 's'} ago`;
  const months = Math.round(days / 30);
  return future ? `in ${months} mo` : `${months} mo ago`;
}

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

export interface TabDef {
  id: string;
  label: string;
  hint: string;
}

export const RESEARCH_TABS: readonly TabDef[] = [
  { id: 'for-you', label: 'Top', hint: 'The published-scope cut - 5 to 15 papers' },
  { id: 'new', label: 'New', hint: 'Everything matching the published research scope' },
  { id: 'preprints', label: 'Preprints', hint: 'bioRxiv, medRxiv, arXiv' },
  { id: 'methods', label: 'Methods', hint: 'Codon models, PAML, HyPhy, phylogenetics, tooling' },
  { id: 'mtb', label: 'Mtb', hint: 'Tuberculosis-specific' },
  { id: 'host', label: 'Host / Diabetes', hint: 'Metabolic effects, susceptibility, host-pathogen' },
  { id: 'tracked', label: 'Tracked', hint: 'Papers you are following' },
];

export const STUDIES_TABS: readonly TabDef[] = [
  { id: 'all', label: 'All', hint: 'Every live posting in the current snapshot' },
  { id: 'ranked', label: 'Ranked', hint: 'Guaranteed $/hour could be calculated' },
  { id: 'online', label: 'Online', hint: 'Studies that can be done remotely' },
  { id: 'inperson', label: 'In person', hint: 'Studies that require a campus visit' },
  { id: 'saved', label: 'Saved', hint: 'Listings you kept on your Radar profile' },
];

export const CAMPUS_TABS: readonly TabDef[] = [
  { id: 'all', label: 'All', hint: 'Every upcoming listing in chronological order' },
  { id: 'for-you', label: 'For you', hint: 'Top matches plus events matching your Radar profile' },
  { id: 'today', label: 'Today', hint: 'Events happening today' },
  { id: 'this-week', label: 'Next 7 days', hint: 'Events happening in the next seven calendar days' },
  { id: '12th-man', label: '12th Man & Games', hint: 'Aggie home games eligible for 12th Man Rewards and athletics matchups' },
  { id: 'intramurals', label: 'Intramurals', hint: 'Official registrations, leagues, tournaments, and events' },
  { id: 'campus', label: 'Workshops & learning', hint: 'Departments, seminars, workshops, research centres' },
  { id: 'companies', label: 'Careers', hint: 'Employers, info sessions, career fairs' },
  { id: 'sports', label: 'Sports', hint: 'Aggie athletics and rec sports' },
  { id: 'clubs', label: 'Clubs & socials', hint: 'Student organizations and social events' },
  { id: 'research-events', label: 'Talks & research', hint: 'Seminars, symposia, labs, and research organizations' },
  { id: 'free', label: 'Food provided', hint: 'Only events with explicit food evidence' },
  { id: 'online', label: 'Online', hint: 'Events with an online option' },
  { id: 'deadlines', label: 'Deadlines', hint: 'Applications, registration, scholarships' },
  { id: 'bcs', label: 'Community', hint: 'Bryan/College Station, beyond campus' },
  { id: 'interested', label: 'Interested', hint: 'Events you marked Interested on your Radar profile' },
  { id: 'going', label: 'Going', hint: 'Events you marked as attending' },
];

/** The For You cut. Matches `FOR_YOU_THRESHOLD` in `src/core/rank.ts`. */
export const FOR_YOU_MIN = 55;

/**
 * Which tabs an item belongs to.
 *
 * An item can be in several tabs - a club tournament can be Sports and Clubs
 * - and the client filters on these, so this is the single place that decides
 * tab membership for the research and campus feeds. Paid participant studies
 * are a separate engine under `/radar/studies/`.
 */
export function tabsFor(item: RadarItem, inForYou?: boolean, now?: string): string[] {
  const tabs: string[] = [];

  /*
   * For You membership is DECIDED BY THE PAGE, not recomputed here.
   *
   * `forYou()` applies a score threshold AND a hard limit, because the brief
   * is explicit that this tab should hold 5-15 things rather than everything
   * above a line. Re-deriving membership from the threshold alone made the two
   * disagree in a way a reader could see: the page said "15 are probably worth
   * reading" while the tab it pointed at listed 37.
   *
   * The fallback keeps this usable for callers that have no ranked set to
   * hand, such as a single-item detail page.
   */
  if (inForYou ?? item.relevance >= FOR_YOU_MIN) tabs.push('for-you');

  const research = item.research;
  if (research !== undefined) {
    tabs.push('new');
    if (research.kind === 'preprint') tabs.push('preprints');
    if (research.band === 'methods') tabs.push('methods');
    if (item.reasons.some((r) => r.signal === 'organism')) tabs.push('mtb');
    if (item.reasons.some((r) => r.signal === 'host')) tabs.push('host');
    return tabs;
  }

  const campus = item.campus;
  if (campus !== undefined) {
    const byCategory: Record<CampusCategory, string> = {
      academic: 'campus',
      companies: 'companies',
      sports: 'sports',
      clubs: 'clubs',
      research: 'research-events',
      deadline: 'deadlines',
      community: 'bcs',
    };
    tabs.push(byCategory[campus.category]);

    // Get Involved is the official student-organization directory. A sport
    // club tournament can correctly be Sports by subject and Clubs by owner;
    // the main discovery filters are intentionally overlapping.
    if (item.sources.some((source) => source.source === 'getinvolved') && !tabs.includes('clubs')) {
      tabs.push('clubs');
    }

    if (now !== undefined) {
      const days = calendarDaysUntil(campus.startsAt, now);
      if (days === 0) tabs.push('today');
      if (days !== null && days >= 0 && days <= 7) tabs.push('this-week');
    }

    if (
      isIntramuralListing(item.title, item.summary, campus.organizer, item.tags)
    ) tabs.push('intramurals');

    if (
      is12thManRewardsEligible(item.tags, campus.organizer, campus.location, item.title)
      || item.sources.some((source) => source.source === 'aggie-athletics')
    ) tabs.push('12th-man');

    // Free Stuff admits only evidenced offers. `mentioned` is displayed on the
    // card but never earns a place in the tab - see src/campus/freebies.ts.
    if (campus.food.confidence === 'confirmed' || campus.food.confidence === 'provided') tabs.push('free');
    if (campus.deadlineAt !== null && campus.category !== 'deadline') tabs.push('deadlines');
    if (campus.isOnline) tabs.push('online');
  }

  return tabs;
}

/** Reason signals, for the client re-ranker's data attribute. */
export function signalsOf(item: RadarItem): string {
  return [...new Set(item.reasons.filter((r) => r.points > 0).map((r) => r.signal))].join(',');
}

// ---------------------------------------------------------------------------
// Selection
// ---------------------------------------------------------------------------

export function forYou(items: readonly RadarItem[], limit = 15): RadarItem[] {
  return [...items]
    .filter((item) => item.relevance >= FOR_YOU_MIN)
    .sort(byRelevance)
    .slice(0, limit);
}

export function byBand(items: readonly RadarItem[], band: ResearchBand): RadarItem[] {
  return items.filter((item) => item.research?.band === band);
}

export function byCategory(items: readonly RadarItem[], category: CampusCategory): RadarItem[] {
  return items.filter((item) => item.campus?.category === category);
}

/** Items first seen within the last `days`. */
export function recentlyAdded(items: readonly RadarItem[], now: string, days = 7): RadarItem[] {
  const cutoff = Date.parse(now) - days * 86_400_000;
  return items.filter((item) => Date.parse(item.firstSeen) >= cutoff);
}

export function findItem(snapshot: RadarSnapshot, id: string): RadarItem | null {
  return (
    snapshot.research.items.find((item) => item.id === id) ??
    snapshot.campus.items.find((item) => item.id === id) ??
    null
  );
}

export function latestDigest(digests: readonly Digest[], vertical: 'research' | 'campus'): Digest | null {
  return digests.filter((digest) => digest.vertical === vertical)[0] ?? null;
}

/** Total minutes of reading in a set, for the digest header. */
export function totalReadingMinutes(items: readonly RadarItem[]): number {
  return items.reduce((sum, item) => {
    if (item.research === undefined) return sum;
    const words = item.research.abstract.split(/\s+/).filter(Boolean).length;
    return sum + Math.min(45, words === 0 ? 8 : 10 + Math.round(words / 40));
  }, 0);
}

/** Human label for a band, used on the coloured counts. */
export const BAND_LABELS: Record<ResearchBand, string> = {
  core: 'highly relevant',
  adjacent: 'adjacent',
  methods: 'methods / tools',
};

/** Base-aware URL builder. Every internal link must go through this. */
export function url(base: string, path: string): string {
  const root = base.replace(/\/*$/, '/');
  return `${root}${path.replace(/^\/+/, '')}`;
}
