/**
 * Local Texas A&M newspapers & campus blogs RSS connector.
 *
 * Pulls public RSS 2.0 feeds from:
 *   - The Battalion (`https://thebatt.com/feed/`)
 *   - Texas A&M Today (`https://today.tamu.edu/feed/`)
 *
 * Note: The Eagle (`theeagle.com`) rate-limits automated RSS requests (HTTP 429)
 * and Get Involved `/events` sits behind a Cloudflare challenge (HTTP 403), so
 * Radar deliberately omits both rather than bypassing gates or spamming retries.
 */

import type { LocalHeadline, Logger } from '@/types.ts';
import { consoleLogger, describeError, getText, type RequestOptions } from '@/core/http.ts';
import { collapse, htmlToText } from '@/core/text.ts';
import { scrubEmails } from '@/studies/mailto.ts';

interface PressFeed {
  source: LocalHeadline['source'];
  sourceLabel: string;
  url: string;
}

const PRESS_FEEDS: readonly PressFeed[] = [
  {
    source: 'the-battalion',
    sourceLabel: 'The Battalion',
    url: 'https://thebatt.com/feed/',
  },
  {
    source: 'tamu-today',
    sourceLabel: 'Texas A&M Today',
    url: 'https://today.tamu.edu/feed/',
  },
];

function unwrapCdata(value: string): string {
  return value.replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, '$1').trim();
}

function readTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const match = block.match(re);
  return match?.[1] ? unwrapCdata(match[1]) : '';
}

function inferTags(title: string, summary: string): string[] {
  const hay = `${title} ${summary}`.toLowerCase();
  const tags: string[] = [];
  if (/\b(basketball|football|baseball|softball|volleyball|soccer|aggies?|reed arena|kyle field|12th man|ncaa|sec)\b/.test(hay)) tags.push('games');
  if (/\b(bryan|downtown|college station|brazos|local|city council)\b/.test(hay)) tags.push('bryan');
  if (/\b(career|employer|recruiting|internship|job|company|hiring)\b/.test(hay)) tags.push('careers');
  if (/\b(research|lab|grant|study|scientist|professor|discovery)\b/.test(hay)) tags.push('research');
  if (/\b(intramural|club|msc|student|senate|corps|parking|transit|deadline)\b/.test(hay)) tags.push('campus');
  return tags;
}

function hashId(value: string): string {
  let h = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** Pure RSS 2.0 parser exported for hermetic unit testing. */
export function parseRssFeed(xml: string, feed: PressFeed, limit = 8): LocalHeadline[] {
  const out: LocalHeadline[] = [];
  const items = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? [];

  for (const block of items) {
    const rawTitle = readTag(block, 'title');
    const title = scrubEmails(collapse(htmlToText(rawTitle)), '');
    if (!title || /^GALLERY:/i.test(title)) continue;

    const link = readTag(block, 'link').trim();
    if (!/^https?:\/\//.test(link)) continue;

    const rawDesc = readTag(block, 'description');
    const summary = scrubEmails(collapse(htmlToText(rawDesc)), '').slice(0, 220);
    const pubDate = readTag(block, 'pubDate');
    const parsedDate = pubDate ? Date.parse(pubDate) : Number.NaN;

    out.push({
      id: `${feed.source}-${hashId(link)}`,
      source: feed.source,
      sourceLabel: feed.sourceLabel,
      title,
      summary,
      url: link,
      publishedAt: Number.isFinite(parsedDate) ? new Date(parsedDate).toISOString() : null,
      tags: inferTags(title, summary),
    });
    if (out.length >= limit) break;
  }

  return out;
}

export interface LocalPressOptions extends RequestOptions {
  limit?: number;
  log?: Logger;
}

export async function fetchLocalPress(options: LocalPressOptions = {}): Promise<LocalHeadline[]> {
  const log = options.log ?? consoleLogger;
  const maxTotal = options.limit ?? 12;
  const seen = new Set<string>();
  const headlines: LocalHeadline[] = [];

  for (const feed of PRESS_FEEDS) {
    try {
      const xml = await getText(feed.url, {
        ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
        ...(options.attempts === undefined ? {} : { attempts: options.attempts }),
      });
      const parsed = parseRssFeed(xml, feed, 8);
      for (const h of parsed) {
        if (seen.has(h.url)) continue;
        seen.add(h.url);
        headlines.push(h);
      }
      log.info(`[local-press] ${feed.sourceLabel}: ${parsed.length} headline(s)`);
    } catch (error) {
      log.warn(`[local-press] ${feed.sourceLabel} skipped: ${describeError(error)}`);
    }
  }

  return headlines
    .sort((a, b) => (Date.parse(b.publishedAt ?? '') || 0) - (Date.parse(a.publishedAt ?? '') || 0))
    .slice(0, maxTotal);
}
