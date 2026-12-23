# Radar

Texas A&M events, Aggie games, things to do in Bryan and paid research studies in one place: <https://harsh.bet/radar/>

- **This week**: the next few days, upcoming home games, events with food, and studies that pay well.
- **Events**: every upcoming event by day, on a map, or one at a time. Filter by kind, search, and save what you like.
- **Paid studies**: open studies with their pay divided by the time they take, so you can compare them.
- **Papers**: a short weekly list of new papers on tuberculosis and molecular evolution.

There are no accounts. What a visitor saves stays in their browser, with a backup file to move it. Sync between devices is only set up for the owner.

Radar is not run by Texas A&M University.

## Where listings come from

| Source | Used for |
| --- | --- |
| Texas A&M events calendar | Talks, workshops, career events, deadlines |
| 12thman.com | Aggie games |
| Destination Bryan | Events in Bryan (dates only, no times) |
| Aggie Research Volunteers, ClinicalTrials.gov | Research studies |
| Europe PMC, PubMed, bioRxiv, medRxiv, arXiv, OpenAlex, DOAJ, Zenodo, Crossref | Papers |

`refresh.yml` reads them twice a day and commits the result to `src/data/`. Every push to `main` builds that committed data and deploys it to GitHub Pages.

If a source is down, its last listings stay up. Staff and coordinator email addresses are never written to the site in plain text, and the build fails if one slips through.

## Run it

Needs Node 22.12 or newer.

```bash
npm ci
npm run ingest       # read the sources, or ingest:offline to reuse the saved data
npm run dev          # http://localhost:4321/radar/
npm run test:run
npm run typecheck
npm run build        # ingest, then build to dist/
```

## Where things are

- `src/campus`, `src/studies`, `src/research`: read, clean up and rank each kind of listing
- `src/core`: requests, stable ids, merging duplicates, and spotting changes between runs
- `src/pages`, `src/components`, `src/client`: the site
- `scripts/ingest.ts`: runs every source and writes `src/data/`

The ranking rules are plain lists in `src/research/profile.ts` and `src/campus/profile.ts`.
