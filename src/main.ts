import './style.css';
import { Game } from './game/Game';

function showWebGLFallback(): void {
  const overlayIds = [
    'hud',
    'menu-overlay',
    'pause-overlay',
    'finish-overlay',
    'countdown-overlay',
    'context-lost-banner',
  ];
  for (const id of overlayIds) {
    const el = document.getElementById(id);
    if (el instanceof HTMLDialogElement && el.open) {
      el.close();
    }
    el?.classList.add('hidden');
  }

  const fallback = document.getElementById('webgl-fallback');
  if (fallback) {
    fallback.hidden = false;
    fallback.classList.remove('hidden');
  }

  const retryBtn = document.getElementById('btn-webgl-retry');
  retryBtn?.addEventListener(
    'click',
    () => {
      window.location.reload();
    },
    { once: true }
  );
}

function initGame(): void {
  const container = document.getElementById('canvas-container');
  if (!container) return;

  try {
    new Game(container);
  } catch (error) {
    console.error('Failed to initialize WebGL renderer:', error);
    showWebGLFallback();
  }
}

initGame();

