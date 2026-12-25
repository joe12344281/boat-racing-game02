export const REDUCED_MOTION_STORAGE_KEY = 'hydroveloce.reducedMotion';

export type MotionPreferenceListener = (reducedMotion: boolean) => void;

export class MotionPreferences {
  private readonly mediaQuery: MediaQueryList | null;
  private osPrefersReduced = false;
  private userOverride: boolean | null = null;
  private readonly listeners = new Set<MotionPreferenceListener>();

  constructor() {
    this.userOverride = this.readStoredOverride();

    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      this.mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.osPrefersReduced = this.mediaQuery.matches;
      if (typeof this.mediaQuery.addEventListener === 'function') {
        this.mediaQuery.addEventListener('change', this.handleMediaChange);
      } else if (typeof this.mediaQuery.addListener === 'function') {
        this.mediaQuery.addListener(this.handleMediaChange);
      }
    } else {
      this.mediaQuery = null;
      this.osPrefersReduced = false;
    }

    this.applyDomAttribute();
  }

  public isReducedMotion(): boolean {
    return this.userOverride !== null ? this.userOverride : this.osPrefersReduced;
  }

  public hasUserOverride(): boolean {
    return this.userOverride !== null;
  }

  public setReducedMotion(enabled: boolean): boolean {
    const prev = this.isReducedMotion();
    this.userOverride = enabled;
    this.writeStoredOverride(enabled);
    this.applyDomAttribute();

    const next = this.isReducedMotion();
    if (next !== prev) {
      this.notify(next);
    }
    return next;
  }

  public toggleReducedMotion(): boolean {
    return this.setReducedMotion(!this.isReducedMotion());
  }

  public clearUserOverride(): boolean {
    const prev = this.isReducedMotion();
    this.userOverride = null;
    this.removeStoredOverride();
    this.applyDomAttribute();

    const next = this.isReducedMotion();
    if (next !== prev) {
      this.notify(next);
    }
    return next;
  }

  public subscribe(listener: MotionPreferenceListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public destroy(): void {
    if (!this.mediaQuery) return;
    if (typeof this.mediaQuery.removeEventListener === 'function') {
      this.mediaQuery.removeEventListener('change', this.handleMediaChange);
    } else if (typeof this.mediaQuery.removeListener === 'function') {
      this.mediaQuery.removeListener(this.handleMediaChange);
    }
    this.listeners.clear();
  }

  private readonly handleMediaChange = (event: MediaQueryListEvent): void => {
    const prev = this.isReducedMotion();
    this.osPrefersReduced = event.matches;
    if (this.userOverride !== null) {
      return;
    }
    this.applyDomAttribute();
    const next = this.isReducedMotion();
    if (next !== prev) {
      this.notify(next);
    }
  };

  private applyDomAttribute(): void {
    if (typeof document === 'undefined' || !document.documentElement) return;
    document.documentElement.dataset.reducedMotion = this.isReducedMotion() ? 'true' : 'false';
  }

  private notify(reducedMotion: boolean): void {
    for (const listener of this.listeners) {
      listener(reducedMotion);
    }
  }

  private readStoredOverride(): boolean | null {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return null;
      const raw = window.localStorage.getItem(REDUCED_MOTION_STORAGE_KEY);
      if (raw === 'true') return true;
      if (raw === 'false') return false;
      return null;
    } catch {
      return null;
    }
  }

  private writeStoredOverride(value: boolean): void {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return;
      window.localStorage.setItem(REDUCED_MOTION_STORAGE_KEY, String(value));
    } catch {
      // Fall back to in-memory session state in private/restricted storage contexts
    }
  }

  private removeStoredOverride(): void {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return;
      window.localStorage.removeItem(REDUCED_MOTION_STORAGE_KEY);
    } catch {
      // Ignore restricted storage errors
    }
  }
}
