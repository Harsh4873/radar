import {
  followOrganizer,
  loadState,
  saveState,
  subscribeRadarState,
  toggleAttending,
  toggleCampusInterest,
  togglePreferredCategory,
  toggleSaved,
} from '@/client/store.ts';

interface CampusProfileEntry {
  id: string;
  title: string;
  startsAt: string | null;
  location: string | null;
  organizer: string | null;
  category: string | null;
  interests: string[];
  search: string;
  href: string;
  sourceHref: string;
  when: string;
}

function eventRow(entry: CampusProfileEntry, kind: 'going' | 'interested'): HTMLLIElement {
  const row = document.createElement('li');
  row.className = 'profile-event-row';

  const copy = document.createElement('div');
  const title = document.createElement('a');
  title.className = 'profile-event-title';
  title.href = entry.href;
  title.textContent = entry.title;
  const meta = document.createElement('p');
  meta.textContent = [entry.when, entry.location].filter(Boolean).join('. ');
  copy.append(title, meta);

  const actions = document.createElement('div');
  actions.className = 'profile-event-actions';
  const source = document.createElement('a');
  source.className = 'action';
  source.href = entry.sourceHref;
  source.rel = 'noopener external';
  source.textContent = 'Official page';
  const remove = document.createElement('button');
  remove.className = 'text-button';
  remove.type = 'button';
  remove.dataset['profileEventAction'] = kind;
  remove.dataset['itemId'] = entry.id;
  remove.textContent = 'Remove';
  remove.setAttribute('aria-label', `Remove ${entry.title}`);
  actions.append(source, remove);

  row.append(copy, actions);
  return row;
}

export function initCampusProfile(): void {
  const island = document.querySelector<HTMLScriptElement>('#campus-profile-index');
  if (island === null) return;

  let entries: CampusProfileEntry[] = [];
  try {
    const parsed: unknown = JSON.parse(island.textContent ?? '[]');
    if (Array.isArray(parsed)) entries = parsed as CampusProfileEntry[];
  } catch {
    entries = [];
  }
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  let state = loadState();

  const renderEvents = (kind: 'going' | 'interested', ids: readonly string[]): void => {
    const list = document.querySelector<HTMLElement>(`[data-profile-event-list="${kind}"]`);
    const empty = document.querySelector<HTMLElement>(`[data-profile-empty="${kind}"]`);
    if (list === null || empty === null) return;
    const current = ids.map((id) => byId.get(id)).filter((entry): entry is CampusProfileEntry => entry !== undefined);
    list.replaceChildren(...current.map((entry) => eventRow(entry, kind)));
    empty.hidden = current.length > 0;
  };

  const render = (): void => {
    for (const input of document.querySelectorAll<HTMLInputElement>('[data-preference-category]')) {
      input.checked = state.preferredCategories.includes(input.value);
    }
    for (const input of document.querySelectorAll<HTMLInputElement>('[data-preference-interest]')) {
      input.checked = state.campusInterests.includes(input.value);
    }

    const followed = document.querySelector<HTMLElement>('[data-followed-list]');
    const followedEmpty = document.querySelector<HTMLElement>('[data-followed-empty]');
    if (followed !== null && followedEmpty !== null) {
      followed.replaceChildren(...state.followedOrganizers.map((organizer) => {
        const item = document.createElement('li');
        const name = document.createElement('span');
        name.textContent = organizer;
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'text-button';
        remove.dataset['unfollowOrganizer'] = organizer;
        remove.setAttribute('aria-label', `Stop following ${organizer}`);
        remove.textContent = 'Remove';
        item.append(name, remove);
        return item;
      }));
      followedEmpty.hidden = state.followedOrganizers.length > 0;
    }

    renderEvents('going', state.attending);
    renderEvents('interested', state.saved);
  };

  subscribeRadarState((next) => {
    state = next;
    render();
  });

  document.addEventListener('change', (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    if (input.matches('[data-preference-category]')) {
      state = togglePreferredCategory(state, input.value);
    } else if (input.matches('[data-preference-interest]')) {
      state = toggleCampusInterest(state, input.value);
    } else {
      return;
    }
    saveState(state);
  });

  document.querySelector<HTMLFormElement>('[data-follow-form]')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const input = document.querySelector<HTMLInputElement>('[data-follow-input]');
    if (input === null || input.value.trim().length === 0) return;
    state = followOrganizer(state, input.value);
    input.value = '';
    saveState(state);
  });

  document.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;

    const unfollow = target.closest<HTMLElement>('[data-unfollow-organizer]');
    if (unfollow !== null) {
      state = followOrganizer(state, unfollow.dataset['unfollowOrganizer'] ?? '');
      saveState(state);
      return;
    }

    const eventAction = target.closest<HTMLButtonElement>('[data-profile-event-action]');
    const id = eventAction?.dataset['itemId'];
    if (eventAction === null || id === undefined) return;
    state = eventAction.dataset['profileEventAction'] === 'going'
      ? toggleAttending(state, id)
      : toggleSaved(state, id);
    saveState(state);
  });

  render();
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initCampusProfile, { once: true });
  } else {
    initCampusProfile();
  }
}
