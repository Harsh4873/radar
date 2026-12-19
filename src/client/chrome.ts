/**
 * Shared interactive shell: theme switcher, live saved counters, quick-jump
 * command palette (Cmd/Ctrl+K), keyboard shortcuts, mobile filter toggle,
 * and floating back-to-top pill. Zero network calls.
 */

import { loadState, subscribeRadarState } from '@/client/store.ts';
import { loadStudiesState, subscribeStudiesState } from '@/studies/personal-state.ts';

const THEME_KEY = 'radar:theme:v1';

type ThemePref = 'light' | 'dark' | 'system';

function readTheme(): ThemePref {
  try {
    const raw = localStorage.getItem(THEME_KEY);
    if (raw === 'light' || raw === 'dark') return raw;
  } catch {
    /* ignore */
  }
  return 'system';
}

function effectiveTheme(pref: ThemePref): 'light' | 'dark' {
  if (pref === 'light' || pref === 'dark') return pref;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

function applyTheme(pref: ThemePref): void {
  const root = document.documentElement;
  if (pref === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', pref);

  const active = effectiveTheme(pref);
  for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-theme-toggle]')) {
    btn.dataset.activeTheme = active;
    btn.setAttribute(
      'aria-label',
      active === 'dark' ? 'Switch to bright light mode' : 'Switch to dark mode',
    );
    btn.title = active === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
  }
}

function initTheme(): void {
  applyTheme(readTheme());
  for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-theme-toggle]')) {
    btn.addEventListener('click', () => {
      const next: ThemePref = effectiveTheme(readTheme()) === 'dark' ? 'light' : 'dark';
      try {
        localStorage.setItem(THEME_KEY, next);
      } catch {
        /* ignore */
      }
      applyTheme(next);
    });
  }
  if (typeof window.matchMedia === 'function') {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (readTheme() === 'system') applyTheme('system');
    });
  }
}

function refreshPersonalCounts(): void {
  const radar = loadState();
  const studies = loadStudiesState();
  const campusSaved = radar.saved.filter((id) => id.startsWith('campus-')).length;
  const researchSaved = radar.saved.filter((id) => id.startsWith('research-')).length;
  const going = radar.attending.length;
  const tracked = radar.tracked.length;
  const savedStudies = studies.saved.length;

  const total = radar.saved.length + going + tracked + savedStudies;
  const counts: Record<string, number> = {
    'nav-total': total,
    'campus-saved': campusSaved,
    'campus-going': going,
    'studies-saved': savedStudies,
    'research-saved': researchSaved + tracked,
  };

  for (const el of document.querySelectorAll<HTMLElement>('[data-live-count]')) {
    const key = el.dataset.liveCount ?? '';
    const value = counts[key] ?? 0;
    el.textContent = String(value);
    if (key === 'nav-total') el.hidden = value === 0;
  }
}

function initPalette(): void {
  const dialog = document.getElementById('radar-palette') as HTMLDialogElement | null;
  if (dialog === null) return;

  const input = dialog.querySelector<HTMLInputElement>('[data-palette-input]');
  const items = [...dialog.querySelectorAll<HTMLAnchorElement>('[data-palette-item]')];
  const base = dialog.dataset.base ?? '/radar/';

  const openPalette = (): void => {
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
    input?.focus();
    input?.select();
  };

  const closePalette = (): void => {
    if (typeof dialog.close === 'function' && dialog.open) dialog.close();
    else dialog.removeAttribute('open');
  };

  for (const trigger of document.querySelectorAll<HTMLElement>('[data-palette-open]')) {
    trigger.addEventListener('click', openPalette);
  }
  for (const closeBtn of dialog.querySelectorAll<HTMLElement>('[data-palette-close]')) {
    closeBtn.addEventListener('click', closePalette);
  }
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) closePalette();
  });

  const filterItems = (): void => {
    const q = (input?.value ?? '').trim().toLowerCase();
    for (const item of items) {
      const hay = (item.dataset.search ?? item.textContent ?? '').toLowerCase();
      item.hidden = q.length > 0 && !hay.includes(q);
    }
    // Dynamic search-in-vertical links reflect whatever query the user typed.
    for (const link of dialog.querySelectorAll<HTMLAnchorElement>('[data-palette-search]')) {
      const target = link.dataset.paletteSearch ?? 'campus/';
      const queryPart = q.length > 0 ? `?q=${encodeURIComponent(input?.value.trim() ?? '')}` : '';
      link.href = `${base}${target}${queryPart}`;
      const label = link.querySelector<HTMLElement>('[data-palette-query-text]');
      if (label !== null) {
        label.textContent = q.length > 0 ? `“${input?.value.trim() ?? ''}”` : 'all listings';
      }
    }
  };

  input?.addEventListener('input', filterItems);

  document.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (dialog.open) closePalette();
      else openPalette();
      return;
    }

    const active = document.activeElement;
    const typing = active instanceof HTMLInputElement
      || active instanceof HTMLTextAreaElement
      || active instanceof HTMLSelectElement
      || (active instanceof HTMLElement && active.isContentEditable);

    if (event.key === '/' && !typing && !dialog.open) {
      const search = document.querySelector<HTMLInputElement>('[data-event-search]');
      if (search !== null) {
        event.preventDefault();
        search.focus();
        search.select();
      }
    }

    if (event.key === 'Escape' && !dialog.open) {
      for (const openMenu of document.querySelectorAll<HTMLDetailsElement>('details.card-menu[open]')) {
        openMenu.removeAttribute('open');
      }
    }
  });
}

function initBackToTop(): void {
  const button = document.querySelector<HTMLButtonElement>('[data-back-to-top]');
  if (button === null) return;
  const update = (): void => {
    button.classList.toggle('is-visible', window.scrollY > 600);
  };
  window.addEventListener('scroll', update, { passive: true });
  button.addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
  update();
}

function initMobileFilterToggle(): void {
  for (const toggle of document.querySelectorAll<HTMLButtonElement>('[data-filters-toggle]')) {
    const controls = toggle.closest('.discovery-controls');
    const panel = controls?.querySelector<HTMLElement>('[data-filters-panel]');
    if (!panel) continue;
    const selects = [...panel.querySelectorAll<HTMLSelectElement>('select[data-feed-filter]')];
    const label = toggle.querySelector('span');
    const syncCount = (): void => {
      const active = selects.filter((s) => s.value !== 'all').length;
      if (label !== null) label.textContent = active > 0 ? `Filters (${active})` : 'Filters';
    };
    toggle.addEventListener('click', () => {
      const expanded = toggle.getAttribute('aria-expanded') === 'true';
      toggle.setAttribute('aria-expanded', expanded ? 'false' : 'true');
      panel.classList.toggle('is-open', !expanded);
    });
    for (const select of selects) select.addEventListener('change', syncCount);
    document.querySelectorAll('[data-reset-filters]').forEach((btn) =>
      btn.addEventListener('click', () => setTimeout(syncCount, 0)));
    syncCount();
  }
}

function initOutsideMenuClose(): void {
  document.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    for (const menu of document.querySelectorAll<HTMLDetailsElement>('details.card-menu[open]')) {
      if (!menu.contains(target)) menu.removeAttribute('open');
    }
  });
}

export function initChrome(): void {
  initTheme();
  refreshPersonalCounts();
  initPalette();
  initBackToTop();
  initMobileFilterToggle();
  initOutsideMenuClose();

  window.addEventListener('storage', refreshPersonalCounts);
  document.addEventListener('radar:state-changed', refreshPersonalCounts);
  subscribeRadarState(() => refreshPersonalCounts());
  subscribeStudiesState(() => refreshPersonalCounts());
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initChrome, { once: true });
  } else {
    initChrome();
  }
}
