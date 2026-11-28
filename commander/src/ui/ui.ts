// DOM UI: HUD, 건설 팔레트, 하단 바, 패널, 토스트, 화면(타이틀·브리핑·결산·게임 오버·엔딩)
import type { App } from '../app';
import ko from '../i18n/ko.json';
import { TOOLS, TOOL, CAMPAIGN, BAL } from '../sim/config';
import { won } from '../sim/commands';
import { dayLabel, WEEKDAYS } from '../sim/DayController';
import { GAUGE_NAME, type DayResult } from '../sim/systems/ScoreSystem';
import { saveMeta, readSave } from '../save/save';
import { iso } from '../render/iso';
import { COL, tileColor } from '../render/palette';
import type { Facility, Gauges, Pedestrian, SignalController, ToolId, Vehicle } from '../sim/types';

const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;
const h = (html: string) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild as HTMLElement; };
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
export const hhmm = (m: number) => { const mm = Math.floor(m); return `${String(Math.floor(mm / 60)).padStart(2, '0')}:${String(mm % 60).padStart(2, '0')}`; };
const manwon = (n: number) => `${Math.round(n / 10000).toLocaleString('ko-KR')}만`;
const GKEYS: (keyof Gauges)[] = ['safety', 'punctuality', 'satisfaction'];
const GICON: Record<keyof Gauges, string> = { safety: '🛡️', punctuality: '🎒', satisfaction: '🏘️' };
const CATS = ['signal', 'speed', 'drop', 'etc', 'people', 'time'] as const;

export class UI {
  app: App;
  root: HTMLElement;
  cat: (typeof CATS)[number] = 'signal';
  alerts: { x: number; y: number; icon: string; until: number }[] = [];
  private last = '';
  private tutorHidden = false;

  constructor(app: App) {
    this.app = app;
    this.root = document.getElementById('ui')!;
    this.root.innerHTML = `
      <header id="hud">
        <div class="hud-day"><span id="dayLabel"></span> <span id="weather"></span> <span id="eventChip" class="chip"></span></div>
        <div class="hud-clock"><span id="phaseLabel"></span> <b id="clock"></b></div>
        <div class="gauges">${GKEYS.map(k => `<div class="gauge" data-g="${k}" title="${GAUGE_NAME[k]}"><span class="gname">${GICON[k]}<span class="gt"> ${GAUGE_NAME[k]}</span></span><div class="bar"><i></i></div><b class="gval"></b></div>`).join('')}</div>
        <div class="hud-budget">💰 <b id="budget"></b></div>
        <button id="menuBtn" class="icon-btn" title="메뉴">☰</button>
      </header>
      <aside id="palette">
        <button id="paletteToggle" class="icon-btn">🧰</button>
        <nav id="tabs">${CATS.map(c => `<button data-cat="${c}">${ko.cats[c]}</button>`).join('')}</nav>
        <div id="tools"></div>
        <div id="toolInfo"></div>
      </aside>
      <footer id="bottom">
        <div class="speeds">
          <button data-speed="0" title="일시정지 (Space)">⏸</button><button data-speed="1">1×</button><button data-speed="2">2×</button><button data-speed="3">3×</button>
        </div>
        <div class="layers">레이어:
          <button data-layer="congestion">정체</button><button data-layer="walk">보행경로</button><button data-layer="risk">위험지점</button>
        </div>
        <div id="hint"></div>
        <button id="startBtn" class="primary">${ko.startRush}</button>
      </footer>
      <div id="toasts"></div>
      <div id="panel" hidden></div>
      <div id="tutor" hidden></div>
      <div id="arrows"></div>
      <div id="flash"></div>
      <div id="weatherFx"></div>
      <div id="modal" hidden><div class="card"></div></div>`;
    this.bind();
  }

  private bind() {
    const app = this.app;
    $('#tabs', this.root).addEventListener('click', e => {
      const b = (e.target as HTMLElement).closest('button');
      if (!b) return;
      this.cat = b.dataset.cat as typeof this.cat;
      this.refreshPalette();
    });
    $('#tools', this.root).addEventListener('click', e => {
      const b = (e.target as HTMLElement).closest('button');
      if (!b || b.classList.contains('locked')) { if (b) this.toast(`${TOOL[b.dataset.tool as ToolId].unlock}일차에 열립니다.`, 'warn'); return; }
      app.sound.click();
      app.setTool(b.dataset.tool as ToolId);
    });
    $('#paletteToggle', this.root).addEventListener('click', () => $('#palette', this.root).classList.toggle('open'));
    $('.speeds', this.root).addEventListener('click', e => {
      const b = (e.target as HTMLElement).closest('button');
      if (!b) return;
      const s = Number(b.dataset.speed);
      if (s === 0) app.paused = !app.paused; else { app.speed = s; app.paused = false; }
      this.refreshBottom();
    });
    $('.layers', this.root).addEventListener('click', e => {
      const b = (e.target as HTMLElement).closest('button');
      if (!b) return;
      const k = b.dataset.layer as keyof App['layers'];
      app.layers[k] = !app.layers[k];
      app.scene.overlayT = 0;
      this.refreshBottom();
    });
    $('#startBtn', this.root).addEventListener('click', () => app.startRush());
    $('#menuBtn', this.root).addEventListener('click', () => this.showMenu());
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#modal', this.root).hidden && this.modalClosable) this.closeModal(); });
  }
  private modalClosable = false;

  // ───────────────────────── 갱신
  refreshAll() { this.refreshPalette(); this.refreshBottom(); this.refreshHud(true); this.refreshTutor(); this.refreshWeather(); }

  refreshHud(force = false) {
    const w = this.app.world, st = w.st;
    const key = [st.day, st.phase, Math.floor(st.clock), ...GKEYS.map(k => Math.round(st.gauges[k])), st.budget, st.weather].join('|');
    if (!force && key === this.last) return;
    this.last = key;
    $('#dayLabel', this.root).textContent = st.endless ? `무한 ${dayLabel(w)}` : dayLabel(w);
    const wt = CAMPAIGN.weather[st.weather];
    $('#weather', this.root).textContent = `${wt.icon}${wt.name}`;
    const ev = st.event ? CAMPAIGN.events[st.event] : null;
    const chip = $('#eventChip', this.root);
    chip.textContent = ev ? `📌 ${ev.name}` : '';
    chip.hidden = !ev;
    $('#phaseLabel', this.root).textContent = (ko.phases as Record<string, string>)[st.phase] ?? '';
    $('#clock', this.root).textContent = hhmm(st.clock);
    for (const k of GKEYS) {
      const el = $(`.gauge[data-g="${k}"]`, this.root);
      const v = st.gauges[k];
      (el.querySelector('i') as HTMLElement).style.width = `${v}%`;
      el.querySelector('.gval')!.textContent = String(Math.round(v));
      el.classList.toggle('low', v < 20);
      el.classList.toggle('mid', v >= 20 && v < 45);
    }
    $('#budget', this.root).textContent = manwon(st.budget);
  }

  refreshPalette() {
    const w = this.app.world;
    const box = $('#tools', this.root);
    for (const b of this.root.querySelectorAll<HTMLElement>('#tabs button')) b.classList.toggle('on', b.dataset.cat === this.cat);
    box.innerHTML = TOOLS.filter(t => t.cat === this.cat).map(t => {
      const locked = !w.unlocked.has(t.id);
      const cost = t.cost ? won(t.cost) + (t.id === 'fence' ? '/칸' : t.id === 'tow' ? '/회' : '') : t.upkeep ? `${won(t.upkeep)}/일` : '무료';
      const on = this.app.tool === t.id;
      return `<button class="tool ${locked ? 'locked' : ''} ${on ? 'on' : ''}" data-tool="${t.id}" title="${esc(t.desc)}">
        <span class="ti">${locked ? '🔒' : t.icon}</span><span class="tn">${t.name}</span><span class="tc">${locked ? `${t.unlock}일차` : cost}</span></button>`;
    }).join('');
    const info = $('#toolInfo', this.root);
    const t = this.app.tool ? TOOL[this.app.tool] : null;
    info.innerHTML = t ? `<b>${t.icon} ${t.name}</b><p>${t.desc}</p><small>${t.id === 'oneWay' ? 'R: 방향 바꾸기 · ' : ''}오른쪽 클릭/Esc: 취소</small>` : `<p class="muted">도구를 고르고 맵을 클릭하세요. 설치한 시설을 클릭하면 정보·철거.</p>`;
  }

  refreshBottom() {
    const app = this.app, w = app.world;
    const rush = !!w.rush && !w.rushDone;
    for (const b of this.root.querySelectorAll<HTMLElement>('.speeds button')) {
      const s = Number(b.dataset.speed);
      b.classList.toggle('on', s === 0 ? app.paused : !app.paused && app.speed === s);
      (b as HTMLButtonElement).disabled = !rush;
    }
    for (const b of this.root.querySelectorAll<HTMLElement>('.layers button')) b.classList.toggle('on', app.layers[b.dataset.layer as keyof App['layers']]);
    const start = $('#startBtn', this.root) as HTMLButtonElement;
    const prep = w.st.phase === 'prepAM' || w.st.phase === 'prepNoon';
    start.disabled = !prep;
    start.textContent = prep ? (w.st.phase === 'prepAM' ? '등교 러시 시작 ▶' : '하교 러시 시작 ▶') : rush ? `${(ko.phases as Record<string, string>)[w.st.phase]} 진행 중` : '—';
    this.root.classList.toggle('rushing', rush);
    $('#palette', this.root).classList.toggle('disabled', !prep);
  }

  refreshTutor() {
    const w = this.app.world, el = $('#tutor', this.root);
    const tips = (ko.tutorial as Record<string, string[]>)[String(w.st.day)];
    const prep = w.st.phase === 'prepAM' || w.st.phase === 'prepNoon';
    if (!tips || !this.app.settings.tutorial || this.tutorHidden || !prep || w.st.endless) { el.hidden = true; return; }
    el.hidden = false;
    el.innerHTML = `<button class="x" title="닫기">×</button><b>💡 ${w.st.day}일차 도움말</b><ol>${tips.map(t => `<li>${t}</li>`).join('')}</ol>`;
    el.querySelector('.x')!.addEventListener('click', () => { this.tutorHidden = true; el.hidden = true; });
  }

  refreshWeather() {
    const fx = $('#weatherFx', this.root);
    fx.className = this.app.world.st.weather;
  }

  setHint(msg: string) { const el = $('#hint', this.root); if (el.textContent !== msg) el.textContent = msg; }

  /** 매 프레임 */
  frame() {
    this.refreshHud();
    this.drawArrows();
  }

  // ───────────────────────── 알림
  toast(msg: string, kind: 'ok' | 'warn' | 'bad' | 'info' = 'info', at?: { x: number; y: number }) {
    const box = $('#toasts', this.root);
    const el = h(`<div class="toast ${kind}">${esc(msg)}</div>`);
    box.prepend(el);
    while (box.children.length > 5) box.lastElementChild!.remove();
    setTimeout(() => el.classList.add('out'), 2600);
    setTimeout(() => el.remove(), 3100);
    if (at) this.alertAt(at.x, at.y, kind === 'bad' ? '❗' : '⚠️');
  }
  flash() { const f = $('#flash', this.root); f.classList.remove('on'); void f.offsetWidth; f.classList.add('on'); }
  alertAt(x: number, y: number, icon: string) { this.alerts.push({ x, y, icon, until: performance.now() + 3500 }); }

  private drawArrows() {
    const box = $('#arrows', this.root);
    const now = performance.now();
    this.alerts = this.alerts.filter(a => a.until > now);
    const cam = this.app.scene?.cameras.main;
    if (!cam || !this.alerts.length) { if (box.childElementCount) box.innerHTML = ''; return; }
    const W = window.innerWidth, H = window.innerHeight, m = 36;
    let html = '';
    for (const a of this.alerts.slice(-6)) {
      const p = iso(a.x, a.y);
      const sx = (p.x - cam.worldView.x) * cam.zoom, sy = (p.y - cam.worldView.y) * cam.zoom;
      if (sx > m && sx < W - m && sy > 70 && sy < H - 70) continue;
      const cx = W / 2, cy = H / 2, dx = sx - cx, dy = sy - cy;
      const k = Math.min((W / 2 - m) / Math.abs(dx || 1), (H / 2 - 70) / Math.abs(dy || 1));
      const ang = Math.atan2(dy, dx) * 180 / Math.PI;
      html += `<div class="arrow" style="left:${cx + dx * k}px;top:${cy + dy * k}px"><i style="transform:rotate(${ang}deg)">➤</i><span>${a.icon}</span></div>`;
    }
    box.innerHTML = html;
  }

  // ───────────────────────── 패널
  closePanel() { const p = $('#panel', this.root); p.hidden = true; p.innerHTML = ''; }
  private openPanel(html: string, pos?: { x: number; y: number }) {
    const p = $('#panel', this.root);
    p.innerHTML = `<button class="x" title="닫기">×</button>${html}`;
    p.hidden = false;
    p.style.left = p.style.top = '';
    p.classList.toggle('floating', !!pos);
    if (pos) {
      p.style.left = `${Math.min(window.innerWidth - 300, pos.x + 12)}px`;
      p.style.top = `${Math.min(window.innerHeight - 220, Math.max(60, pos.y - 20))}px`;
    }
    p.querySelector('.x')!.addEventListener('click', () => { this.closePanel(); this.app.selectedSignal = null; });
    return p;
  }

  openSignalPanel(sig: SignalController) {
    const w = this.app.world;
    const prep = w.st.phase === 'prepAM' || w.st.phase === 'prepNoon';
    const cycle = sig.phases.reduce((s, p) => s + p.green + BAL.yellowSec, 0) + (sig.phases.some(p => p.walk) ? BAL.allRedBeforeWalk : 0);
    const p = this.openPanel(`<h3>🚦 ${esc(sig.name)}</h3>
      <p class="muted">페이즈마다 녹색 시간을 정합니다 (10–60초). 황색 ${BAL.yellowSec}초는 자동으로 들어갑니다.</p>
      ${sig.phases.map((ph, i) => `<label class="slider"><span>${ph.walk ? '🚶' : '🚗'} ${esc(ph.name)}</span>
        <input type="range" min="${BAL.greenRange[0]}" max="${BAL.greenRange[1]}" step="5" value="${ph.green}" data-i="${i}" ${prep ? '' : 'disabled'}><b>${ph.green}초</b></label>`).join('')}
      <p>한 바퀴 <b id="cycle">${cycle}</b>초 · 러시 중에는 신호등을 클릭해 바로 다음 페이즈로 넘길 수 있습니다.</p>`);
    p.querySelectorAll<HTMLInputElement>('input[type=range]').forEach(inp => inp.addEventListener('input', () => {
      this.app.world.exec({ type: 'setSignalTiming', signalId: sig.id, phase: Number(inp.dataset.i), green: Number(inp.value) });
      inp.nextElementSibling!.textContent = `${inp.value}초`;
      const c = sig.phases.reduce((s, q) => s + q.green + BAL.yellowSec, 0) + (sig.phases.some(q => q.walk) ? BAL.allRedBeforeWalk : 0);
      p.querySelector('#cycle')!.textContent = String(c);
    }));
  }

  openFacilityPanel(f: Facility, sx: number, sy: number) {
    const t = TOOL[f.tool];
    const w = this.app.world;
    const prep = w.st.phase === 'prepAM' || w.st.phase === 'prepNoon';
    const deps = w.st.facilities.filter(x => x.params?.cw === f.id);
    const refund = Math.round((f.cost + deps.reduce((s, d) => s + d.cost, 0)) * BAL.refundRate);
    let extra = '';
    if (f.tool === 'speedLimit') extra = `<p>제한속도 <b>${f.params!.kmh} km/h</b></p>`;
    if (f.tool === 'oneWay') extra = `<p>방향: <b>${f.params!.dir === 'E' ? '동쪽 →' : '← 서쪽'}</b></p>`;
    const p = this.openPanel(`<h3>${t.icon} ${t.name}</h3><p>${t.desc}</p>${extra}
      <p class="muted">${f.builtDay}일차 설치 · 설치비 ${won(f.cost)}${t.upkeep ? ` · 유지비 ${won(t.upkeep)}/일` : ''}</p>
      ${deps.length ? `<p class="muted">함께 철거됨: ${deps.map(d => TOOL[d.tool].name).join(', ')}</p>` : ''}
      <button class="danger" id="demolish" ${prep ? '' : 'disabled'}>철거 (${won(refund)} 돌려받기)</button>`, { x: sx, y: sy });
    p.querySelector('#demolish')!.addEventListener('click', () => { this.app.command({ type: 'demolish', facilityId: f.id }); this.closePanel(); });
  }

  openSpeedLimitPicker() {
    const p = this.openPanel(`<h3>🔢 속도 제한 변경</h3><p class="muted">값을 고른 뒤 도로 구간을 클릭하세요. 기본보다 낮추면 하루 민원 -1.</p>
      <div class="seg">${[20, 30, 40, 50].map(v => `<button data-v="${v}" class="${this.app.speedLimitValue === v ? 'on' : ''}">${v}</button>`).join('')}</div>`);
    p.querySelector('.seg')!.addEventListener('click', e => {
      const b = (e.target as HTMLElement).closest('button');
      if (!b) return;
      this.app.speedLimitValue = Number(b.dataset.v);
      p.querySelectorAll('.seg button').forEach(x => x.classList.toggle('on', x === b));
    });
  }

  openTimePanel() {
    const w = this.app.world, st = w.st;
    const prep = st.phase === 'prepAM' || st.phase === 'prepNoon';
    const can = (id: ToolId) => w.unlocked.has(id) && prep;
    const sel = (key: 'g13' | 'g46' | 'pm12' | 'pm34' | 'pm56', lo: number, hi: number, enabled: boolean) =>
      `<select data-k="${key}" ${enabled ? '' : 'disabled'}>${Array.from({ length: (hi - lo) / 5 + 1 }, (_, i) => lo + i * 5).map(m => `<option value="${m}" ${st.schedule[key] === m ? 'selected' : ''}>${hhmm(m)}</option>`).join('')}</select>`;
    const pmBase = BAL.pmDismissal;
    const sports = st.event === 'sportsDay';
    const p = this.openPanel(`<h3>⏱️ 시간 조정</h3>
      <section><b>🚌 통학버스 증편</b> ${w.unlocked.has('bus') ? '' : '<span class="lock">7일차</span>'}
        <div class="row"><button data-bus="-1" ${can('bus') ? '' : 'disabled'}>−</button><b>기본 2대 + ${st.extraBuses}대</b><button data-bus="1" ${can('bus') ? '' : 'disabled'}>+</button></div>
        <small class="muted">1대당 학부모 차 -8%, 유지비 ${won(TOOL.bus.upkeep)}/일</small></section>
      <section><b>🏫 등교 시차제</b> ${w.unlocked.has('stagger') ? '' : '<span class="lock">5일차</span>'}
        <div class="row">1–3학년 ${sel('g13', 480, 510, can('stagger'))} 4–6학년 ${sel('g46', 480, 510, can('stagger'))}</div>
        <small class="muted">등교 마감 = 시작 + 20분. 두 그룹 간격이 20분을 넘으면 민원 -${BAL.gauges.satisfaction.stagger}.</small></section>
      <section><b>🔔 하교 시간 조정</b> ${w.unlocked.has('dismissal') ? '' : '<span class="lock">5일차</span>'} ${sports ? '<span class="lock">운동회: 조정 불가</span>' : ''}
        <div class="row">1·2학년 ${sel('pm12', pmBase.g12 - 10, pmBase.g12 + 10, can('dismissal') && !sports)}
        3·4학년 ${sel('pm34', pmBase.g34 - 10, pmBase.g34 + 10, can('dismissal') && !sports)}
        5·6학년 ${sel('pm56', pmBase.g56 - 10, pmBase.g56 + 10, can('dismissal') && !sports)}</div></section>`);
    p.querySelectorAll<HTMLButtonElement>('[data-bus]').forEach(b => b.addEventListener('click', () => {
      this.app.command({ type: 'setBuses', extra: st.extraBuses + Number(b.dataset.bus) });
      this.openTimePanel();
    }));
    p.querySelectorAll<HTMLSelectElement>('select').forEach(s => s.addEventListener('change', () => {
      this.app.command({ type: 'setSchedule', key: s.dataset.k as 'g13', startMin: Number(s.value) });
    }));
  }

  showEntityInfo(v: Vehicle | null, ped: Pedestrian | null, sx: number, sy: number) {
    if (v) {
      const kind = { through: '통과 차량', parent: '학부모 차량', bus: '통학버스', shuttle: '학원 셔틀' }[v.kind];
      const state = { driving: '주행 중', parked: '드롭존 정차', illegalParked: '불법 정차 (클릭하면 견인)', dwelling: '정류장 정차', leaving: '출발', towing: '견인 중' }[v.state];
      this.openPanel(`<h3>🚗 ${kind}</h3><p>${state}</p><p>속도 <b>${Math.round(v.v * 3.6)} km/h</b> · 누적 지연 <b>${Math.round(v.delay)}초</b>${v.speeder ? ' · ⚡과속 성향' : ''}</p>`, { x: sx, y: sy });
    } else if (ped) {
      const dest = ped.dest === 'front' ? '정문' : ped.dest === 'back' ? '후문' : ped.dest === 'acad' ? '학원' : ped.dest === 'bus' ? '버스정류장' : '집';
      const state = { walking: '걷는 중', waiting: '건널 차례를 기다림', crossing: '횡단보도 건너는 중', jaywalking: '⚠ 무단횡단 중', arrived: '도착', boarding: '버스 기다림' }[ped.state];
      this.openPanel(`<h3>🎒 ${ped.grade}학년 학생</h3><p>${state} → ${dest}</p>${ped.deadline < 2000 ? `<p>마감 <b>${hhmm(ped.deadline)}</b></p>` : ''}`, { x: sx, y: sy });
    }
  }

  // ───────────────────────── 모달 화면
  private modal(html: string, cls = '', closable = false) {
    const m = $('#modal', this.root);
    const card = m.querySelector('.card') as HTMLElement;
    card.className = `card ${cls}`;
    card.innerHTML = (closable ? '<button class="x" title="닫기">×</button>' : '') + html;
    m.hidden = false;
    this.modalClosable = closable;
    this.app.modalOpen = true;
    card.querySelector('.x')?.addEventListener('click', () => this.closeModal());
    card.scrollTop = 0;
    return card;
  }
  closeModal() {
    $('#modal', this.root).hidden = true;
    this.app.modalOpen = false;
    this.root.classList.remove('title-mode');
    this.refreshAll();
  }

  showTitle() {
    this.root.classList.add('title-mode');
    const auto = saveMeta('auto');
    const st = readSave('auto');
    const card = this.modal(`<div class="title-art"></div>
      <h1>${ko.title}</h1><p class="tagline">${ko.tagline}</p>
      <div class="menu">
        <button class="primary" id="tNew">${ko.newGame}</button>
        <button id="tCont" ${auto ? '' : 'disabled'}>${ko.continue}${auto ? ` <small>(${auto.day}일차)</small>` : ''}</button>
        <button id="tEndless" ${st?.endlessUnlocked ? '' : 'disabled'}>${ko.endless} ${st?.endlessUnlocked ? '' : '🔒'}</button>
        <button id="tLoad">${ko.load}</button>
        <div class="row"><button id="tSet">${ko.settings}</button><button id="tHelp">${ko.help}</button></div>
      </div>
      <p class="credit">일러스트: Higgsfield로 생성 · 햇살초등학교와 동네는 가상입니다.</p>`, 'title');
    card.querySelector('#tNew')!.addEventListener('click', () => { this.app.sound.unlock(); this.app.newGame(); });
    card.querySelector('#tCont')!.addEventListener('click', () => { this.app.sound.unlock(); this.app.continueGame(); });
    card.querySelector('#tEndless')!.addEventListener('click', () => {
      this.app.sound.unlock();
      if (!this.app.continueGame()) return;
      this.app.goEndless();
    });
    card.querySelector('#tLoad')!.addEventListener('click', () => this.showSaveLoad(true));
    card.querySelector('#tSet')!.addEventListener('click', () => this.showSettings(true));
    card.querySelector('#tHelp')!.addEventListener('click', () => this.showHelp(true));
  }

  showBriefing() {
    const w = this.app.world, st = w.st;
    const wt = CAMPAIGN.weather[st.weather];
    const ev = st.event ? CAMPAIGN.events[st.event] : null;
    const fresh = TOOLS.filter(t => t.unlock === st.day && !st.endless);
    const tips = (ko.tutorial as Record<string, string[]>)[String(st.day)];
    const week = Math.floor((st.day - 1) / 5) + 1;
    const card = this.modal(`<h2>☀️ ${st.endless ? '무한 모드 ' : ''}${dayLabel(w)} 아침 브리핑</h2>
      <p class="muted">${st.endless ? '' : `${week}주차 · `}차량·학생 ×${w.weekMult().toFixed(2)} · 예산 ${manwon(st.budget)}원</p>
      <div class="cards">
        <div class="info-card"><div class="big">${wt.icon}</div><b>${wt.name}</b><small>${wt.desc}</small></div>
        ${ev ? `<div class="info-card event"><div class="big">📌</div><b>${ev.name}</b><small>${ev.desc}</small></div>` : ''}
        ${fresh.map(t => `<div class="info-card new"><div class="big">${t.icon}</div><b>새 도구: ${t.name}</b><small>${t.desc}</small></div>`).join('')}
      </div>
      ${tips && this.app.settings.tutorial && !st.endless ? `<div class="tips"><b>💡 오늘의 도움말</b><ol>${tips.map(t => `<li>${t}</li>`).join('')}</ol></div>` : ''}
      <div class="gauge-row">${GKEYS.map(k => `<span>${GICON[k]} ${GAUGE_NAME[k]} <b>${Math.round(st.gauges[k])}</b></span>`).join('')}</div>
      <div class="actions"><button class="primary" id="bGo">${ko.startPrep}</button></div>`, 'briefing');
    this.tutorHidden = false;
    card.querySelector('#bGo')!.addEventListener('click', () => { this.closeModal(); this.app.sound.click(); });
  }

  showNotice(title: string, text: string, cb?: () => void) {
    const card = this.modal(`<h2>${esc(title)}</h2><p>${esc(text)}</p><div class="actions"><button class="primary" id="nOk">시작 ▶</button></div>`, 'notice');
    card.querySelector('#nOk')!.addEventListener('click', () => { this.closeModal(); cb?.(); });
  }

  showSummary(res: DayResult) {
    const w = this.app.world, st = w.st, S = w.stats;
    const stars = '★'.repeat(res.stars) + '☆'.repeat(3 - res.stars);
    const nextPlan = w.dayPlan(st.day + 1);
    const nextW = CAMPAIGN.weather[nextPlan.weather];
    const nextE = nextPlan.event ? CAMPAIGN.events[nextPlan.event] : null;
    const nextTools = TOOLS.filter(t => t.unlock === st.day + 1 && !st.endless);
    const last = st.day === 20 && !st.endless;
    const incomeTotal = res.income.reduce((s, i) => s + i.amount, 0);
    const upkeepTotal = res.upkeep.reduce((s, i) => s + i.amount, 0);
    const why = res.stars < 3 ? this.starHint(res) : '완벽한 하루였습니다!';
    const card = this.modal(`<h2>${dayLabel(w)} 결산</h2>
      <div class="stars s${res.stars}">${stars}</div><p class="why">${why}</p>
      <div class="sum-grid">
        <section><h4>게이지 변화</h4>${this.gaugeChart()}</section>
        <section><h4>아찔 발생 위치</h4><canvas id="heat" width="320" height="190"></canvas>
          <small class="muted">경미 ${S.nearMiss.minor} · 위험 ${S.nearMiss.danger} · 심각 ${S.nearMiss.severe}</small></section>
        <section><h4>오늘 기록</h4><ul class="stats">
          <li>지각 <b>${S.late}</b>명 / ${S.students}명 · 학원 지각 <b>${S.academyLate}</b>명</li>
          <li>차량 평균 지연 <b>${Math.round(res.avgDelay)}</b>초</li>
          <li>무단횡단 <b>${S.jaywalks}</b> · 불법 정차 <b>${S.illegal}</b> · 견인 <b>${S.tows}</b></li>
          <li>돌아간 학부모 차 <b>${S.turnedAway}</b> · 보호구역 과속 <b>${S.speeding}</b></li>
          <li>하루 점수 <b>${res.score}</b>${st.event === 'inspection' ? ' (구청 점검 ×2)' : ''} · 누적 <b>${st.totalScore}</b></li></ul></section>
        <section><h4>수입과 지출</h4><ul class="stats">
          ${res.income.map(i => `<li>${i.label} <b class="plus">+${manwon(i.amount)}</b></li>`).join('')}
          ${res.upkeep.map(i => `<li>${i.label} 유지비 <b class="minus">−${manwon(i.amount)}</b></li>`).join('')}
          ${res.disabled.map(d => `<li class="warn">예산 부족으로 꺼짐: ${d}</li>`).join('')}
          <li>합계 <b>${incomeTotal - upkeepTotal >= 0 ? '+' : ''}${manwon(incomeTotal - upkeepTotal)}</b> → 예산 <b>${manwon(st.budget)}</b></li></ul></section>
      </div>
      ${last ? '' : `<div class="tomorrow"><b>내일 예고 (${WEEKDAYS[(st.day) % 5]}요일)</b> ${nextW.icon} ${nextW.name}${nextE ? ` · 📌 ${nextE.name}: ${nextE.desc}` : ''}${nextTools.length ? ` · 🔓 ${nextTools.map(t => t.name).join(', ')}` : ''}</div>`}
      <div class="actions"><button class="primary" id="sNext">${last ? '학기 말 평가 ▶' : ko.nextDay}</button></div>`, 'summary');
    this.drawHeat(card.querySelector('#heat') as HTMLCanvasElement);
    card.querySelector('#sNext')!.addEventListener('click', () => { this.closeModal(); this.app.goNextDay(); });
  }

  private starHint(res: DayResult): string {
    const S = this.app.world.stats;
    if (res.stars === 0) return '게이지를 지키지 못했습니다.';
    if (res.stars === 1) {
      const why = [];
      if (S.nearMiss.severe) why.push(`심각한 아찔 ${S.nearMiss.severe}회`);
      if (res.lateRate >= BAL.stars.lateRate2) why.push(`지각률 ${(res.lateRate * 100).toFixed(1)}% (5% 미만이어야 함)`);
      return `별 2개까지: ${why.join(', ')}`;
    }
    const why = [];
    if (res.nearTotal > BAL.stars.nearMiss3) why.push(`아찔 ${res.nearTotal}회 (2회 이하)`);
    if (res.avgDelay >= BAL.stars.delay3) why.push(`평균 지연 ${Math.round(res.avgDelay)}초 (45초 미만)`);
    return `별 3개까지: ${why.join(', ')}`;
  }

  private gaugeChart(): string {
    const log = this.app.world.stats.gaugeLog;
    const W = 300, H = 150, pad = 24;
    const x = (i: number) => pad + (i * (W - pad * 2)) / Math.max(1, log.length - 1);
    const y = (v: number) => H - pad - (v / 100) * (H - pad * 2);
    const colors: Record<keyof Gauges, string> = { safety: '#e5484d', punctuality: '#3e8ef7', satisfaction: '#30a46c' };
    let svg = `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="게이지 변화">`;
    for (const v of [0, 50, 100]) svg += `<line x1="${pad}" x2="${W - pad}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="4" y="${y(v) + 4}">${v}</text>`;
    log.forEach((l, i) => { svg += `<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${l.t}</text>`; });
    for (const k of GKEYS) {
      svg += `<polyline fill="none" stroke="${colors[k]}" stroke-width="2.5" points="${log.map((l, i) => `${x(i)},${y(l.g[k])}`).join(' ')}"/>`;
      const lastV = log[log.length - 1].g[k];
      svg += `<circle cx="${x(log.length - 1)}" cy="${y(lastV)}" r="3.5" fill="${colors[k]}"><title>${GAUGE_NAME[k]} ${Math.round(lastV)}</title></circle>`;
    }
    svg += '</svg>';
    return svg + `<div class="legend">${GKEYS.map(k => `<span><i style="background:${colors[k]}"></i>${GAUGE_NAME[k]} ${Math.round(log[0].g[k])}→<b>${Math.round(log[log.length - 1].g[k])}</b></span>`).join('')}</div>`;
  }

  private drawHeat(cv: HTMLCanvasElement) {
    const ctx = cv.getContext('2d')!;
    const w = this.app.world, net = w.net;
    const sc = cv.width / ((net.w + net.h) * 32);
    const ox = net.h * 32 * sc, oy = 6;
    const P = (x: number, y: number) => { const p = iso(x, y); return [ox + p.x * sc, oy + p.y * sc] as const; };
    for (let y = 0; y < net.h; y++) for (let x = 0; x < net.w; x++) {
      const seg = w.segOfTile(x, y);
      const c = tileColor(net.kind(x, y), x, y, seg?.zone);
      ctx.fillStyle = '#' + c.toString(16).padStart(6, '0');
      ctx.beginPath();
      ctx.moveTo(...P(x, y)); ctx.lineTo(...P(x + 1, y)); ctx.lineTo(...P(x + 1, y + 1)); ctx.lineTo(...P(x, y + 1)); ctx.closePath(); ctx.fill();
    }
    for (const p of w.stats.nearMissPts) {
      const [px, py] = P(p.x, p.y);
      const r = p.grade === 'severe' ? 9 : p.grade === 'danger' ? 7 : 5;
      const g = ctx.createRadialGradient(px, py, 0, px, py, r * 2);
      g.addColorStop(0, 'rgba(255,40,40,0.9)'); g.addColorStop(1, 'rgba(255,40,40,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(px, py, r * 2, 0, Math.PI * 2); ctx.fill();
    }
    void COL;
  }

  showGameOver() {
    const w = this.app.world;
    const o = w.over!;
    const card = this.modal(`<h2>게임 오버</h2><div class="big-emoji">${o.gauge === 'safety' ? '🚑' : o.gauge === 'punctuality' ? '⏰' : '📢'}</div>
      <p class="over-msg">${esc(o.msg)}</p><p class="muted">${GAUGE_NAME[o.gauge]} 게이지가 0이 되었습니다 · ${dayLabel(w)} ${hhmm(w.st.clock)}</p>
      <div class="actions"><button class="primary" id="gRetry">${ko.retryToday}</button><button id="gRestart">${ko.restart}</button></div>`, 'gameover');
    this.app.sound.error();
    card.querySelector('#gRetry')!.addEventListener('click', () => { this.closeModal(); this.app.retryToday(); });
    card.querySelector('#gRestart')!.addEventListener('click', () => { this.closeModal(); this.app.newGame(); });
  }

  showEnding() {
    const st = this.app.world.st;
    const stars = st.dayScores.reduce((s, d) => s + d.stars, 0);
    const grade = stars >= 54 ? 'S' : stars >= 45 ? 'A' : stars >= 35 ? 'B' : 'C';
    const words: Record<string, string> = { S: '전설의 등굣길 지휘관! 동네 신문 1면에 실렸습니다.', A: '학부모들이 감사 편지를 보냈습니다.', B: '무사히 한 학기를 마쳤습니다.', C: '힘든 학기였지만 아이들은 모두 무사합니다.' };
    const card = this.modal(`<h2>🎓 학기 말 평가</h2><div class="grade g${grade}">${grade}</div><p>${words[grade]}</p>
      <p>총 별점 <b>${stars}</b> / 60 · 캠페인 총점 <b>${st.totalScore}</b></p>
      <div class="day-stars">${st.dayScores.map(d => `<span title="${d.day}일차 점수 ${d.score}">${d.day}<i>${'★'.repeat(d.stars) || '·'}</i></span>`).join('')}</div>
      <p class="muted">무한 모드가 열렸습니다. 날마다 차와 학생이 늘어나고 이벤트가 무작위로 나옵니다.</p>
      <div class="actions"><button class="primary" id="eEndless">무한 모드 계속 ▶</button><button id="eTitle">타이틀로</button></div>`, 'ending');
    this.app.sound.chime();
    card.querySelector('#eEndless')!.addEventListener('click', () => { this.closeModal(); this.app.goEndless(); });
    card.querySelector('#eTitle')!.addEventListener('click', () => this.showTitle());
  }

  showMenu() {
    const card = this.modal(`<h2>메뉴</h2><div class="menu">
      <button id="mResume" class="primary">계속하기</button>
      <button id="mSave">저장 / 불러오기</button>
      <button id="mSet">설정</button>
      <button id="mHelp">도움말</button>
      <button id="mRetry">오늘 아침 다시</button>
      <button id="mTitle">타이틀로</button></div>`, 'menu', true);
    card.querySelector('#mResume')!.addEventListener('click', () => this.closeModal());
    card.querySelector('#mSave')!.addEventListener('click', () => this.showSaveLoad(false));
    card.querySelector('#mSet')!.addEventListener('click', () => this.showSettings(false));
    card.querySelector('#mHelp')!.addEventListener('click', () => this.showHelp(false));
    card.querySelector('#mRetry')!.addEventListener('click', () => { this.closeModal(); this.app.retryToday(); });
    card.querySelector('#mTitle')!.addEventListener('click', () => this.showTitle());
  }

  showSaveLoad(fromTitle: boolean) {
    const slots = [1, 2, 3] as const;
    const card = this.modal(`<h2>저장 / 불러오기</h2><p class="muted">정비 단계에서만 저장됩니다. 하루가 시작될 때마다 자동 저장됩니다.</p>
      <div class="slots">${slots.map(s => { const m = saveMeta(s); return `<div class="slot"><b>${s}번 칸</b><span>${m ? `${m.label} · ${new Date(m.savedAt).toLocaleString('ko-KR')}` : '비어 있음'}</span>
        <button data-save="${s}" ${fromTitle ? 'disabled' : ''}>저장</button><button data-load="${s}" ${m ? '' : 'disabled'}>불러오기</button></div>`; }).join('')}</div>
      <div class="actions"><button id="slBack">뒤로</button></div>`, 'saves', true);
    card.querySelectorAll<HTMLButtonElement>('[data-save]').forEach(b => b.addEventListener('click', () => { if (this.app.saveSlot(Number(b.dataset.save) as 1)) { this.toast('저장했습니다.', 'ok'); this.showSaveLoad(fromTitle); } }));
    card.querySelectorAll<HTMLButtonElement>('[data-load]').forEach(b => b.addEventListener('click', () => this.app.loadSlot(Number(b.dataset.load) as 1)));
    card.querySelector('#slBack')!.addEventListener('click', () => fromTitle ? this.showTitle() : this.showMenu());
  }

  showSettings(fromTitle: boolean) {
    const s = this.app.settings;
    const row = (k: keyof typeof s, label: string) => `<label class="toggle"><input type="checkbox" data-k="${k}" ${s[k] ? 'checked' : ''}><span>${label}</span></label>`;
    const card = this.modal(`<h2>설정</h2>
      ${row('sfx', '효과음')}${row('bgm', '배경 음악')}${row('xray', '건물 뒤에 가려진 차·학생 보이기 (T)')}${row('tutorial', '1–3일차 도움말')}
      <div class="actions"><button id="setBack">뒤로</button></div>`, 'settings', true);
    card.querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach(i => i.addEventListener('change', () => {
      (s as Record<string, boolean>)[i.dataset.k!] = i.checked;
      this.app.saveSettings();
    }));
    card.querySelector('#setBack')!.addEventListener('click', () => fromTitle ? this.showTitle() : this.showMenu());
  }

  showHelp(fromTitle: boolean) {
    const card = this.modal(`<h2>도움말</h2>
      <p>하루는 <b>아침 정비 → 등교 러시 → 낮 정비 → 하교 러시 → 결산</b>입니다. 정비 단계에서 시설을 놓고, 러시 동안 신호·견인·도우미로 대응하세요.
      <b>안전 🛡️ · 등교 🎒 · 주민 만족 🏘️</b> 중 하나라도 0이 되면 게임 오버입니다.</p>
      <table class="keys"><tr><th>입력</th><th>정비 단계</th><th>러시 단계</th></tr>
        <tr><td>왼쪽 클릭</td><td>도구 선택 → 설치 (초록=가능, 빨강=불가)</td><td>신호등 = 다음 신호 · 🚫 차 = 견인</td></tr>
        <tr><td>드래그</td><td>울타리 여러 칸 · 빈 곳은 화면 이동</td><td>🦺 도우미를 다른 횡단보도로</td></tr>
        <tr><td>오른쪽 클릭</td><td>시설 정보 / 철거</td><td>차·학생 정보</td></tr>
        <tr><td>휠 · 가운데 드래그</td><td colspan="2">확대·축소 · 화면 이동 (WASD/방향키도 가능)</td></tr>
        <tr><td>Space · 1/2/3</td><td>—</td><td>일시정지 · 배속</td></tr>
        <tr><td>R · Esc · T</td><td colspan="2">설치 방향 · 도구 취소 · 건물 투명</td></tr></table>
      <p class="muted">아찔: 차가 학생 앞에서 급정거하는 순간입니다 (충돌은 없습니다). 10–20 km/h 경미 −3, 20–30 위험 −8, 30 넘으면 심각 −15.</p>
      <div class="actions"><button id="hBack">뒤로</button></div>`, 'help', true);
    card.querySelector('#hBack')!.addEventListener('click', () => fromTitle ? this.showTitle() : this.showMenu());
  }
}
