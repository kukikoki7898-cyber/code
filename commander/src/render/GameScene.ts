// Phaser 씬: 맵·시설·차량·학생을 그리고 입력을 명령으로 바꾼다. 시뮬레이션 상태는 읽기만 한다.
import Phaser from 'phaser';
import type { App } from '../app';
import { iso, unIso, depthOf, TW, TH } from './iso';
import { COL, tileColor } from './palette';
import { makeTextures, CAR_STYLE } from './textures';
import { validate } from '../sim/commands';
import { vehLight, crosswalkCarLight, walkGreen } from '../sim/systems/SignalSystem';
import type { Pt, SignalController, Vehicle } from '../sim/types';
import type { World } from '../sim/World';

const SPRITES = ['school', 'playground', 'apt_peach', 'apt_mint', 'shop_academy', 'shop_bakery', 'house_a', 'house_b', 'bus_stop', 'tree', 'helper'];
const V = (p: { x: number; y: number }) => new Phaser.Math.Vector2(p.x, p.y);

interface Bld { img: Phaser.GameObjects.Image; depth: number; bounds: Phaser.Geom.Rectangle; alpha: number }

export class GameScene extends Phaser.Scene {
  app: App;
  ground!: Phaser.GameObjects.Graphics;
  marks!: Phaser.GameObjects.Graphics;
  overlay!: Phaser.GameObjects.Graphics;
  preview!: Phaser.GameObjects.Graphics;
  sigG!: Phaser.GameObjects.Graphics;
  labels: Phaser.GameObjects.Text[] = [];
  blds: Bld[] = [];
  cars = new Map<number, Phaser.GameObjects.Image>();
  kids = new Map<number, Phaser.GameObjects.Image>();
  icons: Phaser.GameObjects.Text[] = [];
  floaters: { t: Phaser.GameObjects.Text; life: number }[] = [];
  helperImgs = new Map<string, Phaser.GameObjects.Image>();
  camImgs: Phaser.GameObjects.Image[] = [];
  prevV = new Map<number, Pt>();
  prevP = new Map<number, Pt>();
  acc = 0;
  hover: Pt | null = null;
  down: { x: number; y: number; tile: Pt; button: number; cam: Pt; helper?: string } | null = null;
  dragging = false;
  pinch: { d: number; zoom: number } | null = null;
  overlayT = 0;
  frameN = 0;
  helperDrag: { id: string; pos: Pt } | null = null;

  constructor(app: App) { super('game'); this.app = app; }

  preload() {
    for (const s of SPRITES) this.load.image(s, `assets/${s}.png`);
  }

  create() {
    makeTextures(this);
    this.cameras.main.setBackgroundColor('#a7d58c');
    this.ground = this.add.graphics().setDepth(0);
    this.marks = this.add.graphics().setDepth(1);
    this.overlay = this.add.graphics().setDepth(2);
    this.preview = this.add.graphics().setDepth(3);
    this.sigG = this.add.graphics().setDepth(90000);
    this.input.mouse?.disableContextMenu();
    this.input.addPointer(1);
    this.buildBuildings();
    this.redrawStatic();
    this.fitCamera();
    this.setupInput();
    this.bindKeys();
    this.scale.on('resize', () => this.clampCamera());
    this.app.onSceneReady(this);
  }

  get w(): World { return this.app.world; }

  fitCamera() {
    const cam = this.cameras.main;
    const net = this.w.net;
    const c = iso(net.w / 2, net.h / 2);
    const width = (net.w + net.h) * (TW / 2);
    const narrow = this.scale.width < 900;
    const availW = this.scale.width - (narrow ? 16 : 250), availH = this.scale.height - (narrow ? 200 : 150);
    const height = (net.w + net.h) * (TH / 2) + 120;
    const z = Math.max(0.3, Math.min(1.2, Math.min(availW / width, availH / height) * 1.18));
    cam.setZoom(z);
    cam.centerOn(c.x - (narrow ? 0 : 110 / z), c.y - 30);
  }
  clampCamera() {
    const cam = this.cameras.main;
    const net = this.w.net;
    const c = cam.midPoint;
    const minX = -net.h * (TW / 2), maxX = net.w * (TW / 2), maxY = (net.w + net.h) * (TH / 2);
    cam.centerOn(Phaser.Math.Clamp(c.x, minX, maxX), Phaser.Math.Clamp(c.y, -60, maxY));
  }

  // ───────────────────────── 정적인 맵
  buildBuildings() {
    for (const b of this.blds) b.img.destroy();
    this.blds = [];
    const def = this.w.net.def;
    const place = (key: string, x0: number, y0: number, w: number, h: number, scale = 1.06) => {
      const bottom = iso(x0 + w, y0 + h);
      const cx = iso(x0 + w / 2, y0 + h / 2).x;
      const img = this.add.image(cx, bottom.y + 4, key).setOrigin(0.5, 1);
      const fw = (w + h) * (TW / 2) * scale;
      img.setScale(fw / img.width);
      const depth = depthOf(x0 + w, y0 + h) - 6;
      img.setDepth(depth);
      this.blds.push({ img, depth, bounds: img.getBounds(), alpha: 1 });
    };
    const SCALE: Record<string, number> = { school: 0.9, playground: 0.9, apt_peach: 0.92, apt_mint: 0.92, shop_academy: 0.86, shop_bakery: 0.86, house_a: 0.8, house_b: 0.8, bus_stop: 1.2 };
    for (const l of def.lots) {
      const [x, y, w, h] = l.rect;
      place(l.sprite, x, y, w, h, SCALE[l.sprite] ?? 0.9);
    }
    for (const [x, y] of def.trees) {
      const k = this.w.net.kind(x, y);
      if (k !== 'grass' && k !== 'school' && k !== 'lot') continue;
      place('tree', x, y, 1, 1, 0.75 + ((x * 7 + y * 3) % 5) * 0.06);
    }
  }

  redrawStatic() {
    const g = this.ground, m = this.marks, w = this.w, net = w.net;
    g.clear(); m.clear();
    for (const t of this.labels) t.destroy();
    this.labels = [];
    const diamond = (x: number, y: number, inset = 0) => [
      V(iso(x + inset, y + inset)), V(iso(x + 1 - inset, y + inset)), V(iso(x + 1 - inset, y + 1 - inset)), V(iso(x + inset, y + 1 - inset)),
    ];
    const pg = net.def.school.playground;
    for (let y = 0; y < net.h; y++) for (let x = 0; x < net.w; x++) {
      const k = net.kind(x, y);
      const seg = w.segOfTile(x, y);
      let zone = seg?.zone ?? (net.junctionAt(x, y) ? 'local' : undefined);
      let c = tileColor(k, x, y, zone);
      if (k === 'road' && seg?.schoolZone && zone === 'local') {
        const along = seg.axis === 'x' ? x : y;
        if (along >= seg.schoolZone[0] && along < seg.schoolZone[1]) c = COL.schoolRoad;
      }
      if (k === 'school' && x >= pg[0] && x < pg[0] + pg[2] && y >= pg[1] && y < pg[1] + pg[3]) c = COL.playground;
      g.fillStyle(c, 1);
      g.fillPoints(diamond(x, y), true);
      if (k === 'sidewalk') { g.lineStyle(1, COL.sidewalkEdge, 0.7); g.strokePoints(diamond(x, y), true); }
    }
    // 차선
    for (const s of net.segments.values()) {
      const W = s.band[1] - s.band[0] + 1;
      const c = s.band[0] + W / 2;
      const line = (off: number, color: number, dashed: boolean, width = 2) => {
        m.lineStyle(width, color, 0.9);
        for (let t = s.a; t < s.b; t += dashed ? 1 : 0.5) {
          const t2 = Math.min(s.b, t + (dashed ? 0.5 : 0.5));
          const a = s.axis === 'x' ? iso(t, off) : iso(off, t);
          const b = s.axis === 'x' ? iso(t2, off) : iso(off, t2);
          m.lineBetween(a.x, a.y, b.x, b.y);
        }
      };
      if (s.oneWay) continue;
      if (s.zone === 'alley') { line(c, COL.lineW, true, 1); continue; }
      line(c - 0.04, COL.lineY, false); line(c + 0.04, COL.lineY, false);
      if (s.lanesPerDir === 2) { line(c - W / 4, COL.lineW, true); line(c + W / 4, COL.lineW, true); }
    }
    // 횡단보도
    for (const cw of w.crosswalkList) {
      for (const t of cw.tiles) {
        if (cw.raised) { g.fillStyle(0xc77b5a, 1); g.fillPoints(diamond(t.x, t.y), true); }
        m.lineStyle(4, COL.zebra, 0.95);
        for (let k = 0; k < 4; k++) {
          const f = (k + 0.5) / 4;
          const [a, b] = cw.axis === 'x' ? [iso(t.x + 0.15, t.y + f), iso(t.x + 0.85, t.y + f)] : [iso(t.x + f, t.y + 0.15), iso(t.x + f, t.y + 0.85)];
          m.lineBetween(a.x, a.y, b.x, b.y);
        }
      }
      if (cw.carpet) for (const e of cw.ends) { m.fillStyle(COL.carpet, 0.95); m.fillPoints(diamond(e.x, e.y, 0.08), true); }
    }
    // 시설
    for (const cam of this.camImgs) cam.destroy();
    this.camImgs = [];
    for (const f of w.st.facilities) {
      const t = f.tiles[0];
      if (f.tool === 'dropZone') {
        for (const q of f.tiles) { m.fillStyle(COL.drop, 0.35); m.fillPoints(diamond(q.x, q.y, 0.06), true); m.lineStyle(2, COL.drop, 1); m.strokePoints(diamond(q.x, q.y, 0.06), true); }
        const c = iso(f.tiles[1].x + 0.5, f.tiles[1].y + 0.5);
        this.labels.push(this.add.text(c.x, c.y, 'P', { fontFamily: 'Jua, sans-serif', fontSize: '18px', color: '#1d6fd1', stroke: '#fff', strokeThickness: 3 }).setOrigin(0.5).setDepth(4));
      } else if (f.tool === 'speedBump') {
        const seg = w.segOfTile(t.x, t.y)!;
        for (let b = seg.band[0]; b <= seg.band[1]; b++) {
          const q = seg.axis === 'x' ? { x: t.x, y: b } : { x: b, y: t.y };
          for (let k = 0; k < 4; k++) {
            m.lineStyle(5, k % 2 ? 0x333333 : COL.bump, 1);
            const f0 = k / 4, f1 = (k + 1) / 4;
            const [a, bb] = seg.axis === 'x' ? [iso(q.x + 0.5, q.y + f0), iso(q.x + 0.5, q.y + f1)] : [iso(q.x + f0, q.y + 0.5), iso(q.x + f1, q.y + 0.5)];
            m.lineBetween(a.x, a.y, bb.x, bb.y);
          }
        }
      } else if (f.tool === 'fence') {
        for (const q of f.tiles) {
          m.lineStyle(3, COL.fence, 1);
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            if (!net.isRoad(q.x + dx, q.y + dy)) continue;
            const ex = dx > 0 ? 0.92 : dx < 0 ? 0.08 : -1, ey = dy > 0 ? 0.92 : dy < 0 ? 0.08 : -1;
            const [a, b] = ex >= 0 ? [iso(q.x + ex, q.y + 0.05), iso(q.x + ex, q.y + 0.95)] : [iso(q.x + 0.05, q.y + ey), iso(q.x + 0.95, q.y + ey)];
            m.lineBetween(a.x, a.y - 6, b.x, b.y - 6);
            for (let k = 0; k <= 3; k++) { const px = a.x + (b.x - a.x) * k / 3, py = a.y + (b.y - a.y) * k / 3; m.lineBetween(px, py, px, py - 9); }
          }
        }
      } else if (f.tool === 'speedCamera' || f.tool === 'parkingCamera') {
        const c = iso(t.x + 0.5, t.y + 0.5);
        const img = this.add.image(c.x, c.y + 4, 'camera').setOrigin(0.5, 1).setDepth(depthOf(t.x + 1, t.y + 1));
        if (f.tool === 'parkingCamera') img.setTint(0xffb3c7);
        this.camImgs.push(img);
      } else if (f.tool === 'oneWay') {
        const seg = net.segments.get(f.params!.seg as string)!;
        const dir = f.params!.dir;
        for (let a = seg.a + 1; a < seg.b - 1; a += 3) {
          const y0 = seg.band[0] + 0.7;
          const s0 = dir === 'E' ? a : a + 1, s1 = dir === 'E' ? a + 1 : a;
          const p0 = iso(s0, y0), p1 = iso(s1, y0);
          m.lineStyle(3, 0xffffff, 0.95); m.lineBetween(p0.x, p0.y, p1.x, p1.y);
          const ang = Math.atan2(p1.y - p0.y, p1.x - p0.x);
          m.fillStyle(0xffffff, 0.95);
          m.fillTriangle(p1.x, p1.y, p1.x - 8 * Math.cos(ang - 0.5), p1.y - 8 * Math.sin(ang - 0.5), p1.x - 8 * Math.cos(ang + 0.5), p1.y - 8 * Math.sin(ang + 0.5));
        }
        const yl = seg.band[0] + 0.25;
        for (let a = seg.a; a < seg.b; a += 0.5) { const p = iso(a, yl), q = iso(a + 0.5, yl); m.lineStyle(2, 0xfff3b0, 0.8); m.lineBetween(p.x, p.y, q.x, q.y); }
      }
    }
    // 공사
    if (w.st.event === 'roadwork') {
      const seg = net.segments.get('school0');
      if (seg) for (let a = seg.a + 2; a < seg.b - 2; a += 1.5) {
        const p = iso(a, seg.band[0] + 0.5);
        m.fillStyle(0xff8a1f, 1); m.fillTriangle(p.x, p.y - 12, p.x - 5, p.y, p.x + 5, p.y);
        m.fillStyle(0xffffff, 1); m.fillRect(p.x - 3, p.y - 7, 6, 2);
      }
    }
    // 도로 이름
    const lab = (txt: string, x: number, y: number, color = '#ffffff', top = false) => {
      const p = iso(x, y);
      this.labels.push(this.add.text(p.x, p.y, txt, { fontFamily: 'Jua, sans-serif', fontSize: top ? '14px' : '15px', color, stroke: top ? '#ffffff' : '#00000055', strokeThickness: 3, backgroundColor: top ? '#ffb02ecc' : undefined, padding: top ? { x: 4, y: 1 } : undefined }).setOrigin(0.5).setDepth(top ? 89000 : 4).setAlpha(top ? 0.95 : 0.85));
    };
    lab('대로', 20, 4); lab('학교앞길 · 어린이보호구역', 25.5, 11, '#fff2f0'); lab('후문 골목', 25, 21.5); lab('이면도로', 20, 27);
    lab('정문', 20, 13, '#7a3d00', true); lab('후문', 20, 20.6, '#7a3d00', true);
    for (const j of net.junctions.values()) if (j.id.length === 1) lab(j.id, j.rect[0] + j.rect[2] / 2, j.rect[1] + j.rect[3] / 2, '#ffffffcc');
    this.syncHelpers();
  }

  syncHelpers() {
    const w = this.w;
    for (const [id, img] of this.helperImgs) if (!w.helpers.some(h => h.id === id)) { img.destroy(); this.helperImgs.delete(id); }
    for (const h of w.helpers) {
      let img = this.helperImgs.get(h.id);
      if (!img) {
        img = this.add.image(0, 0, 'helper').setOrigin(0.5, 0.95);
        img.setScale(34 / img.height);
        this.helperImgs.set(h.id, img);
      }
    }
  }

  // ───────────────────────── 매 프레임
  update(_time: number, delta: number) {
    const w = this.w, app = this.app;
    this.frameN++;
    if (w.rush && !w.rushDone && !w.over && !app.paused && !app.modalOpen) {
      this.acc += (Math.min(delta, 100) / 1000) * app.speed;
      let n = 0;
      while (this.acc >= 0.1 && n < 8) {
        this.prevV.clear(); this.prevP.clear();
        for (const v of w.vehicles) this.prevV.set(v.id, { x: v.pos.x, y: v.pos.y });
        for (const p of w.peds) this.prevP.set(p.id, { x: p.pos.x, y: p.pos.y });
        w.step(0.1);
        this.acc -= 0.1;
        n++;
        app.afterStep();
        if (w.rushDone || w.over) break;
      }
      if (n === 8) this.acc = 0;
    }
    const alpha = Math.max(0, Math.min(1, this.acc / 0.1));
    this.drawEntities(alpha);
    this.drawSignals();
    this.updateFloaters(delta / 1000);
    this.overlayT -= delta / 1000;
    if (this.overlayT <= 0) { this.overlayT = 0.4; this.drawOverlay(); }
    if (this.frameN % 5 === 0) this.updateBuildingAlpha();
    this.keyPan(delta / 1000);
    app.ui.frame();
  }

  private lerp(prev: Pt | undefined, cur: Pt, a: number): Pt {
    if (!prev || Math.abs(prev.x - cur.x) + Math.abs(prev.y - cur.y) > 2) return cur;
    return { x: prev.x + (cur.x - prev.x) * a, y: prev.y + (cur.y - prev.y) * a };
  }

  drawEntities(alpha: number) {
    const w = this.w;
    const seenV = new Set<number>();
    let iconI = 0;
    const icon = (x: number, y: number, txt: string, color = '#ffffff', size = 16) => {
      let t = this.icons[iconI];
      if (!t) { t = this.add.text(0, 0, '', { fontFamily: 'sans-serif', fontSize: '16px', stroke: '#000000', strokeThickness: 3, fontStyle: 'bold' }).setOrigin(0.5, 1).setDepth(95000); this.icons.push(t); }
      iconI++;
      t.setText(txt).setPosition(x, y).setColor(color).setFontSize(size).setVisible(true);
    };
    for (const v of w.vehicles) {
      seenV.add(v.id);
      let img = this.cars.get(v.id);
      const h = v.heading;
      const d = Math.abs(h.x) >= Math.abs(h.y) ? (h.x >= 0 ? 'E' : 'W') : (h.y >= 0 ? 'S' : 'N');
      const key = `car_${v.kind}_${d}`;
      if (!img) { img = this.add.image(0, 0, key).setOrigin(0.5, 42 / 72); this.cars.set(v.id, img); }
      else if (img.texture.key !== key) img.setTexture(key);
      const p = this.lerp(this.prevV.get(v.id), v.pos, alpha);
      const s = iso(p.x, p.y);
      img.setPosition(s.x, s.y).setDepth(depthOf(p.x, p.y) + 1);
      img.setAlpha(v.state === 'towing' ? 0.45 + 0.4 * Math.sin(this.time.now / 120) : 1);
      img.setTint(v.braking > 0.5 ? 0xffb0b0 : 0xffffff);
      const top = s.y - CAR_STYLE[v.kind].h - 14;
      if (v.state === 'illegalParked') icon(s.x, top, '🚫', '#ff4d4d', 15);
      else if (v.state === 'towing') icon(s.x, top, '🛻', '#ffffff', 15);
      else if (v.braking > 0.5) icon(s.x, top, '‼', '#ff3b3b', 15);
      else if (v.stoppedFor > 14) icon(s.x, top, v.stoppedFor > 22 ? '😡' : '📢', '#ffffff', 14);
    }
    for (const [id, img] of this.cars) if (!seenV.has(id)) { img.destroy(); this.cars.delete(id); }
    const seenP = new Set<number>();
    for (const p of w.peds) {
      seenP.add(p.id);
      let img = this.kids.get(p.id);
      if (!img) { img = this.add.image(0, 0, `kid_${(p.grade - 1) % 6}`).setOrigin(0.5, 0.88); this.kids.set(p.id, img); }
      const q = this.lerp(this.prevP.get(p.id), p.pos, alpha);
      const s = iso(q.x, q.y);
      img.setPosition(s.x, s.y).setDepth(depthOf(q.x, q.y));
      img.setScale(p.grade <= 2 ? 0.85 : p.grade <= 4 ? 0.95 : 1.05);
      if (p.nearMissT > 0) icon(s.x, s.y - 22, '!', '#ff2d2d', 22);
      else if (p.state === 'jaywalking') icon(s.x, s.y - 20, '⚠', '#ffd000', 12);
    }
    for (const [id, img] of this.kids) if (!seenP.has(id)) { img.destroy(); this.kids.delete(id); }
    // 도우미
    for (const h of w.helpers) {
      const img = this.helperImgs.get(h.id);
      if (!img) continue;
      let pos: Pt;
      if (this.helperDrag?.id === h.id) pos = this.helperDrag.pos;
      else {
        const cw = w.crosswalkById(h.crosswalkId);
        if (!cw) { img.setVisible(false); continue; }
        const e = cw.ends[0];
        pos = { x: e.x + 0.5, y: e.y + 0.5 };
        if (h.state === 'go') { const mid = cw.tiles[Math.floor(cw.tiles.length / 2)]; pos = { x: (e.x + mid.x) / 2 + 0.5, y: (e.y + mid.y) / 2 + 0.5 }; }
      }
      const s = iso(pos.x, pos.y);
      img.setVisible(true).setPosition(s.x, s.y).setDepth(depthOf(pos.x, pos.y) + 2);
      img.setTint(h.state === 'go' ? 0xffffff : 0xdddddd);
      if (h.state === 'go') icon(s.x, s.y - 36, '🚩', '#ffffff', 13);
    }
    for (let i = iconI; i < this.icons.length; i++) this.icons[i].setVisible(false);
  }

  drawSignals() {
    const g = this.sigG, w = this.w, net = w.net;
    g.clear();
    const lamp = (x: number, y: number, light: 'G' | 'Y' | 'R', ped = false) => {
      const s = iso(x, y);
      g.lineStyle(2, 0x4a5563, 1); g.lineBetween(s.x, s.y, s.x, s.y - 20);
      g.fillStyle(0x222831, 1);
      if (ped) {
        g.fillRoundedRect(s.x - 4, s.y - 30, 8, 12, 2);
        g.fillStyle(light === 'G' ? 0x3dff7a : 0xff4040, 1); g.fillCircle(s.x, s.y - 24, 3);
      } else {
        g.fillRoundedRect(s.x - 4, s.y - 38, 8, 20, 2);
        const cols: ['R', 'Y', 'G'] = ['R', 'Y', 'G'];
        cols.forEach((c, i) => {
          const on = c === light;
          g.fillStyle(on ? (c === 'R' ? 0xff3b3b : c === 'Y' ? 0xffd23b : 0x3dff7a) : 0x3a3f47, 1);
          g.fillCircle(s.x, s.y - 34 + i * 6, 2.4);
        });
      }
    };
    for (const sig of w.signals) {
      if (sig.junctionId) {
        const j = net.junctions.get(sig.junctionId)!;
        for (const lid of j.inLanes) {
          const e = net.edges.get(lid)!;
          const end = e.pts[e.pts.length - 1];
          const r = { x: -(end.x - e.pts[0].x), y: -(end.y - e.pts[0].y) };
          const l = Math.hypot(r.x, r.y) || 1;
          const right = { x: -r.y / l, y: r.x / l };
          if (e.laneIdx !== (e.nLanes ?? 1) - 1) continue;
          lamp(end.x - right.x * 0.55, end.y - right.y * 0.55, vehLight(sig, e.segId!));
        }
      }
      for (const cid of sig.crosswalkIds) {
        const cw = w.crosswalkById(cid);
        if (!cw) continue;
        const pedL = walkGreen(sig) ? 'G' : 'R';
        for (const e of cw.ends) lamp(e.x + 0.5, e.y + 0.5, pedL, true);
        if (sig.kind === 'crosswalk') {
          const t = cw.tiles[0];
          lamp(t.x + (cw.axis === 'x' ? -0.1 : 0.5), t.y + (cw.axis === 'x' ? 0.5 : -0.1), crosswalkCarLight(sig));
        }
      }
      if (this.app.selectedSignal === sig.id) {
        const a = iso(sig.anchor.x, sig.anchor.y);
        g.lineStyle(3, 0xffffff, 0.9); g.strokeCircle(a.x, a.y, 26 + Math.sin(this.time.now / 200) * 3);
      }
    }
  }

  drawOverlay() {
    const g = this.overlay, w = this.w, net = w.net, L = this.app.layers;
    g.clear();
    if (L.congestion) {
      for (const e of net.edges.values()) {
        if (e.kind !== 'lane') continue;
        const list = w.occ.get(e.id);
        let ratio = 1;
        if (list?.length) ratio = list.reduce((s, v) => s + v.v, 0) / list.length / Math.max(1, e.speed);
        else if (!w.rush) continue;
        const col = ratio > 0.7 ? 0x46d16f : ratio > 0.35 ? 0xffc93c : 0xff4a4a;
        const a = iso(e.pts[0].x, e.pts[0].y), b = iso(e.pts[1].x, e.pts[1].y);
        g.lineStyle(6, col, list?.length ? 0.85 : 0.35); g.lineBetween(a.x, a.y, b.x, b.y);
      }
    }
    if (L.walk) {
      let mx = 0;
      for (const v of w.heat) mx = Math.max(mx, v);
      if (mx > 0) for (let i = 0; i < w.heat.length; i++) {
        const v = w.heat[i];
        if (v <= 0) continue;
        const x = i % net.w, y = (i / net.w) | 0;
        g.fillStyle(COL.walk, Math.min(0.7, 0.12 + (v / mx) * 0.7));
        g.fillPoints([V(iso(x, y)), V(iso(x + 1, y)), V(iso(x + 1, y + 1)), V(iso(x, y + 1))], true);
      }
    }
    if (L.risk) {
      for (const p of w.st.riskHistory) { const s = iso(p.x, p.y); g.fillStyle(COL.risk, 0.12); g.fillCircle(s.x, s.y, 10 + p.w * 5); }
      for (const p of w.stats.nearMissPts) {
        const s = iso(p.x, p.y);
        const r = p.grade === 'severe' ? 22 : p.grade === 'danger' ? 16 : 11;
        g.fillStyle(COL.risk, 0.35); g.fillCircle(s.x, s.y, r);
        g.lineStyle(2, 0xffffff, 0.8); g.strokeCircle(s.x, s.y, r);
      }
    }
  }

  updateBuildingAlpha() {
    const w = this.w;
    const pts: { x: number; y: number; d: number }[] = [];
    if (this.app.settings.xray) {
      for (const v of w.vehicles) { const s = iso(v.pos.x, v.pos.y); pts.push({ x: s.x, y: s.y, d: depthOf(v.pos.x, v.pos.y) }); }
      for (const p of w.peds) { const s = iso(p.pos.x, p.pos.y); pts.push({ x: s.x, y: s.y, d: depthOf(p.pos.x, p.pos.y) }); }
      if (this.hover) { const s = iso(this.hover.x + 0.5, this.hover.y + 0.5); pts.push({ x: s.x, y: s.y, d: depthOf(this.hover.x + 0.5, this.hover.y + 0.5) }); }
    }
    const toolOn = !!this.app.tool;
    for (const b of this.blds) {
      let target = toolOn ? 0.5 : 1;
      for (const p of pts) if (p.d < b.depth && b.bounds.contains(p.x, p.y - 6)) { target = 0.35; break; }
      b.alpha += (target - b.alpha) * 0.5;
      b.img.setAlpha(b.alpha);
    }
  }

  floatText(x: number, y: number, txt: string, color = '#ffffff', size = 18) {
    const s = iso(x, y);
    const t = this.add.text(s.x, s.y - 18, txt, { fontFamily: 'sans-serif', fontSize: `${size}px`, color, stroke: '#000', strokeThickness: 3, fontStyle: 'bold' }).setOrigin(0.5, 1).setDepth(96000);
    this.floaters.push({ t, life: 1.6 });
  }
  private updateFloaters(dt: number) {
    for (const f of this.floaters) { f.life -= dt; f.t.y -= 18 * dt; f.t.setAlpha(Math.min(1, f.life)); }
    const dead = this.floaters.filter(f => f.life <= 0);
    for (const f of dead) f.t.destroy();
    this.floaters = this.floaters.filter(f => f.life > 0);
  }

  // ───────────────────────── 입력
  tileAt(px: number, py: number): Pt {
    const wp = this.cameras.main.getWorldPoint(px, py);
    const t = unIso(wp.x, wp.y);
    return { x: Math.floor(t.x), y: Math.floor(t.y) };
  }
  worldAt(px: number, py: number): Pt { const wp = this.cameras.main.getWorldPoint(px, py); return unIso(wp.x, wp.y); }

  setupInput() {
    const cam = this.cameras.main;
    this.input.on('wheel', (p: Phaser.Input.Pointer, _o: unknown, _dx: number, dy: number) => {
      const before = cam.getWorldPoint(p.x, p.y);
      cam.setZoom(Phaser.Math.Clamp(cam.zoom * (dy > 0 ? 0.88 : 1.13), 0.35, 2.2));
      const after = cam.getWorldPoint(p.x, p.y);
      cam.scrollX += before.x - after.x; cam.scrollY += before.y - after.y;
      this.clampCamera();
    });
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      this.app.sound.unlock();
      const p1 = this.input.pointer1, p2 = this.input.pointer2;
      if (p1.isDown && p2.isDown) {
        this.pinch = { d: Phaser.Math.Distance.Between(p1.x, p1.y, p2.x, p2.y), zoom: cam.zoom };
        this.down = null;
        return;
      }
      const button = p.rightButtonDown() ? 2 : p.middleButtonDown() ? 1 : 0;
      const tile = this.tileAt(p.x, p.y);
      let helper: string | undefined;
      if (button === 0 && this.w.rush) helper = this.helperAt(p.x, p.y);
      this.down = { x: p.x, y: p.y, tile, button, cam: { x: cam.scrollX, y: cam.scrollY }, helper };
      this.dragging = false;
    });
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      const p1 = this.input.pointer1, p2 = this.input.pointer2;
      if (this.pinch && p1.isDown && p2.isDown) {
        const d = Phaser.Math.Distance.Between(p1.x, p1.y, p2.x, p2.y);
        cam.setZoom(Phaser.Math.Clamp(this.pinch.zoom * d / this.pinch.d, 0.35, 2.2));
        return;
      }
      this.hover = this.tileAt(p.x, p.y);
      const d = this.down;
      if (d && p.isDown) {
        const dist = Math.hypot(p.x - d.x, p.y - d.y);
        if (dist > 6) this.dragging = true;
        if (d.helper) { this.helperDrag = { id: d.helper, pos: this.worldAt(p.x, p.y) }; return; }
        const panTool = this.app.tool === 'fence' && d.button === 0;
        if (this.dragging && !panTool) {
          cam.scrollX = d.cam.x - (p.x - d.x) / cam.zoom;
          cam.scrollY = d.cam.y - (p.y - d.y) / cam.zoom;
          this.clampCamera();
        }
      }
      this.drawPreview();
    });
    this.input.on('pointerup', (p: Phaser.Input.Pointer) => {
      if (this.pinch) { if (!this.input.pointer1.isDown || !this.input.pointer2.isDown) this.pinch = null; this.down = null; return; }
      const d = this.down;
      this.down = null;
      if (!d) return;
      const tile = this.tileAt(p.x, p.y);
      if (d.helper) {
        const drop = this.w.walk.crosswalkTile.get(this.w.net.idx(tile.x, tile.y));
        this.helperDrag = null;
        if (drop) this.app.command({ type: 'moveHelper', helperId: d.helper, crosswalkId: drop });
        else if (!this.dragging) this.app.ui.toast('도우미를 다른 횡단보도로 끌어다 놓으세요.', 'info');
        return;
      }
      if (this.app.tool === 'fence' && d.button === 0 && this.dragging) {
        this.app.buildAt(this.lineTiles(d.tile, tile));
        return;
      }
      if (this.dragging) return;
      if (d.button === 2) this.app.inspect(tile, this.worldAt(p.x, p.y), p.x, p.y);
      else if (d.button === 0) this.app.clickTile(tile, this.worldAt(p.x, p.y), p.x, p.y);
    });
    this.input.keyboard?.on('keydown', (e: KeyboardEvent) => this.app.key(e));
  }

  private keys: Record<string, boolean> = {};
  bindKeys() {
    window.addEventListener('keydown', e => { this.keys[e.key.toLowerCase()] = true; });
    window.addEventListener('keyup', e => { this.keys[e.key.toLowerCase()] = false; });
    window.addEventListener('blur', () => { this.keys = {}; });
  }
  keyPan(dt: number) {
    const k = this.keys, cam = this.cameras.main;
    const sp = 600 * dt / cam.zoom;
    if ((document.activeElement as HTMLElement)?.tagName === 'INPUT') return;
    let dx = 0, dy = 0;
    if (k['arrowleft'] || k['a']) dx -= sp;
    if (k['arrowright'] || k['d']) dx += sp;
    if (k['arrowup'] || k['w']) dy -= sp;
    if (k['arrowdown'] || k['s']) dy += sp;
    if (dx || dy) { cam.scrollX += dx; cam.scrollY += dy; this.clampCamera(); }
  }

  lineTiles(a: Pt, b: Pt): Pt[] {
    const out: Pt[] = [];
    if (Math.abs(b.x - a.x) >= Math.abs(b.y - a.y)) for (let x = Math.min(a.x, b.x); x <= Math.max(a.x, b.x); x++) out.push({ x, y: a.y });
    else for (let y = Math.min(a.y, b.y); y <= Math.max(a.y, b.y); y++) out.push({ x: a.x, y });
    return out.slice(0, 30);
  }

  helperAt(px: number, py: number): string | undefined {
    const wp = this.cameras.main.getWorldPoint(px, py);
    for (const [id, img] of this.helperImgs) {
      if (!img.visible) continue;
      if (Math.abs(img.x - wp.x) < 16 && wp.y < img.y + 6 && wp.y > img.y - 40) return id;
    }
    return undefined;
  }

  vehicleAt(world: Pt): Vehicle | null {
    let best: Vehicle | null = null, bd = 0.9;
    for (const v of this.w.vehicles) {
      const d = Math.hypot(v.pos.x - world.x, v.pos.y - world.y);
      if (d < bd) { bd = d; best = v; }
    }
    return best;
  }

  signalAt(tile: Pt): SignalController | null {
    const w = this.w;
    const jid = w.net.junctionAt(tile.x, tile.y);
    if (jid) { const s = w.signals.find(x => x.junctionId === jid); if (s) return s; }
    const cw = w.walk.crosswalkTile.get(w.net.idx(tile.x, tile.y));
    if (cw) { const c = w.crosswalkById(cw); if (c?.signalId) return w.signals.find(s => s.id === c.signalId) ?? null; }
    return null;
  }

  drawPreview() {
    const g = this.preview;
    g.clear();
    const t = this.hover;
    const tool = this.app.tool;
    if (!t || !this.w.net.inside(t.x, t.y)) return;
    const dia = (x: number, y: number) => [V(iso(x, y)), V(iso(x + 1, y)), V(iso(x + 1, y + 1)), V(iso(x, y + 1))];
    if (!tool || this.app.toolIsPanel()) {
      g.lineStyle(2, 0xffffff, 0.6); g.strokePoints(dia(t.x, t.y), true);
      return;
    }
    let tiles: Pt[] = [t];
    if (tool === 'fence' && this.down && this.dragging) tiles = this.lineTiles(this.down.tile, t);
    const v = validate(this.w, { tool, tiles, dir: this.app.toolDir, params: { kmh: this.app.speedLimitValue } });
    const ok = v.ok && (this.w.st.phase === 'prepAM' || this.w.st.phase === 'prepNoon');
    let show = v.tiles ?? tiles;
    if (ok && (tool === 'crosswalk' || tool === 'raisedCrosswalk')) {
      const seg = this.w.segOfTile(t.x, t.y);
      if (seg) show = this.w.net.crossLine(seg, seg.axis === 'x' ? t.x : t.y).tiles;
    }
    if (tool === 'speedLimit' && ok) { const seg = this.w.segOfTile(t.x, t.y)!; show = []; for (let a = seg.a; a < seg.b; a++) for (let b = seg.band[0]; b <= seg.band[1]; b++) show.push(seg.axis === 'x' ? { x: a, y: b } : { x: b, y: a }); }
    for (const q of show) { g.fillStyle(ok ? COL.ok : COL.bad, 0.45); g.fillPoints(dia(q.x, q.y), true); g.lineStyle(2, ok ? COL.ok : COL.bad, 1); g.strokePoints(dia(q.x, q.y), true); }
    if (tool === 'speedCamera' || tool === 'parkingCamera') {
      const r = tool === 'speedCamera' ? 8 : 6;
      const c = iso(t.x + 0.5, t.y + 0.5);
      g.lineStyle(2, ok ? COL.ok : COL.bad, 0.8); g.strokeEllipse(c.x, c.y, r * TW * 1.41, r * TH * 1.41);
    }
    this.app.ui.setHint(ok ? '' : v.msg ?? '');
  }
}
