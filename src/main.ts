import './style.css';
import { Game } from './game/Game';

const container = document.getElementById('canvas-container');
if (container) {
  new Game(container);
}
