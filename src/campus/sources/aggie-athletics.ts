/**
 * Official Texas A&M Aggie Athletics schedule connector (`12thman.com`).
 *
 * Reads the official `schema.org` JSON-LD (`Event` / `SportsEvent`) embedded
 * in `12thman.com/sports/<slug>/schedule` with an honest Radar User-Agent
 * (`12thman.com/robots.txt` allows crawling public schedules).
 *
 * Home games in College Station / Bryan are tagged `12th Man Rewards` because
 * home Aggie Athletics events support student check-in through the 12th Man
 * Mobile app. Exact point totals live only inside the FanMaker app, so Radar
 * never invents point numbers — it flags eligible home games and points
 * students to the app to check in.
 */

import type { Logger, RawItem, SourceResult } from '@/types.ts';
import { consoleLogger, describeError, getText, type RequestOptions } from '@/core/http.ts';
import { collapse, htmlToText } from '@/core/text.ts';

const ROOT = 'https://12thman.com';
const KEEP_PAST_HOURS = 18;
const DEFAULT_LOOKAHEAD_DAYS = 90;

export interface AggieSportFeed {
  slug: string;
  label: string;
  homeVenue: string;
  homeCoords: [number, number];
}

export const AGGIE_SPORT_FEEDS: readonly AggieSportFeed[] = [
  { slug: 'mens-basketball', label: "Men's Basketball", homeVenue: 'Reed Arena', homeCoords: [30.6054, -96.3461] },
  { slug: 'womens-basketball', label: "Women's Basketball", homeVenue: 'Reed Arena', homeCoords: [30.6054, -96.3461] },
  { slug: 'baseball', label: 'Baseball', homeVenue: 'Olsen Field at Blue Bell Park', homeCoords: [30.6059, -96.3418] },
  { slug: 'softball', label: 'Softball', homeVenue: 'Davis Diamond', homeCoords: [30.6042, -96.3474] },
  { slug: 'football', label: 'Football', homeVenue: 'Kyle Field', homeCoords: [30.6099, -96.3404] },
  { slug: 'soccer', label: 'Soccer', homeVenue: 'Ellis Field', homeCoords: [30.6048, -96.3490] },
  { slug: 'volleyball', label: 'Volleyball', homeVenue: 'Reed Arena', homeCoords: [30.6054, -96.3461] },
  { slug: 'mens-tennis', label: "Men's Tennis", homeVenue: 'Mitchell Tennis Center', homeCoords: [30.6051, -96.3446] },
  { slug: 'womens-tennis', label: "Women's Tennis", homeVenue: 'Mitchell Tennis Center', homeCoords: [30.6051, -96.3446] },
];

interface JsonLdEvent {
  '@id'?: string;
  '@type'?: string;
  name?: string;
  description?: string;
  startDate?: string;
  endDate?: string;
  eventStatus?: string;
  eventSchedule?: {
    startDate?: string;
    startTime?: string;
  };
  location?: {
    name?: string;
  };
}

function isLocalVenue(name: string, locationName: string): boolean {
  const loc = locationName.toLowerCase();
  if (/college station|bryan|reed arena|kyle field|olsen|blue bell|ellis field|davis diamond|mitchell tennis|hildebrand/.test(loc)) {
    return true;
  }
  if (/\bvs\.?\s/.test(name.toLowerCase()) && !/\bat\s/.test(name.toLowerCase()) && loc === '') return true;
  return false;
}

function cleanEventId(rawId: string | undefined, sportSlug: string, name: string, startIso: string): string {
  const tail = rawId?.split('/').pop()?.replace(/[^a-zA-Z0-9_-]/g, '');
  if (tail && /^\d+$/.test(tail)) return `${sportSlug}-${tail}`;
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32);
  return `${sportSlug}-${startIso.slice(0, 10)}-${slug}`;
}

/** Pure HTML/JSON-LD parser exported for hermetic unit testing. */
export function parse12thManScheduleHtml(
  html: string,
  sport: AggieSportFeed,
  nowMs: number,
  maxMs: number,
): RawItem[] {
  const scripts = html.match(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi) ?? [];
  const items: RawItem[] = [];
  const seen = new Set<string>();
  const scheduleUrl = `${ROOT}/sports/${sport.slug}/schedule`;

  for (const script of scripts) {
    const body = script.replace(/^<script[^>]*>/i, '').replace(/<\/script>$/i, '').trim();
    let parsed: { '@graph'?: JsonLdEvent[]; '@type'?: string };
    try {
      parsed = JSON.parse(body) as { '@graph'?: JsonLdEvent[]; '@type'?: string };
    } catch {
      continue;
    }
    const graph = Array.isArray(parsed['@graph']) ? parsed['@graph'] : [];
    for (const entry of graph) {
      if (entry['@type'] !== 'Event' && entry['@type'] !== 'SportsEvent') continue;
      if (!entry.name || !entry.startDate) continue;

      const startMs = Date.parse(entry.startDate);
      if (!Number.isFinite(startMs)) continue;
      if (startMs < nowMs - KEEP_PAST_HOURS * 3_600_000 || startMs > maxMs) continue;

      const rawName = collapse(htmlToText(entry.name));
      // Skip TBA championship placeholder banners that span multiple days starting at midnight.
      if (/final four|college world series|tbd$/i.test(rawName) && entry.eventSchedule?.startTime === '00:00:00') {
        continue;
      }

      const locName = collapse(htmlToText(entry.location?.name ?? ''));
      const isHome = isLocalVenue(rawName, locName);
      const isCancelled = /cancelled|canceled|postponed/i.test(entry.eventStatus ?? '');
      const startsAt = new Date(startMs).toISOString();
      const endMs = entry.endDate && Number.isFinite(Date.parse(entry.endDate))
        ? Date.parse(entry.endDate)
        : startMs + 2.5 * 3_600_000;
      const endsAt = new Date(endMs).toISOString();

      const dedupeKey = `${rawName.toLowerCase()}|${startsAt.slice(0, 10)}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const externalId = cleanEventId(entry['@id'], sport.slug, rawName, startsAt);
      const opponentTitle = rawName.replace(/^Texas A&M\s+/i, '');
      const title = `Aggie ${sport.label}: ${opponentTitle}`;
      const location = isHome
        ? `${sport.homeVenue} · College Station, TX`
        : locName || null;

      const summary = isHome
        ? `Home game at ${sport.homeVenue} — eligible for 12th Man Rewards check-in (open the 12th Man app for exact point value).`
        : `Away/neutral matchup for Texas A&M ${sport.label}${locName ? ` (${locName})` : ''}.`;

      items.push({
        vertical: 'campus',
        source: 'aggie-athletics',
        externalId,
        channel: sport.label,
        url: scheduleUrl,
        title,
        summary,
        occurredAt: startsAt,
        endsAt,
        lastModified: null,
        tags: [
          'Aggie Athletics',
          sport.label,
          isHome ? 'Home Game' : 'Away Game',
          ...(isHome ? ['12th Man Rewards'] : []),
        ],
        identity: [`event:12thman-${sport.slug}-${startsAt.slice(0, 10)}-${opponentTitle.toLowerCase().replace(/[^a-z0-9]+/g, '')}`],
        campus: {
          category: 'sports',
          startsAt,
          endsAt,
          isAllDay: false,
          isCancelled,
          isOnline: false,
          onlineUrl: null,
          location,
          coordinates: isHome ? sport.homeCoords : null,
          organizer: `Texas A&M Athletics (${sport.label})`,
          audience: ['Students', 'Fans', 'Public'],
          eventTypes: isHome
            ? ['Athletics', 'Home Game', '12th Man Rewards']
            : ['Athletics', 'Away Game'],
          companies: [],
          food: { confidence: 'none', items: [], evidence: null },
          cost: null,
          hasRegistration: false,
          compensation: null,
          compensationUsd: null,
          deadlineAt: null,
          seriesCount: 1,
        },
      });
    }
  }

  return items;
}

export interface AggieAthleticsOptions extends RequestOptions {
  now: string;
  days?: number;
  log?: Logger;
}

export async function fetchAggieAthletics(options: AggieAthleticsOptions): Promise<SourceResult<RawItem>> {
  const startedAt = Date.now();
  const log = options.log ?? consoleLogger;
  const nowMs = Date.parse(options.now);
  const days = options.days ?? DEFAULT_LOOKAHEAD_DAYS;
  const maxMs = nowMs + days * 86_400_000;
  const records: RawItem[] = [];
  const warnings: string[] = [];
  const failedChannels: string[] = [];

  for (const sport of AGGIE_SPORT_FEEDS) {
    const pageUrl = `${ROOT}/sports/${sport.slug}/schedule`;
    try {
      const html = await getText(pageUrl, {
        ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
        ...(options.attempts === undefined ? {} : { attempts: options.attempts }),
      });
      const parsed = parse12thManScheduleHtml(html, sport, nowMs, maxMs);
      records.push(...parsed);
      log.info(`[aggie-athletics] ${sport.label}: ${parsed.length} upcoming game(s) within ${days}d`);
    } catch (error) {
      failedChannels.push(sport.label);
      warnings.push(`${sport.label}: ${describeError(error)}`);
    }
  }

  return {
    source: 'aggie-athletics',
    records,
    fetchSource: records.length > 0 ? 'network' : 'empty',
    warnings,
    error: failedChannels.length === AGGIE_SPORT_FEEDS.length ? 'All 12thman.com schedule pages failed' : null,
    durationMs: Date.now() - startedAt,
    failedRequests: failedChannels.length,
    failedChannels,
  };
}
