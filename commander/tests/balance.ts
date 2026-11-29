// 여러 시드로 하루를 돌려 평균을 본다: npx tsx tests/balance.ts [seeds] [preset]
import { World } from '../src/sim/World';
import { startPhaseRush, afterRush } from '../src/sim/DayController';
import type { Command } from '../src/sim/commands';

const seeds = Number(process.argv[2] ?? 6);
const preset = process.argv[3] ?? 'none';
const PRESETS: Record<string, Command[]> = {
  none: [],
  basic: [
    { type: 'build', tool: 'dropZone', tiles: [{ x: 12, y: 11 }] },
    { type: 'build', tool: 'crosswalk', tiles: [{ x: 8, y: 18 }] },
    { type: 'build', tool: 'crosswalk', tiles: [{ x: 30, y: 18 }] },
  ],
  good: [
    { type: 'build', tool: 'dropZone', tiles: [{ x: 12, y: 11 }] },
    { type: 'build', tool: 'crosswalkSignal', tiles: [{ x: 17, y: 10 }] },
    { type: 'build', tool: 'crosswalk', tiles: [{ x: 8, y: 18 }] },
    { type: 'build', tool: 'crosswalkSignal', tiles: [{ x: 8, y: 18 }] },
    { type: 'build', tool: 'speedBump', tiles: [{ x: 15, y: 21 }] },
    { type: 'build', tool: 'speedBump', tiles: [{ x: 24, y: 21 }] },
  ],
};
const agg: Record<string, number> = {};
const causes: Record<string, number> = {};
const add = (k: string, v: number) => (agg[k] = (agg[k] ?? 0) + v / seeds);
for (let s = 0; s < seeds; s++) {
  const w = new World();
  w.st.seed = 1000 + s * 77;
  w.st.budget = 1e9;
  for (const c of PRESETS[preset]) { const r = w.exec(c); if (!r.ok) console.log('build fail', r.msg, JSON.stringify(c)); }
  w.st.gauges = { safety: 1000, punctuality: 1000, satisfaction: 1000 };
  const g0 = { ...w.st.gauges };
  for (let r = 0; r < 3 && w.st.phase !== 'summary'; r++) {
    startPhaseRush(w);
    while (!w.rushDone) w.step(0.1);
    add(`delay_${w.rush!.kind}`, w.lastRush!.avgDelay);
    afterRush(w);
  }
  const S = w.stats;
  add('near_minor', S.nearMiss.minor); add('near_danger', S.nearMiss.danger); add('near_severe', S.nearMiss.severe);
  add('late', S.late); add('acadLate', S.academyLate); add('students', S.students); add('jay', S.jaywalks);
  add('illegal', S.illegal); add('turned', S.turnedAway); add('speeding', S.speeding);
  for (const p of S.nearMissPts) causes[p.cause] = (causes[p.cause] ?? 0) + 1 / seeds;
  for (const k of ['safety', 'punctuality', 'satisfaction'] as const) add('d_' + k, w.st.gauges[k] - g0[k]);
}
console.log(preset, Object.entries(agg).map(([k, v]) => `${k}=${v.toFixed(1)}`).join(' '));
console.log('causes', Object.entries(causes).map(([k, v]) => `${k}=${v.toFixed(2)}`).join(' '));
