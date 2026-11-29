// 신호등: 페이즈 순환, 수동 전환, 교통지도 도우미
import type { World } from '../World';
import type { SignalController, SignalPhase, Crosswalk } from '../types';
import { BAL } from '../config';

export function buildSignals(w: World): SignalController[] {
  const out: SignalController[] = [];
  const st = w.st, net = w.net;
  const junctionIds = new Set<string>();
  for (const j of net.junctions.values()) if (j.baseSignal) junctionIds.add(j.id);
  for (const f of st.facilities) if (f.tool === 'junctionSignal') junctionIds.add(f.params!.j as string);
  for (const jid of junctionIds) {
    const j = net.junctions.get(jid)!;
    const id = `sig-${jid}`;
    // 이 교차로 가까이 있는 횡단보도는 같은 신호로 묶는다
    const cws: Crosswalk[] = [];
    for (const c of w.crosswalkList) {
      if (c.signalId === id) { cws.push(c); continue; }
      if (c.signalId) continue;
      const seg = net.segments.get(c.segId)!;
      if (seg.jLo !== jid && seg.jHi !== jid) continue;
      const [x0, y0, ww, hh] = j.rect;
      const lo = seg.axis === 'x' ? x0 : y0, hi = seg.axis === 'x' ? x0 + ww : y0 + hh;
      if (c.at >= lo - 2 && c.at < hi + 2) { c.signalId = id; cws.push(c); }
    }
    const major = j.approaches.filter(a => j.major.includes(net.segments.get(a)!.road));
    const minor = j.approaches.filter(a => !major.includes(a));
    const phases: SignalPhase[] = [];
    const nm = (ids: string[]) => [...new Set(ids.map(a => net.segments.get(a)!.name))].join('·');
    if (major.length) phases.push({ name: `${nm(major)} 녹색`, green: BAL.defaultGreen.vehicle, movements: major });
    if (minor.length) phases.push({ name: `${nm(minor)} 녹색`, green: Math.round(BAL.defaultGreen.vehicle * 0.6), movements: minor });
    if (cws.length) phases.push({ name: '보행 신호', green: BAL.defaultGreen.walk, movements: [], walk: true });
    applyGreens(st.signalGreens[id], phases);
    out.push({ id, name: j.name, kind: 'junction', junctionId: jid, crosswalkIds: cws.map(c => c.id), phases, current: 0, elapsed: 0, state: 'green', pendingAdvance: false, anchor: { x: j.rect[0] + j.rect[2] / 2, y: j.rect[1] + j.rect[3] / 2 } });
  }
  for (const c of w.crosswalkList) {
    if (!c.signalId || out.some(s => s.id === c.signalId)) continue;
    const id = c.signalId;
    const phases: SignalPhase[] = [
      { name: '차량 녹색', green: BAL.defaultGreen.vehicle, movements: ['*'] },
      { name: '보행 신호', green: BAL.defaultGreen.walk, movements: [], walk: true },
    ];
    applyGreens(st.signalGreens[id], phases);
    const mid = c.tiles[Math.floor(c.tiles.length / 2)];
    out.push({ id, name: `${w.net.segments.get(c.segId)!.name} 횡단보도`, kind: 'crosswalk', crosswalkIds: [c.id], phases, current: 0, elapsed: 0, state: 'green', pendingAdvance: false, anchor: { x: mid.x + 0.5, y: mid.y + 0.5 } });
  }
  return out;
}

function applyGreens(saved: number[] | undefined, phases: SignalPhase[]) {
  if (!saved) return;
  phases.forEach((p, i) => { if (saved[i] != null) p.green = saved[i]; });
}

export function stepSignals(w: World, dt: number) {
  for (const s of w.signals) {
    s.elapsed += dt;
    const ph = s.phases[s.current];
    if (s.state === 'green') {
      if (s.elapsed >= ph.green || (s.pendingAdvance && s.elapsed >= BAL.minGreenSec)) { s.state = 'yellow'; s.elapsed = 0; s.pendingAdvance = false; }
    } else if (s.state === 'yellow') {
      if (s.elapsed >= BAL.yellowSec) {
        const next = (s.current + 1) % s.phases.length;
        s.elapsed = 0;
        if (s.phases[next].walk && BAL.allRedBeforeWalk > 0) s.state = 'allRed';
        else { s.current = next; s.state = 'green'; }
      }
    } else if (s.elapsed >= BAL.allRedBeforeWalk) {
      s.current = (s.current + 1) % s.phases.length; s.state = 'green'; s.elapsed = 0;
    }
  }
}

/** 수동 전환: 녹색은 최소 5초 유지, 황색 3초가 반드시 끼어든다 */
export function advanceSignal(s: SignalController) {
  if (s.state === 'green') {
    if (s.elapsed >= BAL.minGreenSec) { s.state = 'yellow'; s.elapsed = 0; }
    else s.pendingAdvance = true;
  }
}

/** 교차로 진입: G 녹색, Y 황색, R 적색 */
export function vehLight(s: SignalController, approach: string): 'G' | 'Y' | 'R' {
  const ph = s.phases[s.current];
  if (ph.walk || s.state === 'allRed') return 'R';
  if (!(ph.movements.includes('*') || ph.movements.includes(approach))) return 'R';
  return s.state === 'green' ? 'G' : 'Y';
}
/** 신호 횡단보도 앞 차량 */
export function crosswalkCarLight(s: SignalController): 'G' | 'Y' | 'R' {
  const ph = s.phases[s.current];
  if (ph.walk || s.state === 'allRed') return 'R';
  if (s.kind === 'crosswalk' && s.state === 'yellow') return 'Y';
  return 'G';
}
export function walkGreen(s: SignalController): boolean {
  return !!s.phases[s.current].walk && s.state === 'green';
}

export function stepHelpers(w: World, dt: number) {
  for (const h of w.helpers) {
    const cw = w.crosswalkById(h.crosswalkId);
    if (!cw) continue;
    const waiting = w.waitingAt.get(cw.id) ?? 0;
    const crossing = w.crossingOn.get(cw.id) ?? 0;
    const maxWait = w.waitMaxAt.get(cw.id) ?? 0;
    h.timer += dt;
    if (h.state === 'hold') {
      if (h.timer >= 6 && (waiting >= 4 || (waiting > 0 && maxWait >= 8)) && carsCanStop(w, cw)) { h.state = 'go'; h.timer = 0; }
    } else if ((h.timer >= 6 && crossing === 0 && waiting === 0) || h.timer >= 15) {
      h.state = 'hold'; h.timer = 0;
    }
  }
}

export function carsCanStop(w: World, cw: Crosswalk): boolean {
  const seg = w.net.segments.get(cw.segId)!;
  for (const lid of seg.lanes) {
    const e = w.net.edges.get(lid)!;
    const cr = e.crossings.find(c => c.cw === cw.id);
    if (!cr) continue;
    for (const v of w.occ.get(lid) ?? []) {
      const d = cr.s - 2.5 - v.s;
      if (d > 0 && d < 35 && (v.v * v.v) / (2 * BAL.decel) > d - 1) return false;
    }
  }
  return true;
}
