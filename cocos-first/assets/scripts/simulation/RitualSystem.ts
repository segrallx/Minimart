import type { Actor, Point, SimulationContext, Station, Worker } from './SimulationTypes.ts';
import { distance } from './SimulationMath.ts';

/** 场内尸体仓库有界，北门外部供给持续补缺口，不设置耗尽后卡死的外部总量。 */
export interface RitualBodySupplyDefinition {
  capacity: number;
  initial: number;
}

/** 单车在途进度随存档保存，到达才变成仓库库存，不在读档时重复配送。 */
export interface RitualBodyDeliveryState {
  active: boolean;
  elapsed: number;
  progress: number;
  sequence: number;
}

/** 视频关的服务配置；位置由 Creator 作者节点编译，旧关未声明时不启用。 */
export interface RitualDefinition {
  altarStationId: string;
  supplyStationId: string;
  product: string;
  materialPerService?: number;
  reward: number;
  firstReward?: number;
  /** 仅显式配置的祭台限制未领取落地金币；钱包和其它设施收益不占此容量。 */
  cashCapacity?: number;
  /** 只有显式配置才启用真实尸体库存和单车补给；旧关保留既有服务行为。 */
  bodySupply?: RitualBodySupplyDefinition;
  /** 北门至尸体库存堆的原生作者路线；运行只移动已保存车辆与货物。 */
  bodyDeliveryRoute?: Point[];
  /** 开场对象已在台上时首单直接包裹，后续仍从待处理堆搬入。 */
  firstBodyLoaded?: boolean;
  loadSeconds?: number;
  wrapSeconds?: number;
  /** 首单完整包裹时长独立于常规时长；省略时沿用常规加工时长。 */
  firstWrapSeconds?: number;
  outputSeconds?: number;
  transportSeconds?: number;
  serviceRadius?: number;
  inboundPoint: Point;
  tablePoint: Point;
  route: Point[];
}

export type RitualPhase = 'idle' | 'load-body' | 'wrapping' | 'coffin-output' | 'transport';

/** 校验加工时长及完整单次收益容量，避免非法配置造成瞬间跳阶段、吞料或永久停滞。 */
export function validateRitualDefinition(definition: RitualDefinition): void {
  if (definition.bodySupply) {
    const { capacity, initial } = definition.bodySupply;

    if (
      !Number.isSafeInteger(capacity) ||
      capacity <= 0 ||
      !Number.isSafeInteger(initial) ||
      initial < 0 ||
      initial > capacity
    )
      throw new Error('祭祀台 bodySupply 容量与初始库存必须为合法整数');

    const route = definition.bodyDeliveryRoute;

    if (
      !Array.isArray(route) ||
      route.length < 2 ||
      route.some(
        /** 配送必须采用可保存的有限作者坐标，不允许缺路线时凭空往库存加尸体。 */
        (point) =>
          !Number.isFinite(point.x) ||
          !Number.isFinite(point.z) ||
          (point.y !== undefined && !Number.isFinite(point.y)),
      )
    )
      throw new Error('祭祀台 bodyDeliveryRoute 至少需要两个有效作者点');
  }

  if (
    definition.cashCapacity !== undefined &&
    (!Number.isSafeInteger(definition.cashCapacity) ||
      definition.cashCapacity <= 0 ||
      definition.cashCapacity <
        Math.max(definition.reward, definition.firstReward ?? definition.reward))
  )
    throw new Error('祭祀台 cashCapacity 必须为能容纳单次收益的有限正整数');

  for (const key of [
    'loadSeconds',
    'wrapSeconds',
    'firstWrapSeconds',
    'outputSeconds',
    'transportSeconds',
  ] as const) {
    const value = definition[key];

    if (value !== undefined && (!Number.isFinite(value) || value <= 0))
      throw new Error(`祭祀台 ${key} 必须为有限正数`);
  }
}

/** 每次服务的扣料、出棺与收益标志随存档保留，恢复中间阶段不会重复提交。 */
export interface RitualState {
  phase: RitualPhase;
  timer: number;
  completed: number;
  dispatched: number;
  sequence: number;
  serviceId: string | null;
  operatorId: string | null;
  materialConsumed: boolean;
  rewardCreated: boolean;
  coffinProgress: number;
  queuedBodies: number;
  startedAt: number;
  /** 供纯表现读取的配置镜像；真实容量仍由当前关卡定义决定，读旧档时重新同步。 */
  cashCapacity?: number;
  bodyDelivery?: RitualBodyDeliveryState;
  bodyDelivered?: number;
  bodyConsumed?: number;
  bodyPreloadedAvailable?: boolean;
}

/** 消耗真实布料完成祭祀处理，再沿保存的通道送走棺材并留下可领取收益。 */
export class RitualSystem {
  readonly game: SimulationContext;

  /** 接入已有经营状态与现金系统，避免另建库存、钱包或时间源。 */
  constructor(game: SimulationContext) {
    this.game = game;

    if (this.definition) validateRitualDefinition(this.definition);
  }

  /** 仅当前关卡显式声明时读取祭祀配置，普通1201继续沿用收银服务。 */
  get definition(): RitualDefinition | undefined {
    return (this.game.levelDefinition as { ritual?: RitualDefinition }).ritual;
  }

  /** 首次进入新局时初始化；读档已有进度时直接续用原状态。 */
  get state(): RitualState | undefined {
    if (!this.definition) return undefined;

    if (!this.game.state.ritual) {
      this.game.state.ritual = {
        phase: 'idle',
        timer: 0,
        completed: 0,
        dispatched: 0,
        sequence: 0,
        serviceId: null,
        operatorId: null,
        materialConsumed: false,
        rewardCreated: false,
        coffinProgress: 0,
        queuedBodies: this.definition.bodySupply?.initial ?? 3,
        startedAt: this.game.state.time,
      } satisfies RitualState;
    }

    if (this.definition.bodySupply) this.initializeBodySupply(this.game.state.ritual);

    if (this.definition.cashCapacity !== undefined)
      this.game.state.ritual.cashCapacity = this.definition.cashCapacity;
    else delete this.game.state.ritual.cashCapacity;

    return this.game.state.ritual;
  }

  /** 旧档保留已有队列并推导历史守恒计数，新档从配置初始库存和独立台上预载体开始。 */
  private initializeBodySupply(state: RitualState): void {
    if (state.bodyDelivery) return;

    const definition = this.definition!;
    const supply = definition.bodySupply!;
    const preloaded = definition.firstBodyLoaded !== false;

    state.queuedBodies = Math.max(
      0,
      Math.min(supply.capacity, Math.floor(state.queuedBodies ?? supply.initial)),
    );

    state.bodyPreloadedAvailable = state.sequence === 0 && preloaded;
    const initialTotal = supply.initial + (preloaded ? 1 : 0);
    const preloadedAvailable = state.bodyPreloadedAvailable ? 1 : 0;

    // 兼容此前没有配送计数的旧档：不补满仓库，也不重新发放台上已消费的首具对象。
    state.bodyConsumed = Math.max(
      state.sequence,
      initialTotal - state.queuedBodies - preloadedAvailable,
    );

    state.bodyDelivered =
      state.queuedBodies + preloadedAvailable + state.bodyConsumed - initialTotal;

    state.bodyDelivery = { active: false, elapsed: 0, progress: 0, sequence: state.bodyDelivered };
  }

  /** 配送速率取常规完整服务周期，首单加速包裹不会导致北门车辆也突然加速。 */
  get bodyDeliverySeconds(): number {
    const definition = this.definition;

    return definition
      ? (definition.loadSeconds ?? 0.65) +
          (definition.wrapSeconds ?? 1.5) +
          (definition.outputSeconds ?? 0.45) +
          (definition.transportSeconds ?? 1.6)
      : 0;
  }

  /** 单车只在真实缺口时出发；在途到达才入库，满仓等待及MAX都不会复制或溢出库存。 */
  private updateBodyDelivery(state: RitualState, dt: number): void {
    const definition = this.definition!;
    const supply = definition.bodySupply;
    const delivery = state.bodyDelivery;

    if (!supply || !delivery) return;

    const duration = this.bodyDeliverySeconds;
    const route = definition.bodyDeliveryRoute!;

    if (delivery.active) {
      delivery.elapsed = Math.min(duration, delivery.elapsed + Math.max(0, dt));

      if (delivery.elapsed + 1e-8 >= duration) delivery.elapsed = duration;

      delivery.progress = Math.min(1, delivery.elapsed / duration);

      if (delivery.progress >= 1 && state.queuedBodies < supply.capacity) {
        delivery.active = false;
        state.queuedBodies++;
        state.bodyDelivered++;

        this.game._emit('ritual-body-arrived', '北门尸体送达 · 库存增加一具', {
          stationId: definition.altarStationId,
          deliveryId: `body-delivery-${delivery.sequence}`,
          amount: 1,
          queuedBodies: state.queuedBodies,
          bodyDelivered: state.bodyDelivered,
          bodyConsumed: state.bodyConsumed,
          from: route[0],
          to: route[route.length - 1],
        });
      }
    }

    if (delivery.active || state.queuedBodies >= supply.capacity || !this.hasCashSpace(state))
      return;

    delivery.active = true;
    delivery.elapsed = 0;
    delivery.progress = 0;
    delivery.sequence++;

    this.game._emit('ritual-body-depart', '北门运入一具尸体', {
      stationId: definition.altarStationId,
      deliveryId: `body-delivery-${delivery.sequence}`,
      amount: 1,
      queuedBodies: state.queuedBodies,
      bodyDelivered: state.bodyDelivered,
      bodyConsumed: state.bodyConsumed,
      seconds: duration,
      from: route[0],
      to: route[route.length - 1],
      route,
    });
  }

  /** 仅累计当前祭台已落地且未领取的实际金额，不将玩家钱包或其它柜台算进MAX。 */
  get pendingCash(): number {
    return this.game.state.cashPickups.reduce(
      /** 旧档即使单枚有不同面额也按真实金额守恒，不能只数可见网格或数组长度。 */
      (total, coin) =>
        total + (coin.cashierId === this.definition?.altarStationId ? coin.value : 0),
      0,
    );
  }

  /** 本单使用首单或常规收益，容量预检和正式发币共用同一选择，避免边界扣料不出钱。 */
  private rewardAmount(state: RitualState): number {
    const definition = this.definition!;

    return state.completed === 0
      ? (definition.firstReward ?? definition.reward)
      : definition.reward;
  }

  /** 开单和旧档恢复都要求完整一单空间，既不截短收益也不提前扣掉下一单布。 */
  private hasCashSpace(state: RitualState): boolean {
    const capacity = this.definition?.cashCapacity;

    return (
      capacity === undefined || this.pendingCash + Math.floor(this.rewardAmount(state)) <= capacity
    );
  }

  /** 提供只读暂停状态，MAX表现与验收可观察真实经营门槛而无需复制扣料规则。 */
  get cashBlocked(): boolean {
    const state = this.state;

    return !!state && !this.hasCashSpace(state);
  }

  /** 员工必须实际抵达祭台工作点；玩家锁控期间不能开启新的手动服务。 */
  private operator(altar: Station, playerControlsLocked: boolean): Actor | undefined {
    const game = this.game;
    const workPoint = altar.staffPoint || altar.usePoint;

    const staff = game.state.workers.find(
      /** 收银岗位在本关承担祭台处理，只接受明确绑定此祭台且已就位的员工。 */
      (worker) =>
        worker.role === 'cashier' &&
        (worker.cashierStationId || worker.jobId) === altar.id &&
        !game.workerFatigueSystem?.isResting(worker) &&
        distance(worker, workPoint) <= 0.35,
    );

    if (staff) return staff;

    if (playerControlsLocked) return undefined;

    const player = game.state.player;
    const native = game.playerInteractions.nativeContact(player, altar, 'service');

    if (
      native === true ||
      (native === null && distance(player, workPoint) <= (this.definition?.serviceRadius ?? 3))
    )
      return player;

    return undefined;
  }

  /** 开始服务时一次性扣除真实库存，处理期间不要求角色一直驻留。 */
  private start(state: RitualState, altar: Station, playerControlsLocked: boolean): void {
    const definition = this.definition!;
    const supply = this.game.station(definition.supplyStationId);
    const amount = definition.materialPerService ?? 1;
    const operator = this.operator(altar, playerControlsLocked);

    const firstBodyLoaded =
      state.sequence === 0 &&
      definition.firstBodyLoaded !== false &&
      (!definition.bodySupply || state.bodyPreloadedAvailable);

    if (
      !operator ||
      !supply?.active ||
      supply.stock < amount ||
      !this.hasCashSpace(state) ||
      (definition.bodySupply && !firstBodyLoaded && state.queuedBodies <= 0)
    )
      return;

    supply.stock -= amount;

    if (definition.bodySupply) {
      if (firstBodyLoaded) state.bodyPreloadedAvailable = false;
      else state.queuedBodies--;

      state.bodyConsumed++;
    } else state.queuedBodies = firstBodyLoaded ? 3 : 2;

    state.sequence++;
    state.serviceId = `ritual-${state.sequence}`;
    state.phase = firstBodyLoaded ? 'wrapping' : 'load-body';
    state.timer = 0;
    state.operatorId = operator.id;
    state.materialConsumed = true;
    state.rewardCreated = false;
    state.coffinProgress = 0;
    state.startedAt = this.game.state.time;
    operator.working = true;
    operator.yaw = Math.atan2(altar.x - operator.x, altar.z - operator.z);

    this.game._emit('ritual-start', '布料送入祭台 · 开始处理', {
      serviceId: state.serviceId,
      stationId: altar.id,
      product: definition.product,
      amount,
      from: supply,
      to: altar,
      operatorId: operator.id,
      queuedBodies: state.queuedBodies,
      bodyConsumed: state.bodyConsumed,
      preloadedBody: !!firstBodyLoaded,
    });
  }

  /** 出棺时先保存收益已生成标志，再复用落地现金；不将未领取金额提前写入钱包。 */
  private reward(state: RitualState, altar: Station): void {
    if (state.rewardCreated) return;

    const definition = this.definition!;

    const amount = this.rewardAmount(state);

    state.rewardCreated = true;
    state.completed++;
    this.game.state.served++;
    this.game.state.checkoutRevenue += amount;
    this.game._spawnCash(amount, altar);

    this.game._emit('ritual-coffin', '包裹完成 · 金棺送往金字塔', {
      serviceId: state.serviceId,
      stationId: altar.id,
      amount,
      from: definition.tablePoint,
      to: definition.route[0] || definition.tablePoint,
    });

    this.game._emit('sale', `祭祀服务 ${amount}`, {
      serviceId: state.serviceId,
      stationId: altar.id,
      amount,
      from: altar,
      to: altar,
    });
  }

  /** 按真实操作启动，按加工阶段推进；运送结束才释放祭台接收下一对象。 */
  update(dt: number, playerControlsLocked = false): void {
    const definition = this.definition;
    const state = this.state;
    const altar = definition && this.game.station(definition.altarStationId);

    if (!definition || !state || !altar?.active || this.game.state.paused) return;

    this.updateBodyDelivery(state, dt);

    const worker = this.game.state.workers.find(
      /** 服务员工的工作动画由祭台实际处理状态决定，缺料时保持待命。 */
      (entry) => entry.id === state.operatorId,
    );

    if (worker) worker.working = state.phase !== 'idle' && state.phase !== 'transport';

    if (state.phase === 'idle') {
      altar.progress = 0;
      this.start(state, altar, playerControlsLocked);

      return;
    }

    const duration =
      state.phase === 'load-body'
        ? (definition.loadSeconds ?? 0.65)
        : state.phase === 'wrapping'
          ? state.sequence === 1
            ? (definition.firstWrapSeconds ?? definition.wrapSeconds ?? 1.5)
            : (definition.wrapSeconds ?? 1.5)
          : state.phase === 'coffin-output'
            ? (definition.outputSeconds ?? 0.45)
            : (definition.transportSeconds ?? 1.6);

    if (!state.rewardCreated && !this.hasCashSpace(state)) {
      state.timer = Math.min(duration, state.timer + Math.max(0, dt));
      altar.progress = Math.min(1, state.timer / Math.max(0.001, duration));

      if (worker && state.timer >= duration) worker.working = false;

      return;
    }

    // 旧档若已进入运输却没有收益标志，补发一次后仍保留一段完整可见运送。
    if (state.phase === 'transport' && !state.rewardCreated) {
      this.reward(state, altar);
      state.timer = 0;
      state.coffinProgress = 0;
    }

    state.timer += Math.max(0, dt);
    const progress = Math.min(1, state.timer / Math.max(0.001, duration));

    altar.progress = progress;

    if (state.phase === 'transport') state.coffinProgress = progress;

    if (state.timer + 1e-8 < duration) return;

    state.timer = Math.max(0, state.timer - duration);

    if (state.phase === 'load-body') {
      state.phase = 'wrapping';

      this.game._emit('ritual-wrap', '祭台使用布料完成包裹', {
        serviceId: state.serviceId,
        stationId: altar.id,
      });
    } else if (state.phase === 'wrapping') {
      state.phase = 'coffin-output';

      this.game._emit('ritual-output', '祭台产出金棺', {
        serviceId: state.serviceId,
        stationId: altar.id,
      });
    } else if (state.phase === 'coffin-output') {
      state.phase = 'transport';
      this.reward(state, altar);
    } else {
      state.dispatched++;
      state.phase = 'idle';
      state.timer = 0;
      state.coffinProgress = 1;

      if (!definition.bodySupply) state.queuedBodies = 3;

      altar.progress = 0;

      const operator = this.game.state.workers.find(
        /** 只给这具棺材保存的实际员工计完整一轮，玩家接替不增加员工疲劳。 */
        (entry) => entry.id === state.operatorId,
      );

      if (operator)
        this.game.workerFatigueSystem?.recordCycle(operator, `ritual:${state.serviceId}`);

      this.game._emit('ritual-dispatched', '金棺进入金字塔 · 祭台准备下一轮', {
        serviceId: state.serviceId,
        stationId: altar.id,
        from: definition.route[definition.route.length - 1] || definition.tablePoint,
        dispatched: state.dispatched,
      });
    }
  }

  /** 只在背包达到本关批量或附近成熟片耗尽时启程，逐件投料必须实际到达原生输入区。 */
  private deliverMowerCotton(worker: Worker, dt: number, fields: Station[]): boolean {
    const game = this.game;

    const count = worker.inventory.filter(
      /** 割棉岗位只搬当前棉花，不消费或丢弃意外保留的其他商品。 */
      (product) => product === 'cotton',
    ).length;

    if (!count) {
      worker.mowDeliveryStationId = null;

      return false;
    }

    game.workerFatigueSystem?.beginCycle(worker);
    const batch = Math.min(worker.capacity || 30, game.config.cottonWorkerBatch ?? 12);

    const ready = fields.some(
      /** 独立再生片耗尽时先送已有棉花，避免员工背着原料长期空等。 */
      (field) =>
        field.cropPatches?.some(
          /** 使用当前模拟时间判断真实成熟，不能预支尚未再生的棉花。 */
          (patch) => patch.readyAt <= game.state.time,
        ),
    );

    if (!worker.mowDeliveryStationId && count < batch && ready) return false;

    const machines = game.state.stations.filter(
      /** 按岗位作者目标绑定选择已建织布机，满入口不会接收背包棉花。 */
      (station) =>
        station.active &&
        station.recipe?.cotton &&
        (!worker.targetStations || worker.targetStations.includes(station.id)) &&
        (station.inputs?.cotton || 0) < station.inputCapacity,
    );

    machines.sort(
      /** 当前行程固定优先已选机器，其余按输入口距离选近处，避免途中来回改目标。 */
      (a, b) =>
        Number(b.id === worker.mowDeliveryStationId) -
          Number(a.id === worker.mowDeliveryStationId) ||
        distance(worker, a.inputPoint!) - distance(worker, b.inputPoint!),
    );

    const machine = machines[0];

    if (!machine?.inputPoint) return true;

    worker.mowDeliveryStationId = machine.id;
    const point = machine.inputPoint;

    if (distance(worker, point) > 0.3) {
      if (!worker.target || distance(worker.target, point) > 0.01 || !worker.path?.length)
        game._go(worker, point);

      const before = { x: worker.x, z: worker.z };

      game._walk(worker, dt, worker.speed || 9);
      worker.moving = distance(before, worker) > 0.001;

      return true;
    }

    if (game.playerInteractions.nativeContact(worker, machine, 'input') === false) return true;

    worker.working = true;
    worker.yaw = Math.atan2(machine.x - worker.x, machine.z - worker.z);
    worker.mowDropClock = (worker.mowDropClock || 0) + dt;

    if (worker.mowDropClock + 1e-8 < game.config.workerDropOffInterval) return true;

    worker.mowDropClock = 0;

    if (count === 1) game.workerFatigueSystem?.expectCycleCompletion(worker, 'cotton');

    game._act(worker, { s: machine, kind: 'input', product: 'cotton' });

    game._emit('worker-cotton-delivered', '棉田工背棉送达织布机', {
      product: 'cotton',
      amount: 1,
      from: worker,
      to: machine,
    });

    if (!worker.inventory.includes('cotton')) {
      worker.mowDeliveryStationId = null;
      worker.target = null;
      worker.path = [];
      game.workerFatigueSystem?.recordCycle(worker);
    }

    return true;
  }

  /** 割棉岗位复用玩家挥割，当前关按配置选择背棉送机，旧自动飞料岗位保留原行为。 */
  updateMower(worker: Worker, dt: number): void {
    if (worker.role !== 'mower' || !this.definition) return;

    const game = this.game;

    if (game.workerFatigueSystem?.isResting(worker)) {
      worker.path = [];
      worker.target = null;
      worker.moving = false;
      worker.working = false;

      return;
    }

    const mowing = game.playerInteractions.mowing;
    const assigned = worker.sourceStations ?? worker.stations ?? worker.targetStations;

    const fields = game.state.stations.filter(
      /** 只选择本岗配置的已开放挥割田块，不替其他关卡新增采集职责。 */
      (station) =>
        station.active &&
        (!!station.autoFeedTargets?.length || station.mowToInventory) &&
        (!assigned || assigned.includes(station.id)) &&
        (station.mowToInventory || mowing.targets(station).length),
    );

    const carrying = fields.some(
      /** 仅新视频背棉田覆盖本岗容量，原自动送料关不被新数值影响。 */
      (field) => field.mowToInventory,
    );

    if (carrying)
      worker.capacity = Math.max(worker.capacity || 0, game.config.cottonCarryCapacity ?? 30);

    worker.moving = false;
    worker.working = false;
    const harvestedBefore = game.state.stats.harvested;

    mowing.update(
      worker,
      /** 每刀命中仍须在该田真实触发区内，离开后取消，不能隔墙远程割棉。 */
      (station: Station) =>
        game.playerInteractions.nativeContact(worker, station, 'output') !== false,
    );

    if (game.state.stats.harvested > harvestedBefore)
      game._emit('worker-mow', carrying ? '棉田工挥割背起棉花' : '棉田工挥割并自动送料', {
        workerId: worker.id,
        amount: game.state.stats.harvested - harvestedBefore,
        from: worker,
      });

    if (worker.mowing) {
      worker.working = true;

      return;
    }

    if (carrying && this.deliverMowerCotton(worker, dt, fields)) return;

    const candidates = fields.flatMap(
      /** 各片独立等待再生，未成熟片不作为员工目标。 */ (station) =>
        (station.cropPatches || [])
          .filter(
            /** 仅选择当前模拟时间已成熟的棉片。 */
            (patch) => patch.readyAt <= game.state.time,
          )
          .map(/** 保留田块引用供命中时原子扣料并分配织布机。 */ (patch) => ({ station, patch })),
    );

    candidates.sort(
      /** 优先选择最近的成熟棉片，持续收割时自然移动到尚未割过的区域。 */
      (a, b) => distance(worker, a.patch) - distance(worker, b.patch),
    );

    const candidate = candidates[0];

    if (!candidate) {
      worker.path = [];
      worker.target = null;

      return;
    }

    const { station, patch } = candidate;
    const contact = game.playerInteractions.nativeContact(worker, station, 'output');

    if (distance(worker, patch) <= (station.mowReach || 6) && contact !== false) {
      worker.path = [];
      worker.target = null;
      mowing.start(worker, station);
      worker.working = !!worker.mowing;

      if (worker.mowing) worker.yaw = worker.mowing.yaw;

      return;
    }

    const destination = game._nearestFree(patch);

    if (!worker.target || distance(worker.target, destination) > 0.01 || !worker.path?.length)
      game._go(worker, destination);

    const previous = { x: worker.x, z: worker.z };

    game._walk(worker, dt, worker.speed ?? game.config.workerSpeed ?? 12);
    worker.moving = distance(previous, worker) > 0.001;
  }
}
