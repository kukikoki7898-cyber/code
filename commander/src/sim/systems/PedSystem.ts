// 보행자 이동: 보도·횡단보도, 신호 대기, 무단횡단, 뛰어들기, 도착/지각
import type { World } from '../World';
import type { Pedestrian, Pt } from '../types';
import { BAL } from '../config';
import { TILE_M } from '../map';
import { walkGreen } from './SignalSystem';
import { gauge } from './ScoreSystem';

interface PedX extends Pedestrian { next?: Pt; crossDir?: Pt | null; jayCounted?: boolean }

export function stepPeds(w: World, dt: number) {
  const net = w.net;
  w.pedsOnRoad.clear();
  w.waitingAt.clear();
  w.waitMaxAt.clear();
  w.crossingOn.clear();
  // 불법 정차 차 옆 보도 칸 → 뛰어들기 후보
  const dartTiles = new Map<number, { vid: number; dir: Pt }>();
  for (const v of w.vehicles) {
    if (v.state !== 'illegalParked') continue;
    const right = { x: -v.heading.y, y: v.heading.x };
    for (const a of [-0.9, 0, 0.9]) {
      const tx = Math.floor(v.pos.x + v.heading.x * a + right.x * 0.9), ty = Math.floor(v.pos.y + v.heading.y * a + right.y * 0.9);
      if (net.kind(tx, ty) === 'sidewalk') dartTiles.set(net.idx(tx, ty), { vid: v.id, dir: { x: -Math.sign(right.x), y: -Math.sign(right.y) } });
    }
  }
  for (const p0 of w.peds) {
    const p = p0 as PedX;
    if (p.state === 'arrived') continue;
    if (p.nearMissT > 0) p.nearMissT -= dt;
    if (p.state === 'boarding') continue;
    if (p.state === 'waiting') {
      if (canGo(w, p, p.next!)) setTarget(w, p, p.next!);
      else {
        p.wait += dt;
        const cw = w.walk.crosswalkTile.get(net.idx(p.next!.x, p.next!.y));
        const key = cw ?? `j${net.idx(p.next!.x, p.next!.y)}`;
        w.waitingAt.set(key, (w.waitingAt.get(key) ?? 0) + 1);
        w.waitMaxAt.set(key, Math.max(w.waitMaxAt.get(key) ?? 0, p.wait));
        // 신호 대기가 길면 빨간불에 건넌다
        const c = cw ? w.crosswalkById(cw) : undefined;
        if (c?.signalId && p.wait > BAL.jaywalk.longWaitSec && !p.waitRolled) {
          p.waitRolled = true;
          const helper = w.helpers.some(h => h.crosswalkId === cw);
          const prob = BAL.jaywalk.longWait + (w.st.clock >= BAL.jaywalk.lateRiskMin && w.rush?.kind === 'AM' ? BAL.jaywalk.lateRisk : 0);
          if (!helper && w.rng.chance(prob)) { p.helperGo = true; w.stats.jaywalks++; setTarget(w, p, p.next!); p.state = 'jaywalking'; }
        }
      }
      continue;
    }
    if (!p.target) { choose(w, p, dartTiles); const ps = p.state as string; if (ps === 'arrived' || ps === 'waiting' || ps === 'boarding' || !p.target) continue; }
    const t = p.target!;
    const dx = t.x - p.pos.x, dy = t.y - p.pos.y;
    const d = Math.hypot(dx, dy);
    const stepT = (p.speed / TILE_M) * dt;
    if (stepT >= d) {
      p.pos = { x: t.x, y: t.y };
      p.tile = { ...p.next! };
      p.target = null;
      choose(w, p, dartTiles);
    } else {
      p.pos.x += (dx / d) * stepT;
      p.pos.y += (dy / d) * stepT;
    }
    // 도로 위에 있는가
    const tx = Math.floor(p.pos.x), ty = Math.floor(p.pos.y);
    const i = net.idx(tx, ty);
    w.heat[i] += dt;
    if (onCarway(w, tx, ty, p)) {
      p.roadTime += dt;
      let l = w.pedsOnRoad.get(i);
      if (!l) w.pedsOnRoad.set(i, (l = []));
      l.push(p);
      const cw = w.walk.crosswalkTile.get(i);
      if (cw) w.crossingOn.set(cw, (w.crossingOn.get(cw) ?? 0) + 1);
    } else if (p.roadTime > 0) {
      p.roadTime = 0;
      p.seen.length = 0;
      p.speed = p.baseSpeed;
      p.dart = false;
      p.helperGo = false;
    }
  }
  if (w.peds.some(p => p.state === 'arrived')) w.peds = w.peds.filter(p => p.state !== 'arrived');
}

/** 차가 지나다니는 자리인가 (일방통행 골목의 보행로 쪽은 아니다) */
function onCarway(w: World, x: number, y: number, p: Pedestrian): boolean {
  if (!w.net.isRoad(x, y)) return false;
  const sid = w.net.segAt(x, y);
  if (sid) {
    const seg = w.net.segments.get(sid)!;
    if (seg.zone === 'alley' && seg.oneWay) {
      const off = seg.axis === 'x' ? p.pos.y - seg.band[0] : p.pos.x - seg.band[0];
      return off > 0.45;
    }
  }
  return true;
}

function destSet(w: World, key: string): Set<number> {
  let s = w.destSets.get(key);
  if (!s) { s = new Set(w.fieldDests(key).map(d => w.net.idx(d.x, d.y))); w.destSets.set(key, s); }
  return s;
}

function choose(w: World, p: PedX, dartTiles: Map<number, { vid: number; dir: Pt }>) {
  const net = w.net, walk = w.walk;
  const { x, y } = p.tile;
  const i = net.idx(x, y);
  if (destSet(w, p.dest).has(i)) {
    if (p.bus) { p.state = 'boarding'; return; }
    arrive(w, p);
    return;
  }
  let next: Pt | null = null;
  // 뛰어들기 중이면 길 건너편까지 곧장
  if (p.crossDir && net.isRoad(x, y)) {
    const n = { x: x + p.crossDir.x, y: y + p.crossDir.y };
    if (walk.standable(n.x, n.y, 'J')) { next = n; if (!net.isRoad(n.x, n.y)) p.crossDir = null; }
    else p.crossDir = null;
  } else if (p.crossDir) p.crossDir = null;
  // 불법 정차 차 사이로 뛰어들기
  if (!next && !net.isRoad(x, y)) {
    const dt = dartTiles.get(i);
    if (dt && p.dartChecked !== String(dt.vid) && !walk.fence.has(i)) {
      p.dartChecked = String(dt.vid);
      const n = { x: x + dt.dir.x, y: y + dt.dir.y };
      if (w.rng.chance(BAL.dart) && walk.standable(n.x, n.y, 'J')) {
        p.dart = true; p.jay = true; p.crossDir = dt.dir; p.speed = BAL.runSpeed; next = n;
        w.stats.jaywalks++;
      }
    }
  }
  if (!next) {
    let mode: 'L' | 'J' = p.jay ? 'J' : 'L';
    next = walk.nextStep(w.field(p.dest, mode), x, y, mode);
    if (!next && mode === 'L') { p.jay = true; mode = 'J'; next = walk.nextStep(w.field(p.dest, mode), x, y, mode); }
    if (!next) { arrive(w, p); return; }
  }
  // 도로로 내려서기 직전
  if (net.isRoad(next.x, next.y) && !net.isRoad(x, y)) {
    if (walk.isAlley(next.x, next.y)) {
      // 골목에 들어설 때도 좌우를 본다 (가끔 안 보고 나온다)
      if (!p.noCheck && !trafficClear(w, p, next, 1.5)) { p.state = 'waiting'; p.next = next; p.wait = 0; return; }
    } else if (!p.dart && !canGo(w, p, next)) { p.state = 'waiting'; p.next = next; p.wait = 0; return; }
  }
  setTarget(w, p, next);
}

function setTarget(w: World, p: PedX, next: Pt) {
  const net = w.net, walk = w.walk;
  const i = net.idx(next.x, next.y);
  let ox = p.off.x, oy = p.off.y;
  const cw = walk.crosswalkTile.get(i);
  const sid = net.segAt(next.x, next.y);
  const seg = sid ? net.segments.get(sid)! : null;
  if (cw && seg) { if (seg.axis === 'x') ox *= 0.5; else oy *= 0.5; }
  if (seg && seg.zone === 'alley' && seg.oneWay && !cw) {
    const o = 0.13 + Math.abs(seg.axis === 'x' ? p.off.y : p.off.x) * 0.5 - 0.5;
    if (seg.axis === 'x') oy = o; else ox = o;
  }
  p.target = { x: next.x + 0.5 + ox, y: next.y + 0.5 + oy };
  p.next = next;
  const road = net.isRoad(next.x, next.y);
  if (!road) p.state = 'walking';
  else if (cw) p.state = p.helperGo ? 'jaywalking' : 'crossing';
  else if (walk.isAlley(next.x, next.y)) p.state = 'walking';
  else {
    if (p.state !== 'jaywalking' && !p.dart && !p.jayCounted) { w.stats.jaywalks++; p.jayCounted = true; }
    p.state = 'jaywalking';
    if (!p.dart) p.speed = Math.max(p.baseSpeed, 1.8);
  }
  p.wait = 0;
}

/** 건너도 되는가 */
function canGo(w: World, p: Pedestrian, next: Pt): boolean {
  if (w.walk.isAlley(next.x, next.y)) return p.noCheck || trafficClear(w, p, next, 1.5) || p.wait > 12;
  const cwId = w.walk.crosswalkTile.get(w.net.idx(next.x, next.y));
  if (cwId) {
    const c = w.crosswalkById(cwId)!;
    if (c.signalId) {
      const sig = w.signals.find(s => s.id === c.signalId);
      if (sig) return walkGreen(sig) || !!p.helperGo;
    }
    const h = w.helpers.find(x => x.crosswalkId === cwId);
    if (h) return h.state === 'go';
    if (p.noCheck) return true;
    return trafficClear(w, p, next, p.wait > 8 ? 1.2 : 2.5);
  }
  if (p.noCheck) return true;
  return trafficClear(w, p, next, 1.2);
}

function trafficClear(w: World, p: Pedestrian, tile: Pt, eta: number): boolean {
  const sid = w.net.segAt(tile.x, tile.y);
  if (!sid) return true;
  const seg = w.net.segments.get(sid)!;
  const along = (seg.axis === 'x' ? tile.x : tile.y) + 0.5;
  const here = seg.axis === 'x' ? p.pos.y : p.pos.x;
  for (const lid of seg.lanes) {
    const e = w.net.edges.get(lid)!;
    const s = w.net.sOnLane(e, along);
    // 그 차로까지 걸어가는 시간만큼 여유를 더 본다
    const laneOff = seg.axis === 'x' ? e.pts[0].y : e.pts[0].x;
    const reach = (0.6 * Math.abs(laneOff - here) * TILE_M) / Math.max(0.8, p.speed);
    const lim = eta + reach;
    for (const v of w.occ.get(lid) ?? []) {
      const d = s - v.s;
      if (d > -1 && d < 60 && v.v > 1 && d / v.v < lim) return false;
    }
    // 교차로에서 꺾어 들어오는 차
    if (e.startJ) {
      for (const cid of w.net.junctions.get(e.startJ)!.conns) {
        const c = w.net.edges.get(cid)!;
        if (c.outLane !== lid) continue;
        for (const v of w.occ.get(cid) ?? []) if ((c.len - v.s + s) / Math.max(v.v, 2) < lim) return false;
        const inL = w.net.edges.get(c.inLane!)!;
        for (const v of w.occ.get(c.inLane!) ?? []) {
          if (v.route[v.ri + 1] !== cid) continue;
          const d = inL.len - v.s + c.len + s;
          if (d < 50 && v.v > 1 && d / v.v < lim) return false;
        }
      }
    }
  }
  return true;
}

function arrive(w: World, p: Pedestrian) {
  p.state = 'arrived';
  w.stats.arrived++;
  const clock = w.st.clock;
  if (w.rush?.kind === 'AM' && clock > p.deadline) {
    p.late = true;
    w.stats.late++;
    gauge(w, 'punctuality', -BAL.gauges.punctuality.late);
    w.emit({ type: 'late', x: p.pos.x, y: p.pos.y, id: p.id });
  } else if (p.academy && clock > p.deadline) {
    p.late = true;
    w.stats.academyLate++;
    gauge(w, 'punctuality', -BAL.gauges.punctuality.academyLate);
    w.emit({ type: 'late', x: p.pos.x, y: p.pos.y, id: p.id });
  } else w.emit({ type: 'arrive', x: p.pos.x, y: p.pos.y, id: p.id });
}
