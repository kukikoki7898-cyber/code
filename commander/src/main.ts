import Phaser from 'phaser';
import './ui/style.css';
import { App } from './app';
import { GameScene } from './render/GameScene';

const app = new App();
const scene = new GameScene(app);
const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  backgroundColor: '#a7d58c',
  scale: { mode: Phaser.Scale.RESIZE, width: window.innerWidth, height: window.innerHeight },
  render: { antialias: true, roundPixels: false },
  input: { mouse: { preventDefaultWheel: true } },
  scene: [scene],
  banner: false,
});
(window as unknown as { __game: unknown }).__game = { app, game };
