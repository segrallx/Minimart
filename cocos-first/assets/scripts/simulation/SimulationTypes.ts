export type ProductId = string;

export interface DemandLine {
  product: ProductId;
  quantity: number;
}

/** 模拟系统与编辑器配置共享的位置模型，不依赖引擎对象。 */
export interface Point {
  x: number;
  z: number;
  y?: number;
}

export interface Slot extends Point {
  id?: string | number;
  name?: string;
  position?: number[];
  rotation?: number[];
  scale?: number[];
}

export interface Actor extends Point {
  id: string;
  yaw: number;
  inventory: string[];
  capacity?: number;
  speed?: number;
  path?: Point[];
  target?: Point | null;
  moving?: boolean;
  [legacyField: string]: any;
}

export interface Customer extends Point {
  id: string;
  yaw: number;
  phase: string;
  basket: string[];
  desired: number;
  demand: Array<{
    product: string;
    quantity: number;
  }> | null;
  path: Point[];
  target: Point | null;
  [legacyField: string]: any;
}

export interface WorkerTask {
  phase: 'fetch' | 'deliver';
  point: Point;
  dest: string;
  product: string;
  source?: string;
  delivery?: Point;
  priority?: number;
}

export interface Worker extends Actor {
  role: string;
  jobId: string;
  task: WorkerTask | null;
  [legacyField: string]: any;
}

export interface Station extends Point {
  id: string;
  name: string;
  kind: 'shelf' | 'plant' | 'animal' | 'machine' | 'cashier';
  product: string | null;
  active: boolean;
  unlocked: boolean;
  stock: number;
  capacity: number;
  width: number;
  depth: number;
  usePoint: Point;
  customerSlots?: Slot[];
  queueSlots?: Slot[];
  inputSlots?: Slot[];
  cashOutputSlots?: Slot[];
  recipe?: Record<string, number>;
  inputs?: Record<string, number>;
  inputCapacity?: number;
  inputPoint?: Point;
  outputPoint?: Point;
  duration?: number;
  [legacyField: string]: any;
}

export interface GameEvent {
  type: string;
  text: string;
  time: number;
  [detail: string]: any;
}

export interface SimulationState {
  player: Actor;
  stations: Station[];
  customers: Customer[];
  workers: Worker[];
  unlockedStages: string[];
  hired: string[];
  money: number;
  time: number;
  paused: boolean;
  [legacyField: string]: any;
}

/**
 * 系统通过门面的兼容 API 调用规则，使其独立于 Cocos，
 * 并可复用确定性的 Game 测试数据。已知实体在上方声明类型；
 * 扩展索引保留已核对的历史计数器和下划线兼容方法，以支持渐进迁移。
 */
export interface SimulationContext {
  state: SimulationState;
  config: Record<string, any>;
  levelDefinition: import('../level/LevelDefinition.ts').LevelDefinition;
  onEvent: (event: GameEvent) => void;
  station(id: string): Station | undefined;
  [compatibilityMember: string]: any;
}
