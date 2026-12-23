/** Saved studies and papers on the Saved page, plus backup and restore. */
import { clearAll, importState, loadState, saveState, subscribeRadarState } from '@/client/store.ts';
import {
  loadStudiesState,
  parseStudiesState,
  subscribeStudiesState,
  toggleStudySaved,
  updateStudiesState,
} from '@/studies/personal-state.ts';
import { clearProfile, setProfile } from '@/studies/profile.ts';

interface PaperEntry {
  id: string;
  title: string;
  journal: string | null;
  date: string | null;
  href: string;
}

interface StudyEntry {
  id: string;
  title: string;
  href: string;
  rate: number | null;
  /** The listing gives a ceiling rather than a set amount. */
  upTo?: boolean;
}

interface ListEntry {
  id: string;
  href: string;
  title: string;
  meta: string;
}

function hourlyLabel(entry: StudyEntry): string {
  if (entry.rate === null) return 'Hourly pay isn’t known';
  if (entry.rate === 0) return 'Unpaid';
  const amount = entry.rate.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: Number.isInteger(entry.rate) ? 0 : 2 });
  return `${entry.upTo === true ? 'Up to ' : ''}${amount} an hour`;
}

function readIsland<T>(id: string): T[] {
  try {
    const parsed: unknown = JSON.parse(document.querySelector(`#${id}`)?.textContent ?? '[]');
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function renderList(listId: string, entries: ListEntry[], missing: number, onRemove: (id: string) => void): void {
  const list = document.querySelector<HTMLElement>(`#${listId}`);
  const empty = document.querySelector<HTMLElement>(`#${listId}-empty`);
  if (list === null || empty === null) return;
  list.replaceChildren(...entries.map((entry) => {
    const row = document.createElement('li');
    row.className = 'profile-event-row';
    const copy = document.createElement('div');
    const title = document.createElement('a');
    title.className = 'profile-event-title';
    title.href = entry.href;
    title.textContent = entry.title;
    const meta = document.createElement('p');
    meta.textContent = entry.meta;
    copy.append(title, meta);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'text-button';
    remove.setAttribute('aria-label', `Remove ${entry.title}`);
    remove.textContent = 'Remove';
    remove.addEventListener('click', () => onRemove(entry.id));
    row.append(copy, remove);
    return row;
  }));
  empty.hidden = entries.length > 0;
  if (entries.length === 0 && missing > 0) {
    empty.textContent = `${missing} saved, but ${missing === 1 ? 'it is' : 'they are'} no longer listed.`;
  }
}

function say(text: string): void {
  const status = document.querySelector<HTMLElement>('#backup-status');
  if (status !== null) status.textContent = text;
}

function download(): void {
  const backup = { app: 'radar', version: 1, saved: loadState(), studies: loadStudiesState() };
  const href = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = href;
  link.download = 'radar-backup.json';
  document.body.append(link);
  link.click();
  window.setTimeout(() => {
    link.remove();
    URL.revokeObjectURL(href);
  }, 1000);
  say('Backup downloaded.');
}

async function restore(file: File): Promise<void> {
  try {
    const raw = JSON.parse(await file.text()) as Record<string, unknown>;
    // Backups made before studies were included hold the saved events on their own.
    const events = raw['app'] === 'radar' ? raw['saved'] : raw;
    if (typeof events !== 'object' || events === null || !Array.isArray((events as Record<string, unknown>)['saved'])) {
      say('That file isn’t a Radar backup.');
      return;
    }
    const state = importState(JSON.stringify(events));
    if (state === null) {
      say('That file isn’t a Radar backup.');
      return;
    }
    saveState(state);
    const studies = parseStudiesState(raw['studies']);
    if (studies !== null) {
      updateStudiesState({ saved: studies.saved, dismissed: studies.dismissed, filters: studies.filters });
      setProfile(studies.profile);
    }
    say('Backup restored.');
  } catch {
    say('That file could not be read.');
  }
}

export function initRadarProfile(): void {
  if (document.querySelector('#studies-profile-index') === null) return;
  const papers = new Map(readIsland<PaperEntry>('research-profile-index').map((entry) => [entry.id, entry]));
  const studies = new Map(readIsland<StudyEntry>('studies-profile-index').map((entry) => [entry.id, entry]));

  subscribeRadarState((state) => {
    const found = [...new Set([...state.saved, ...state.tracked])]
      .map((id) => papers.get(id))
      .filter((entry): entry is PaperEntry => entry !== undefined);
    renderList(
      'profile-papers-saved',
      found.map((entry) => ({
        id: entry.id,
        href: entry.href,
        title: entry.title,
        meta: [entry.journal, entry.date?.slice(0, 10)].filter(Boolean).join(', '),
      })),
      0,
      (id) => {
        const current = loadState();
        saveState({ ...current, saved: current.saved.filter((entry) => entry !== id), tracked: current.tracked.filter((entry) => entry !== id) });
      },
    );
    document.querySelector<HTMLElement>('[data-papers-section]')?.toggleAttribute('hidden', found.length === 0);
  });

  subscribeStudiesState((state) => {
    const found = state.saved.map((id) => studies.get(id)).filter((entry): entry is StudyEntry => entry !== undefined);
    renderList(
      'profile-studies-saved',
      found.map((entry) => ({ id: entry.id, href: entry.href, title: entry.title, meta: hourlyLabel(entry) })),
      state.saved.length - found.length,
      toggleStudySaved,
    );
  });

  document.querySelector('#export-profile')?.addEventListener('click', download);
  document.querySelector<HTMLInputElement>('#import-profile')?.addEventListener('change', (event) => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (file !== undefined) void restore(file);
    input.value = '';
  });
  document.querySelector('#reset-profile')?.addEventListener('click', () => {
    if (!window.confirm('Clear your saved events, studies, interests and answers? This can’t be undone.')) return;
    clearAll();
    updateStudiesState({ saved: [], dismissed: [] });
    clearProfile();
    say('Cleared.');
  });
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initRadarProfile, { once: true });
  } else {
    initRadarProfile();
  }
}
