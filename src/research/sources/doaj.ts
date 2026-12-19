/**
 * DOAJ (Directory of Open Access Journals) - peer-reviewed open-access literature.
 *
 * Complements Europe PMC and PubMed by catching smaller specialty open-access
 * journals immediately upon indexing, always with declared OA full-text links
 * and clean author/journal/DOI metadata.
 *
 * API: https://doaj.org/api/docs
 */

import type { Logger, RawItem, SourceResult } from '@/types.ts';
import { consoleLogger, describeError, getJson, type RequestOptions } from '@/core/http.ts';
import { htmlToText, normalizeDoi, toIso } from '@/core/text.ts';

const ENDPOINT = 'https://doaj.org/api/search/articles';
const PAGE_SIZE = 25;

interface DoajAuthor {
  name?: string;
  affiliation?: string;
}

interface DoajIdentifier {
  type?: string;
  id?: string;
}

interface DoajLink {
  type?: string;
  content_type?: string;
  url?: string;
}

interface DoajRecord {
  id?: string;
  created_date?: string;
  last_updated?: string;
  bibjson?: {
    title?: string;
    abstract?: string;
    year?: string;
    month?: string;
    keywords?: string[];
    author?: DoajAuthor[];
    identifier?: DoajIdentifier[];
    link?: DoajLink[];
    journal?: { title?: string };
  };
}

interface DoajResponse {
  total?: number;
  results?: DoajRecord[];
}

export const DOAJ_QUERIES: readonly string[] = [
  '"Mycobacterium tuberculosis" AND ("positive selection" OR "comparative genomics" OR phylogenomics)',
  '"Mycobacterium tuberculosis" AND (diabetes OR "drug resistance") AND evolution',
  '("codon model" OR "dN/dS" OR PAML OR HyPhy) AND selection',
];

function publishedIso(record: DoajRecord): string | null {
  const year = record.bibjson?.year?.trim();
  const monthRaw = record.bibjson?.month?.trim();
  if (year !== undefined && /^\d{4}$/.test(year)) {
    const monthNum = monthRaw !== undefined && /^\d{1,2}$/.test(monthRaw)
      ? Math.max(1, Math.min(12, Number.parseInt(monthRaw, 10)))
      : 1;
    const padded = String(monthNum).padStart(2, '0');
    const candidate = toIso(`${year}-${padded}-01`);
    if (candidate !== null) return candidate;
  }
  return toIso(record.last_updated) ?? toIso(record.created_date);
}

function fullTextUrl(links: readonly DoajLink[] | undefined): string | null {
  if (!links || links.length === 0) return null;
  const pdf = links.find((l) => l.type === 'fulltext' && l.content_type?.toLowerCase() === 'pdf' && typeof l.url === 'string');
  if (pdf?.url) return pdf.url;
  const anyFull = links.find((l) => l.type === 'fulltext' && typeof l.url === 'string');
  return anyFull?.url ?? null;
}

export function mapDoajRecord(record: DoajRecord, query: string): RawItem | null {
  const bib = record.bibjson;
  const title = htmlToText(bib?.title ?? '');
  if (title.length === 0) return null;

  const rawDoi = bib?.identifier?.find((id) => id.type?.toLowerCase() === 'doi')?.id ?? null;
  const doi = normalizeDoi(rawDoi);
  const externalId = record.id ?? doi ?? title.slice(0, 64);

  const identity: string[] = [];
  if (doi !== null) identity.push(`doi:${doi}`);
  if (record.id) identity.push(`doaj:${record.id.toLowerCase()}`);

  const oaUrl = fullTextUrl(bib?.link);
  const url = oaUrl ?? (doi !== null ? `https://doi.org/${doi}` : `https://doaj.org/article/${encodeURIComponent(externalId)}`);
  const abstract = htmlToText(bib?.abstract ?? '');
  const publishedDate = publishedIso(record);

  const authors = (bib?.author ?? [])
    .map((a) => ({
      name: htmlToText(a.name ?? ''),
      orcid: null,
      affiliation: a.affiliation ? htmlToText(a.affiliation) : null,
    }))
    .filter((a) => a.name.length > 0);

  const keywords = (bib?.keywords ?? [])
    .map((k) => htmlToText(k))
    .filter((k) => k.length > 0)
    .slice(0, 10);

  return {
    vertical: 'research',
    source: 'doaj',
    externalId,
    channel: query,
    url,
    title,
    summary: abstract,
    occurredAt: publishedDate,
    endsAt: null,
    lastModified: toIso(record.last_updated),
    tags: ['Open access', ...keywords].slice(0, 10),
    identity,
    research: {
      doi,
      pmid: null,
      pmcid: null,
      arxivId: null,
      openAlexId: null,
      kind: 'journal-article',
      journal: bib?.journal?.title ? htmlToText(bib.journal.title) : null,
      authors,
      abstract,
      publishedDate,
      citedByCount: null,
      isOpenAccess: true,
      openAccessUrl: oaUrl ?? (doi !== null ? `https://doi.org/${doi}` : null),
      topics: keywords.slice(0, 8),
      citesTracked: [],
      lifecycle: {
        preprintVersion: null,
        publishedDoi: null,
        publishedIn: null,
        isSuperseded: false,
      },
    },
  };
}

export interface DoajOptions extends RequestOptions {
  queries?: readonly string[];
  pageSize?: number;
  fromDate?: string;
  log?: Logger;
}

export async function fetchDoaj(options: DoajOptions = {}): Promise<SourceResult<RawItem>> {
  const log = options.log ?? consoleLogger;
  const queries = options.queries ?? DOAJ_QUERIES;
  const pageSize = Math.max(1, Math.min(options.pageSize ?? PAGE_SIZE, 50));
  const fromMs = options.fromDate !== undefined ? Date.parse(`${options.fromDate}T00:00:00Z`) : null;
  const startedAt = Date.now();
  const warnings: string[] = [];
  const records: RawItem[] = [];
  let failures = 0;

  for (const query of queries) {
    try {
      const encoded = encodeURIComponent(query);
      const url = `${ENDPOINT}/${encoded}?pageSize=${pageSize}&sort=created_date:desc`;
      const { data } = await getJson<DoajResponse>(url, options);
      const hits = Array.isArray(data?.results) ? data.results : [];
      let kept = 0;
      for (const hit of hits) {
        const mapped = mapDoajRecord(hit, query);
        if (mapped === null) continue;
        // DOAJ indexes archival open-access issues too; honor the lookback window.
        if (fromMs !== null && mapped.occurredAt !== null) {
          const ts = Date.parse(mapped.occurredAt);
          const createdTs = hit.created_date !== undefined ? Date.parse(hit.created_date) : Number.NaN;
          const recentEnough = (Number.isFinite(ts) && ts >= fromMs - 45 * 86_400_000)
            || (Number.isFinite(createdTs) && createdTs >= fromMs);
          if (!recentEnough) continue;
        }
        records.push(mapped);
        kept += 1;
      }
      log.info(`[doaj] "${query.slice(0, 48)}" -> ${kept}/${hits.length} record(s)`);
    } catch (err) {
      failures += 1;
      const message = describeError(err);
      warnings.push(`query failed (${query.slice(0, 48)}): ${message}`);
      log.warn(`[doaj] query FAILED: ${message}`);
    }
  }

  const allFailed = queries.length > 0 && failures === queries.length;
  return {
    source: 'doaj',
    records,
    fetchSource: allFailed ? 'empty' : 'network',
    warnings,
    error: allFailed ? `all ${failures} quer(ies) failed` : null,
    durationMs: Date.now() - startedAt,
    failedRequests: failures,
  };
}
