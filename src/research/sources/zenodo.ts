/**
 * Zenodo - open-source bioinformatics software and analysis releases.
 *
 * Unlike literature indexes that skip code deposits, Zenodo surfaces new
 * codon-model, selection-test, and M. tuberculosis comparative-genomics tools
 * directly with stable concept DOIs so version bumps collapse cleanly into one
 * tracked card.
 *
 * API: https://developers.zenodo.org/
 */

import type { Logger, RawItem, SourceResult } from '@/types.ts';
import { buildUrl, consoleLogger, describeError, getJson, type RequestOptions } from '@/core/http.ts';
import { htmlToText, normalizeDoi, toIso } from '@/core/text.ts';

const ENDPOINT = 'https://zenodo.org/api/records';
const DEFAULT_SIZE = 15;

interface ZenodoCreator {
  name?: string;
  orcid?: string;
  affiliation?: string;
}

interface ZenodoHit {
  id?: number;
  doi?: string;
  conceptdoi?: string;
  doi_url?: string;
  created?: string;
  modified?: string;
  metadata?: {
    doi?: string;
    title?: string;
    description?: string;
    publication_date?: string;
    language?: string;
    access_right?: string;
    keywords?: string[];
    creators?: ZenodoCreator[];
    resource_type?: { type?: string; title?: string };
  };
  links?: {
    self_html?: string;
  };
}

interface ZenodoResponse {
  hits?: {
    total?: number;
    hits?: ZenodoHit[];
  };
}

export const ZENODO_QUERIES: readonly string[] = [
  '("codon model" OR PAML OR codeml OR HyPhy OR genomegaMap) AND selection',
  '"Mycobacterium tuberculosis" AND ("positive selection" OR phylogenomics OR "comparative genomics")',
];

export function mapZenodoHit(hit: ZenodoHit, query: string): RawItem | null {
  const meta = hit.metadata;
  const title = htmlToText(meta?.title ?? '');
  if (title.length === 0) return null;

  const lang = meta?.language?.toLowerCase();
  if (lang !== undefined && lang !== 'eng' && lang !== 'en') return null;

  const doi = normalizeDoi(hit.doi ?? meta?.doi ?? null);
  const conceptDoi = normalizeDoi(hit.conceptdoi ?? null);
  const identity: string[] = [];
  // Prefer conceptdoi so v1.0, v1.1, and v1.2 of the same tool collapse into one item.
  if (conceptDoi !== null) identity.push(`zenodo-concept:${conceptDoi}`);
  if (doi !== null) identity.push(`doi:${doi}`);
  if (hit.id !== undefined) identity.push(`zenodo:${String(hit.id)}`);

  const url = hit.links?.self_html
    ?? hit.doi_url
    ?? (doi !== null ? `https://doi.org/${doi}` : `https://zenodo.org/records/${String(hit.id ?? '')}`);
  const abstract = htmlToText(meta?.description ?? '');
  const publishedDate = toIso(meta?.publication_date) ?? toIso(hit.created);
  const authors = (meta?.creators ?? [])
    .map((creator) => ({
      name: htmlToText(creator.name ?? ''),
      orcid: creator.orcid ? `https://orcid.org/${creator.orcid}` : null,
      affiliation: creator.affiliation ? htmlToText(creator.affiliation) : null,
    }))
    .filter((a) => a.name.length > 0);
  const keywords = (meta?.keywords ?? [])
    .map((k) => htmlToText(k))
    .filter((k) => k.length > 0)
    .slice(0, 8);
  const resourceType = meta?.resource_type?.type ?? 'software';
  const isOpen = meta?.access_right === 'open' || meta?.access_right === undefined;

  return {
    vertical: 'research',
    source: 'zenodo',
    externalId: String(hit.id ?? doi ?? title.slice(0, 64)),
    channel: query,
    url,
    title,
    summary: abstract,
    occurredAt: publishedDate,
    endsAt: null,
    lastModified: toIso(hit.modified),
    tags: [resourceType === 'software' ? 'Software / tool' : 'Dataset', ...keywords].slice(0, 10),
    identity,
    research: {
      doi,
      pmid: null,
      pmcid: null,
      arxivId: null,
      openAlexId: null,
      kind: resourceType === 'dataset' ? 'dataset' : 'other',
      journal: resourceType === 'software' ? 'Zenodo Software' : 'Zenodo',
      authors,
      abstract,
      publishedDate,
      citedByCount: null,
      isOpenAccess: isOpen,
      openAccessUrl: isOpen ? url : null,
      topics: keywords,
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

export interface ZenodoOptions extends RequestOptions {
  queries?: readonly string[];
  size?: number;
  log?: Logger;
}

export async function fetchZenodo(options: ZenodoOptions = {}): Promise<SourceResult<RawItem>> {
  const log = options.log ?? consoleLogger;
  const queries = options.queries ?? ZENODO_QUERIES;
  const size = Math.max(1, Math.min(options.size ?? DEFAULT_SIZE, 25));
  const startedAt = Date.now();
  const warnings: string[] = [];
  const records: RawItem[] = [];
  let failures = 0;

  for (const query of queries) {
    try {
      const url = buildUrl(ENDPOINT, {
        q: query,
        type: 'software',
        sort: 'mostrecent',
        size,
      });
      const { data } = await getJson<ZenodoResponse>(url, options);
      const hits = Array.isArray(data?.hits?.hits) ? data.hits.hits : [];
      let kept = 0;
      for (const hit of hits) {
        const mapped = mapZenodoHit(hit, query);
        if (mapped !== null) {
          records.push(mapped);
          kept += 1;
        }
      }
      log.info(`[zenodo] "${query.slice(0, 48)}" -> ${kept}/${hits.length} software record(s)`);
    } catch (err) {
      failures += 1;
      const message = describeError(err);
      warnings.push(`query failed (${query.slice(0, 48)}): ${message}`);
      log.warn(`[zenodo] query FAILED: ${message}`);
    }
  }

  const allFailed = queries.length > 0 && failures === queries.length;
  return {
    source: 'zenodo',
    records,
    fetchSource: allFailed ? 'empty' : 'network',
    warnings,
    error: allFailed ? `all ${failures} quer(ies) failed` : null,
    durationMs: Date.now() - startedAt,
    failedRequests: failures,
  };
}
