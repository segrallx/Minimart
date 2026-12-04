import type { CarryDecayState } from './CarryDecaySystem.ts';
import type { WorkerFatigueState } from './WorkerFatigueSystem.ts';
import type { ThiefActor, ThiefState } from './ThiefSystem.ts';

export type ProductId = string;

/** 商品目录属于关卡数据；价格必须来自该关卡的已核验配置。 */
export interface ProductDefinition {
  name: string;
  color: string;
  price: number;
  objectType?: number;
  /** 原商品池按枚举索引读取的同时请求配额，与当前库存数量无关。 */
  demandQuota?: number;
  [sourceField: string]: unknown;
}

export type ProductCatalog = Record<ProductId, ProductDefinition>;

export interface DemandLine {
  product: ProductId;
  quantity: number;
}

/** 模拟系统与编辑器配置共享的位置模型，不依赖引擎对象。 */
export interface Point {
  x: number;
  z: number;
  y?: number;
  /** 仅角色需要携带原导航烘焙半径，普通位置不设置以沿用关卡默认。 */
  navigationRadius?: number;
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
  /** 有分区客流时固定出生客群，后续跨区采购不改变收银归属。 */
  customerGroupId?: string;
  cashierStationId?: string;
  /** 吃完但尚未到入口存放台时的真实待付金额，随顾客一起存档。 */
  pendingRestaurantPayment?: number;
  /** 交币前先提交幂等标志，恢复途中或离店状态时不能重复发钱。 */
  restaurantPaymentCreated?: boolean;
  /** 外带保留真实餐盘并使用三分之一餐费，不入座也不参与堂食逃单。 */
  restaurantTakeaway?: boolean;
  restaurantEscapeDecided?: boolean;
  /** 逃单角色保留未付款标志与金额，离场后由餐馆未付账簿接续记录。 */
  restaurantEscaped?: boolean;
  mixedShopping?: boolean;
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
  /** 所有岗位共用一份疲劳与工资状态，新增岗位不另建钱包或休息计数器。 */
  fatigue?: WorkerFatigueState;
  role: string;
  jobId: string;
  task: WorkerTask | null;
  [legacyField: string]: any;
}

export interface Station extends Point {
  id: string;
  name: string;
  kind: 'shelf' | 'plant' | 'animal' | 'machine' | 'cashier' | 'delivery';
  product: string | null;
  active: boolean;
  unlocked: boolean;
  stock: number;
  capacity: number;
  width: number;
  depth: number;
  usePoint: Point;
  customerSlots?: Slot[];
  /** 与顾客站位同序的原 SlotShelfQueueController 注视目标。 */
  lookAtPoints?: Slot[];
  /** 原 RequestShelfSlot 对站位累积的世界 X/Z 随机位移，不覆盖静态布局。 */
  customerSlotOffsets?: Point[];
  /** 平面导航近似下每个站位最近一次连通可达的投影，防止投到墙外孤岛。 */
  customerApproachPoints?: Point[];
  /** 站位坐标指纹，用于编辑关卡后清除旧世界投影。 */
  customerApproachLayoutKey?: string;
  queueSlots?: Slot[];
  /** 自定义收银队列可指定统一入队口，顾客先绕到队尾再向自己的排队槽移动。 */
  queueEntryPoint?: Point;
  inputSlots?: Slot[];
  cashOutputSlots?: Slot[];
  recipe?: Record<string, number>;
  inputs?: Record<string, number>;
  inputCapacity?: number;
  inputPoint?: Point;
  outputPoint?: Point;
  duration?: number;
  /** 单个采集设施的再生秒数；省略时沿用旧关卡的全局生长配置。 */
  regrowDuration?: number;
  autoFeedTargets?: string[];
  /** 本关显式启用背棉时，挥割产物进入角色背包，随后必须真实投到机器入口。 */
  mowToInventory?: boolean;
  autoFeedCursor?: number;
  cropPatches?: Array<Point & { id: string; readyAt: number }>;
  mowRegrowSeconds?: number;
  mowReach?: number;
  /** 所属分区用于限制配置了同区职责的员工，不改变未分区关卡。 */
  sectionId?: string;
  /** 原货架管理器的登记顺序，同类架库存相同时据此保持选择顺序。 */
  demandShelfOrder?: number;
  /** 原工厂登记表中的显式货源，例如独立的卡车生产控制器。 */
  demandSource?: boolean;
  /** 卡车行程阶段只改变车载库存，路边可取货量仍使用 stock。 */
  deliveryPhase?: 'hold' | 'departure' | 'producing' | 'return' | 'ready';
  deliveryPhaseClock?: number;
  deliveryCycleClock?: number;
  deliveryDropClock?: number;
  deliveryLoad?: number;
  deliveryLoadCapacity?: number;
  /** 设施原始导航盒集合；显式空数组表示无盒，省略时兼容旧中心包围矩形。 */
  navigationObstacles?: Array<{ id?: string; x1: number; z1: number; x2: number; z2: number }>;
  /** 显式声明需要保留净空的机器工作点；未声明的旧关保持已有碰撞。 */
  navigationAccessPoints?: Point[];
  /** 保留迁移关货架真实实体碰撞，不为内部交互锚点缩小模型边界。 */
  preserveNavigationObstacles?: boolean;
  /** 员工按源工作点就位，玩家仍使用独立服务触发区。 */
  staffPoint?: Point;
  shelfServiceEdge?: Point[];
  [legacyField: string]: any;
}

export interface GameEvent {
  type: string;
  text: string;
  time: number;
  [detail: string]: any;
}

export interface SimulationState {
  /** 视频首章开田后的单次织布教学；完成标记随存档保存，背包清空也不会重播。 */
  videoOpeningGuide?: { version: 1; loom: 'feed' | 'waiting' | 'take' | 'done' };
  /** 保存玩家各批货物与金币年龄，读档不会重置宽限时间。 */
  carryDecay?: CarryDecayState;
  /** 小偷与普通员工分离，背币和追逐状态随当前关卡独立存档。 */
  thieves?: ThiefActor[];
  thief?: ThiefState;
  /** 第二章桌况与客流随同一存档保存，避免重载后重复发钱或清空脏桌。 */
  restaurant?: import('./RestaurantSystem.ts').RestaurantState;
  /** 房间、布草和途中疗养服务归属随章节存档保存，不借用餐桌状态。 */
  clinic?: import('./ClinicSystem.ts').ClinicState;
  player: Actor;
  stations: Station[];
  customers: Customer[];
  workers: Worker[];
  unlockedStages: string[];
  hired: string[];
  /** 已分配的开局固定订单数；与成交数独立，避免同时进店或读档时重复消费前缀。 */
  openingDemandIndex?: number;
  deliveryTaskProgress?: Record<string, number>;
  deliveryTaskRewards?: string[];
  /** 保存原激活事件完成时间，使延迟地贴在读档后继续等待剩余时长。 */
  progressionCompletedAt?: Record<string, number>;
  /** 已扣款但尚未落入地贴的纸币；保存后按模拟时间继续完成，防止重复扣款。 */
  padCashInFlight?: { id: string; isJob: boolean; amount: number; arrivesAt: number }[];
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
  products: ProductCatalog;
  product(id: ProductId): ProductDefinition;
  station(id: string): Station | undefined;
  [compatibilityMember: string]: any;
}
