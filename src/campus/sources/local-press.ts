/**
 * Local Texas A&M newspapers & campus blogs RSS event-extractor.
 *
 * Scans public RSS feeds from The Battalion and Texas A&M Today strictly for
 * announcements describing upcoming dated campus/local events — opinion pieces,
 * game recaps, and research news articles are intentionally discarded.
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
  { source: 'the-battalion', sourceLabel: 'The Battalion', url: 'https://thebatt.com/feed/' },
  { source: 'tamu-today', sourceLabel: 'Texas A&M Today', url: 'https://today.tamu.edu/feed/' },
];

const EVENT_CUE_RE = /\b(upcoming|will host|is hosting|scheduled for|takes place|join us|register|rsvp|career fair|job fair|info session|open house|festival|concert|showcase|symposium|game night|watch party|bazaar|market|tickets? available)\b/i;
const NOT_EVENT_RE = /^(?:gallery|opinion|editorial|letter|column|review):/i;
const RECAP_RE = /\b(defeats?|survives?|falls to|wins?\s+\d|recap|highlights|dies|obituary|arrested|ranked no\.|study links|researchers?\s+(?:explore|uncover|develop|use))\b/i;

function unwrapCdata(value: string): string {
  return value.replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, '$1').trim();
}

function readTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const match = block.match(re);
  return match?.[1] ? unwrapCdata(match[1]) : '';
}

function hashId(value: string): string {
  let h = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function inferTags(title: string, summary: string): string[] {
  const hay = `${title} ${summary}`.toLowerCase();
  const tags: string[] = [];
  if (/\b(basketball|football|baseball|softball|volleyball|soccer|aggies?|reed arena|kyle field|12th man)\b/.test(hay)) tags.push('games');
  if (/\b(bryan|downtown|college station|brazos)\b/.test(hay)) tags.push('bryan');
  if (/\b(career|employer|recruiting|internship|hiring)\b/.test(hay)) tags.push('careers');
  if (/\b(intramural|club|msc|student|festival|concert|showcase)\b/.test(hay)) tags.push('campus');
  return tags;
}

/** Pure RSS 2.0 event extractor exported for hermetic unit testing. */
export function parseRssFeed(xml: string, feed: PressFeed, limit = 8): LocalHeadline[] {
  const out: LocalHeadline[] = [];
  const items = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? [];

  for (const block of items) {
    const title = scrubEmails(collapse(htmlToText(readTag(block, 'title'))), '');
    if (!title || NOT_EVENT_RE.test(title)) continue;

    const link = readTag(block, 'link').trim();
    if (!/^https?:\/\//.test(link)) continue;

    const summary = scrubEmails(collapse(htmlToText(readTag(block, 'description'))), '').slice(0, 220);
    const hay = `${title} ${summary}`;
    // Only keep genuine upcoming event mentions — never pure news, recaps, or science articles.
    if (!EVENT_CUE_RE.test(hay) || RECAP_RE.test(hay)) continue;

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
  const maxTotal = options.limit ?? 8;
  const seen = new Set<string>();
  const events: LocalHeadline[] = [];

  for (const feed of PRESS_FEEDS) {
    try {
      const xml = await getText(feed.url, {
        ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
        ...(options.attempts === undefined ? {} : { attempts: options.attempts }),
      });
      const parsed = parseRssFeed(xml, feed, 6);
      for (const h of parsed) {
        if (seen.has(h.url)) continue;
        seen.add(h.url);
        events.push(h);
      }
      log.info(`[local-press] ${feed.sourceLabel}: ${parsed.length} event announcement(s)`);
    } catch (error) {
      log.warn(`[local-press] ${feed.sourceLabel} skipped: ${describeError(error)}`);
    }
  }

  return events
    .sort((a, b) => (Date.parse(b.publishedAt ?? '') || 0) - (Date.parse(a.publishedAt ?? '') || 0))
    .slice(0, maxTotal);
}
