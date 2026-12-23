/**
 * Filters for lists of events: kind, day, search, and the ones someone saved.
 *
 * Every event is already in the page, so this only shows and hides rows. With
 * JavaScript off the whole list is still there in date order.
 */

import {
  loadState,
  saveState,
  subscribeRadarState,
  toggleAttending,
  toggleDismissed,
  toggleSaved,
  touchVisit,
  type RadarState,
} from '@/client/store.ts';
import { showToast } from '@/client/toast.ts';

/** Rows shown before "Show more". */
const PAGE_SIZE = 30;

interface Row {
  element: HTMLElement;
  id: string;
  tabs: string[];
  search: string;
  category: string;
  organizer: string;
  interests: string[];
  firstDay: string;
  lastDay: string;
  overAt: number;
  firstSeen: number;
}

const dayFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Chicago',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Today in College Station, as 2026-12-23. Pages are built twice a day, so the visitor's clock decides. */
function dayKey(offset = 0): string {
  return dayFormat.format(Date.now() + offset * 86_400_000);
}

function dayName(key: string): string {
  if (key === dayKey()) return 'today';
  if (key === dayKey(1)) return 'tomorrow';
  return `on ${new Date(`${key}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}`;
}

function readRows(root: ParentNode): Row[] {
  return [...root.querySelectorAll<HTMLElement>('[data-item-id]')].map((element) => {
    const list = (value: string | undefined): string[] => (value ?? '').split(',').filter(Boolean);
    const firstDay = element.dataset['day'] ?? '';
    return {
      element,
      id: element.dataset['itemId'] ?? '',
      tabs: list(element.dataset['tabs']),
      search: element.dataset['search'] ?? '',
      category: element.dataset['category'] ?? '',
      organizer: element.dataset['organizer'] ?? '',
      interests: list(element.dataset['interests']),
      firstDay,
      lastDay: element.dataset['endDay'] || firstDay,
      overAt: Date.parse(element.dataset['overAt'] ?? '') || Number.POSITIVE_INFINITY,
      firstSeen: Date.parse(element.dataset['firstSeen'] ?? '') || 0,
    };
  });
}

function setPressed(button: HTMLElement, on: boolean): void {
  button.setAttribute('aria-pressed', on ? 'true' : 'false');
}

/** Bring a chosen filter into its scrolling row without moving the page. */
function reveal(button: HTMLElement): void {
  const scroller = button.parentElement;
  if (scroller === null || scroller.scrollWidth <= scroller.clientWidth) return;
  const start = button.offsetLeft;
  const end = start + button.offsetWidth;
  if (start < scroller.scrollLeft) scroller.scrollLeft = start;
  else if (end > scroller.scrollLeft + scroller.clientWidth) scroller.scrollLeft = end - scroller.clientWidth;
}

function hasPicks(state: RadarState): boolean {
  return state.preferredCategories.length + state.campusInterests.length + state.followedOrganizers.length > 0;
}

function matchesPicks(row: Row, state: RadarState): boolean {
  if (state.preferredCategories.includes(row.category)) return true;
  if (row.interests.some((interest) => state.campusInterests.includes(interest))) return true;
  return state.followedOrganizers.some((organizer) =>
    row.organizer.includes(organizer) || row.search.includes(organizer));
}

function matchesTab(row: Row, state: RadarState, tab: string): boolean {
  if (tab === 'all') return true;
  if (tab === 'interested') return state.saved.includes(row.id);
  if (tab === 'going') return state.attending.includes(row.id);
  if (tab === 'for-you') return matchesPicks(row, state);
  return row.tabs.includes(tab);
}

function matchesSearch(row: Row, query: string): boolean {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return terms.every((term) => row.search.includes(term));
}

function emptyCopy(tab: string, query: string, state: RadarState): { title: string; text: string } {
  if (query.trim() === '' && tab === 'interested' && state.saved.length === 0) {
    return { title: 'Nothing here yet', text: 'Press Interested on an event to keep it here.' };
  }
  if (query.trim() === '' && tab === 'going' && state.attending.length === 0) {
    return { title: 'Nothing here yet', text: 'Press Going on an event to keep it here.' };
  }
  if (tab === 'for-you' && !hasPicks(state)) {
    return { title: 'Tell Radar what you like', text: 'Pick topics or clubs on the Saved page and matching events show up here.' };
  }
  return { title: 'No events found', text: 'Try another day or a shorter search.' };
}

export function initFeed(): void {
  const root = document.querySelector<HTMLElement>('[data-feed]');
  if (root === null) return;

  const rows = readRows(root);
  const { previous, state: stamped } = touchVisit(loadState());
  let state = stamped;
  // Opening the page must not look newer than changes synced from another device.
  saveState(state, { visitOnly: true });

  const params = new URL(window.location.href).searchParams;
  const search = document.querySelector<HTMLInputElement>('[data-event-search]');
  const clearSearch = document.querySelector<HTMLButtonElement>('[data-clear-search]');
  const tabButtons = [...document.querySelectorAll<HTMLElement>('[data-tab]')];
  const dayButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-pick-day]')];
  const hiddenToggle = document.querySelector<HTMLElement>('[data-show-dismissed]');
  const showMore = document.querySelector<HTMLButtonElement>('[data-show-more]');

  let tab = root.dataset['defaultTab'] ?? 'all';
  let day = 'all';
  let query = params.get('q') ?? '';
  let showHidden = false;
  let limit = PAGE_SIZE;
  // The home page shows the first few events of each day and links to the rest.
  const onPhone = typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 46rem)').matches;
  const perDay = Number((onPhone ? root.dataset['perDayPhone'] : undefined) ?? root.dataset['perDay'] ?? 0);

  const requestedTab = params.get('tab');
  if (requestedTab !== null && tabButtons.some((button) => button.dataset['tab'] === requestedTab)) tab = requestedTab;
  // Older links used ?tab=today and ?when=today.
  const requestedDay = params.get('day') ?? (requestedTab === 'today' || params.get('when') === 'today' ? 'today' : null);
  if (requestedDay === 'today') day = dayKey();
  else if (requestedDay !== null && /^\d{4}-\d{2}-\d{2}$/.test(requestedDay)) day = requestedDay;

  const remember = (key: string, value: string | null): void => {
    const url = new URL(window.location.href);
    url.searchParams.delete('when');
    if (value === null || value === '') url.searchParams.delete(key);
    else url.searchParams.set(key, value);
    if (url.searchParams.get('tab') === 'today') url.searchParams.delete('tab');
    window.history.replaceState({}, '', url);
  };

  // --- Day names follow the visitor's date -------------------------------
  const today = dayKey();
  for (const button of dayButtons) {
    const key = button.dataset['pickDay'] ?? '';
    if (!/^\d{4}-/.test(key)) continue;
    button.hidden = key < today;
    const label = button.querySelector('[data-day-label]');
    if (label !== null && key === today) label.textContent = 'Today';
    if (label !== null && key === dayKey(1)) label.textContent = 'Tomorrow';
  }
  for (const group of root.querySelectorAll<HTMLElement>('[data-date-group]')) {
    const label = group.querySelector<HTMLElement>('[data-day-label]');
    if (label === null) continue;
    const key = group.dataset['dateKey'] ?? '';
    label.textContent = key === today ? 'Today, ' : key === dayKey(1) ? 'Tomorrow, ' : '';
  }

  const repaint = (): void => {
    const now = Date.now();
    const matching: Row[] = [];
    const inGroup = new Map<Element | null, number>();
    for (const row of rows) {
      const isHidden = state.dismissed.includes(row.id);
      const matches = row.overAt > now
        && (showHidden || !isHidden)
        && matchesTab(row, state, tab)
        && (day === 'all' || (row.firstDay <= day && day <= row.lastDay))
        && matchesSearch(row, query);
      row.element.toggleAttribute('data-match', matches);
      const group = row.element.closest('[data-date-group]');
      const position = inGroup.get(group) ?? 0;
      row.element.hidden = !matches || (perDay > 0 ? position >= perDay : matching.length >= limit);
      if (matches) {
        matching.push(row);
        inGroup.set(group, position + 1);
      }

      const saved = state.saved.includes(row.id);
      const going = state.attending.includes(row.id);
      row.element.classList.toggle('is-dismissed', isHidden);
      row.element.classList.toggle('is-new', previous !== null && row.firstSeen > Date.parse(previous));
      for (const button of row.element.querySelectorAll<HTMLElement>('[data-action="save"]')) setPressed(button, saved);
      for (const button of row.element.querySelectorAll<HTMLElement>('[data-action="attend"]')) setPressed(button, going);
      for (const button of row.element.querySelectorAll<HTMLElement>('[data-action="dismiss"]')) {
        button.textContent = isHidden ? 'Unhide' : 'Hide';
      }
    }

    for (const group of root.querySelectorAll<HTMLElement>('[data-date-group]')) {
      group.hidden = group.querySelector('[data-item-id]:not([hidden])') === null;
      const more = group.querySelector<HTMLElement>('[data-day-more]');
      if (more !== null) {
        const total = inGroup.get(group) ?? 0;
        more.hidden = total <= perDay;
        more.textContent = `All ${total} events that day`;
      }
    }

    for (const status of document.querySelectorAll<HTMLElement>('[data-search-summary]')) {
      const noun = matching.length === 1 ? 'event' : 'events';
      const where = day === 'all' ? '' : ` ${dayName(day)}`;
      const what = query.trim() === '' ? '' : ` for “${query.trim()}”`;
      status.textContent = `${matching.length} ${noun}${where}${what}`;
    }

    if (showMore !== null) {
      const left = matching.length - limit;
      showMore.hidden = left <= 0;
      showMore.textContent = `Show more (${left} left)`;
    }

    if (hiddenToggle !== null) {
      const count = rows.filter((row) => row.overAt > now && state.dismissed.includes(row.id)).length;
      hiddenToggle.hidden = count === 0;
      hiddenToggle.textContent = showHidden ? 'Stop showing hidden events' : `Show hidden events (${count})`;
    }

    const empty = document.querySelector<HTMLElement>('[data-empty-state]');
    if (empty !== null) {
      empty.hidden = matching.length > 0;
      const copy = emptyCopy(tab, query, state);
      const title = empty.querySelector('[data-empty-title]');
      const text = empty.querySelector('[data-empty-text]');
      if (title !== null) title.textContent = copy.title;
      if (text !== null) text.textContent = copy.text;
      empty.querySelector<HTMLElement>('[data-empty-picks]')?.toggleAttribute('hidden', !(tab === 'for-you' && !hasPicks(state)));
    }

    for (const button of tabButtons) setPressed(button, button.dataset['tab'] === tab);
    for (const button of dayButtons) {
      const active = button.dataset['pickDay'] === day;
      button.classList.toggle('is-active', active);
      setPressed(button, active);
    }
    clearSearch?.toggleAttribute('hidden', query === '');
    root.dispatchEvent(new CustomEvent('radar:filtered', { bubbles: true }));
  };

  subscribeRadarState((next) => {
    state = next;
    repaint();
  });

  for (const button of tabButtons) {
    button.addEventListener('click', () => {
      tab = button.dataset['tab'] ?? 'all';
      limit = PAGE_SIZE;
      remember('tab', tab === 'all' ? null : tab);
      reveal(button);
      repaint();
    });
  }
  for (const button of dayButtons) {
    button.addEventListener('click', () => {
      day = button.dataset['pickDay'] ?? 'all';
      limit = PAGE_SIZE;
      remember('day', day === 'all' ? null : day);
      repaint();
    });
  }

  if (search !== null) {
    search.value = query;
    search.addEventListener('input', () => {
      query = search.value;
      limit = PAGE_SIZE;
      remember('q', query.trim());
      repaint();
    });
  }
  document.querySelector<HTMLFormElement>('[data-search-form]')?.addEventListener('submit', (event) => event.preventDefault());
  clearSearch?.addEventListener('click', () => {
    query = '';
    if (search !== null) {
      search.value = '';
      search.focus();
    }
    remember('q', null);
    repaint();
  });

  showMore?.addEventListener('click', () => {
    limit += PAGE_SIZE;
    repaint();
  });
  hiddenToggle?.addEventListener('click', () => {
    showHidden = !showHidden;
    repaint();
  });

  for (const reset of document.querySelectorAll<HTMLButtonElement>('[data-reset-filters]')) {
    reset.addEventListener('click', () => {
      tab = root.dataset['defaultTab'] ?? 'all';
      day = 'all';
      query = '';
      showHidden = false;
      limit = PAGE_SIZE;
      if (search !== null) search.value = '';
      for (const key of ['q', 'tab', 'day']) remember(key, null);
      repaint();
      search?.focus();
    });
  }

  document.addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest<HTMLElement>('[data-action]');
    const id = button?.closest<HTMLElement>('[data-item-id]')?.dataset['itemId'];
    if (button === null || button === undefined || id === undefined) return;

    const before = state;
    let message = '';
    switch (button.dataset['action']) {
      case 'save':
        state = toggleSaved(state, id);
        message = state.saved.includes(id) ? 'Saved' : 'Removed from Saved';
        break;
      case 'attend':
        state = toggleAttending(state, id);
        message = state.attending.includes(id) ? 'Added to Going' : 'Removed from Going';
        break;
      case 'dismiss':
        state = toggleDismissed(state, id);
        message = state.dismissed.includes(id) ? 'Hidden' : 'Back in the list';
        break;
      default:
        return;
    }
    event.preventDefault();
    const apply = (): void => {
      saveState(state);
      document.dispatchEvent(new CustomEvent('radar:state-changed'));
      repaint();
    };
    apply();
    showToast(message, {
      onUndo: () => {
        state = before;
        apply();
      },
    });
  });

  repaint();
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initFeed, { once: true });
  } else {
    initFeed();
  }
}
