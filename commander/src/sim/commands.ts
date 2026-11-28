// 플레이어 명령 정의와 적용. 입력은 모두 Command 로 바뀐다.
import type { World } from './World';
import type { Dir, Pt, ToolId, Facility } from './types';
import { BAL, TOOL } from './config';
import { advanceSignal } from './systems/SignalSystem';
import { towVehicle } from './systems/ParkingSystem';
import { gauge } from './systems/ScoreSystem';

export type Command =
  | { type: 'build'; tool: ToolId; tiles: Pt[]; dir?: number; params?: Record<string, number | string> }
  | { type: 'demolish'; facilityId: string }
  | { type: 'setSignalTiming'; signalId: string; phase: number; green: number }
  | { type: 'advanceSignal'; signalId: string }
  | { type: 'tow'; vehicleId: number }
  | { type: 'moveHelper'; helperId: string; crosswalkId: string }
  | { type: 'setSchedule'; key: 'g13' | 'g46' | 'pm12' | 'pm34' | 'pm56'; startMin: number }
  | { type: 'setBuses'; extra: number };

export type Result = { ok: boolean; msg?: string };

const isPrep = (w: World) => w.st.phase === 'prepAM' || w.st.phase === 'prepNoon';

export function applyCommand(w: World, c: Command): Result {
  switch (c.type) {
    case 'advanceSignal': {
      const s = w.signals.find(x => x.id === c.signalId);
      if (!s) return { ok: false };
      advanceSignal(s);
      return { ok: true };
    }
    case 'tow': return towVehicle(w, c.vehicleId);
    case 'moveHelper': {
      const h = w.helpers.find(x => x.id === c.helperId);
      if (!h || !w.crosswalkById(c.crosswalkId)) return { ok: false };
      if (w.helpers.some(x => x.crosswalkId === c.crosswalkId && x !== h)) return { ok: false, msg: '그 횡단보도에는 이미 도우미가 있습니다.' };
      h.crosswalkId = c.crosswalkId; h.state = 'hold'; h.timer = 0;
      const f = w.st.facilities.find(x => x.id === h.id);
      if (f) { f.params = { cw: c.crosswalkId }; const cw = w.crosswalkById(c.crosswalkId)!; f.tiles = [cw.tiles[0]]; }
      return { ok: true };
    }
    case 'setSignalTiming': {
      const s = w.signals.find(x => x.id === c.signalId);
      if (!s || !s.phases[c.phase]) return { ok: false };
      const g = Math.max(BAL.greenRange[0], Math.min(BAL.greenRange[1], Math.round(c.green)));
      s.phases[c.phase].green = g;
      w.st.signalGreens[s.id] = s.phases.map(p => p.green);
      return { ok: true };
    }
    case 'setSchedule': {
      if (!isPrep(w)) return { ok: false, msg: '정비 단계에서만 바꿀 수 있습니다.' };
      const am = c.key === 'g13' || c.key === 'g46';
      if (!w.unlocked.has(am ? 'stagger' : 'dismissal')) return { ok: false, msg: '아직 열리지 않은 도구입니다.' };
      if (!am && w.st.event === 'sportsDay') return { ok: false, msg: '운동회 날에는 하교 시간을 바꿀 수 없습니다.' };
      const base = am ? BAL.defaultSchoolStart : (BAL.pmDismissal as Record<string, number>)[c.key.replace('pm', 'g')];
      const lo = am ? 480 : base - 10, hi = am ? 510 : base + 10;
      w.st.schedule[c.key] = Math.max(lo, Math.min(hi, Math.round(c.startMin)));
      return { ok: true };
    }
    case 'setBuses': {
      if (!isPrep(w)) return { ok: false, msg: '정비 단계에서만 바꿀 수 있습니다.' };
      if (!w.unlocked.has('bus')) return { ok: false, msg: '7일차에 열립니다.' };
      w.st.extraBuses = Math.max(0, Math.min(4, Math.round(c.extra)));
      return { ok: true };
    }
    case 'demolish': {
      if (!isPrep(w)) return { ok: false, msg: '러시 중에는 철거할 수 없습니다.' };
      const i = w.st.facilities.findIndex(f => f.id === c.facilityId);
      if (i < 0) return { ok: false };
      const f = w.st.facilities[i];
      // 이 시설에 기대는 시설도 함께 철거
      const dependents = w.st.facilities.filter(x => x.params?.cw === f.id);
      let refund = Math.round(f.cost * BAL.refundRate);
      for (const d of dependents) refund += Math.round(d.cost * BAL.refundRate);
      w.st.facilities = w.st.facilities.filter(x => x !== f && !dependents.includes(x));
      w.st.budget += refund;
      w.rebuild();
      return { ok: true, msg: `철거했습니다. ${won(refund)} 돌려받았습니다.` };
    }
    case 'build': return build(w, c);
  }
}

export function won(n: number): string {
  const man = Math.round(n / 10000);
  return man >= 10000 ? `${(man / 10000).toFixed(1)}억 원` : `${man.toLocaleString('ko-KR')}만 원`;
}

function build(w: World, c: Extract<Command, { type: 'build' }>): Result {
  const tool = TOOL[c.tool];
  if (!tool) return { ok: false };
  if (!isPrep(w)) return { ok: false, msg: '러시 중에는 시설을 설치할 수 없습니다.' };
  if (!w.unlocked.has(c.tool)) return { ok: false, msg: `${tool.unlock}일차에 열립니다.` };
  const v = validate(w, c);
  if (!v.ok) return v;
  const tiles = v.tiles!;
  const cost = c.tool === 'fence' ? tool.cost * tiles.length : tool.cost;
  if (w.st.budget < cost) return { ok: false, msg: '예산이 부족합니다.' };
  if (v.replace) w.st.facilities = w.st.facilities.filter(f => f.id !== v.replace);
  const f: Facility = { id: w.newId(c.tool === 'helper' ? 'h' : 'f'), tool: c.tool, tiles, dir: c.dir, params: v.params, builtDay: w.st.day, cost };
  w.st.facilities.push(f);
  w.st.budget -= cost;
  if (c.tool !== 'helper') {
    // 공사 소음 민원: 하루 최대 -6
    const room = BAL.gauges.satisfaction.noiseMax - w.st.noiseToday;
    const n = Math.min(BAL.gauges.satisfaction.noise, room);
    if (n > 0) { w.st.noiseToday += n; gauge(w, 'satisfaction', -n); }
  }
  w.rebuild();
  return { ok: true, msg: `${tool.name} 설치 (${won(cost)})` };
}

interface Valid extends Result { tiles?: Pt[]; params?: Record<string, number | string>; replace?: string }

export function validate(w: World, c: { tool: ToolId; tiles: Pt[]; dir?: number; params?: Record<string, number | string> }): Valid {
  const net = w.net, walk = w.walk;
  const t = c.tiles[0];
  if (!t || !net.inside(t.x, t.y)) return { ok: false, msg: '맵 밖입니다.' };
  const kind = net.kind(t.x, t.y);
  const seg = w.segOfTile(t.x, t.y);
  const junction = net.junctionAt(t.x, t.y);
  const cwAt = walk.crosswalkTile.get(net.idx(t.x, t.y));
  const fac = (tool: ToolId) => w.st.facilities.filter(f => f.tool === tool);
  const onTile = (x: number, y: number, tools: ToolId[]) => w.st.facilities.some(f => tools.includes(f.tool) && f.tiles.some(q => q.x === x && q.y === y));
  switch (c.tool) {
    case 'crosswalk':
    case 'raisedCrosswalk': {
      if (!seg) return { ok: false, msg: junction ? '교차로 한가운데에는 둘 수 없습니다.' : '도로 위에 두세요.' };
      if (seg.zone === 'alley') return { ok: false, msg: '골목에는 횡단보도가 필요 없습니다.' };
      if (c.tool === 'raisedCrosswalk' && seg.zone === 'arterial') return { ok: false, msg: '대로에는 고원식 횡단보도를 둘 수 없습니다.' };
      const at = seg.axis === 'x' ? t.x : t.y;
      if (cwAt) {
        if (c.tool === 'crosswalk') return { ok: false, msg: '이미 횡단보도가 있습니다.' };
        const cw = w.crosswalkById(cwAt)!;
        if (cw.raised) return { ok: false, msg: '이미 고원식입니다.' };
        return { ok: true, tiles: [t], params: { cw: cw.id } };
      }
      if (w.crosswalkList.some(o => o.segId === seg.id && Math.abs(o.at - at) < 2)) return { ok: false, msg: '횡단보도끼리 너무 가깝습니다.' };
      const line = net.crossLine(seg, at);
      if (line.tiles.some(q => onTile(q.x, q.y, ['dropZone', 'speedBump']))) return { ok: false, msg: '다른 시설과 겹칩니다.' };
      if (!line.ends.every(e => walk.standable(e.x, e.y, 'L'))) return { ok: false, msg: '양쪽에 보도가 있어야 합니다.' };
      return { ok: true, tiles: [t] };
    }
    case 'crosswalkSignal': {
      if (!cwAt) return { ok: false, msg: '횡단보도를 클릭하세요.' };
      const cw = w.crosswalkById(cwAt)!;
      if (cw.signalId) return { ok: false, msg: '이미 신호가 있습니다.' };
      return { ok: true, tiles: [t], params: { cw: cw.id } };
    }
    case 'junctionSignal': {
      if (!junction) return { ok: false, msg: '교차로를 클릭하세요.' };
      if (w.signals.some(s => s.junctionId === junction)) return { ok: false, msg: '이미 신호가 있습니다.' };
      return { ok: true, tiles: [t], params: { j: junction } };
    }
    case 'yellowCarpet': {
      if (kind !== 'sidewalk') return { ok: false, msg: '횡단보도 바로 옆 보도에 까세요.' };
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const id = walk.crosswalkTile.get(net.idx(t.x + dx, t.y + dy));
        if (id) {
          if (w.crosswalkById(id)!.carpet) return { ok: false, msg: '이미 옐로카펫이 있습니다.' };
          return { ok: true, tiles: [t], params: { cw: id } };
        }
      }
      return { ok: false, msg: '횡단보도 바로 옆 보도에 까세요.' };
    }
    case 'speedBump': {
      if (!seg) return { ok: false, msg: '도로 위에 두세요.' };
      if (seg.zone === 'arterial') return { ok: false, msg: '대로에는 과속방지턱을 둘 수 없습니다.' };
      if (cwAt) return { ok: false, msg: '횡단보도 위에는 둘 수 없습니다.' };
      const at = seg.axis === 'x' ? t.x : t.y;
      if (w.st.facilities.some(f => f.tool === 'speedBump' && w.segOfTile(f.tiles[0].x, f.tiles[0].y)?.id === seg.id && Math.abs((seg.axis === 'x' ? f.tiles[0].x : f.tiles[0].y) - at) < 2)) return { ok: false, msg: '방지턱끼리 너무 가깝습니다.' };
      return { ok: true, tiles: [t], params: { seg: seg.id } };
    }
    case 'speedLimit': {
      if (!seg) return { ok: false, msg: '도로 구간을 클릭하세요.' };
      const kmh = Number(c.params?.kmh ?? 30);
      if (![20, 30, 40, 50].includes(kmh)) return { ok: false };
      if (seg.speedKmh === kmh) return { ok: false, msg: `이미 ${kmh} km/h 입니다.` };
      const old = w.st.facilities.find(f => f.tool === 'speedLimit' && f.params?.seg === seg.id);
      return { ok: true, tiles: [t], params: { seg: seg.id, kmh }, replace: old?.id };
    }
    case 'speedCamera':
    case 'parkingCamera': {
      if (kind === 'road' || kind === 'school' || kind === 'gate') return { ok: false, msg: '도로 밖(보도·빈터)에 세우세요.' };
      if (onTile(t.x, t.y, ['speedCamera', 'parkingCamera'])) return { ok: false, msg: '이미 카메라가 있습니다.' };
      return { ok: true, tiles: [t] };
    }
    case 'dropZone': {
      if (!seg) return { ok: false, msg: '도로 가장자리 차로에 두세요.' };
      if (seg.zone === 'arterial' || seg.zone === 'alley') return { ok: false, msg: '대로와 골목에는 드롭존을 둘 수 없습니다.' };
      const lane = w.laneOfTile(t.x, t.y)!;
      if (!lane || lane.disabled) return { ok: false, msg: '쓸 수 없는 차로입니다.' };
      const d = lane.dir as Dir;
      const dv = d === 'E' ? [1, 0] : d === 'W' ? [-1, 0] : d === 'S' ? [0, 1] : [0, -1];
      const tiles: Pt[] = [0, 1, 2].map(k => ({ x: t.x + dv[0] * k, y: t.y + dv[1] * k }));
      for (const q of tiles) {
        if (w.segOfTile(q.x, q.y)?.id !== seg.id) return { ok: false, msg: '3칸이 같은 구간 안에 있어야 합니다.' };
        if (walk.crosswalkTile.has(net.idx(q.x, q.y))) return { ok: false, msg: '횡단보도와 겹칩니다.' };
        if (onTile(q.x, q.y, ['dropZone', 'speedBump'])) return { ok: false, msg: '다른 시설과 겹칩니다.' };
      }
      return { ok: true, tiles, params: { lane: lane.id } };
    }
    case 'fence': {
      const tiles = c.tiles.filter(q => net.kind(q.x, q.y) === 'sidewalk' && !onTile(q.x, q.y, ['fence']));
      if (!tiles.length) return { ok: false, msg: '보도 위에 설치하세요.' };
      return { ok: true, tiles };
    }
    case 'oneWay': {
      if (!seg || seg.zone !== 'alley') return { ok: false, msg: '골목만 일방통행으로 바꿀 수 있습니다.' };
      if (fac('oneWay').some(f => f.params?.seg === seg.id)) return { ok: false, msg: '이미 일방통행입니다. 철거하면 되돌립니다.' };
      const dir: Dir = seg.axis === 'x' ? ((c.dir ?? 0) % 2 === 0 ? 'E' : 'W') : ((c.dir ?? 0) % 2 === 0 ? 'S' : 'N');
      return { ok: true, tiles: [t], params: { seg: seg.id, dir } };
    }
    case 'helper': {
      if (!cwAt) return { ok: false, msg: '횡단보도에 배치하세요.' };
      if (fac('helper').length >= 3) return { ok: false, msg: '도우미는 최대 3명입니다.' };
      if (fac('helper').some(f => f.params?.cw === cwAt)) return { ok: false, msg: '이미 도우미가 있습니다.' };
      return { ok: true, tiles: [t], params: { cw: cwAt } };
    }
    default:
      return { ok: false, msg: '여기서는 쓸 수 없는 도구입니다.' };
  }
}
