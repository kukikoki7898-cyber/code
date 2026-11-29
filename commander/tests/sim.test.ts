import { describe, it, expect } from 'vitest';
import { World } from '../src/sim/World';
import { newState } from '../src/sim/state';
import { startPhaseRush, afterRush, nextDay } from '../src/sim/DayController';
import { advanceSignal, vehLight } from '../src/sim/systems/SignalSystem';
import { BAL } from '../src/sim/config';

const fresh = (seed = 42) => new World(newState(seed));
const run = (w: World, sec: number) => { for (let t = 0; t < sec && !w.rushDone; t += 0.1) w.step(0.1); };

describe('맵과 도로 그래프', () => {
  it('모든 진입점에서 모든 출구로 갈 수 있다', () => {
    const w = fresh();
    const entries = w.net.def.entries.flatMap(e => w.net.lanesOf(e.road, e.dir, 'entry'));
    const exits = w.net.def.exits.flatMap(e => w.net.lanesOf(e.road, e.dir, 'exit'));
    for (const a of entries) {
      const ok = exits.filter(b => b.segId !== a.segId && w.net.route(a.id, b.id));
      expect(ok.length, a.id).toBeGreaterThan(0);
    }
  });
  it('모든 출발지에서 정문·후문까지 횡단보도로 걸어갈 수 있다', () => {
    const w = fresh();
    for (const o of w.net.def.origins) for (const [x, y] of o.tiles) {
      const f = Math.min(w.field('front', 'J')[w.net.idx(x, y)], w.field('back', 'J')[w.net.idx(x, y)]);
      expect(Number.isFinite(f), `${o.id} ${x},${y}`).toBe(true);
    }
  });
});

describe('결정론', () => {
  it('같은 시드면 60초 뒤 모든 차량 위치가 같다', () => {
    const a = fresh(7), b = fresh(7);
    startPhaseRush(a); startPhaseRush(b);
    run(a, 60); run(b, 60);
    expect(a.vehicles.length).toBeGreaterThan(0);
    expect(a.vehicles.map(v => [v.id, v.edgeId, v.s.toFixed(3)])).toEqual(b.vehicles.map(v => [v.id, v.edgeId, v.s.toFixed(3)]));
    expect(a.peds.map(p => [p.id, p.pos.x.toFixed(3), p.pos.y.toFixed(3)])).toEqual(b.peds.map(p => [p.id, p.pos.x.toFixed(3), p.pos.y.toFixed(3)]));
  });
});

describe('신호등', () => {
  it('녹색은 최소 5초, 그다음 황색 3초가 끼어든다', () => {
    const w = fresh();
    startPhaseRush(w);
    const s = w.signals.find(x => x.id === 'sig-A')!;
    advanceSignal(s);
    expect(s.state).toBe('green');
    expect(s.pendingAdvance).toBe(true);
    run(w, BAL.minGreenSec + 0.2);
    expect(s.state).toBe('yellow');
    run(w, BAL.yellowSec + 0.2);
    expect(['green', 'allRed']).toContain(s.state);
  });
  it('빨간불이 된 뒤에는 새로 교차로에 들어가는 차가 없다', () => {
    const w = fresh(3);
    startPhaseRush(w);
    const sigA = w.signals.find(x => x.id === 'sig-A')!;
    const prev = new Map<number, { edge: string; light: string }>();
    let entered = 0, violations = 0;
    for (let t = 0; t < 200; t += 0.1) {
      for (const v of w.vehicles) {
        const e = w.net.edges.get(v.edgeId)!;
        const nx = v.route[v.ri + 1] ? w.net.edges.get(v.route[v.ri + 1])! : null;
        const light = nx?.kind === 'conn' && nx.junction === 'A' ? vehLight(sigA, nx.approach!) : '-';
        prev.set(v.id, { edge: e.id, light: sigA.state === 'allRed' || sigA.phases[sigA.current].walk ? 'R' + light : light });
      }
      w.step(0.1);
      for (const v of w.vehicles) {
        const e = w.net.edges.get(v.edgeId)!;
        const p = prev.get(v.id);
        if (!p || p.edge === e.id || e.kind !== 'conn' || e.junction !== 'A') continue;
        entered++;
        // 진입 직전 신호가 오래전부터 적색이었다면 위반 (황색 끌어들기는 허용)
        if (p.light === 'R' && !v.yellowRun) violations++;
      }
    }
    expect(entered).toBeGreaterThan(10);
    expect(violations).toBe(0);
  });
});

describe('예산과 시설', () => {
  it('설치하면 예산이 줄고, 철거하면 50%를 돌려받는다', () => {
    const w = fresh();
    const b0 = w.st.budget;
    const r = w.exec({ type: 'build', tool: 'dropZone', tiles: [{ x: 12, y: 11 }] });
    expect(r.ok).toBe(true);
    expect(w.st.budget).toBe(b0 - 2_000_000);
    const id = w.st.facilities[0].id;
    w.exec({ type: 'demolish', facilityId: id });
    expect(w.st.budget).toBe(b0 - 1_000_000);
  });
  it('설치 불가 타일은 막힌다', () => {
    const w = fresh();
    expect(w.exec({ type: 'build', tool: 'dropZone', tiles: [{ x: 20, y: 3 }] }).ok).toBe(false); // 대로
    expect(w.exec({ type: 'build', tool: 'speedBump', tiles: [{ x: 20, y: 3 }] }).ok).toBe(false);
    expect(w.exec({ type: 'build', tool: 'crosswalk', tiles: [{ x: 3, y: 3 }] }).ok).toBe(true);
    expect(w.exec({ type: 'build', tool: 'junctionSignal', tiles: [{ x: 30, y: 26 }] }).ok).toBe(false); // 6일차
  });
  it('러시 중에는 설치할 수 없다', () => {
    const w = fresh();
    startPhaseRush(w);
    expect(w.exec({ type: 'build', tool: 'crosswalk', tiles: [{ x: 3, y: 3 }] }).ok).toBe(false);
  });
});

describe('하루 루프', () => {
  it('정비 → 등교 → 정비 → 하교 → 결산 → 다음 날', () => {
    const w = fresh(11);
    w.st.gauges = { safety: 100, punctuality: 100, satisfaction: 100 };
    startPhaseRush(w);
    expect(w.st.phase).toBe('rushAM');
    run(w, 400);
    expect(w.rushDone).toBe(true);
    expect(afterRush(w)).toBeNull();
    expect(w.st.phase).toBe('prepNoon');
    startPhaseRush(w);
    run(w, 400);
    const res = afterRush(w)!;
    expect(w.st.phase).toBe('summary');
    expect(res.stars).toBeGreaterThanOrEqual(1);
    expect(w.stats.students).toBeGreaterThan(150);
    nextDay(w);
    expect(w.st.day).toBe(2);
    expect(w.st.phase).toBe('prepAM');
  });
  it('게이지가 0이 되면 게임 오버', () => {
    const w = fresh();
    startPhaseRush(w);
    w.st.gauges.safety = 0.1;
    w.st.gauges.punctuality = 0.1;
    run(w, 400);
    expect(w.over).not.toBeNull();
    expect(w.st.phase).toBe('gameover');
  });
});
