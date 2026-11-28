export type Phase = 'title' | 'prepAM' | 'rushAM' | 'rushVisit' | 'prepNoon' | 'rushPM' | 'summary' | 'gameover' | 'ending';
export type RushKind = 'AM' | 'PM' | 'VISIT';
export type Weather = 'clear' | 'rain' | 'snow' | 'fog';
export type Dir = 'E' | 'W' | 'N' | 'S';
export type Zone = 'arterial' | 'school' | 'alley' | 'local';
export type ToolId =
  | 'crosswalk' | 'crosswalkSignal' | 'junctionSignal' | 'yellowCarpet' | 'raisedCrosswalk'
  | 'speedBump' | 'speedLimit' | 'speedCamera' | 'dropZone' | 'parkingCamera' | 'tow'
  | 'fence' | 'oneWay' | 'helper' | 'bus' | 'stagger' | 'dismissal';

export interface Pt { x: number; y: number }

export interface ToolDef {
  id: ToolId; name: string; cat: string; cost: number; upkeep: number; unlock: number;
  icon: string; desc: string; action?: boolean; panel?: boolean;
}

export interface Facility {
  id: string;
  tool: ToolId;
  tiles: Pt[];
  dir?: number;
  params?: Record<string, number | string>;
  builtDay: number;
  cost: number;
}

export interface SignalPhase { name: string; green: number; movements: string[]; walk?: boolean }
export interface SignalController {
  id: string;
  name: string;
  kind: 'junction' | 'crosswalk';
  junctionId?: string;
  crosswalkIds: string[];
  phases: SignalPhase[];
  current: number;
  elapsed: number;
  state: 'green' | 'yellow' | 'allRed';
  pendingAdvance: boolean;
  anchor: Pt;
}

export type VehicleKind = 'through' | 'parent' | 'bus' | 'shuttle';
export type VehicleState = 'driving' | 'parked' | 'illegalParked' | 'dwelling' | 'leaving' | 'towing';

export interface StopPlan {
  edge: string;      // 정차하려는 차로
  s: number;         // 차로 위 정차 위치 (m)
  kind: 'drop' | 'gate' | 'bus' | 'turnaway';
  dropZoneId?: string;
  slot?: number;
  dwell: number;
  decided?: boolean;
}

export interface Vehicle {
  id: number;
  kind: VehicleKind;
  route: string[];
  ri: number;            // route index
  edgeId: string;
  s: number;             // m
  v: number;             // m/s
  vDesired: number;
  state: VehicleState;
  delay: number;
  stopTimer: number;
  stop?: StopPlan;
  speeder: boolean;
  cameraRoll: number;
  yieldRoll: number;
  yellowRun: boolean;
  braking: number;       // 급정거 표시 남은 시간
  stoppedFor: number;    // 연속 정지 시간 (민원 아이콘)
  child?: { grade: number; dest: 'front' | 'back'; deadline: number } | null;
  pickups?: number;      // 하교 때 태울 학생 수
  towAt?: number;
  len: number;           // m
  pos: Pt;               // 렌더용 (타일 좌표)
  heading: Pt;
  bay?: Pt;              // 드롭존에 들어가 있을 때 오프셋 위치
  counted?: boolean;     // 보호구역 과속 집계 여부
  spawnT: number;
  committed?: string;    // 진입 허가 받은 연결로
}

export type PedState = 'walking' | 'waiting' | 'crossing' | 'jaywalking' | 'arrived' | 'boarding';
export interface Pedestrian {
  id: number;
  grade: number;
  pos: Pt;
  target: Pt | null;     // 다음 타일 중심
  tile: Pt;
  dest: string;          // 목적지 필드 키
  jay: boolean;          // 무단횡단 경로를 쓰는가
  speed: number;
  baseSpeed: number;
  state: PedState;
  deadline: number;      // 게임 분
  academy: boolean;
  wait: number;
  waitRolled: boolean;
  roadTime: number;
  dart: boolean;
  noCheck: boolean;
  off: Pt;
  late: boolean;
  seen: number[];        // 이미 아찔 판정한 차량
  crossId?: string;      // 건너는 횡단보도
  helperGo?: boolean;
  dartChecked?: string;
  bus?: boolean;
  pickup?: boolean;
  nearMissT: number;     // "!" 표시 남은 시간
  src?: 'walk' | 'car' | 'bus';
}

export interface NearMiss { x: number; y: number; grade: 'minor' | 'danger' | 'severe'; t: number; clock: number; cause: string }

export interface DayStats {
  nearMiss: { minor: number; danger: number; severe: number };
  nearMissPts: NearMiss[];
  students: number;
  arrived: number;
  late: number;
  academyLate: number;
  academyStudents: number;
  carsDone: number;
  delaySum: number;
  speeding: number;
  turnedAway: number;
  illegal: number;
  tows: number;
  jaywalks: number;
  rushNearMiss: number;
  gaugeStart: Gauges;
  gaugeLog: { t: string; g: Gauges }[];
  income: { label: string; amount: number }[];
  walkHeat: Record<string, number>;
}

export interface Gauges { safety: number; punctuality: number; satisfaction: number }

export interface Schedule { g13: number; g46: number; pm12: number; pm34: number; pm56: number }

export interface Helper { id: string; crosswalkId: string; state: 'hold' | 'go'; timer: number }

export interface Crosswalk {
  id: string;
  road: string;
  segId: string;
  axis: 'x' | 'y';
  at: number;            // 도로 축을 따라 타일 좌표
  tiles: Pt[];
  ends: [Pt, Pt];        // 양쪽 보도 타일
  signalId?: string;
  raised?: boolean;
  carpet?: boolean;
  facilityId?: string;
  base?: boolean;        // 맵에 원래 있던 것
}
