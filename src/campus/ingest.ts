/**
 * CampusRadar ingestion.
 *
 * Shorter funnel than the research side because the sources are cleaner - a
 * university calendar is already structured, where a literature search is not:
 *
 *   TAMU calendar (main + group feeds) + Get Involved student-org directory
 *        -> normalize          strip emails, clean HTML, stable ids
 *        -> dedupe             the same event appears in several group feeds
 *        -> score              interests + value + timing
 *        -> drop finished      an event that ended is not "content"
 */

import type { Logger, RadarItem, RawItem, SourceReport, SourceResult } from '@/types.ts';
import { consoleLogger, type RequestOptions } from '@/core/http.ts';
import { dedupe } from '@/core/dedupe.ts';
import { normalizeAll } from '@/core/normalize.ts';
import { INGEST_THRESHOLD, byRelevance } from '@/core/rank.ts';
import { DEFAULT_CAMPUS_DAYS, fetchTamuCalendar } from '@/campus/sources/tamu-calendar.ts';
import { fetchAggieAthletics } from '@/campus/sources/aggie-athletics.ts';
import { fetchDestinationBryan } from '@/campus/sources/destination-bryan.ts';
import { fetchGetInvolved } from '@/campus/sources/getinvolved.ts';
import { fetchImleaguesSchedule } from '@/campus/sources/imleagues.ts';
import { isRecNoise } from '@/campus/classify.ts';
import { collapseCoMarketedEvents, collapseSeries } from '@/campus/series.ts';
import { scoreCampus, type CampusContext } from '@/campus/score.ts';

const LABELS: Record<string, string> = {
  'tamu-calendar': 'TAMU Events Calendar',
  'aggie-athletics': 'Aggie Athletics & 12th Man Rewards',
  'destination-bryan': 'Destination Bryan (local events)',
  imleagues: 'IMLeagues (Intramurals)',
  getinvolved: 'Get Involved (student organizations)',
};

const DOCS: Record<string, string> = {
  'tamu-calendar': 'https://calendar.tamu.edu/feeds/',
  'aggie-athletics': 'https://12thman.com/',
  'destination-bryan': 'https://www.destinationbryan.com/events/',
  imleagues: 'https://www.imleagues.com/spa/intramural/e51f7ba476064b79bcad286acf5a7794/home',
  getinvolved: 'https://getinvolved.tamu.edu/events',
};

function isBotGateError(message: string | null): boolean {
  if (message === null) return false;
  return /HTTP 403\b|cloudflare|bot gate|browser challenge/i.test(message);
}

function reportFor(result: SourceResult<unknown>): SourceReport {
  const emptyGroupNotes = result.source === 'tamu-calendar'
    ? result.warnings.filter((warning) => warning.includes(': 0 events - group is not posting'))
    : [];
  const healthWarnings = result.warnings.filter((warning) => !emptyGroupNotes.includes(warning));
  const botGated = result.source === 'getinvolved' && result.records.length === 0 && isBotGateError(result.error);
  const seasonEnded = result.source === 'imleagues' && result.records.length === 0 && result.error === null;
  const status = botGated || seasonEnded
    ? 'unavailable'
    : result.error !== null
      ? 'failed'
      : result.failedRequests > 0 || healthWarnings.length > 0
        ? 'degraded'
        : 'ok';
  const note = botGated
    ? 'Get Involved placed /events behind a Cloudflare browser challenge (HTTP 403). Radar does not bypass bot gates; student-org coverage continues via TAMU Calendar groups.'
    : seasonEnded
      ? 'Reviewed public Fall 2026 schedule has ended; awaiting Spring 2027 public schedule. No live IMLeagues fetch.'
      : result.error ?? (healthWarnings[0]
        ?? (emptyGroupNotes.length > 0
          ? `${emptyGroupNotes.length} optional group feed(s) had no events in this window; site-wide date shards were still complete.`
          : result.source === 'imleagues'
            ? 'Reviewed public Fall 2026 snapshot. Sports whose season has ended are omitted; remaining rows use the next upcoming start (or today if a season is already underway) so the agenda does not open on a past registration weekend. No live IMLeagues fetch.'
            : null));
  return {
    id: result.source,
    label: LABELS[result.source] ?? result.source,
    vertical: 'campus',
    status,
    itemCount: result.records.length,
    fetchSource: result.fetchSource,
    durationMs: result.durationMs,
    failedRequests: botGated ? 0 : result.failedRequests,
    ...(result.failedChannels === undefined ? {} : { failedChannels: result.failedChannels }),
    note,
    docsUrl: DOCS[result.source] ?? '',
  };
}

/**
 * How long after an event ends it stays in the snapshot.
 *
 * Not zero. An event that finished this morning is still worth showing today
 * (it explains why a room was busy, and the user may want the recording), and
 * the "already happened" scorer has already pushed it to the bottom. Past this
 * window it is dropped entirely so the snapshot does not grow without bound.
 */
const KEEP_FINISHED_HOURS = 18;

export interface CampusIngestOptions extends RequestOptions {
  now: string;
  /** How far ahead to pull events. */
  days?: number;
  log?: Logger;
  context?: Partial<CampusContext>;
  offline?: boolean;
}

export interface CampusIngestResult {
  items: RadarItem[];
  scanned: number;
  matched: number;
  reports: SourceReport[];
  warnings: string[];
}

/**
 * Paid participant-recruitment studies live in Radar's Studies engine
 * (`/radar/studies/`). Keep academic talks, papers, symposia, sponsors, and
 * research organizations in the campus feed; remove invitations asking a
 * person to become a study subject.
 */
export function isParticipantResearchStudy(item: RawItem): boolean {
  if (item.source === 'aggie-research-volunteers') return true;
  const text = `${item.title} ${item.summary} ${item.tags.join(' ')} ${item.campus?.compensation ?? ''}`
    .toLowerCase()
    .replace(/[^a-z0-9$]+/g, ' ');
  const recruitment = /\b(participants? needed|seeking participants?|recruiting participants?|volunteers? needed|take part in (?:a|our|this) study|participate in (?:a|our|this) study|study participants?|paid study|clinical trial participants?)\b/;
  const studyContext = /\b(research study|clinical trial|human subjects?|irb|compensation|paid|participant)\b/;
  return recruitment.test(text) && studyContext.test(text);
}

export async function ingestCampus(options: CampusIngestOptions): Promise<CampusIngestResult> {
  const log = options.log ?? consoleLogger;
  const days = options.days ?? DEFAULT_CAMPUS_DAYS;
  const reports: SourceReport[] = [];
  const warnings: string[] = [];

  if (options.offline === true) {
    log.warn('[campus] offline mode - no upstream reads');
    return { items: [], scanned: 0, matched: 0, reports, warnings: ['offline mode'] };
  }

  // --- 1. Fetch ----------------------------------------------------------
  const results: SourceResult<RawItem>[] = await Promise.all([
    fetchTamuCalendar({ ...options, days }),
    fetchAggieAthletics({ ...options, days }),
    fetchDestinationBryan(options),
    fetchGetInvolved({ ...options, days }),
    fetchImleaguesSchedule(options),
  ]);

  for (const result of results) {
    reports.push(reportFor(result));
    warnings.push(...result.warnings.map((w) => `${result.source}: ${w}`));
  }

  const fetched = results.flatMap((result) => result.records);
  const withoutStudies = fetched.filter((item) => !isParticipantResearchStudy(item));
  const raws = withoutStudies.filter(
    (item) => !isRecNoise(item.title, item.summary, item.campus?.organizer ?? null, item.campus?.location ?? null, item.tags),
  );
  const excludedStudies = fetched.length - withoutStudies.length;
  const excludedRec = withoutStudies.length - raws.length;
  const scanned = fetched.length;
  if (excludedStudies > 0) {
    log.info(`[campus] excluded ${excludedStudies} participant-recruitment study record(s); Studies owns that vertical`);
  }
  if (excludedRec > 0) {
    log.info(`[campus] excluded ${excludedRec} rec-facility / travel-club noise record(s)`);
  }
  log.info(`[campus] ${scanned} raw record(s) across ${results.length} source(s)`);

  // --- 2. Normalize ------------------------------------------------------
  const { items: normalized, skipped } = normalizeAll(raws, { now: options.now });
  if (skipped > 0) warnings.push(`campus: skipped ${skipped} unpublishable record(s)`);

  // --- 3. Dedupe ---------------------------------------------------------
  // Expect a lot of collapsing here: an event owned by 'College of Engineering'
  // also shows up in the main feed and often in a department feed, all sharing
  // one LiveWhale id, so pass 1 catches them exactly.
  const { items: deduped, collapsed, clusters } = dedupe(normalized);
  log.info(`[campus] dedupe collapsed ${collapsed} duplicate(s) into ${clusters.length} cluster(s)`);

  // --- 3b. Co-marketed events -------------------------------------------
  // Club Crawl is posted once per participating organization across both
  // official sources. Preserve those organizations as search tags on one
  // real-world event instead of flooding one date with dozens of cards.
  const { items: coMarketed, collapsed: coMarketedCollapsed } = collapseCoMarketedEvents(deduped);
  log.info(`[campus] co-marketing collapse folded ${coMarketedCollapsed} duplicate event card(s)`);

  // --- 3c. Series --------------------------------------------------------
  // Separate step from dedupe on purpose: these are genuinely different events
  // (five days of one conference, five LiveWhale ids) that the user thinks of
  // as one thing. See src/campus/series.ts.
  const { items: series, collapsed: seriesCollapsed } = collapseSeries(coMarketed);
  log.info(`[campus] series collapsing folded ${seriesCollapsed} extra occurrence(s)`);

  // --- 4. Score ----------------------------------------------------------
  const context: CampusContext = {
    now: options.now,
    mutedInterests: options.context?.mutedInterests ?? new Set(),
    watchedCompanies: options.context?.watchedCompanies ?? new Set(),
  };
  const scored = scoreCampus(series, context);

  // --- 5. Drop what is over or irrelevant --------------------------------
  const cutoff = Date.parse(options.now) - KEEP_FINISHED_HOURS * 3_600_000;
  const survivors = scored.filter((item) => {
    const campus = item.campus;
    if (campus === undefined) return false;

    const end = campus.endsAt ?? campus.startsAt;
    if (end !== null) {
      const finishedAt = Date.parse(end);
      if (Number.isFinite(finishedAt) && finishedAt < cutoff) return false;
    }

    // Cancelled events are kept below the floor on purpose: the user may have
    // been planning to go, and "this got cancelled" is the single most useful
    // thing Radar can tell them that week.
    // Far-out IMLeagues sports can sit below the discovery floor until their
    // season draws closer. They still belong on the Intramurals tab, so the
    // official schedule bypasses the score cut — but only for sports that
    // still have a remaining season. Ended rows are dropped above via endsAt.
    const officialIntramuralSchedule = item.sources.some((source) => source.source === 'imleagues');
    const officialGame = item.sources.some((source) => source.source === 'aggie-athletics');
    return item.relevance >= INGEST_THRESHOLD || campus.isCancelled || officialIntramuralSchedule || officialGame;
  });

  log.info(`[campus] ${survivors.length}/${scored.length} kept after the floor and the past-events cut`);

  return {
    items: [...survivors].sort(byRelevance),
    scanned,
    matched: survivors.length,
    reports,
    warnings,
  };
}
