/**
 * Destination Bryan public events calendar connector.
 *
 * Reads up to 2 paginated HTML pages from `https://www.destinationbryan.com/events/`
 * (public tourism site, no bot gate, no auth) so local Downtown Bryan and
 * Brazos Valley events surface alongside Texas A&M campus calendars.
 *
 * Generic fitness filler (e.g. recurring yoga classes) is excluded so the
 * feed stays focused on genuinely notable local happenings.
 */

import type { Logger, RawItem, SourceResult } from '@/types.ts';
import { consoleLogger, describeError, getText, type RequestOptions } from '@/core/http.ts';
import { collapse, htmlToText } from '@/core/text.ts';

const EVENTS_BASE = 'https://www.destinationbryan.com/events/';
const MAX_PAGES = 2;

const MONTHS: Readonly<Record<string, number>> = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
  jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

const SKIP_RE = /\b(yoga|pilates|zumba|spin class|group fitness|aerobics|crossfit)\b/i;

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function resolveDateHeading(raw: string, nowIso: string): { startsAt: string; endsAt: string | null } | null {
  const clean = collapse(htmlToText(raw));
  // Matches "December 19" or "Dec 19, 2026" or "December 19 - 21"
  const match = clean.match(/([A-Za-z]+)\s+(\d{1,2})(?:\s*[-–]\s*(?:([A-Za-z]+)\s+)?(\d{1,2}))?(?:,?\s+(\d{4}))?/);
  if (!match) return null;

  const mon = MONTHS[(match[1] ?? '').toLowerCase()];
  const day = Number.parseInt(match[2] ?? '', 10);
  if (!mon || !Number.isFinite(day) || day < 1 || day > 31) return null;

  const now = new Date(nowIso);
  let year = match[5] ? Number.parseInt(match[5], 10) : now.getUTCFullYear();
  if (!match[5]) {
    // Handle December -> January rollover cleanly.
    const curMonth = now.getUTCMonth() + 1;
    if (curMonth >= 11 && mon <= 3) year += 1;
    else if (curMonth <= 2 && mon >= 11) year -= 1;
  }

  // Approximate Central offset (-06:00 Nov-Feb, -05:00 Mar-Oct) for all-day display.
  const offset = mon >= 3 && mon <= 10 ? '-05:00' : '-06:00';
  const startsAt = new Date(`${year}-${pad(mon)}-${pad(day)}T00:00:00${offset}`).toISOString();

  let endsAt: string | null = null;
  if (match[4]) {
    const endMon = match[3] ? (MONTHS[match[3].toLowerCase()] ?? mon) : mon;
    const endDay = Number.parseInt(match[4], 10);
    const endYear = endMon < mon ? year + 1 : year;
    const endOffset = endMon >= 3 && endMon <= 10 ? '-05:00' : '-06:00';
    if (Number.isFinite(endDay) && endDay >= 1 && endDay <= 31) {
      endsAt = new Date(`${endYear}-${pad(endMon)}-${pad(endDay)}T23:59:59${endOffset}`).toISOString();
    }
  }
  return { startsAt, endsAt };
}

function decodeAttr(value: string): string {
  return collapse(htmlToText(value));
}

/** Pure HTML parser exported for hermetic unit testing. */
export function parseDestinationBryanHtml(html: string, nowIso: string): RawItem[] {
  const records: RawItem[] = [];
  const seen = new Set<string>();
  const nowMs = Date.parse(nowIso);
  const parts = html.split('<div class="card__inner');

  for (let i = 1; i < parts.length; i += 1) {
    const chunk = parts[i] ?? '';
    const hrefMatch = chunk.match(/href="(https:\/\/www\.destinationbryan\.com\/events\/[^"]+)"/);
    const url = hrefMatch?.[1];
    if (!url || /\/(?:annual|submit-your-event|live-music)\/?$/.test(url)) continue;

    const idMatch = chunk.match(/data-dms-partner-id="([^"]+)"/);
    const titleMatch = chunk.match(/data-dms-partner-name="([^"]+)"/)
      ?? chunk.match(/<div class="card__heading">\s*<a[^>]*>([\s\S]*?)<\/a>/);
    const catMatch = chunk.match(/data-dms-category-name="([^"]+)"/);
    const regionMatch = chunk.match(/<span class="card__region">([\s\S]*?)<\/span>/);
    const addrMatch = chunk.match(/<span class="card__address">([\s\S]*?)<\/span>/);
    const dateMatch = chunk.match(/<span class="card__date-heading"[^>]*>([\s\S]*?)<\/span>/);

    const title = titleMatch?.[1] ? decodeAttr(titleMatch[1]) : '';
    if (!title || SKIP_RE.test(title)) continue;

    const externalId = idMatch?.[1] ?? url.replace(/\/$/, '').split('/').pop() ?? title.toLowerCase();
    if (seen.has(externalId)) continue;
    seen.add(externalId);

    const resolved = dateMatch?.[1] ? resolveDateHeading(dateMatch[1], nowIso) : null;
    if (!resolved) continue;

    // Skip events that already wrapped up more than 24h ago.
    const effectiveEnd = Date.parse(resolved.endsAt ?? resolved.startsAt) + 86_400_000;
    if (Number.isFinite(effectiveEnd) && effectiveEnd < nowMs) continue;

    const region = regionMatch?.[1] ? decodeAttr(regionMatch[1]) : 'Bryan, TX';
    const address = addrMatch?.[1] ? decodeAttr(addrMatch[1]) : '';
    const categoryName = catMatch?.[1] ? decodeAttr(catMatch[1]) : 'Local Event';
    const location = [region, address].filter(Boolean).join(' · ') || 'Bryan, TX';

    records.push({
      vertical: 'campus',
      source: 'destination-bryan',
      externalId,
      channel: region,
      url,
      title,
      summary: `${categoryName} event in ${region}. Listed by Destination Bryan.`,
      occurredAt: resolved.startsAt,
      endsAt: resolved.endsAt,
      lastModified: null,
      tags: ['Bryan', 'B/CS', 'Local Event', categoryName],
      identity: [`event:destination-bryan-${externalId}`],
      campus: {
        category: 'community',
        startsAt: resolved.startsAt,
        endsAt: resolved.endsAt,
        isAllDay: true,
        isCancelled: false,
        isOnline: false,
        onlineUrl: null,
        location,
        coordinates: null,
        organizer: 'Destination Bryan',
        audience: ['Students', 'Public'],
        eventTypes: ['Local Event', 'Bryan', categoryName],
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

  return records;
}

export interface DestinationBryanOptions extends RequestOptions {
  now: string;
  log?: Logger;
}

export async function fetchDestinationBryan(options: DestinationBryanOptions): Promise<SourceResult<RawItem>> {
  const startedAt = Date.now();
  const log = options.log ?? consoleLogger;
  const seen = new Set<string>();
  const records: RawItem[] = [];
  const warnings: string[] = [];
  let failedRequests = 0;

  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const pageUrl = page === 1 ? EVENTS_BASE : `${EVENTS_BASE}?page=${page}`;
    try {
      const html = await getText(pageUrl, {
        ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
        ...(options.attempts === undefined ? {} : { attempts: options.attempts }),
      });
      const parsed = parseDestinationBryanHtml(html, options.now);
      for (const item of parsed) {
        if (seen.has(item.externalId)) continue;
        seen.add(item.externalId);
        records.push(item);
      }
      log.info(`[destination-bryan] page ${page}: ${parsed.length} event(s)`);
    } catch (error) {
      failedRequests += 1;
      warnings.push(`page ${page}: ${describeError(error)}`);
    }
  }

  return {
    source: 'destination-bryan',
    records,
    fetchSource: records.length > 0 ? 'network' : 'empty',
    warnings,
    error: failedRequests === MAX_PAGES ? 'Destination Bryan pages failed' : null,
    durationMs: Date.now() - startedAt,
    failedRequests,
  };
}
