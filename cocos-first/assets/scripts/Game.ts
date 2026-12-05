import { CONFIG, PRODUCTS } from './level/LevelDefaults.ts';
import { resolveLevelDefinition } from './level/LevelDefinition.ts';
import type { LevelDefinition, LevelDefinitionInput } from './level/LevelDefinition.ts';
import type {
  GameEvent,
  SimulationContext,
  SimulationState,
  Station,
  ProductCatalog,
  ProductDefinition,
} from './simulation/SimulationTypes.ts';
import { clamp, copy } from './simulation/SimulationMath.ts';
import { GroundSurfaceSystem } from './simulation/GroundSurfaceSystem.ts';
import { RestaurantSystem } from './simulation/RestaurantSystem.ts';
import { ClinicSystem } from './simulation/ClinicSystem.ts';
import { RitualSystem } from './simulation/RitualSystem.ts';
import { WorkerFatigueSystem } from './simulation/WorkerFatigueSystem.ts';
import { CarryDecaySystem } from './simulation/CarryDecaySystem.ts';
import { ThiefSystem } from './simulation/ThiefSystem.ts';
import { CheckoutSystem } from './simulation/CheckoutSystem.ts';
import { ProductionSystem } from './simulation/ProductionSystem.ts';
import { CashSystem } from './simulation/CashSystem.ts';
import { PlayerInteractionSystem } from './simulation/PlayerInteractionSystem.ts';
import { Navigation } from './simulation/Navigation.ts';
import { UnlockSystem } from './progression/UnlockSystem.ts';
import { PersistenceSystem } from './simulation/PersistenceSystem.ts';
import { DeliveryTaskSystem } from './simulation/DeliveryTaskSystem.ts';
import { CustomerAI } from './ai/CustomerAI.ts';
import { WorkerAI } from './ai/WorkerAI.ts';
import { normalizeOwnerUpgrades } from './UpgradeRules.ts';

export {
  PRODUCTS,
  CONFIG,
  RECONSTRUCTION,
  STAGES,
  JOBS,
  INITIAL_CASH,
} from './level/LevelDefaults.ts';

export { resolveLevelDefinition, createDefaultLevelDefinition } from './level/LevelDefinition.ts';
export type { LevelDefinition, LevelDefinitionInput } from './level/LevelDefinition.ts';

export interface GameOptions {
  onEvent?: (event: GameEvent) => void;
  config?: Record<string, number | null>;
  levelDefinition?: LevelDefinitionInput;
}

/** 与引擎无关的模拟入口：持有运行状态，并调度可独立验证的业务系统。 */
export class Game implements SimulationContext {
  [compatibilityMember: string]: any;
  state: SimulationState;
  config: Record<string, any>;
  levelDefinition: LevelDefinition;
  products: ProductCatalog;
  onEvent: (event: GameEvent) => void;
  groundSurfaces: GroundSurfaceSystem;
  ritualSystem: RitualSystem;
  workerFatigueSystem: WorkerFatigueSystem;
  carryDecaySystem: CarryDecaySystem;
  thiefSystem: ThiefSystem;
  restaurantSystem: RestaurantSystem;
  clinicSystem: ClinicSystem;
  checkoutSystem: CheckoutSystem;
  productionSystem: ProductionSystem;
  cashSystem: CashSystem;
  playerInteractions: PlayerInteractionSystem;
  navigation: Navigation;
  unlockSystem: UnlockSystem;
  persistence: PersistenceSystem;
  deliveryTaskSystem: DeliveryTaskSystem;
  customerAI: CustomerAI;
  workerAI: WorkerAI;
  private videoFinaleContinued = false;

  /** 绑定关卡配置与独立业务系统，并建立可直接开局的模拟状态。 */
  constructor({
    onEvent = /** 未订阅事件时安全忽略通知，保持纯模拟可独立运行。 */ () => {},
    config = {},
    levelDefinition,
  }: GameOptions = {}) {
    this.onEvent = onEvent;
    this.levelDefinition = resolveLevelDefinition(levelDefinition);
    this.products = copy(this.levelDefinition.productCatalog ?? PRODUCTS);

    for (const [id, price] of Object.entries(this.levelDefinition.balance?.productPrices || {}))
      this.products[id].price = price;

    this.config = {
      ...CONFIG,
      ...this.levelDefinition.simulation,
      ...this.levelDefinition.balance?.simulation,
      ...config,
    };

    this.groundSurfaces = new GroundSurfaceSystem(this);
    this.ritualSystem = new RitualSystem(this);
    this.workerFatigueSystem = new WorkerFatigueSystem(this);
    this.carryDecaySystem = new CarryDecaySystem(this);
    this.thiefSystem = new ThiefSystem(this);
    this.restaurantSystem = new RestaurantSystem(this);
    this.clinicSystem = new ClinicSystem(this);
    this.checkoutSystem = new CheckoutSystem(this);
    this.productionSystem = new ProductionSystem(this);
    this.cashSystem = new CashSystem(this);
    this.playerInteractions = new PlayerInteractionSystem(this);
    this.navigation = new Navigation(this);
    this.unlockSystem = new UnlockSystem(this);
    this.persistence = new PersistenceSystem(this);
    this.deliveryTaskSystem = new DeliveryTaskSystem(this);
    this.customerAI = new CustomerAI(this);
    this.workerAI = new WorkerAI(this);
    this.reset();
  }

  /** 复制关卡设施并按初始解锁链确定启用状态，避免运行过程污染编辑配置。 */
  _createStations(): Station[] {
    const opened = new Set(this.levelDefinition.initialUnlockedStages);

    return copy(this.levelDefinition.stations).map(
      /** 为每个配置设施建立本局启用状态。 */ (station) => {
        const owners = this.levelDefinition.stages.filter(
          /** 找出负责解锁当前设施的阶段。 */ (stage) => stage.stations.includes(station.id),
        );

        station.stage = owners.length ? this.levelDefinition.stages.indexOf(owners[0]) : 0;

        station.active = station.unlocked = owners.length
          ? owners.some(/** 任一所属阶段已开启即可启用设施。 */ (stage) => opened.has(stage.id))
          : !!station.active;

        return station;
      },
    );
  }

  /** 清空路径、交互焦点和节流时钟，防止重开或读档沿用上一局的临时任务。 */
  _resetTransientState() {
    this.videoFinaleContinued = false;
    this._playerPath = [];
    this._workerClock = 0;
    this._helperClock = 0;
    this._expansionFocus = null;
    this._expansionClock = 0;
    this._expansionDwell = 0;
    this._expansionCashAmount = 1;
    this._expansionIncreaseAmount = 1;
    this._expansionIncreaseClock = 0;
    this._expansionMultiplier = 1;
    this._expansionStopIncrease = false;
    this._actionClock = 0;
    this._coinClock = 0;
    this._padClock = 0;
    this._padDwell = 0;
    this._padFocusId = null;
    this._padAwaitLeave = new Set();
    this._navCache = new Map();
    this._sectionGateStates = new Map();
    this.interaction = null;
    this.deliveryTaskSystem.resetInteraction();
    this.restaurantSystem.resetInteraction();
    this.clinicSystem.resetInteraction();
  }

  /** 按关卡本金建立新局并独立记账、固定随机种子，同步导航和升级地贴。 */
  reset(): SimulationState {
    this._seed = 413;
    this._nextId = 1;
    this._spawnClock = 1;
    this._nextCoinId = 1;
    this._resetTransientState();
    const definition = this.levelDefinition;
    const startingMoney = definition.balance?.startingMoney ?? definition.startingMoney ?? 0;

    this.state = {
      player: {
        id: 'player',
        x: definition.playerSpawn.x,
        z: definition.playerSpawn.z,
        ...(definition.playerSpawn.y !== undefined ? { y: definition.playerSpawn.y } : {}),
        yaw: 0,
        inventory: [],
        moving: false,
        capacity: this.config.capacity,
      },
      version: 1,
      playerLevelXP: 0,
      currentDemandIndex: 0,
      temporaryDemandIndex: 0,
      stage: definition.initialUnlockedStages.length,
      unlockedStages: [...definition.initialUnlockedStages],
      hired: [],
      deliveryTaskProgress: {},
      deliveryTaskRewards: [],
      money: startingMoney,
      padCashInFlight: [],
      initialCash: copy(definition.initialCash),
      earned: 0,
      served: 0,
      goal: this.config.goal,
      completed: false,
      stations: this._createStations(),
      customers: [],
      workers: [],
      time: 0,
      paused: false,
      customerActivatedSlots: [],
      customerArrivalState: null,
      upgrades: {
        capacity: 0,
        speed: 0,
        cashier: 0,
        helper: 0,
      },
      upgradePads: [],
      cashPickups: [],
      checkoutRevenue: 0,
      stats: {
        startingMoney,
        initialCashCollected: 0,
        harvested: 0,
        stocked: 0,
        produced: 0,
        coinCollected: 0,
        upgradeSpent: 0,
      },
      objective: '采集番茄，送到货架，再到结算台收款',
    };

    if (definition.upgradeRules || definition.balance) normalizeOwnerUpgrades(this);

    if (definition.restaurant) this.restaurantSystem.state;

    if (definition.clinic) this.clinicSystem.state;

    this.obstacles = this.navigation.buildObstacles();
    this._syncUpgradePads();
    this.groundSurfaces.update();
    this._restoreVideoOpeningGuide();
    this._emit('reset', '新的一天，开始营业');

    return this.state;
  }

  /** 发送带当前模拟时刻的业务事件，让表现层按真实发生时间播放动作。 */
  _emit(type: string, text: string, extra: Record<string, any> = {}) {
    // 收发货物前核对背负批次年龄，同帧转移也不会把旧货物变新；金币不计龄。
    this.carryDecaySystem?.observeEvent();
    this._observeVideoOpeningGuide(type, extra);

    this.onEvent({
      type,
      text,
      ...extra,
      time: this.state.time,
    });
  }

  /** 恢复首章单次织布教学，旧档仅在已有生产、取布或后期经营证据时向前迁移。 */
  _restoreVideoOpeningGuide(): void {
    if (this.levelDefinition.datasetRoot !== 'mm/unity-egypt1201-video') return;

    const saved = this.state.videoOpeningGuide;

    if (saved?.version === 1 && ['feed', 'waiting', 'take', 'done'].includes(saved.loom)) return;

    const loom = this.station('u140');
    const opened = this.station('u142')?.active || this.state.unlockedStages.includes('build-142');
    const produced = this.state.stats?.produced || 0;

    const initialCloth =
      this.levelDefinition.stations.find(
        /** 旧档补货计数只扣除本关真实初始布卷，不把历史初始量硬编码为另一版本。 */
        (station) => station.id === 'u140',
      )?.stock || 0;

    const progressed = this.state.unlockedStages.some(
      /** 首章初始三设施与开田之外的建设均已越过这段教学。 */
      (id) => !['build-145', 'build-140', 'build-11', 'build-142'].includes(id),
    );

    const automated = this.state.hired.some(
      /** 生产与搬布岗位已接手时不向旧档重新插入手动教学。 */
      (id) => id === 'cotton-mower' || id === 'worker-3',
    );

    const taken =
      produced > 0 &&
      (this.state.player.inventory.includes('cloth') ||
        (loom?.stock || 0) < produced ||
        (this.state.stats?.stocked || 0) > initialCloth);

    this.state.videoOpeningGuide = {
      version: 1,
      loom:
        opened && (progressed || automated || taken)
          ? 'done'
          : opened && produced > 0 && (loom?.stock || 0) > 0
            ? 'take'
            : opened && (loom?.processing || (loom?.inputs?.cotton || 0) > 0)
              ? 'waiting'
              : 'feed',
    };
  }

  /** 用真实投棉、出布和玩家取布事件推进教学，完成后任何清包或循环生产都不能重开。 */
  _observeVideoOpeningGuide(type: string, event: Record<string, any>): void {
    const guide = this.state.videoOpeningGuide;

    if (!guide || guide.loom === 'done') return;

    if (!this.station('u142')?.active && !this.state.unlockedStages.includes('build-142')) return;

    if (
      type === 'input' &&
      event.product === 'cotton' &&
      event.from?.id === this.state.player.id &&
      event.to?.id === 'u140' &&
      guide.loom === 'feed'
    )
      guide.loom = 'waiting';
    else if (type === 'produced' && event.product === 'cloth' && event.to?.id === 'u140')
      guide.loom = 'take';
    else if (
      type === 'pickup' &&
      event.product === 'cloth' &&
      event.from?.id === 'u140' &&
      event.to?.id === this.state.player.id &&
      guide.loom === 'take'
    )
      guide.loom = 'done';
  }

  /** 推进固定种子的线性同余序列，使相同操作下的客流选择可重复验证。 */
  _random(): number {
    this._seed = (Math.imul(1664525, this._seed) + 1013904223) >>> 0;

    return this._seed / 4294967296;
  }

  /** 按稳定设施标识查找运行状态，缺失时保留 undefined 供调用方判断。 */
  station(id: string): Station | undefined {
    return this.state.stations.find(
      /** 匹配调用方指定的设施标识。 */ (station) => station.id === id,
    );
  }

  /** 查询当前关卡的商品定义；未知标识直接报错，避免默用其他店铺的售价。 */
  product(id: string): ProductDefinition {
    const definition = this.products[id];

    if (!definition) throw new Error(`Unknown product ${id} in level ${this.levelDefinition.id}`);

    return definition;
  }

  /** 结束提示未取消前冻结视频关；继续经营只作用于本次载入，不撤销通关记录。 */
  get videoFinaleStopped(): boolean {
    return (
      !!this.state.completed && !!this.unlockSystem.videoFinaleStageId && !this.videoFinaleContinued
    );
  }

  /** 取消通关后的重开确认时恢复经营；保留主动暂停、终点付款及已完成标记。 */
  resumeVideoFinale(): void {
    const finale = this.unlockSystem.videoFinaleStageId;

    if (!this.state.completed || !finale || !this.state.unlockedStages.includes(finale)) return;

    this.videoFinaleContinued = true;
  }

  /** 固定顺序推进经营；结束确认前暂停，取消后照常调度移动、AI、生产和结算。 */
  update(
    dt: number,
    input: {
      x?: number;
      z?: number;
      controlsLocked?: boolean;
    } = { x: 0, z: 0 },
  ) {
    if (this.state.paused || this.videoFinaleStopped) return;

    dt = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);
    this.state.time += dt;
    this.unlockSystem.settlePadCash();

    if (this.videoFinaleStopped) return;

    const controlsLocked = !!input.controlsLocked;

    if (controlsLocked) this.cancelMove();
    else this.playerInteractions.movePlayer(dt, input);

    this.groundSurfaces.update();
    this.workerFatigueSystem.update(dt, controlsLocked);

    // 初始纸钞是独立碰撞入口，原玩家 Update 的锁控早退不应阻断其收取。
    this._updateInitialCash(dt);

    if (!controlsLocked) this._updateExpansionPads(dt);

    if (this.videoFinaleStopped) return;

    this._updateProduction(dt);
    this._updateCheckouts(dt);

    if (
      !this.levelDefinition.ritual &&
      !this.levelDefinition.restaurant &&
      !this.levelDefinition.clinic
    )
      this._updateCustomers(dt);

    this._updateWorkers(dt);
    this.groundSurfaces.update();
    this.ritualSystem.update(dt, controlsLocked);
    this.restaurantSystem.update(dt, controlsLocked);
    this.clinicSystem.update(dt, controlsLocked);

    if (!controlsLocked) {
      this._updateCashPickups(dt);
      this._updateUpgradePads(dt);
    }

    if (
      !this.levelDefinition.ritual &&
      !this.levelDefinition.restaurant &&
      !this.levelDefinition.clinic
    )
      this._updateCustomerPopulation();

    if (!controlsLocked) this.playerInteractions.interact(dt);

    this.unlockSystem.updateObjective();
    this.deliveryTaskSystem.updateObjective();

    if (this.levelDefinition.ritual) this.updateRitualObjective();

    this.restaurantSystem.updateObjective();
    this.clinicSystem.updateObjective();

    // 先处理小偷和可追回金币，再按实际背负年龄扣掉过期货物，账本始终只有一套。
    this.thiefSystem.update(dt, controlsLocked);
    this.carryDecaySystem.update(dt);
  }

  /** 视频关按真实库存和已完成投资给出一个目标，不套用普通店的番茄教学。 */
  private updateRitualObjective(): void {
    const state = this.state;
    const ritual = this.levelDefinition.ritual!;
    const supply = this.station(ritual.supplyStationId);

    if (!state.served) {
      state.objective =
        !supply?.stock && !state.ritual?.materialConsumed
          ? state.player.inventory.includes(ritual.product)
            ? '把布卷送到祭台供应处'
            : '取走织布机旁的启动布卷'
          : '走到祭台工作位处理，金棺会沿通道送走';

      return;
    }

    if (!state.unlockedStages.includes('build-142')) {
      state.objective =
        state.money < 20 ? '领取祭台旁的金币，开垦棉田' : '走到20金币地贴，开垦棉田';

      return;
    }

    const job = ['worker-4', 'cotton-mower', 'worker-3'].find(
      /** 服务、原料与运输依次减负，岗位真实完成后才转向下一项。 */
      (id) => !state.hired.includes(id),
    );

    const option =
      job &&
      this.jobs.find(
        /** 文案读取当前真实费用，允许作者在Creator中继续配平。 */ (item) => item.id === job,
      );

    state.objective = option
      ? `持续供布并收钱，招聘${option.name} · ${option.remaining}金币`
      : state.unlockedStages.includes('video-expansion')
        ? '祭台、棉田与运输已分工，继续经营和扩张'
        : '第一条生产链已运转，前往50金币扩张地贴';
  }

  // 为既有表现层、编辑工具与回归验证保留兼容入口，业务实现仍由各独立系统维护。
  /** 保留旧调用入口，由结算系统统一判断启用柜台的队首顾客是否就位。 */
  _cashierReady(s: any) {
    return this.checkoutSystem.cashierReady(s);
  }

  /** 保留旧结账入口，由结算系统幂等启动打包付款流程。 */
  _pay(s: any) {
    return this.checkoutSystem.pay(s);
  }

  /** 保留逐帧结算入口，将排队服务计时交由结算系统维护。 */
  _updateCheckouts(dt: number) {
    return this.checkoutSystem.updateCheckouts(dt);
  }

  /** 保留逐帧生产入口，将原料消耗和产出计时交由生产系统维护。 */
  _updateProduction(dt: number) {
    return this.productionSystem.updateProduction(dt);
  }

  /** 保留现金重排入口，由现金系统按柜台槽位同步剩余钞票的位置和层数。 */
  _cashSlotLayout(cashier: any) {
    return this.cashSystem.cashSlotLayout(cashier);
  }

  /** 保留收入落地入口，由现金系统将金额分配到指定收银台。 */
  _spawnCash(amount: number, cashier: any) {
    return this.cashSystem.spawnCash(amount, cashier);
  }

  /** 保留起始现金触发检测入口，统一使用现金系统的空间规则。 */
  _insideInitialCashTrigger(player: any, cash: any) {
    return this.cashSystem.insideInitialCashTrigger(player, cash);
  }

  /** 保留起始现金更新入口，由现金系统按帧检测拾取并记账。 */
  _updateInitialCash(dt: number) {
    return this.cashSystem.updateInitialCash(dt);
  }

  /** 供现有交互判断指定收银台的取钱范围，几何规则由现金系统维护。 */
  _insideCashPickupTrigger(player: any, cashierId: string) {
    return this.cashSystem.insideCashPickupTrigger(player, cashierId);
  }

  /** 保留现金拾取更新入口，将取钱节奏和钱包变动交给现金系统。 */
  _updateCashPickups(dt: number) {
    return this.cashSystem.updateCashPickups(dt);
  }

  /** 保留角色容量查询入口，默认检查玩家，规则由交互系统统一维护。 */
  _hasCapacity(actor: any = this.state.player) {
    return this.playerInteractions.hasCapacity(actor);
  }

  /** 保留指定商品出包入口，避免玩家与员工各自实现库存扣除。 */
  _takeInventory(actor: any, p: any) {
    return this.playerInteractions.takeInventory(actor, p);
  }

  /** 供既有调用方获取角色当前可执行动作，动作筛选统一交给交互系统。 */
  _actions(actor: any) {
    return this.playerInteractions.actions(actor);
  }

  /** 保留动作执行入口，由交互系统同时更新库存、设施和业务事件。 */
  _act(actor: any, action: any) {
    return this.playerInteractions.act(actor, action);
  }

  /** 保留丢弃入口；可限定商品，未指定时由交互系统处理全部携带物。 */
  discardInventory(product: string | null = null) {
    return this.playerInteractions.discardInventory(product);
  }

  /** 保留点击移动入口，由导航系统建立玩家前往目标的路径。 */
  moveTo(x: number, z: number) {
    return this.navigation.moveTo(x, z);
  }

  /** 保留取消移动入口，由导航系统清除玩家的自动行走任务。 */
  cancelMove() {
    return this.navigation.cancelMove();
  }

  /** 供现有工具按角色半径查询通行性，碰撞规则集中在导航系统。 */
  isWalkable(x: number, z: number, r: number = this.config.radius) {
    return this.navigation.isWalkable(x, z, r);
  }

  /** 保留角色位移入口，由导航系统处理障碍和有效移动距离。 */
  _move(actor: any, dx: number, dz: number) {
    return this.navigation.move(actor, dx, dz);
  }

  /** 供显式定位与验证工具重置玩家位置，由导航系统统一处理落点和路径。 */
  teleport(x: number, z: number) {
    return this.navigation.teleport(x, z);
  }

  /** 保留目标修正入口，由导航系统寻找候选点附近可通行的位置。 */
  _nearestFree(point: any, radius?: number) {
    return this.navigation.nearestFree(point, radius);
  }

  /** 保留路径查询接口，使表现层与验证工具复用同一套寻路规则。 */
  findPath(from: any, to: any) {
    return this.navigation.findPath(from, to);
  }

  /** 保留两点直达检测接口，由导航系统判断线段是否穿过障碍。 */
  _clearLine(a: any, b: any, radius?: number) {
    return this.navigation.clearLine(a, b, radius);
  }

  /** 保留角色寻路入口，由导航系统设置或复用角色前往目标的任务。 */
  _go(actor: any, target: any) {
    return this.navigation.go(actor, target);
  }

  /** 保留角色沿路径行走入口，速度与帧时由导航系统统一换算。 */
  _walk(actor: any, dt: number, speed: number) {
    return this.navigation.walk(actor, dt, speed);
  }

  /** 供既有界面读取当前经营等级，等级计算仍由解锁系统负责。 */
  get rank() {
    return this.unlockSystem.rank;
  }

  /** 供既有界面读取升级选项，费用与可用条件仍由解锁系统负责。 */
  get upgrades() {
    return this.unlockSystem.upgrades;
  }

  /** 保留解锁前置条件查询入口，设施和员工的与、或依赖由解锁系统统一判断。 */
  _requirements(req: string[], anyReq: string[] = []) {
    return this.unlockSystem.requirements(req, anyReq);
  }

  /** 保留扩建设施列表接口，列表状态由解锁系统根据当前进度生成。 */
  get expansions() {
    return this.unlockSystem.expansions;
  }

  /** 保留旧版解锁列表名称，避免既有界面与验证工具绕过解锁系统。 */
  get unlocks() {
    return this.unlockSystem.unlocks;
  }

  /** 供既有界面读取员工岗位及雇佣状态，岗位规则集中在解锁系统。 */
  get jobs() {
    return this.unlockSystem.jobs;
  }

  /** 经营完成事件与建设百分比独立；只按当前关卡真实地贴和岗位统计，不含世界图蓝图。 */
  get constructionCompletion() {
    const completedCount =
      this.levelDefinition.stages.filter(
        /** 仅统计当前关卡定义中已经开放的建设地贴。 */ (stage) =>
          this.state.unlockedStages.includes(stage.id),
      ).length +
      this.levelDefinition.jobs.filter(
        /** 招聘地贴同属原进度分母，按岗位完成记录计数。 */ (job) =>
          this.state.hired.includes(job.id),
      ).length;

    const total = this.levelDefinition.stages.length + this.levelDefinition.jobs.length;

    return {
      completedCount,
      total,
      ratio: total ? completedCount / total : 1,
      completed: completedCount === total,
    };
  }

  /** 为界面和世界标记提供当前关卡任务进度，不在视图里重复计算完成条件。 */
  get deliveryTasks() {
    return this.deliveryTaskSystem.tasks;
  }

  /** 保留主动解锁接口，由解锁系统校验条件并处理付款。 */
  unlock(id: string) {
    return this.unlockSystem.unlock(id);
  }

  /** 保留内部阶段开启入口，由解锁系统集中激活阶段所属设施。 */
  _openStage(id: string) {
    return this.unlockSystem.openStage(id);
  }

  /** 保留主动雇佣接口，由解锁系统校验依赖并处理雇佣费用。 */
  hire(id: string) {
    return this.unlockSystem.hire(id);
  }

  /** 保留雇佣落地入口，由解锁系统统一建立员工运行状态。 */
  _applyHire(id: string) {
    return this.unlockSystem.applyHire(id);
  }

  /** 保留升级地贴同步入口，使旧调用方使用解锁系统生成的当前选项。 */
  _syncUpgradePads() {
    return this.unlockSystem.syncUpgradePads();
  }

  /** 保留升级落地入口并传递操作来源，使费用和事件归属保持一致。 */
  _applyUpgrade(id: string, source: string = 'menu') {
    return this.unlockSystem.applyUpgrade(id, source);
  }

  /** 保留菜单升级接口，条件校验与执行统一交给解锁系统。 */
  upgrade(id: string) {
    return this.unlockSystem.upgrade(id);
  }

  /** 保留升级地贴逐帧入口，由解锁系统维护驻留、分批付款和离开再触发。 */
  _updateUpgradePads(dt: number) {
    return this.unlockSystem.updateUpgradePads(dt);
  }

  /** 保留扩建地贴逐帧入口，由解锁系统维护驻留付款和前置依赖。 */
  _updateExpansionPads(dt: number) {
    return this.unlockSystem.updateExpansionPads(dt);
  }

  /** 保留存档导出接口，由持久化系统统一生成可保存的运行数据。 */
  serialize() {
    return this.persistence.serialize();
  }

  /** 保留指定存储和键名的保存接口，序列化与失败处理集中在持久化系统。 */
  save(storage: any, key: string = 'minimart-first-cocos-v1') {
    return this.persistence.save(storage, key);
  }

  /** 保留存档载入接口，由持久化系统校验并按当前关卡配置恢复运行数据。 */
  load(data: unknown) {
    const loaded = this.persistence.load(data);

    if (loaded) this.groundSurfaces.update();

    return loaded;
  }

  /** 保留从指定存储恢复的入口，读取与兼容处理统一交给持久化系统。 */
  restore(storage: any, key: string = 'minimart-first-cocos-v1') {
    return this.persistence.restore(storage, key);
  }

  /** 供界面与验证工具取得状态快照，避免调用方自行拼接内部状态。 */
  snapshot() {
    return this.persistence.snapshot();
  }

  /** 保留顾客创建入口；可指定初始客流槽，顾客状态统一由顾客 AI 建立。 */
  _spawnCustomer(initialSlot: any = null) {
    return this.customerAI.spawnCustomer(initialSlot);
  }

  /** 保留客流补位入口，由顾客 AI 按已解锁的客流槽控制人数。 */
  _updateCustomerPopulation() {
    return this.customerAI.updateCustomerPopulation();
  }

  /** 保留顾客出口查询入口，出口选择规则统一交给顾客 AI。 */
  _exitPoint(c: any) {
    return this.customerAI.exitPoint(c);
  }

  /** 保留购物需求分配入口，由顾客 AI 按当前经营进度选择需求。 */
  _assignDemand(c: any) {
    return this.customerAI.assignDemand(c);
  }

  /** 保留未完成购物需求查询入口，使旧调用方复用顾客 AI 的统计。 */
  _remainingDemand(c: any) {
    return this.customerAI.remainingDemand(c);
  }

  /** 保留货架站位占用查询入口，由顾客 AI 排除其他顾客的预约。 */
  _shelfSlotFree(s: any, index: any, customerId: any) {
    return this.customerAI.shelfSlotFree(s, index, customerId);
  }

  /** 保留释放货架预约的入口，避免顾客离开后留下占位状态。 */
  _releaseShelf(c: any) {
    return this.customerAI.releaseShelf(c);
  }

  /** 保留选架入口，由顾客 AI 结合需求、库存和可用站位挑选目标。 */
  _selectShelf(c: any) {
    return this.customerAI.selectShelf(c);
  }

  /** 保留进入收银队列入口，由顾客 AI 维护排队状态与目标收银台。 */
  _queue(c: any) {
    return this.customerAI.queue(c);
  }

  /** 保留排队目标查询入口，由顾客 AI 将队列顺序映射为实际站位。 */
  _queueTarget(c: any, s: any) {
    return this.customerAI.queueTarget(c, s);
  }

  /** 保留顾客耐心重置入口，由顾客 AI 统一初始化等待计时。 */
  _resetPatience(c: any) {
    return this.customerAI.resetPatience(c);
  }

  /** 保留购物等待计时入口，由顾客 AI 决定缺货等待是否超时。 */
  _updateItemPatience(c: any, dt: number) {
    return this.customerAI.updateItemPatience(c, dt);
  }

  /** 保留顾客逐帧入口，将购物、排队及离店状态机交给顾客 AI。 */
  _updateCustomers(dt: number) {
    return this.customerAI.updateCustomers(dt);
  }

  /** 保留指定商品来源查询入口，员工取货范围统一由员工 AI 维护。 */
  _sources(product: string | null) {
    return this.workerAI.sources(product);
  }

  /** 保留员工任务选择入口，由员工 AI 按岗位与现场供需安排工作。 */
  _workerTask(w: any) {
    return this.workerAI.workerTask(w);
  }

  /** 保留任务剩余容量查询入口，由员工 AI 判断搬运目标还能接收多少商品。 */
  _workerRoom(task: any) {
    return this.workerAI.workerRoom(task);
  }

  /** 保留员工送货切换入口，由员工 AI 为随身货物建立送达任务并重规划路径。 */
  _workerDelivery(w: any) {
    return this.workerAI.workerDelivery(w);
  }

  /** 保留员工逐帧入口，将岗位决策、移动和搬运节奏交给员工 AI。 */
  _updateWorkers(dt: number) {
    return this.workerAI.updateWorkers(dt);
  }
}
