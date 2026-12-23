// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyState } from './store.ts';

vi.mock('./store.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./store.ts')>();
  return { ...actual, subscribeRadarState: vi.fn(), saveState: vi.fn() };
});

interface RowOptions {
  day?: string;
  endDay?: string;
  overAt?: string;
  category?: string;
}

const row = (id: string, tabs: string, search: string, options: RowOptions = {}) => `
  <li data-item-id="${id}" data-tabs="${tabs}" data-search="${search}" data-category="${options.category ?? ''}"
    data-day="${options.day ?? '2026-10-12'}" data-end-day="${options.endDay ?? options.day ?? '2026-10-12'}" data-over-at="${options.overAt ?? '2026-12-31T00:00:00Z'}">
    <button data-action="save">Interested</button><button data-action="attend">Going</button><button data-action="dismiss">Hide</button>
  </li>`;
const page = (rows: string) => `
  <button data-pick-day="all">All</button>
  <button data-pick-day="2026-10-11"><span data-day-label>Sun</span></button>
  <button data-pick-day="2026-10-12"><span data-day-label>Mon</span></button>
  <button data-pick-day="2026-10-13"><span data-day-label>Tue</span></button>
  <form data-search-form><input data-event-search><button type="button" data-clear-search hidden>Clear</button></form>
  <button data-tab="all">All</button><button data-tab="for-you">For you</button><button data-tab="clubs">Clubs</button><button data-tab="interested">Interested</button>
  <p data-search-summary role="status"></p><button data-show-dismissed hidden></button>
  <div data-empty-state hidden><h2 data-empty-title></h2><p data-empty-text></p><a data-empty-picks hidden></a><button data-reset-filters>Show all</button></div>
  <div data-feed data-default-tab="all"><section data-date-group data-date-key="2026-10-12"><h2><span data-day-label></span>Monday</h2><ul>${rows}</ul></section></div>
  <button data-show-more hidden></button>`;

const visible = () => [...document.querySelectorAll<HTMLElement>('[data-item-id]')].filter((item) => !item.hidden).map((item) => item.dataset.itemId);
const click = (selector: string) => document.querySelector<HTMLButtonElement>(selector)!.click();
const text = (selector: string) => document.querySelector(selector)?.textContent;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-12T17:00:00Z') });
  localStorage.clear();
  window.history.replaceState({}, '', '/radar/campus/');
  document.body.innerHTML = page([
    row('a', 'clubs,online', 'chess club', { category: 'clubs' }),
    row('b', 'clubs', 'book club', { day: '2026-10-13', category: 'clubs' }),
    row('c', 'sports', 'soccer match', { category: 'sports' }),
  ].join(''));
});

afterEach(() => vi.useRealTimers());

describe('event list', () => {
  it('names days from the visitor’s clock and drops past ones', async () => {
    await import('./feed.ts');
    expect(text('[data-pick-day="2026-10-12"]')).toBe('Today');
    expect(text('[data-pick-day="2026-10-13"]')).toBe('Tomorrow');
    expect(document.querySelector<HTMLElement>('[data-pick-day="2026-10-11"]')?.hidden).toBe(true);
    expect(text('[data-date-group] h2')).toBe('Today, Monday');
  });

  it('hides events that finished after the page was built', async () => {
    document.querySelector('ul')!.innerHTML = row('over', 'clubs', 'morning talk', { overAt: '2026-10-12T16:00:00Z' }) + row('later', 'clubs', 'evening talk');
    await import('./feed.ts');
    expect(visible()).toEqual(['later']);
    expect(text('[data-search-summary]')).toBe('1 event');
  });

  it('combines kind, day and search, and keeps them in the link', async () => {
    await import('./feed.ts');
    click('[data-tab="clubs"]');
    expect(visible()).toEqual(['a', 'b']);
    click('[data-pick-day="2026-10-13"]');
    expect(visible()).toEqual(['b']);
    expect(text('[data-search-summary]')).toBe('1 event tomorrow');
    expect(location.search).toBe('?tab=clubs&day=2026-10-13');

    const search = document.querySelector<HTMLInputElement>('[data-event-search]')!;
    search.value = 'missing';
    search.dispatchEvent(new Event('input'));
    expect(visible()).toEqual([]);
    expect(document.querySelector<HTMLElement>('[data-date-group]')?.hidden).toBe(true);
    expect(text('[data-empty-title]')).toBe('No events found');

    click('[data-reset-filters]');
    expect(visible()).toEqual(['a', 'b', 'c']);
    expect(document.activeElement).toBe(search);
    expect(location.search).toBe('');
  });

  it('opens shared links, including the older ?tab=today', async () => {
    window.history.replaceState({}, '', '/radar/campus/?tab=today&q=chess');
    await import('./feed.ts');
    expect(visible()).toEqual(['a']);
    expect(document.querySelector('[data-pick-day="2026-10-12"]')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('shows a multi-day event on every day it runs', async () => {
    document.querySelector('ul')!.innerHTML = row('exhibit', 'bcs', 'exhibit', { day: '2026-10-10', endDay: '2026-10-20' });
    window.history.replaceState({}, '', '/radar/campus/?day=2026-10-13');
    await import('./feed.ts');
    expect(visible()).toEqual(['exhibit']);
  });

  it('fills For you only from what the visitor picked', async () => {
    await import('./feed.ts');
    click('[data-tab="for-you"]');
    expect(visible()).toEqual([]);
    expect(text('[data-empty-title]')).toBe('Tell Radar what you like');
    expect(document.querySelector<HTMLElement>('[data-empty-picks]')?.hidden).toBe(false);

    const { subscribeRadarState } = await import('./store.ts');
    const receive = vi.mocked(subscribeRadarState).mock.calls.at(-1)![0];
    const state = { ...emptyState(), preferredCategories: ['sports'] };
    receive(state, { schemaVersion: 1, state, updatedAtMs: 1, clientId: 'test' });
    expect(visible()).toEqual(['c']);
  });

  it('saves and hides events, and can show hidden ones again', async () => {
    await import('./feed.ts');
    click('[data-item-id="a"] [data-action="save"]');
    expect(document.querySelector('[data-item-id="a"] [data-action="save"]')?.getAttribute('aria-pressed')).toBe('true');
    click('[data-item-id="c"] [data-action="dismiss"]');
    expect(visible()).toEqual(['a', 'b']);
    expect(text('[data-show-dismissed]')).toBe('Show hidden events (1)');
    click('[data-show-dismissed]');
    expect(visible()).toEqual(['a', 'b', 'c']);
    expect(text('[data-item-id="c"] [data-action="dismiss"]')).toBe('Unhide');
    click('[data-tab="interested"]');
    expect(visible()).toEqual(['a']);
  });

  it('shows long lists a page at a time', async () => {
    document.querySelector('ul')!.innerHTML = Array.from({ length: 45 }, (_, index) => row(`e${index}`, 'clubs', 'talk')).join('');
    await import('./feed.ts');
    expect(visible()).toHaveLength(30);
    expect(text('[data-search-summary]')).toBe('45 events');
    expect(text('[data-show-more]')).toBe('Show more (15 left)');
    click('[data-show-more]');
    expect(visible()).toHaveLength(45);
    expect(document.querySelector<HTMLElement>('[data-show-more]')?.hidden).toBe(true);
  });
});
