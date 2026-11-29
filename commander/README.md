# 등굣길 지휘관

학교 앞 교통을 지휘하는 웹 시뮬레이션 게임입니다. 한정된 예산으로 횡단보도·드롭존·신호등을 배치하고,
등하교 러시 동안 신호를 직접 바꾸고 불법 정차 차를 견인해 **안전·등교·주민 만족** 세 게이지를 지킵니다.
기획서(PRD)의 M1–M5 범위와 M6 일부(도움말, 소리, 설정, 터치 조작)를 구현했습니다.

- 플레이: 저장소의 `docs/commander/index.html` (GitHub Pages가 `docs` 폴더면 `…/commander/`, 저장소 맨 위면 `…/docs/commander/`)
- 건물·소품·타이틀 그림: Higgsfield로 생성 (`public/assets/`)
- 차량·학생: 코드로 그린 아이소메트릭 도형

## 개발

```bash
cd commander
npm install
npm run dev        # 개발 서버
npm test           # 시뮬레이션 단위 테스트 (Vitest)
npm run build      # ../docs/commander 로 빌드
npx tsx tests/balance.ts 8 none   # 여러 시드로 하루를 돌려 밸런스 확인 (none | basic | good)
```

## 구조

```
src/
  main.ts            Phaser 게임 생성
  app.ts             진행(시뮬레이션·씬·UI·저장·소리 연결)
  config/            time.json, balance.json, tools.json  ← 밸런스 수치는 여기서만
  data/              maps/haessal.json, campaign.json (20일 달력)
  sim/               렌더링과 무관한 순수 TypeScript (Math.random 금지, rng.ts만 사용)
    World.ts         상태 + step(dt): Spawn → Signal → Movement → Parking → Ped(Conflict) → Score
    map.ts           타일 격자, 도로 구간, 차로·연결로 그래프, 경로 탐색
    walk.ts          보행 거리장 (횡단보도만 / 무단횡단 허용)
    systems/         Spawn, Signal, Movement, Conflict(아찔), Parking, Ped, Event, Score
    commands.ts      플레이어 명령과 설치 규칙
    DayController.ts 정비 → 등교 → 정비 → 하교 → 결산
  render/            Phaser 씬, 아이소메트릭 좌표, 텍스처
  ui/                HUD, 팔레트, 패널, 화면 (DOM)
  save/              localStorage (자동 1 + 수동 3, saveVersion)
tests/               Vitest 단위 테스트, 헤드리스 밸런스 스크립트
```

## 기획서와 다르게 정한 점

- 시간 압축(게임 1분 = 실제 3–4초) 때문에 신호 대기 한 번이 게임 시간으로 10분 가까이 됩니다. 그래서 학생 출발 시각은
  "도착 목표 시각 − 예상 보행 시간"으로 정하고, 학원 마감은 걷는 시간에 비례하게 잡았습니다.
- 학교앞길·대로의 불법 정차 차는 반쯤 인도에 걸쳐 서서 차로를 10 km/h로 좁히고, 골목에서는 차로를 막습니다.
- 차량 평균 지연 보너스 기준(+4)은 60초 → 70초로 올렸습니다 (`balance.json`의 `goodDelay`).
- 별점의 지각률은 등교 지각 기준입니다. 학원 지각은 등교 게이지에서 따로 −0.2씩 깎입니다.
- 도로 공사(9–11일)는 학교앞길 서쪽 방향 차로를 막아 차들이 돌아가게 했습니다 (임시 교대 신호 대신).
- 대로의 2차로 차선 변경은 넣지 않았습니다. 차는 처음부터 회전 방향에 맞는 차로로 들어옵니다.
