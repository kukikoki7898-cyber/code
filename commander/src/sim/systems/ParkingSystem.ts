// 드롭존, 불법 정차, 견인, 버스 승하차
import type { World } from '../World';
import type { Vehicle } from '../types';
import { BAL } from '../config';
import { spawnChildFromCar, makePed } from './SpawnSystem';
import { updatePose } from './MovementSystem';
import { gauge } from './ScoreSystem';

export function stepParking(w: World, dt: number) {
  w.laneCaps.clear();
  const removed = new Set<Vehicle>();
  for (const v of w.vehicles) {
    const st = v.stop;
    if (v.state === 'driving' && st && !st.decided && v.edgeId === st.edge) {
      if ((v.s >= st.s - 1.5 && v.v < 1.0) || v.s > st.s + 4) arrive(w, v);
    }
    if (v.state === 'parked' || v.state === 'illegalParked' || v.state === 'dwelling') {
      v.v = 0;
      v.stopTimer -= dt;
      if (v.kind === 'bus') busWork(w, v, dt);
      if (v.stopTimer <= 0) depart(w, v);
    } else if (v.state === 'towing') {
      v.towAt = (v.towAt ?? 0) - dt;
      if (v.towAt <= 0) removed.add(v);
    }
    // 불법 정차 차 옆으로는 천천히 비켜 간다 (골목은 막힌다)
    if ((v.state === 'illegalParked' || v.state === 'towing') && w.net.edges.get(v.edgeId)!.zone !== 'alley') {
      const caps = w.laneCaps.get(v.edgeId) ?? [];
      caps.push({ s0: v.s - v.len - 6, s1: v.s + 2, cap: 10 / 3.6 });
      w.laneCaps.set(v.edgeId, caps);
    }
  }
  if (removed.size) {
    for (const v of removed) { w.rushCars++; w.rushDelay += v.delay; w.stats.carsDone++; w.stats.delaySum += v.delay; }
    w.vehicles = w.vehicles.filter(v => !removed.has(v));
  }
}

function nearParkingCamera(w: World, v: Vehicle) {
  return w.st.facilities.some(f => f.tool === 'parkingCamera' && Math.hypot(f.tiles[0].x + 0.5 - v.pos.x, f.tiles[0].y + 0.5 - v.pos.y) <= 6);
}

function arrive(w: World, v: Vehicle) {
  const st = v.stop!;
  st.decided = true;
  const r = w.rng;
  const camera = nearParkingCamera(w, v) ? BAL.parkingCameraFactor : 1;
  if (st.kind === 'bus') {
    v.state = 'dwelling';
    v.stopTimer = st.dwell;
    return;
  }
  if (st.kind === 'drop') {
    const dz = w.dropZones.find(z => z.id === st.dropZoneId);
    const k = dz ? dz.occ.findIndex(o => o === null) : -1;
    if (dz && k >= 0) {
      dz.occ[k] = v.id;
      v.state = 'parked';
      v.stopTimer = st.dwell;
      const e = w.net.edges.get(dz.lane)!;
      const { p, h } = w.net.posAt(e, dz.slots[k] - 0.5);
      v.bay = { x: p.x - h.y * 0.34, y: p.y + h.x * 0.34 };
      v.s = dz.slots[k];
      st.slot = k;
      updatePose(w, v);
      spawnChildFromCar(w, v);
      return;
    }
    // 꽉 찼다
    if (r.chance(BAL.illegalNoZone * camera)) return illegal(w, v);
    return turnAway(w, v);
  }
  // 정문 앞에 그냥 서려는 차
  const zones = w.dropZones.length > 0;
  const p = zones ? 1 : BAL.illegalNoZone;
  if (r.chance(p * camera)) return illegal(w, v);
  turnAway(w, v);
}

function illegal(w: World, v: Vehicle) {
  v.state = 'illegalParked';
  v.stopTimer = Math.max(BAL.illegalLeaveSec, v.stop?.dwell ?? 0);
  w.stats.illegal++;
  updatePose(w, v);
  w.emit({ type: 'illegal', x: v.pos.x, y: v.pos.y, id: v.id });
  spawnChildFromCar(w, v);
}

function turnAway(w: World, v: Vehicle) {
  w.stats.turnedAway++;
  gauge(w, 'satisfaction', -BAL.gauges.satisfaction.turnedAway);
  v.stop = undefined;
  spawnChildFromCar(w, v, 5);
}

function depart(w: World, v: Vehicle) {
  if (v.state === 'parked') {
    // 드롭존에서 나올 때는 뒤에서 오는 차가 없어야 한다
    const lane = w.occ.get(v.edgeId) ?? [];
    if (lane.some(o => o !== v && o.s > v.s - 16 && o.s - o.len < v.s + 3)) { v.stopTimer = 0.4; return; }
    const dz = w.dropZones.find(z => z.id === v.stop?.dropZoneId);
    if (dz && v.stop?.slot != null) dz.occ[v.stop.slot] = null;
    v.bay = undefined;
  }
  v.state = 'driving';
  v.stop = undefined;
  v.v = 0;
  updatePose(w, v);
}

function busWork(w: World, v: Vehicle, dt: number) {
  const bs = w.net.def.busStop.tile;
  if (w.rush?.kind === 'AM') {
    // 1초에 한 명씩 내린다
    v.towAt = (v.towAt ?? 0) - dt;
    if ((v.pickups ?? 0) > 0 && v.towAt <= 0) {
      v.towAt = 0.5;
      v.pickups!--;
      const grade = 1 + Math.floor(w.rng.next() * 6);
      const start = grade <= 3 ? w.st.schedule.g13 : w.st.schedule.g46;
      const tile = { x: bs[0], y: bs[1] };
      const i = w.net.idx(tile.x, tile.y);
      const dest = w.field('front', 'L')[i] <= w.field('back', 'L')[i] ? 'front' : 'back';
      makePed(w, tile, dest, grade, start + 20).src = 'bus';
      w.stats.students++;
      if (v.stopTimer < 2) v.stopTimer = 2;
    }
  } else {
    for (const p of w.peds) if (p.state === 'boarding') { p.state = 'arrived'; w.stats.arrived++; }
  }
}

export function towVehicle(w: World, id: number): { ok: boolean; msg?: string } {
  const v = w.vehicles.find(x => x.id === id);
  if (!v || v.state !== 'illegalParked') return { ok: false, msg: '불법 정차 차량만 견인할 수 있습니다.' };
  if (w.towCooldown > 0) return { ok: false, msg: `견인차가 오는 중입니다 (${Math.ceil(w.towCooldown)}초).` };
  if (w.st.budget < BAL.towCost) return { ok: false, msg: '예산이 부족합니다.' };
  w.st.budget -= BAL.towCost;
  v.state = 'towing';
  v.towAt = BAL.towDelay;
  w.towCooldown = BAL.towCooldown;
  w.stats.tows++;
  gauge(w, 'satisfaction', -BAL.gauges.satisfaction.tow);
  w.emit({ type: 'tow', x: v.pos.x, y: v.pos.y, id: v.id });
  return { ok: true };
}
