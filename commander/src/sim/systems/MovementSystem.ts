// 차량 이동: 추종 모델, 신호·교차로 진입, 횡단보도 양보, 속도 구역
import type { World } from '../World';
import type { Vehicle, SignalController } from '../types';
import type { Edge } from '../map';
import { BAL } from '../config';
import { TILE_M } from '../map';
import { vehLight, crosswalkCarLight } from './SignalSystem';
import { scanPeds, emergencyDecel } from './ConflictSystem';
import { gauge } from './ScoreSystem';

const LOOK = 60;

export function stepVehicles(w: World, dt: number) {
  const net = w.net;
  w.occ.clear();
  for (const v of w.vehicles) {
    if (v.state === 'parked') continue;              // 드롭존 안
    if (v.state === 'illegalParked' && !isAlley(w, v.edgeId)) continue; // 반쯤 인도에 걸쳐 섬: 차로를 좁힐 뿐
    let l = w.occ.get(v.edgeId);
    if (!l) w.occ.set(v.edgeId, (l = []));
    l.push(v);
  }
  for (const l of w.occ.values()) l.sort((a, b) => a.s - b.s);
  const sigByJ = new Map(w.signals.filter(s => s.junctionId).map(s => [s.junctionId!, s]));
  const cameras = w.st.facilities.filter(f => f.tool === 'speedCamera').map(f => f.tiles[0]);
  const wSpeed = (BAL.weatherSpeed as Record<string, number>)[w.st.weather] ?? 1;
  const be = emergencyDecel(w);
  const removed: Vehicle[] = [];

  for (const v of w.vehicles) {
    v.braking = Math.max(0, v.braking - dt);
    if (v.state !== 'driving') { v.v = 0; continue; }
    const e = net.edges.get(v.edgeId)!;
    // 목표 속도
    let vd = e.speed * wSpeed;
    if (v.speeder) {
      const near = cameras.some(c => Math.hypot(c.x + 0.5 - v.pos.x, c.y + 0.5 - v.pos.y) <= 8);
      if (!(near && v.cameraRoll < 1 - BAL.cameraSpeederShare / BAL.speederShare)) vd *= BAL.speederFactor;
    }
    let vAllow = vd;
    let hardGap = Infinity;
    const cons = (g: number, vo: number, s0: number) => {
      const a = Math.sqrt(Math.max(0, vo * vo + 2 * BAL.decel * (g - s0)));
      if (a < vAllow) vAllow = a;
    };
    let acc = -v.s;
    for (let k = v.ri; k < v.route.length && acc < LOOK; k++) {
      const ed = net.edges.get(v.route[k])!;
      const fromS = k === v.ri ? v.s : -1e9;
      // 속도 구역 (방지턱, 고원식, 불법 정차로 좁아진 곳)
      const dyn = w.laneCaps.get(ed.id);
      for (const zs of dyn ? [ed.zones, dyn] : [ed.zones]) for (const z of zs) {
        if (z.s1 < fromS) continue;
        if (z.s0 <= fromS) vAllow = Math.min(vAllow, z.cap);
        else cons(acc + z.s0, z.cap, 0);
      }
      // 정차 계획
      if (v.stop && !v.stop.decided && v.stop.edge === ed.id && v.stop.s > fromS - 1) cons(acc + v.stop.s, 0, 0);
      // 횡단보도
      for (const c of ed.crossings) {
        const stopS = c.s - 0.5 * TILE_M - 1;
        if (stopS < fromS - 0.3) continue;
        const g = acc + stopS;
        if (g > LOOK) break;
        if (mustStopAtCrossing(w, v, ed, c.cw, c.s, g, sigByJ, v.route[k + 1])) cons(g, 0, 0.2);
      }
      // 앞차
      let found = false;
      const list = w.occ.get(ed.id);
      if (list) for (const o of list) {
        if (o === v || (k === v.ri && o.s <= v.s)) continue;
        const g = acc + o.s - o.len;
        cons(g, o.v, BAL.minGapM + BAL.headwaySec * Math.max(0, v.v - o.v) * 0.5 + (o.v > 1 ? BAL.headwaySec * o.v * 0.5 : 0));
        hardGap = Math.min(hardGap, g);
        found = true;
        break;
      }
      // 교차로 진입
      if (ed.kind === 'lane' && k + 1 < v.route.length) {
        const nxt = net.edges.get(v.route[k + 1])!;
        if (nxt.kind === 'conn' && v.committed === nxt.id) {
          // 진입을 허가받았어도 아직 설 수 있는데 적색이 되었으면 다시 선다
          const sig = sigByJ.get(nxt.junction!);
          const g = acc + ed.len;
          if (sig && vehLight(sig, nxt.approach!) === 'R' && (v.v * v.v) / (2 * BAL.decel) < g - 0.5) {
            w.commits.get(nxt.junction!)?.delete(v.id);
            v.committed = undefined;
            cons(g, 0, 0.3);
          }
        } else if (nxt.kind === 'conn') {
          const g = acc + ed.len;
          if (g < LOOK) {
            const sig = sigByJ.get(nxt.junction!);
            if (canEnter(w, v, nxt, g, sig ? vehLight(sig, nxt.approach!) : null)) {
              if (g < (v.v * v.v) / (2 * BAL.decel) + 8) commit(w, v, nxt);
            } else cons(g, 0, 0.3);
          }
        }
      }
      acc += ed.len;
      if (found) break;
    }
    scanPeds(w, v, cons);

    // 속도 적분
    const target = Math.min(vd, vAllow);
    if (v.v === 0 && v.braking > 0.6) { /* 아찔 직후 잠깐 멈춤 */ }
    else if (target >= v.v) v.v = Math.min(target, v.v + BAL.accel * dt);
    else {
      const need = v.v - target;
      if (need > BAL.decel * dt) {
        v.v = Math.max(target, v.v - be * dt);
        if (need > BAL.decel * dt * 2) v.braking = Math.max(v.braking, 0.35);
      } else v.v = target;
    }
    let ds = v.v * dt;
    if (hardGap < Infinity) ds = Math.min(ds, Math.max(0, hardGap - 0.8));
    if (ds < v.v * dt) v.v = ds / dt;
    // 지연 (자유 속도 대비)
    const approachingStop = v.stop && !v.stop.decided && v.stop.edge === v.edgeId && v.stop.s - v.s < 25;
    if (!approachingStop) v.delay += dt * Math.max(0, 1 - v.v / Math.max(2, e.speed * wSpeed));
    v.stoppedFor = v.v < 0.3 ? v.stoppedFor + dt : 0;
    // 보호구역 과속
    if (!v.counted && e.school && v.s >= e.school[0] && v.s <= e.school[1] && v.v > e.speed * 1.1 && v.kind !== 'bus') {
      v.counted = true;
      w.stats.speeding++;
      gauge(w, 'safety', -BAL.gauges.safety.speeding);
    }
    if (advance(w, v, ds)) removed.push(v);
    updatePose(w, v);
  }
  if (removed.length) {
    const set = new Set(removed);
    w.vehicles = w.vehicles.filter(v => !set.has(v));
    for (const v of removed) { w.stats.carsDone++; w.stats.delaySum += v.delay; w.rushCars++; w.rushDelay += v.delay; }
  }
}

function isAlley(w: World, edgeId: string) {
  const e = w.net.edges.get(edgeId);
  return !!e && e.zone === 'alley' && e.kind === 'lane';
}

export function updatePose(w: World, v: Vehicle) {
  const e = w.net.edges.get(v.edgeId)!;
  const { p, h } = w.net.posAt(e, v.s - v.len / 2);
  if (v.state === 'parked' && v.bay) { v.pos = { ...v.bay }; v.heading = h; return; }
  if (v.state === 'illegalParked' || v.state === 'towing') {
    const sh = e.zone === 'alley' ? 0.12 : 0.3;
    v.pos = { x: p.x - h.y * sh, y: p.y + h.x * sh };
  } else v.pos = p;
  v.heading = h;
}

function advance(w: World, v: Vehicle, ds: number): boolean {
  v.s += ds;
  let e = w.net.edges.get(v.edgeId)!;
  while (v.s > e.len) {
    if (v.ri + 1 >= v.route.length) return true;
    v.s -= e.len;
    if (e.kind === 'conn') { w.commits.get(e.junction!)?.delete(v.id); v.committed = undefined; }
    v.ri++;
    v.edgeId = v.route[v.ri];
    e = w.net.edges.get(v.edgeId)!;
  }
  return false;
}

function commit(w: World, v: Vehicle, conn: Edge) {
  let m = w.commits.get(conn.junction!);
  if (!m) w.commits.set(conn.junction!, (m = new Map()));
  m.set(v.id, conn.id);
  v.committed = conn.id;
}

function canEnter(w: World, v: Vehicle, conn: Edge, g: number, light: 'G' | 'Y' | 'R' | null): boolean {
  const net = w.net;
  const J = net.junctions.get(conn.junction!)!;
  if (light === 'R') return false;
  if (light === 'Y') {
    const canStop = (v.v * v.v) / (2 * BAL.decel) < g - 0.5;
    if (canStop && !v.yellowRun) return false;
  }
  const cm = w.commits.get(J.id);
  for (const c of conn.conflicts) {
    if ((w.occ.get(c)?.length ?? 0) > 0) return false;
    if (cm) for (const [vid, cid] of cm) if (vid !== v.id && cid === c) return false;
  }
  if (!light) {
    const seg = net.segments.get(conn.approach!)!;
    if (!J.major.includes(seg.road)) {
      for (const lid of J.inLanes) {
        const le = net.edges.get(lid)!;
        if (le.segId === conn.approach || !J.major.includes(net.segments.get(le.segId!)!.road)) continue;
        const lst = w.occ.get(lid);
        if (!lst?.length) continue;
        const lead = lst[lst.length - 1];
        const d = le.len - lead.s;
        if (d > 35) continue;
        if (d > 5 && d / Math.max(lead.v, 0.5) > 3.5) continue;
        const nx = lead.route[lead.ri + 1];
        if (nx && conn.conflicts.includes(nx)) return false;
      }
    }
  }
  const out = w.occ.get(conn.outLane!);
  if (out?.length) {
    const last = out[0];
    if (last.s - last.len < 5 && last.v < 2) return false;
  }
  return true;
}

function mustStopAtCrossing(w: World, v: Vehicle, ed: Edge, cwId: string, cs: number, g: number, sigByJ: Map<string, SignalController>, nxt: string | undefined): boolean {
  const cw = w.crosswalkById(cwId);
  if (!cw) return false;
  if (cw.signalId) {
    const sig = w.signals.find(s => s.id === cw.signalId);
    if (sig) {
      let L = crosswalkCarLight(sig);
      // 교차로 바로 앞 횡단보도: 교차로 신호가 적색이면 횡단보도 앞에서 선다
      if (L !== 'R' && sig.junctionId && ed.endJ === sig.junctionId && cs > ed.len - 9) {
        const conn = nxt ? w.net.edges.get(nxt) : undefined;
        if (conn?.kind === 'conn') L = vehLight(sigByJ.get(sig.junctionId)!, conn.approach!);
      }
      if (L === 'R') return true;
      if (L === 'Y') return (v.v * v.v) / (2 * BAL.decel) < g - 0.5 && !v.yellowRun;
      return false;
    }
  }
  const h = w.helpers.find(x => x.crosswalkId === cwId);
  if (h && h.state === 'go') return true;
  // 이미 건너는 사람이 있으면 모두 선다. 기다리는 사람에게는 80%만 양보한다.
  if ((w.crossingOn.get(cwId) ?? 0) > 0) return true;
  if (!(w.waitingAt.get(cwId) ?? 0)) return false;
  if (cw.raised || h) return true;
  return v.yieldRoll < BAL.yieldRate;
}
