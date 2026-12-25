export const DEFAULT_POLITE_COOLDOWN_MS = 800;

export interface AnnounceOptions {
  bypassThrottle?: boolean;
}

export interface AnnouncerConfig {
  statusElement?: HTMLElement | null;
  assertiveElement?: HTMLElement | null;
  cooldownMs?: number;
  now?: () => number;
}

/**
 * Shared screen-reader live announcer backed by two persistent visually hidden
 * live regions mounted in the DOM at page load:
 * - Polite status region (`role="status"`, `aria-live="polite"`, `aria-atomic="true"`)
 *   with an 800 ms default cooldown for repeated checkpoint notifications.
 * - Assertive countdown region (`aria-live="assertive"`, `aria-atomic="true"`)
 *   for immediate, deduplicated race-start countdown ticks.
 */
export class Announcer {
  private readonly statusEl: HTMLElement;
  private readonly assertiveEl: HTMLElement;
  private readonly cooldownMs: number;
  private readonly now: () => number;
  private lastPoliteAnnounceMs = -Infinity;

  constructor(config: AnnouncerConfig = {}) {
    this.cooldownMs = config.cooldownMs ?? DEFAULT_POLITE_COOLDOWN_MS;
    this.now = config.now ?? (() => performance.now());

    this.statusEl =
      config.statusElement ??
      document.getElementById('a11y-status-announcer') ??
      this.createLiveRegion('a11y-status-announcer', 'polite', 'status');

    this.assertiveEl =
      config.assertiveElement ??
      document.getElementById('a11y-assertive-announcer') ??
      this.createLiveRegion('a11y-assertive-announcer', 'assertive');
  }

  private createLiveRegion(
    id: string,
    politeness: 'polite' | 'assertive',
    role?: string,
  ): HTMLElement {
    const el = document.createElement('div');
    el.id = id;
    el.className = 'sr-only';
    if (role) {
      el.setAttribute('role', role);
    }
    el.setAttribute('aria-live', politeness);
    el.setAttribute('aria-atomic', 'true');
    const host = document.querySelector('main') ?? document.body;
    host.appendChild(el);
    return el;
  }

  private writeMessage(el: HTMLElement, text: string): void {
    if (el.textContent === text) {
      el.textContent = '';
      if (
        typeof window !== 'undefined' &&
        typeof window.requestAnimationFrame === 'function'
      ) {
        window.requestAnimationFrame(() => {
          el.textContent = text;
        });
        return;
      }
    }
    el.textContent = text;
  }

  public announceStatus(
    message: string,
    options: AnnounceOptions = {},
  ): boolean {
    const text = message.trim();
    if (!text) return false;

    const currentMs = this.now();
    const elapsed = currentMs - this.lastPoliteAnnounceMs;
    if (!options.bypassThrottle && elapsed < this.cooldownMs) {
      return false;
    }

    this.lastPoliteAnnounceMs = currentMs;
    this.writeMessage(this.statusEl, text);
    return true;
  }

  public announceAssertive(message: string): boolean {
    const text = message.trim();
    if (!text) return false;

    this.writeMessage(this.assertiveEl, text);
    return true;
  }

  public resetThrottle(): void {
    this.lastPoliteAnnounceMs = -Infinity;
    this.assertiveEl.textContent = '';
  }
}
