/**
 * Lightweight, accessible toast notifications for instant action feedback.
 * Works cleanly with or without the DOM (safe in SSR / jsdom tests).
 */

export interface ToastOptions {
  undoLabel?: string;
  onUndo?: () => void;
  durationMs?: number;
}

let hideTimer: ReturnType<typeof setTimeout> | null = null;

function ensureHost(): HTMLElement | null {
  if (typeof document === 'undefined' || !document.body) return null;
  let host = document.getElementById('radar-toast-host');
  if (host === null) {
    host = document.createElement('div');
    host.id = 'radar-toast-host';
    host.className = 'toast-host';
    host.setAttribute('role', 'status');
    host.setAttribute('aria-live', 'polite');
    document.body.appendChild(host);
  }
  return host;
}

export function showToast(message: string, options: ToastOptions = {}): void {
  const host = ensureHost();
  if (host === null) return;
  // The one-at-a-time view has its own Undo in the same spot.
  if (document.querySelector('[data-deck-stage]:not([hidden])') !== null) return;
  if (hideTimer !== null) {
    clearTimeout(hideTimer);
    hideTimer = null;
  }

  host.replaceChildren();
  const pill = document.createElement('div');
  pill.className = 'toast-pill';

  const text = document.createElement('span');
  text.textContent = message;
  pill.appendChild(text);

  if (options.onUndo !== undefined) {
    const undo = document.createElement('button');
    undo.type = 'button';
    undo.className = 'toast-undo';
    undo.textContent = options.undoLabel ?? 'Undo';
    undo.addEventListener('click', () => {
      options.onUndo?.();
      host.classList.remove('is-visible');
      host.replaceChildren();
    });
    pill.appendChild(undo);
  }

  host.appendChild(pill);
  // Trigger animation frame cleanly.
  requestAnimationFrame(() => host.classList.add('is-visible'));

  const delay = options.durationMs ?? 2800;
  hideTimer = setTimeout(() => {
    host.classList.remove('is-visible');
    hideTimer = null;
  }, delay);
}
