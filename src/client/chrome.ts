/** Things every page shares: the light and dark switch, the Saved count and the way back to the top. */

import { loadState, subscribeRadarState } from '@/client/store.ts';
import { loadStudiesState, subscribeStudiesState } from '@/studies/personal-state.ts';

const THEME_KEY = 'radar:theme:v1';

type Theme = 'light' | 'dark';

function readTheme(): Theme {
  try {
    return localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

function applyTheme(theme: Theme): void {
  document.documentElement.setAttribute('data-theme', theme);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#211f1e' : '#ffffff');
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-theme-toggle]')) {
    const label = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
    button.setAttribute('aria-label', label);
    button.title = label;
  }
}

function initTheme(): void {
  applyTheme(readTheme());
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-theme-toggle]')) {
    button.addEventListener('click', () => {
      const next: Theme = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      try {
        localStorage.setItem(THEME_KEY, next);
      } catch {
        // The choice lasts until the page is closed.
      }
      applyTheme(next);
    });
  }
}

function paintSavedCount(): void {
  const events = loadState();
  const total = new Set([...events.saved, ...events.attending]).size + loadStudiesState().saved.length;
  for (const count of document.querySelectorAll<HTMLElement>('[data-saved-count]')) {
    count.textContent = String(total);
    count.hidden = total === 0;
  }
}

function initBackToTop(): void {
  const button = document.querySelector<HTMLButtonElement>('[data-back-to-top]');
  if (button === null) return;
  const update = (): void => {
    button.classList.toggle('is-visible', window.scrollY > 1200);
  };
  window.addEventListener('scroll', update, { passive: true });
  button.addEventListener('click', () => window.scrollTo({ top: 0 }));
  update();
}

export function initChrome(): void {
  initTheme();
  subscribeRadarState(paintSavedCount);
  subscribeStudiesState(paintSavedCount);
  initBackToTop();
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initChrome, { once: true });
  } else {
    initChrome();
  }
}
