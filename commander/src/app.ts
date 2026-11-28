// 게임 진행: 시뮬레이션·씬·UI·저장·소리를 잇는다
import { World } from './sim/World';
import { newState } from './sim/state';
import { startPhaseRush, afterRush, nextDay, startEndless } from './sim/DayController';
import type { Command } from './sim/commands';
import type { DayResult } from './sim/systems/ScoreSystem';
import type { Pt, ToolId } from './sim/types';
import { TOOL } from './sim/config';
import { writeSave, readSave, readSettings, writeSettings } from './save/save';
import { Sound } from './audio';
import type { GameScene } from './render/GameScene';
import { UI } from './ui/ui';

export class App {
  world: World;
  scene!: GameScene;
  ui: UI;
  sound = new Sound();
  paused = false;
  speed = 1;
  tool: ToolId | null = null;
  toolDir = 0;
  speedLimitValue = 30;
  selectedSignal: string | null = null;
  layers = { congestion: false, walk: false, risk: false };
  modalOpen = true;
  lastResult: DayResult | null = null;
  settings = readSettings({ sfx: true, bgm: true, xray: true, tutorial: true });

  constructor() {
    this.world = new World(newState(1));
    this.sound.sfx = this.settings.sfx;
    this.sound.bgm = this.settings.bgm;
    this.ui = new UI(this);
  }

  onSceneReady(scene: GameScene) {
    this.scene = scene;
    this.ui.showTitle();
  }

  saveSettings() { writeSettings(this.settings); this.sound.sfx = this.settings.sfx; this.sound.bgm = this.settings.bgm; if (this.settings.bgm) this.sound.startBgm(); else this.sound.stopBgm(); }

  setWorld(w: World) {
    this.world = w;
    this.tool = null;
    this.selectedSignal = null;
    this.paused = false;
    this.scene.prevV.clear(); this.scene.prevP.clear();
    this.scene.redrawStatic();
    this.scene.fitCamera();
    this.ui.refreshAll();
  }

  newGame(seed = Math.floor(Math.random() * 1e9)) {
    const w = new World(newState(seed));
    this.setWorld(w);
    writeSave('auto', w.st, '오늘 아침');
    this.ui.showBriefing();
  }
  continueGame(): boolean {
    const st = readSave('auto');
    if (!st) return false;
    st.phase = 'prepAM';
    this.setWorld(new World(st));
    this.ui.showBriefing();
    return true;
  }
  loadSlot(slot: 1 | 2 | 3): boolean {
    const st = readSave(slot);
    if (!st) return false;
    this.setWorld(new World(st));
    this.ui.closeModal();
    this.ui.toast(`${slot}번 칸을 불러왔습니다.`, 'info');
    return true;
  }
  saveSlot(slot: 1 | 2 | 3): boolean {
    const ph = this.world.st.phase;
    if (ph !== 'prepAM' && ph !== 'prepNoon') { this.ui.toast('정비 단계에서만 저장할 수 있습니다.', 'warn'); return false; }
    return writeSave(slot, this.world.st, `${this.world.st.day}일차 ${ph === 'prepAM' ? '아침' : '낮'}`);
  }
  retryToday() {
    const st = readSave('auto');
    if (!st) { this.newGame(); return; }
    st.phase = 'prepAM';
    this.setWorld(new World(st));
    this.ui.showBriefing();
  }

  // ───────────────────────── 진행
  startRush() {
    const w = this.world;
    if (w.st.phase !== 'prepAM' && w.st.phase !== 'prepNoon') return;
    this.tool = null;
    this.selectedSignal = null;
    this.ui.closePanel();
    startPhaseRush(w);
    this.paused = false;
    this.sound.chime();
    this.scene.redrawStatic();
    this.ui.refreshAll();
    this.ui.toast(w.rush!.kind === 'AM' ? '등교 러시 시작! 07:50' : '하교 러시 시작! 12:40', 'info');
  }

  afterStep() {
    const w = this.world;
    for (const e of w.events.splice(0)) {
      switch (e.type) {
        case 'nearMiss':
          this.sound.screech();
          this.ui.flash();
          this.ui.toast(`아찔! ${e.grade === 'severe' ? '심각' : e.grade === 'danger' ? '위험' : '경미'} — ${e.msg}`, e.grade === 'minor' ? 'warn' : 'bad', { x: e.x!, y: e.y! });
          break;
        case 'late':
          this.scene.floatText(e.x!, e.y!, '⏰', '#ffffff', 18);
          if (Math.random() < 0.35) this.sound.late();
          break;
        case 'illegal':
          this.ui.alertAt(e.x!, e.y!, '🚫');
          if (Math.random() < 0.5) this.sound.horn();
          break;
        case 'tow': this.ui.toast('견인차 출동! 5초 뒤 치워집니다.', 'info'); break;
        case 'gameover': break;
        default: break;
      }
    }
    if (w.over) { this.ui.showGameOver(); return; }
    if (w.rushDone) this.finishRush();
  }

  finishRush() {
    const w = this.world;
    const kind = w.rush?.kind;
    const res = afterRush(w);
    this.scene.prevV.clear(); this.scene.prevP.clear();
    if (w.over) { this.ui.showGameOver(); return; }
    this.sound.chime();
    if (res) {
      this.lastResult = res;
      if (w.over) { this.ui.showGameOver(); return; }
      this.sound.coin();
      this.ui.refreshAll();
      this.ui.showSummary(res);
    } else if (w.rush?.kind === 'VISIT') {
      this.ui.showNotice('학부모 방문 러시', '공개수업일입니다. 학부모 차 40대가 학교 주변에 차를 대려고 몰려옵니다! (2분)', () => this.ui.refreshAll());
    } else if (w.rush?.kind === 'PM') {
      this.ui.showNotice('하교 러시', '방문 러시가 끝나자마자 하교가 시작됩니다.', () => this.ui.refreshAll());
    } else {
      this.ui.toast(kind === 'AM' ? `등교 끝! 지각 ${w.stats.late}명, 아찔 ${w.lastRush?.nearMiss ?? 0}회. 낮 정비 시간입니다.` : '러시 끝', 'info');
      this.ui.refreshAll();
    }
    this.scene.redrawStatic();
  }

  goNextDay() {
    const w = this.world;
    nextDay(w);
    if (w.st.phase === 'ending') { this.ui.showEnding(); return; }
    writeSave('auto', w.st, `${w.st.day}일차 아침`);
    this.scene.redrawStatic();
    this.ui.refreshAll();
    this.ui.showBriefing();
  }
  goEndless() {
    startEndless(this.world);
    writeSave('auto', this.world.st, `${this.world.st.day}일차 아침`);
    this.scene.redrawStatic();
    this.ui.refreshAll();
    this.ui.showBriefing();
  }

  /** 테스트·디버그용: 러시를 빨리 감는다 */
  fastForward(sec: number) {
    const w = this.world;
    for (let t = 0; t < sec && w.rush && !w.rushDone && !w.over; t += 0.1) { w.step(0.1); this.afterStep(); }
  }

  // ───────────────────────── 명령
  command(c: Command) {
    const w = this.world;
    if (w.rush && !w.rushDone) {
      // 러시 중 명령은 다음 틱에 적용 (일시정지 중에도 예약)
      w.enqueue(c);
      if (c.type === 'advanceSignal') this.sound.click();
      return;
    }
    const r = w.exec(c);
    if (r.ok) {
      if (c.type === 'build' || c.type === 'demolish') { this.sound.build(); this.scene.redrawStatic(); }
      if (r.msg) this.ui.toast(r.msg, 'ok');
    } else {
      this.sound.error();
      if (r.msg) this.ui.toast(r.msg, 'warn');
    }
    this.ui.refreshAll();
  }

  toolIsPanel(): boolean { return !!this.tool && !!TOOL[this.tool].panel; }

  setTool(t: ToolId | null) {
    if (t && TOOL[t].panel) { this.ui.openTimePanel(); return; }
    if (t === 'tow') { this.ui.toast('러시 중 🚫 표시가 있는 불법 정차 차를 클릭하면 견인합니다.', 'info'); return; }
    this.tool = this.tool === t ? null : t;
    this.selectedSignal = null;
    this.ui.closePanel();
    if (this.tool === 'speedLimit') this.ui.openSpeedLimitPicker();
    this.ui.refreshPalette();
    this.scene.drawPreview();
  }

  buildAt(tiles: Pt[]) {
    if (!this.tool) return;
    this.command({ type: 'build', tool: this.tool, tiles, dir: this.toolDir, params: { kmh: this.speedLimitValue } });
  }

  clickTile(tile: Pt, world: Pt, sx: number, sy: number) {
    const w = this.world, sc = this.scene;
    if (!w.net.inside(tile.x, tile.y)) return;
    const rush = !!w.rush && !w.rushDone;
    if (rush) {
      const v = sc.vehicleAt(world);
      if (v && v.state === 'illegalParked') { this.command({ type: 'tow', vehicleId: v.id }); return; }
      const sig = sc.signalAt(tile);
      if (sig) { this.command({ type: 'advanceSignal', signalId: sig.id }); this.ui.toast(`${sig.name}: 다음 신호로`, 'info'); return; }
      if (v) { this.ui.showEntityInfo(v, null, sx, sy); return; }
      return;
    }
    if (this.tool && !this.toolIsPanel()) { this.buildAt([tile]); return; }
    const sig = sc.signalAt(tile);
    if (sig) { this.selectedSignal = sig.id; this.ui.openSignalPanel(sig); return; }
    const f = w.st.facilities.find(x => x.tiles.some(q => q.x === tile.x && q.y === tile.y));
    if (f) this.ui.openFacilityPanel(f, sx, sy);
  }

  inspect(tile: Pt, world: Pt, sx: number, sy: number) {
    const w = this.world;
    if (this.tool) { this.setTool(null); return; }
    if (w.rush && !w.rushDone) {
      const v = this.scene.vehicleAt(world);
      let best = null as null | (typeof w.peds)[number], bd = 0.6;
      for (const p of w.peds) { const d = Math.hypot(p.pos.x - world.x, p.pos.y - world.y); if (d < bd) { bd = d; best = p; } }
      if (best) this.ui.showEntityInfo(null, best, sx, sy);
      else if (v) this.ui.showEntityInfo(v, null, sx, sy);
      return;
    }
    const f = w.st.facilities.find(x => x.tiles.some(q => q.x === tile.x && q.y === tile.y));
    if (f) this.ui.openFacilityPanel(f, sx, sy);
  }

  key(e: KeyboardEvent) {
    if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
    const w = this.world;
    if (e.code === 'Space') { e.preventDefault(); if (w.rush) { this.paused = !this.paused; this.ui.refreshBottom(); } }
    else if (e.key === '1' || e.key === '2' || e.key === '3') { this.speed = Number(e.key); this.paused = false; this.ui.refreshBottom(); }
    else if (e.key === 'r' || e.key === 'R') { this.toolDir = (this.toolDir + 1) % 4; this.ui.toast(`방향 바꿈 (${this.toolDir % 2 === 0 ? '동·남쪽' : '서·북쪽'})`, 'info'); this.scene.drawPreview(); }
    else if (e.key === 'Escape') { this.setTool(null); this.ui.closePanel(); this.selectedSignal = null; }
    else if (e.key === 't' || e.key === 'T') { this.settings.xray = !this.settings.xray; this.saveSettings(); this.ui.toast(this.settings.xray ? '가려진 차·학생이 보이도록 건물을 투명하게 합니다.' : '건물 투명 끔', 'info'); }
  }
}
