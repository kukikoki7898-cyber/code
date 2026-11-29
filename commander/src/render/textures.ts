// 차량·학생 텍스처를 코드로 만든다 (아이소메트릭 상자)
import Phaser from 'phaser';
import { iso } from './iso';

export const CAR_STYLE: Record<string, { body: number; roof: number; len: number; wid: number; h: number }> = {
  through: { body: 0x9aa3ad, roof: 0xc9d0d6, len: 0.86, wid: 0.42, h: 9 },
  parent: { body: 0x6cc0f0, roof: 0xb7e2fa, len: 0.86, wid: 0.42, h: 9 },
  bus: { body: 0xffc93c, roof: 0xffe490, len: 1.95, wid: 0.5, h: 15 },
  shuttle: { body: 0xff9f43, roof: 0xffcf9b, len: 1.25, wid: 0.46, h: 12 },
};
export const DIRS = ['E', 'W', 'S', 'N'] as const;
const SHIRTS = [0xff7b9c, 0x7bc8ff, 0x8be28b, 0xffb347, 0xb39dff, 0xff6b6b];

function shade(c: number, f: number): number {
  const r = Math.min(255, ((c >> 16) & 255) * f), g = Math.min(255, ((c >> 8) & 255) * f), b = Math.min(255, (c & 255) * f);
  return (r << 16) | (g << 8) | b;
}

export function makeTextures(scene: Phaser.Scene) {
  const g = scene.make.graphics({ x: 0, y: 0 }, false);
  for (const [kind, st] of Object.entries(CAR_STYLE)) {
    for (const d of DIRS) {
      g.clear();
      const W = 96, H = 72, ox = W / 2, oy = H / 2 + 6;
      const ax = d === 'E' ? [1, 0] : d === 'W' ? [-1, 0] : d === 'S' ? [0, 1] : [0, -1];
      const px = [-ax[1], ax[0]];
      const L = st.len / 2, Wd = st.wid / 2;
      const corner = (a: number, p: number) => ({ x: a * ax[0] + p * px[0], y: a * ax[1] + p * px[1] });
      const ground = [corner(L, Wd), corner(L, -Wd), corner(-L, -Wd), corner(-L, Wd)];
      const P = (c: { x: number; y: number }, up = 0) => { const s = iso(c.x, c.y); return new Phaser.Math.Vector2(ox + s.x, oy + s.y - up); };
      // 그림자
      g.fillStyle(0x000000, 0.18);
      g.fillPoints(ground.map(c => P({ x: c.x + 0.06, y: c.y + 0.06 })), true);
      // 옆면: 아래쪽(화면 앞)을 보는 면만
      for (let i = 0; i < 4; i++) {
        const a = ground[i], b = ground[(i + 1) % 4];
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        if (mx + my <= 0.001) continue;
        const face = [P(a), P(b), P(b, st.h), P(a, st.h)];
        g.fillStyle(shade(st.body, mx > my ? 0.78 : 0.62), 1);
        g.fillPoints(face, true);
      }
      g.fillStyle(st.body, 1);
      g.fillPoints(ground.map(c => P(c, st.h)), true);
      // 지붕과 앞 유리
      const roof = [corner(L * 0.55, Wd * 0.8), corner(L * 0.55, -Wd * 0.8), corner(-L * 0.65, -Wd * 0.8), corner(-L * 0.65, Wd * 0.8)];
      g.fillStyle(st.roof, 1);
      g.fillPoints(roof.map(c => P(c, st.h + (kind === 'bus' ? 1 : 3))), true);
      const glass = [corner(L * 0.82, Wd * 0.75), corner(L * 0.82, -Wd * 0.75), corner(L * 0.55, -Wd * 0.8), corner(L * 0.55, Wd * 0.8)];
      g.fillStyle(0x2f4a66, 0.85);
      g.fillPoints(glass.map(c => P(c, st.h + 1)), true);
      if (kind === 'bus') {
        g.fillStyle(0x2f4a66, 0.7);
        for (let k = -3; k <= 2; k++) {
          const a = corner(L * (k / 3.6), Wd), b = corner(L * ((k + 0.7) / 3.6), Wd);
          g.fillPoints([P(a, st.h - 3), P(b, st.h - 3), P(b, st.h - 8), P(a, st.h - 8)], true);
        }
      }
      g.generateTexture(`car_${kind}_${d}`, W, H);
    }
  }
  // 학생 (몸 + 머리 + 가방)
  SHIRTS.forEach((c, i) => {
    g.clear();
    g.fillStyle(0x000000, 0.2); g.fillEllipse(8, 21, 10, 4);
    g.fillStyle(0xffd34d, 1); g.fillRoundedRect(9, 9, 5, 7, 2);
    g.fillStyle(c, 1); g.fillRoundedRect(3, 9, 9, 10, 3);
    g.fillStyle(0xffe0c2, 1); g.fillCircle(7.5, 6, 4.4);
    g.fillStyle(0x4a3426, 1); g.fillEllipse(7.5, 3.6, 8.5, 4.2);
    g.generateTexture(`kid_${i}`, 16, 24);
  });
  // 어른 (방문 학부모용)
  g.clear();
  g.fillStyle(0x000000, 0.2); g.fillEllipse(8, 29, 10, 4);
  g.fillStyle(0x5b6b8a, 1); g.fillRoundedRect(3, 11, 10, 16, 3);
  g.fillStyle(0xffe0c2, 1); g.fillCircle(8, 7, 4.6);
  g.generateTexture('adult', 16, 32);
  // 카메라 기둥
  g.clear();
  g.fillStyle(0x6b7785, 1); g.fillRect(7, 8, 2, 26);
  g.fillStyle(0x39424d, 1); g.fillRoundedRect(2, 2, 13, 8, 2);
  g.fillStyle(0x9fe0ff, 1); g.fillCircle(4, 6, 2);
  g.generateTexture('camera', 16, 36);
  g.destroy();
}
