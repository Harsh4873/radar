import { beforeEach, describe, expect, it } from 'vitest';

import { resetThrottle } from '@/core/http.ts';
import { fetchDoaj, mapDoajRecord } from '@/research/sources/doaj.ts';
import { fetchZenodo, mapZenodoHit } from '@/research/sources/zenodo.ts';
import { fetchCampusWeather, mapWeatherPeriods } from '@/campus/sources/weather.ts';

const log = { info: () => {}, warn: () => {}, error: () => {} };

beforeEach(() => resetThrottle());

describe('DOAJ connector', () => {
  const sampleRecord = {
    id: 'abc123',
    created_date: '2026-12-17T20:00:00Z',
    last_updated: '2026-12-17T21:00:00Z',
    bibjson: {
      title: 'Positive selection in <i>Mycobacterium tuberculosis</i>',
      abstract: 'Genome-wide scan across clinical isolates.',
      year: '2026',
      month: '12',
      keywords: ['Mycobacterium tuberculosis', 'positive selection'],
      author: [{ name: 'Jane Doe', affiliations: ['Lab A'] }],
      identifier: [{ type: 'doi', id: 'https://doi.org/10.1186/s13073-026-01789-6' }],
      link: [{ type: 'fulltext', content_type: 'PDF', url: 'https://example.org/paper.pdf' }],
      journal: { title: 'Genome Medicine' },
    },
  };

  it('maps open-access articles with normalized DOI and full-text link', () => {
    const mapped = mapDoajRecord(sampleRecord, 'test');
    expect(mapped).not.toBeNull();
    expect(mapped?.source).toBe('doaj');
    expect(mapped?.title).toBe('Positive selection in Mycobacterium tuberculosis');
    expect(mapped?.identity).toContain('doi:10.1186/s13073-026-01789-6');
    expect(mapped?.research?.isOpenAccess).toBe(true);
    expect(mapped?.research?.openAccessUrl).toBe('https://example.org/paper.pdf');
    expect(mapped?.research?.journal).toBe('Genome Medicine');
  });

  it('fetches and filters out archival records outside the lookback window', async () => {
    const oldRecord = {
      ...sampleRecord,
      id: 'old1',
      created_date: '2020-01-01T00:00:00Z',
      bibjson: { ...sampleRecord.bibjson, year: '2020', month: '01' },
    };
    const result = await fetchDoaj({
      queries: ['mtb'],
      fromDate: '2026-12-01',
      attempts: 1,
      log,
      fetchImpl: async () => new Response(JSON.stringify({ total: 2, results: [sampleRecord, oldRecord] }), { status: 200 }),
    });
    expect(result.error).toBeNull();
    expect(result.records).toHaveLength(1);
    expect(result.records[0]?.externalId).toBe('abc123');
  });

  it('degrades gracefully when upstream fails', async () => {
    const result = await fetchDoaj({
      queries: ['mtb'],
      attempts: 1,
      log,
      fetchImpl: async () => new Response('boom', { status: 503 }),
    });
    expect(result.records).toHaveLength(0);
    expect(result.failedRequests).toBe(1);
    expect(result.error).toContain('failed');
  });
});

describe('Zenodo connector', () => {
  const sampleHit = {
    id: 24190622,
    doi: '10.5281/zenodo.24190622',
    conceptdoi: '10.5281/zenodo.24190460',
    doi_url: 'https://doi.org/10.5281/zenodo.24190622',
    created: '2026-11-13T09:26:59Z',
    modified: '2026-11-13T09:27:00Z',
    metadata: {
      title: 'CodonSelection.jl — HyPhy-compatible codon model suite',
      description: '<p>Scripts and tooling for <b>codon models</b> and positive selection.</p>',
      publication_date: '2026-11-13',
      language: 'eng',
      access_right: 'open',
      keywords: ['codon model', 'HyPhy'],
      creators: [{ name: 'Alex Smith', orcid: '0000-0001-2345-6789' }],
      resource_type: { type: 'software', title: 'Software' },
    },
    links: { self_html: 'https://zenodo.org/records/24190622' },
  };

  it('uses conceptdoi so new software releases collapse together and filters non-English', () => {
    const mapped = mapZenodoHit(sampleHit, 'test');
    expect(mapped).not.toBeNull();
    expect(mapped?.source).toBe('zenodo');
    expect(mapped?.identity).toContain('zenodo-concept:10.5281/zenodo.24190460');
    expect(mapped?.identity).toContain('doi:10.5281/zenodo.24190622');
    expect(mapped?.research?.journal).toBe('Zenodo Software');

    const nonEnglish = mapZenodoHit(
      { ...sampleHit, metadata: { ...sampleHit.metadata, language: 'rus' } },
      'test',
    );
    expect(nonEnglish).toBeNull();
  });

  it('fetches software hits without throwing on failure', async () => {
    const ok = await fetchZenodo({
      queries: ['codon'],
      attempts: 1,
      log,
      fetchImpl: async () => new Response(JSON.stringify({ hits: { total: 1, hits: [sampleHit] } }), { status: 200 }),
    });
    expect(ok.records).toHaveLength(1);
    expect(ok.error).toBeNull();

    const fail = await fetchZenodo({
      queries: ['codon'],
      attempts: 1,
      log,
      fetchImpl: async () => new Response('nope', { status: 500 }),
    });
    expect(fail.records).toHaveLength(0);
    expect(fail.failedRequests).toBe(1);
  });
});

describe('NWS weather connector', () => {
  it('maps forecast periods safely and bounds output length', () => {
    const mapped = mapWeatherPeriods({
      properties: {
        periods: [
          {
            name: 'Saturday',
            startTime: '2026-12-19T06:00:00-06:00',
            isDaytime: true,
            temperature: 64,
            temperatureUnit: 'F',
            shortForecast: 'Sunny',
            probabilityOfPrecipitation: { value: 5.4 },
          },
          {
            name: 'Broken',
            temperature: 'warm' as unknown as number,
          },
        ],
      },
    }, 4);
    expect(mapped).toEqual([
      {
        name: 'Saturday',
        startTime: '2026-12-19T06:00:00-06:00',
        isDaytime: true,
        temperature: 64,
        temperatureUnit: 'F',
        shortForecast: 'Sunny',
        precipChance: 5,
      },
    ]);
  });

  it('follows points -> forecast URL and degrades to [] on error', async () => {
    const ok = await fetchCampusWeather({
      attempts: 1,
      limit: 2,
      log,
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.includes('/points/')) {
          return new Response(JSON.stringify({ properties: { forecast: 'https://api.weather.gov/gridpoints/HGX/1,2/forecast' } }), { status: 200 });
        }
        return new Response(JSON.stringify({
          properties: {
            periods: [{
              name: 'Today',
              startTime: '2026-12-19T12:00:00-06:00',
              isDaytime: true,
              temperature: 68,
              temperatureUnit: 'F',
              shortForecast: 'Clear',
              probabilityOfPrecipitation: { value: 0 },
            }],
          },
        }), { status: 200 });
      },
    });
    expect(ok).toHaveLength(1);
    expect(ok[0]?.temperature).toBe(68);

    const err = await fetchCampusWeather({
      attempts: 1,
      log,
      fetchImpl: async () => new Response('down', { status: 503 }),
    });
    expect(err).toEqual([]);
  });
});
