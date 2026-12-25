import { GamePhase } from './types';

type ModalPhase = 'menu' | 'paused' | 'finished';

interface ModalEntry {
  dialog: HTMLDialogElement;
  initialFocusEl: HTMLElement;
  allowCancel: boolean;
}

export interface ModalManagerOptions {
  menuDialog: HTMLDialogElement;
  menuInitialFocus: HTMLElement;
  pauseDialog: HTMLDialogElement;
  pauseInitialFocus: HTMLElement;
  finishDialog: HTMLDialogElement;
  finishInitialFocus: HTMLElement;
  onPauseCancel: () => void;
}

function isModalPhase(phase: GamePhase): phase is ModalPhase {
  return phase === 'menu' || phase === 'paused' || phase === 'finished';
}

export class ModalManager {
  private readonly modals: Record<ModalPhase, ModalEntry>;
  private readonly onPauseCancel: () => void;

  private currentPhase: GamePhase | null = null;
  private pauseReturnFocusEl: HTMLElement | null = null;

  constructor(options: ModalManagerOptions) {
    this.onPauseCancel = options.onPauseCancel;
    this.modals = {
      menu: {
        dialog: options.menuDialog,
        initialFocusEl: options.menuInitialFocus,
        allowCancel: false,
      },
      paused: {
        dialog: options.pauseDialog,
        initialFocusEl: options.pauseInitialFocus,
        allowCancel: true,
      },
      finished: {
        dialog: options.finishDialog,
        initialFocusEl: options.finishInitialFocus,
        allowCancel: false,
      },
    };

    for (const phase of ['menu', 'paused', 'finished'] as const) {
      const entry = this.modals[phase];
      entry.dialog.addEventListener('cancel', (event) => {
        event.preventDefault();
        if (entry.allowCancel && this.currentPhase === 'paused') {
          this.onPauseCancel();
        }
      });
    }
  }

  public syncPhase(nextPhase: GamePhase): void {
    if (nextPhase === this.currentPhase) {
      return;
    }

    const previousPhase = this.currentPhase;
    this.currentPhase = nextPhase;

    // Capture the triggering element before opening the pause modal
    if (nextPhase === 'paused') {
      const activeEl = document.activeElement;
      if (
        activeEl instanceof HTMLElement &&
        activeEl !== document.body &&
        !this.modals.paused.dialog.contains(activeEl)
      ) {
        this.pauseReturnFocusEl = activeEl;
      } else {
        this.pauseReturnFocusEl = null;
      }
    }

    // Close any open dialogs that do not match the next phase
    for (const phase of ['menu', 'paused', 'finished'] as const) {
      if (phase !== nextPhase) {
        const dialog = this.modals[phase].dialog;
        if (dialog.open) {
          dialog.close();
        }
      }
    }

    // Open the matching modal dialog and move focus to its initial control
    if (isModalPhase(nextPhase)) {
      const entry = this.modals[nextPhase];
      if (!entry.dialog.open) {
        entry.dialog.showModal();
      }
      entry.initialFocusEl.focus();
      return;
    }

    // Restore focus to the pause trigger when returning from pause to active play
    if (previousPhase === 'paused' && (nextPhase === 'racing' || nextPhase === 'countdown')) {
      const returnEl = this.pauseReturnFocusEl;
      this.pauseReturnFocusEl = null;
      if (returnEl && returnEl.isConnected) {
        returnEl.focus();
      }
    } else {
      this.pauseReturnFocusEl = null;
    }
  }
}
