import type {
  Actor,
  Customer,
  Point,
  SimulationContext,
  Station,
  Worker,
} from './SimulationTypes.ts';
import { copy, distance } from './SimulationMath.ts';
import { isCurrencyInventoryProduct } from './InventoryRules.ts';

/** 餐桌的业务点由 Creator 原生作者节点保存，现金与服务位置互相独立。 */
export interface RestaurantTableDefinition {
  id: string;
  stationId: string;
  seatPoint: Point;
  servicePoint: Point;
  cleanPoint: Point;
  cashPoint: Point;
}

/** 每个垃圾桶独立保存输入范围和开放阶段，可在餐馆尚未扩张时用于第一章。 */
export interface TrashBinDefinition {
  id: string;
  requiresStage?: string;
  point: Point;
  area: Point[];
  dropPoint: Point;
}

/** 第二章显式启用双原料餐馆，未声明该配置的旧店不执行新规则。 */
export interface RestaurantDefinition {
  requiresStage: string;
  kitchenStationId: string;
  /** 显式配置时所有餐费落到入口统一现金台；旧配置省略时仍按桌出币。 */
  cashStationId?: string;
  tomatoFieldId: string;
  eggStationIds: string[];
  product: string;
  spawnPoint: Point;
  exitPoint: Point;
  waitingPoints: Point[];
  tables: RestaurantTableDefinition[];
  cookSeconds?: number;
  eatSeconds?: number;
  cleanSeconds?: number;
  waitSeconds?: number;
  /** 入座后的等餐耐心独立计时，不沿用入口等位已耗掉的时间。 */
  mealWaitSeconds?: number;
  spawnSeconds?: number;
  maxCustomers?: number;
  mealPrice?: number;
  /** 堂食顾客实际到入口后才抽取一次逃单，外带顾客不参与。 */
  escapeChance?: number;
  escapeSpeedMultiplier?: number;
  /** 玩家垃圾桶输入区由作者逐点保存，丢弃站位和桶内落点各自独立。 */
  trashBin?: { point: Point; area: Point[]; dropPoint: Point };
  /** 附加桶不继承餐馆门控，只遵守自身阶段，兼容旧单桶配置与存档。 */
  trashBins?: TrashBinDefinition[];
}

/** 一桌一次只容纳一个订单，垃圾和清理进度始终与现金独立保存。 */
export interface RestaurantTableState {
  id: string;
  phase: 'clean' | 'reserved' | 'waiting' | 'eating' | 'dirty' | 'cleaning';
  customerId: string | null;
  timer: number;
  dirtyAt: number;
  cleanerId: string | null;
}

/** 原料仍存在设施或背包内，本状态只保存餐桌、客流与已发生的教学事实。 */
export interface RestaurantState {
  tables: RestaurantTableState[];
  spawnClock: number;
  nextCustomer: number;
  served: number;
  angryLeft: number;
  firstCooked: boolean;
  firstSupplied: boolean;
  firstCleaned: boolean;
  /** 逃单保留未付账目，角色离场或读档也不能把这笔收入补发给玩家。 */
  unpaidLedger?: Array<{ customerId: string; amount: number; time: number }>;
  escapedCount?: number;
  takeawayServed?: number;
}

/** 拒绝无效时长和重复桌号，避免存档恢复后重复预约或加工时序失去边界。 */
export function validateRestaurantDefinition(definition: RestaurantDefinition): void {
  for (const key of [
    'cookSeconds',
    'eatSeconds',
    'cleanSeconds',
    'waitSeconds',
    'mealWaitSeconds',
    'spawnSeconds',
  ] as const) {
    const value = definition[key];

    if (value !== undefined && (!Number.isFinite(value) || value <= 0))
      throw new Error(`餐馆 ${key} 必须为有限正数`);
  }

  if (
    definition.maxCustomers !== undefined &&
    (!Number.isSafeInteger(definition.maxCustomers) || definition.maxCustomers < 0)
  )
    throw new Error('餐馆 maxCustomers 必须为非负整数');

  if (
    definition.mealPrice !== undefined &&
    (!Number.isSafeInteger(definition.mealPrice) || definition.mealPrice <= 0)
  )
    throw new Error('餐馆 mealPrice 必须为正整数');

  if (
    !definition.tables.length ||
    definition.tables.some(
      /** 空标识无法稳定绑定作者节点和存档桌况，必须在开局前拒绝。 */ (table) =>
        !table.id || !table.stationId,
    ) ||
    new Set(definition.tables.map(/** 每张桌必须有独立稳定状态键。 */ (table) => table.id)).size !==
      definition.tables.length ||
    new Set(definition.tables.map(/** 现金与建设标识也必须逐桌独立。 */ (table) => table.stationId))
      .size !== definition.tables.length
  )
    throw new Error('餐馆餐桌标识不可为空或重复');

  if (
    definition.cashStationId !== undefined &&
    (typeof definition.cashStationId !== 'string' ||
      !definition.cashStationId.trim() ||
      definition.tables.some(
        /** 统一现金台必须是独立设施，不能复用餐桌状态或普通货架身份。 */
        (table) => table.stationId === definition.cashStationId,
      ))
  )
    throw new Error('餐馆统一现金台必须使用独立且非空的设施标识');

  if (
    definition.escapeChance !== undefined &&
    (!Number.isFinite(definition.escapeChance) ||
      definition.escapeChance < 0 ||
      definition.escapeChance > 1)
  )
    throw new Error('餐馆 escapeChance 必须为零到一之间的有限概率');

  if (
    definition.escapeSpeedMultiplier !== undefined &&
    (!Number.isFinite(definition.escapeSpeedMultiplier) || definition.escapeSpeedMultiplier <= 0)
  )
    throw new Error('餐馆 escapeSpeedMultiplier 必须为有限正数');

  const trashBins = [
    ...(definition.trashBin ? [{ id: 'restaurant-trash-bin', ...definition.trashBin }] : []),
    ...(definition.trashBins || []),
  ];

  const trashIds = new Set<string>();

  for (const bin of trashBins) {
    if (!bin.id || trashIds.has(bin.id)) throw new Error('垃圾桶ID必须非空且不重复');

    trashIds.add(bin.id);

    if (!Array.isArray(bin.area) || bin.area.length < 3 || !bin.point || !bin.dropPoint)
      throw new Error('垃圾桶必须有独立站位、落点和至少三个区域顶点');
  }

  for (const point of [
    definition.spawnPoint,
    definition.exitPoint,
    ...definition.waitingPoints,
    ...trashBins.flatMap(
      /** 各章垃圾桶均需真实作者坐标，不允许缺失坐标静默变成地图原点。 */
      (bin) => [bin.point, bin.dropPoint, ...bin.area],
    ),
    ...definition.tables.flatMap(
      /** 所有业务点都来自作者场景，非法坐标不可静默投影到地图外。 */
      (table) => [table.seatPoint, table.servicePoint, table.cleanPoint, table.cashPoint],
    ),
  ]) {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.z))
      throw new Error('餐馆业务点坐标必须有限');
  }
}

/** 复用玩家、员工、寻路、库存和落地金币，补齐堂食、清桌与三岗协作。 */
export class RestaurantSystem {
  private kitchenWorking = false;
  readonly game: SimulationContext;
  private discardClock = 0;
  private discardBinId: string | null = null;

  /** 持有同一经营上下文，避免另建背包、计时或钱币实现。 */
  constructor(game: SimulationContext) {
    this.game = game;

    if (this.definition) {
      validateRestaurantDefinition(this.definition);

      const ids = [
        this.definition.kitchenStationId,
        ...(this.definition.cashStationId ? [this.definition.cashStationId] : []),
        this.definition.tomatoFieldId,
        ...this.definition.eggStationIds,
        ...this.definition.tables.map(
          /** 设施引用必须指向当前关卡，不能跨章跨店借用未知ID。 */ (table) => table.stationId,
        ),
      ];

      if (
        ids.some(
          /** 静态定义先于动态状态建立，引用核对只读取当前关卡配置。 */ (id) =>
            !game.levelDefinition.stations.some(
              /** 每个餐馆设施引用都应有实际作者设施。 */ (station) => station.id === id,
            ),
        )
      )
        throw new Error('餐馆引用了当前关卡中不存在的设施');
    }
  }

  /** 从当前关卡读取餐馆配置，第一章仅保留原有祭祀流程。 */
  get definition(): RestaurantDefinition | undefined {
    return this.game.levelDefinition.restaurant;
  }

  /** 首次初始化或旧第一章档升级时补齐餐馆状态，不改动既有经营数据。 */
  get state(): RestaurantState | undefined {
    const definition = this.definition;

    if (!definition) return undefined;

    if (!this.game.state.restaurant) {
      this.game.state.restaurant = {
        tables: definition.tables.map(
          /** 每张作者桌拥有独立生命周期和独立清理进度。 */ (table) => ({
            id: table.id,
            phase: 'clean',
            customerId: null,
            timer: 0,
            dirtyAt: 0,
            cleanerId: null,
          }),
        ),
        spawnClock: definition.spawnSeconds ?? 5,
        nextCustomer: 1,
        served: 0,
        angryLeft: 0,
        firstCooked: false,
        firstSupplied: false,
        firstCleaned: false,
        unpaidLedger: [],
        escapedCount: 0,
        takeawayServed: 0,
      };
    }

    this.game.state.restaurant.unpaidLedger ??= [];
    this.game.state.restaurant.escapedCount ??= 0;
    this.game.state.restaurant.takeawayServed ??= 0;

    return this.game.state.restaurant;
  }

  /** 地区解锁之前即使作者场景完整可见，也不生成顾客或启用餐馆交互。 */
  get active(): boolean {
    return (
      !!this.definition && this.game.state.unlockedStages.includes(this.definition.requiresStage)
    );
  }

  /** 餐桌不接受通用货架补货；餐馆独立使用服务位送餐和清理。 */
  isTable(stationId: string): boolean {
    return !!this.definition?.tables.some(
      /** 稳定设施标识避免把普通店的同名货架当餐桌。 */ (table) => table.stationId === stationId,
    );
  }

  /** 判断作者桌是否真实建成，不能把尚未解锁的模型占位用于入座。 */
  private tableOpen(table: RestaurantTableDefinition): boolean {
    return !!this.game.station(table.stationId)?.active;
  }

  /** 只推进到实际目标点，导航失败不远程交付或瞬移角色。 */
  private travel(actor: Actor | Customer, point: Point, dt: number): boolean {
    if (distance(actor, point) <= 0.35) {
      actor.moving = false;
      actor.path = [];
      actor.target = null;

      return true;
    }

    if (!actor.target || distance(actor.target, point) > 0.01 || !actor.path?.length)
      this.game._go(actor, point);

    const before = { x: actor.x, z: actor.z };

    this.game._walk(actor, dt, actor.speed ?? this.game.config.customerSpeed ?? 9);
    actor.moving = distance(before, actor) > 0.001;

    return distance(actor, point) <= 0.35;
  }

  /** 玩家使用保存的交互范围，员工必须抵达配置点，不能跨墙站在桌后工作。 */
  private contact(
    actor: Actor,
    station: Station,
    point: Point,
    side: 'input' | 'output' | 'service',
  ): boolean {
    const native = this.game.playerInteractions.nativeContact(actor, station, side);

    return native === null ? distance(actor, point) <= 1.8 : native;
  }

  /** 厨房属于餐馆专属生产，操作者离开立即暂停并保留已经扣料的加工进度。 */
  private cook(dt: number, locked: boolean): void {
    this.kitchenWorking = false;
    const definition = this.definition!;
    const kitchen = this.game.station(definition.kitchenStationId);

    if (!kitchen?.active || !kitchen.recipe) return;

    const point = kitchen.staffPoint || kitchen.usePoint;

    const chef = this.game.state.workers.find(
      /** 仅厨房厨师可以代替玩家工作，其他岗位经过不会自动开工。 */
      (worker) =>
        worker.role === 'chef' &&
        !this.game.workerFatigueSystem?.isResting(worker) &&
        distance(worker, point) <= 0.35,
    );

    const player = this.game.state.player;

    const operator =
      chef || (!locked && this.contact(player, kitchen, point, 'service') ? player : undefined);

    if (!operator || kitchen.stock >= kitchen.capacity) return;

    if (!kitchen.processing) {
      if (
        !Object.entries(kitchen.recipe).every(
          /** 双料必须同时齐备，开工前不预扣单边原料。 */
          ([product, amount]) => (kitchen.inputs?.[product] || 0) >= amount,
        )
      )
        return;

      for (const [product, amount] of Object.entries(kitchen.recipe))
        kitchen.inputs![product] -= amount;

      kitchen.processing = true;
      kitchen.processingProgress = 0;

      this.game._emit('restaurant-cook-start', '双原料开始加工大餐', {
        stationId: kitchen.id,
        operatorId: operator.id,
      });
    }

    operator.working = true;
    this.kitchenWorking = true;
    operator.yaw = Math.atan2(kitchen.x - operator.x, kitchen.z - operator.z);
    kitchen.processingProgress += dt / (definition.cookSeconds ?? kitchen.duration ?? 4);
    kitchen.progress = Math.min(1, kitchen.processingProgress);

    if (kitchen.processingProgress + 1e-8 < 1) return;

    kitchen.stock++;
    kitchen.processing = false;
    kitchen.processingProgress = 0;
    kitchen.progress = 0;
    this.state!.firstCooked = true;
    this.game.state.stats.produced++;

    if (chef && operator.id === chef.id) this.game.workerFatigueSystem?.recordCycle(chef);

    this.game._emit('produced', '大餐完成', { product: definition.product, to: kitchen });
  }

  /** 厨房反馈直接读取真实配方、加工计时和作者触发区，开工已扣料时不再误报缺料。 */
  getKitchenFeedback(): {
    engaged: boolean;
    text: string;
    progress: number | null;
    status: 'ready' | 'missing' | 'processing' | 'paused' | 'full';
  } | null {
    const kitchen = this.definition && this.game.station(this.definition.kitchenStationId);

    if (!this.active || !kitchen?.active) return null;

    const engaged = this.contact(
      this.game.state.player,
      kitchen,
      kitchen.staffPoint || kitchen.usePoint,
      'service',
    );

    if (kitchen.stock >= kitchen.capacity)
      return { engaged, text: '餐台已满 · 先取餐', progress: null, status: 'full' };

    if (kitchen.processing) {
      const progress = Math.max(0, Math.min(1, kitchen.processingProgress || 0));
      const running = this.kitchenWorking && !this.game.state.paused;

      return {
        engaged,
        text: `${running ? '加工中' : '加工暂停'} · ${Math.floor(progress * 100)}%`,
        progress,
        status: running ? 'processing' : 'paused',
      };
    }

    const missing = Object.entries(kitchen.recipe || {})
      .map(
        /** 只展示不足差值，不重复常驻库存、配方或已经足量的原料。 */
        ([product, amount]) => {
          const lack = Math.max(0, Number(amount) - (kitchen.inputs?.[product] || 0));

          return lack > 0 ? `${this.game.product(product).name}缺${lack}` : '';
        },
      )
      .filter(Boolean);

    return {
      engaged,
      text: missing.length ? missing.join(' · ') : '站在这里制作大餐',
      progress: null,
      status: missing.length ? 'missing' : 'ready',
    };
  }

  /** 为最早等位者预约一张干净桌，预约与步行分离，避免多个顾客抢同一座位。 */
  private assign(customer: Customer): boolean {
    const state = this.state!;
    const definition = this.definition!;

    const table = definition.tables.find(
      /** 仅真实开放且完全清理的桌位可接待下一位顾客。 */
      (entry) =>
        this.tableOpen(entry) &&
        state.tables.find(/** 按稳定桌编号查询独立生命周期。 */ (saved) => saved.id === entry.id)
          ?.phase === 'clean',
    );

    if (!table) return false;

    const saved = state.tables.find(
      /** 预约在同一帧原子写入，不让下一位顾客看到仍为空桌。 */ (entry) => entry.id === table.id,
    )!;

    saved.phase = 'reserved';
    saved.customerId = customer.id;
    saved.timer = 0;
    customer.restaurantTableId = table.id;
    customer.phase = 'restaurant-seat';
    customer.path = [];
    customer.target = null;

    this.game._emit('restaurant-seat-reserved', '顾客找到干净餐桌', {
      customerId: customer.id,
      tableId: table.id,
    });

    return true;
  }

  /** 生成人数受入口间距和人数上限限制，满桌仍允许有限顾客真实等位。 */
  private spawn(dt: number): void {
    const definition = this.definition!;
    const state = this.state!;

    const openTables = definition.tables.filter(
      /** 开第一张桌之后才营业，人数也不能预占尚未建成的未来桌位。 */ (table) =>
        this.tableOpen(table),
    );

    if (!openTables.length) return;

    state.spawnClock += dt;

    const customers = this.game.state.customers.filter(
      /** 餐馆名额和入口间距只统计本章客流，疗养患者不能挤占餐馆座位。 */
      (customer) => customer.restaurant,
    );

    const populationLimit = Math.min(
      definition.maxCustomers ?? 7,
      openTables.length + definition.waitingPoints.length,
    );

    const waiting = customers.filter(
      /** 每个等位顾客必须占用一个真实作者候位点，不能溢出回站出生口。 */
      (customer) => customer.phase === 'restaurant-wait',
    ).length;

    const hasCleanTable = openTables.some(
      /** 若有干净桌，已有候位者会在本帧先预约，给新顾客释放候位点。 */
      (table) =>
        state.tables.find(
          /** 仅真实清理完成的桌才算可以立即接待。 */ (entry) => entry.id === table.id,
        )?.phase === 'clean',
    );

    if (
      state.spawnClock < (definition.spawnSeconds ?? 5) ||
      customers.length >= populationLimit ||
      (!hasCleanTable && waiting >= definition.waitingPoints.length)
    )
      return;

    if (
      customers.some(
        /** 出生口仍被上一位顾客占用时继续等待，不同帧叠人。 */
        (customer) => distance(customer, definition.spawnPoint) < 3.5,
      )
    )
      return;

    state.spawnClock = 0;

    const customer: Customer = {
      id: `restaurant-customer-${state.nextCustomer++}`,
      ...copy(definition.spawnPoint),
      yaw: 0,
      phase: 'restaurant-wait',
      basket: [],
      desired: 1,
      demand: null,
      inventory: [],
      path: [],
      target: null,
      wait: 0,
      restaurant: true,
      enteredAt: this.game.state.time,
    };

    this.game.state.customers.push(customer);
    this.game._emit('restaurant-arrival', '顾客来到餐馆', { customerId: customer.id });
  }

  /** 堂食只在真实放币点抽取一次逃单，外带固定低价付款；未付账目与离场速度均可存档。 */
  private decideEscape(customer: Customer, amount: number): boolean {
    if (customer.restaurantTakeaway) {
      customer.restaurantEscapeDecided = true;

      return false;
    }

    if (!customer.restaurantEscapeDecided) {
      customer.restaurantEscapeDecided = true;
      const chance = this.definition!.escapeChance ?? 0.15;

      customer.restaurantEscaped = chance > 0 && this.game._random() < chance;
    }

    if (!customer.restaurantEscaped) return false;

    const state = this.state!;

    if (
      !state.unpaidLedger!.some(
        /** 相同顾客的逃单只记一次，重新加载途中状态不能重复累计。 */
        (entry) => entry.customerId === customer.id,
      )
    ) {
      state.unpaidLedger!.push({ customerId: customer.id, amount, time: this.game.state.time });
      state.escapedCount = (state.escapedCount || 0) + 1;

      this.game._emit('restaurant-escaped', '顾客逃单，未支付餐费', {
        customerId: customer.id,
        amount,
        from: customer,
        to: this.definition!.exitPoint,
      });
    }

    customer.restaurantBaseSpeed ??= customer.speed ?? this.game.config.customerSpeed ?? 9;
    customer.speed = customer.restaurantBaseSpeed * (this.definition!.escapeSpeedMultiplier ?? 2.2);
    customer.restaurantPaymentCreated = false;
    customer.pendingRestaurantPayment = amount;
    customer.phase = 'restaurant-exit';
    customer.path = [];
    customer.target = null;

    return true;
  }

  /** 交币提交先保存幂等标志，再生成真实落地现金，不把尚未领取的金额写入钱包。 */
  private depositPayment(customer: Customer, station: Station, amount: number): void {
    if (customer.restaurantPaymentCreated) return;

    customer.restaurantPaymentCreated = true;
    customer.pendingRestaurantPayment = 0;
    this.state!.served++;

    if (customer.restaurantTakeaway)
      this.state!.takeawayServed = (this.state!.takeawayServed || 0) + 1;

    this.game.state.served++;
    this.game.state.checkoutRevenue += amount;
    this.game._spawnCash(amount, station);
    customer.phase = 'restaurant-exit';
    customer.path = [];
    customer.target = null;

    this.game._emit(
      'restaurant-finished',
      this.definition!.cashStationId ? '顾客在餐馆入口交付金币' : '顾客离桌，留下垃圾和金币',
      {
        tableId: customer.restaurantTableId,
        customerId: customer.id,
        amount,
      },
    );
  }

  /** 顾客吃完先释放脏桌，集中收币时须真实走到入口交币，之后才沿同门离场。 */
  private customers(dt: number): void {
    const definition = this.definition!;
    const state = this.state!;
    const customers = this.game.state.customers;
    let waitingIndex = 0;

    for (const customer of customers) {
      if (!customer.restaurant) continue;

      customer.moving = false;

      if (customer.phase === 'restaurant-wait') {
        if (this.assign(customer)) continue;

        customer.wait = (customer.wait || 0) + dt;
        const point = definition.waitingPoints[waitingIndex++] || definition.spawnPoint;

        this.travel(customer, point, dt);

        if (customer.wait + 1e-8 >= (definition.waitSeconds ?? 20)) {
          customer.phase = 'restaurant-exit';
          customer.angry = true;
          customer.path = [];
          customer.target = null;
          state.angryLeft++;

          this.game._emit('restaurant-angry', '没有干净餐桌，顾客生气离开', {
            customerId: customer.id,
          });
        }

        continue;
      }

      if (customer.phase === 'restaurant-exit') {
        if (this.travel(customer, definition.exitPoint, dt)) customer.remove = true;

        continue;
      }

      if (customer.phase === 'restaurant-pay') {
        if (customer.restaurantPaymentCreated) {
          customer.phase = 'restaurant-exit';
          customer.path = [];
          customer.target = null;

          continue;
        }

        const cashier = definition.cashStationId && this.game.station(definition.cashStationId);
        const amount = customer.pendingRestaurantPayment;

        // 缺少真实存放台或台仍锁定时保留待付金额，不吞钱，也不允许顾客直接离场。
        if (!cashier?.active || !Number.isSafeInteger(amount) || amount! < 0) continue;

        const deposit = cashier.customerSlots?.[0] || cashier.usePoint;

        if (this.travel(customer, deposit, dt)) {
          if (this.decideEscape(customer, amount!)) continue;

          this.depositPayment(customer, cashier, amount!);
        }

        continue;
      }

      const table = definition.tables.find(
        /** 顾客始终绑定已预约桌位，不在行走中改坐另一桌。 */ (entry) =>
          entry.id === customer.restaurantTableId,
      );

      const saved = state.tables.find(
        /** 状态与作者位置按稳定桌编号连接，位置编辑不会重置吃饭进度。 */ (entry) =>
          entry.id === table?.id,
      );

      if (!table || !saved) continue;

      if (customer.phase === 'restaurant-seat') {
        if (this.travel(customer, table.seatPoint, dt)) {
          customer.phase = 'restaurant-food';
          customer.seatedAt = this.game.state.time;
          saved.phase = 'waiting';
          saved.timer = 0;

          // 入座后朝向真实桌中心，服务站位只负责送餐，不能把顾客转向走廊。
          const center = this.game.station(table.stationId) || table.servicePoint;

          customer.yaw = Math.atan2(center.x - customer.x, center.z - customer.z);
        }
      } else if (customer.phase === 'restaurant-food') {
        saved.timer += dt;

        if (saved.timer + 1e-8 >= (definition.mealWaitSeconds ?? 30)) {
          saved.phase = 'clean';
          saved.customerId = null;
          saved.timer = 0;
          saved.cleanerId = null;
          customer.phase = 'restaurant-exit';
          customer.angry = true;
          customer.path = [];
          customer.target = null;
          state.angryLeft++;

          for (const worker of this.game.state.workers) {
            if (worker.restaurantTask?.tableId !== table.id) continue;

            // 释放失效订单的路程预约；已经端起的真实餐盘留给下一位顾客。
            worker.restaurantTask = null;
            worker.path = [];
            worker.target = null;
          }

          this.game._emit('restaurant-angry', '等餐太久，顾客生气离开', {
            customerId: customer.id,
            tableId: table.id,
            reason: 'meal-timeout',
          });
        }
      } else if (customer.phase === 'restaurant-eat') {
        saved.timer += dt;
        customer.eatProgress = Math.min(1, saved.timer / (definition.eatSeconds ?? 8));

        if (saved.timer + 1e-8 >= (definition.eatSeconds ?? 8)) {
          saved.phase = 'dirty';
          saved.timer = 0;
          saved.dirtyAt = this.game.state.time;
          saved.customerId = null;
          customer.path = [];
          customer.target = null;
          const amount = definition.mealPrice ?? this.game.product(definition.product).price;

          customer.pendingRestaurantPayment = amount;
          customer.restaurantPaymentCreated = false;

          if (definition.cashStationId) {
            customer.phase = 'restaurant-pay';

            this.game._emit('restaurant-left-table', '顾客用餐结束，前往入口放置金币', {
              tableId: table.id,
              customerId: customer.id,
              amount,
            });
          } else this.depositPayment(customer, this.game.station(table.stationId)!, amount);
        }
      }
    }

    this.game.state.customers = customers.filter(
      /** 只在真实走到出口后移除角色，生气离开不产生收入。 */ (customer) => !customer.remove,
    );
  }

  /** 真实背包里取走一份大餐，送达当前仍在等餐的顾客。 */
  private serve(actor: Actor, table: RestaurantTableDefinition): boolean {
    const state = this.state!.tables.find(
      /** 桌子可能被玩家抢先服务，每次交付都重新核对状态。 */ (entry) => entry.id === table.id,
    )!;

    if (state.phase !== 'waiting' || !actor.inventory.includes(this.definition!.product))
      return false;

    if (
      distance(actor, table.servicePoint) > 1.8 ||
      this.game.playerInteractions.nativeContact(
        actor,
        this.game.station(table.stationId),
        'service',
      ) === false
    )
      return false;

    const customer = this.game.state.customers.find(
      /** 只有真实到座且仍等餐的顾客可以消费餐盘。 */
      (entry) => entry.id === state.customerId && entry.phase === 'restaurant-food',
    );

    if (!customer) return false;

    this.game.playerInteractions.takeInventory(actor, this.definition!.product);
    state.phase = 'eating';
    state.timer = 0;
    customer.phase = 'restaurant-eat';
    customer.eatProgress = 0;

    // 完成后先释放桌位任务和轮次，休息员工不能通过旧预约阻塞另一名服务员。
    if (actor.role === 'waiter') {
      actor.restaurantTask = null;
      this.game.workerFatigueSystem?.recordCycle(actor);
    }

    this.game._emit('restaurant-served', '大餐送到顾客桌上', {
      product: this.definition!.product,
      from: actor,
      to: table.servicePoint,
      tableId: table.id,
    });

    return true;
  }

  /** 清理必须持续有人就位，离开保留已完成进度，现金不受清理影响。 */
  private clean(actor: Actor, table: RestaurantTableDefinition, dt: number): boolean {
    const saved = this.state!.tables.find(
      /** 每帧读取桌子状态，玩家接手后员工不能重复完成清理。 */ (entry) => entry.id === table.id,
    )!;

    if (
      !['dirty', 'cleaning'].includes(saved.phase) ||
      distance(actor, table.cleanPoint) > 1.8 ||
      this.game.playerInteractions.nativeContact(
        actor,
        this.game.station(table.stationId),
        'service',
      ) === false
    )
      return false;

    if (saved.cleanerId && saved.cleanerId !== actor.id) {
      const previous =
        saved.cleanerId === 'player'
          ? this.game.state.player
          : this.game.state.workers.find(
              /** 原清理者离开之后才允许另一角色接手。 */ (worker) => worker.id === saved.cleanerId,
            );

      if (previous && distance(previous, table.cleanPoint) <= 1.8) return false;
    }

    if (actor.role === 'waiter') this.game.workerFatigueSystem?.beginCycle(actor);

    saved.phase = 'cleaning';
    saved.cleanerId = actor.id;
    saved.timer += dt;
    actor.working = true;

    if (saved.timer + 1e-8 < (this.definition!.cleanSeconds ?? 2)) return true;

    saved.phase = 'clean';
    saved.timer = 0;
    saved.cleanerId = null;
    this.state!.firstCleaned = true;

    // 清理完成即释放预约并提交轮次，事件内存档不会留下休息员工占桌。
    if (actor.role === 'waiter') {
      actor.restaurantTask = null;
      this.game.workerFatigueSystem?.recordCycle(actor);
    }

    this.game._emit('restaurant-cleaned', '餐桌清理完成，可以再次入座', {
      tableId: table.id,
      operatorId: actor.id,
    });

    return true;
  }

  /** 用真实库存和桌面服务区选择堂食订单，防止外带抢走已到桌边准备交付的餐。 */
  private servingTable(player: Actor): RestaurantTableDefinition | undefined {
    if (!player.inventory.includes(this.definition!.product)) return undefined;

    return this.definition!.tables.find(
      /** 只选择可接触且已入座等餐的一桌，不隔墙向桌子送餐。 */
      (entry) =>
        this.tableOpen(entry) &&
        distance(player, entry.servicePoint) <= 1.8 &&
        this.state!.tables.find(
          /** 空桌、脏桌与仍在走到座位的顾客都不接受餐盘。 */ (saved) => saved.id === entry.id,
        )?.phase === 'waiting' &&
        this.game.playerInteractions.nativeContact(
          player,
          this.game.station(entry.stationId),
          'service',
        ) !== false,
    );
  }

  /** 仅近身且无遮挡的真实等位顾客可接外带，按距离选择一个目标。 */
  private takeawayCustomer(): Customer | undefined {
    if (!this.active || !this.definition!.cashStationId || this.game.state.paused) return undefined;

    const player = this.game.state.player;

    if (!player.inventory.includes(this.definition!.product) || this.servingTable(player))
      return undefined;

    return this.game.state.customers
      .filter(
        /** 预约入桌、正在吃饭或已经接过外带的顾客都不再领取一份新餐。 */
        (customer) =>
          customer.restaurant &&
          customer.phase === 'restaurant-wait' &&
          distance(player, customer) <= 2.4 &&
          this.game._clearLine(player, customer, 0.05),
      )
      .sort(
        /** 同时靠近多人时优先最近的一位，交餐始终只扣一份真实餐盘。 */
        (a, b) => distance(player, a) - distance(player, b),
      )[0];
  }

  /** 供气泡读取同一个真实外带候选，界面无需复制距离、墙体和堂食优先逻辑。 */
  getTakeawayOffer(): { customerId: string; amount: number } | null {
    const customer = this.takeawayCustomer();

    return customer
      ? {
          customerId: customer.id,
          amount: Math.floor(
            (this.definition!.mealPrice ?? this.game.product(this.definition!.product).price) / 3,
          ),
        }
      : null;
  }

  /** 从玩家背包原子交出一份大餐，顾客带餐直接去入口付三分之一餐费。 */
  private takeaway(customer: Customer): boolean {
    const definition = this.definition!;
    const player = this.game.state.player;

    if (!this.game.playerInteractions.takeInventory(player, definition.product)) return false;

    const amount = Math.floor(
      (definition.mealPrice ?? this.game.product(definition.product).price) / 3,
    );

    customer.restaurantTakeaway = true;
    customer.restaurantEscapeDecided = true;
    customer.restaurantEscaped = false;
    customer.restaurantPaymentCreated = false;
    customer.pendingRestaurantPayment = amount;
    customer.basket = [definition.product];
    customer.phase = definition.cashStationId ? 'restaurant-pay' : 'restaurant-exit';
    customer.path = [];
    customer.target = null;

    // 旧逐桌配置没有统一放币处时不开放这项功能，正式第二章总有独立入口现金台。
    this.game._emit('restaurant-takeaway', '等位顾客接过外带大餐', {
      customerId: customer.id,
      amount,
      product: definition.product,
      from: player,
      to: customer,
    });

    return true;
  }

  /** 以作者多边形精确判定丢弃输入区，包含边界但不额外扩大到桶后方或隔墙。 */
  private insideTrash(point: Point, bin: TrashBinDefinition): boolean {
    if (Math.abs((point.y || 0) - (bin.point.y || 0)) > 0.5) return false;

    let inside = false;

    for (let index = 0; index < bin.area.length; index++) {
      const a = bin.area[index];
      const b = bin.area[(index + 1) % bin.area.length];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const length = dx * dx + dz * dz;

      const along = length
        ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.z - a.z) * dz) / length))
        : 0;

      if ((point.x - a.x - along * dx) ** 2 + (point.z - a.z - along * dz) ** 2 <= 1e-12) {
        inside = true;
        break;
      }

      if (a.z > point.z !== b.z > point.z && point.x < a.x + ((point.z - a.z) * dx) / dz)
        inside = !inside;
    }

    return inside && this.game._clearLine(point, bin.point, 0.05);
  }

  /** 各桶独立检查开放阶段，旧单桶维持餐馆门控，附加桶可在第一章开局使用。 */
  private availableTrashBins(): TrashBinDefinition[] {
    const definition = this.definition;

    if (!definition) return [];

    return [
      ...(this.active && definition.trashBin
        ? [{ id: 'restaurant-trash-bin', ...definition.trashBin }]
        : []),
      ...(definition.trashBins || []).filter(
        /** 没有前置阶段的作者桶从开局开放，不以最近桶或餐馆状态代替独立规则。 */
        (bin) => !bin.requiresStage || this.game.state.unlockedStages.includes(bin.requiresStage),
      ),
    ];
  }

  /** 垃圾桶逐件清理可丢货物，复用背负保护保留开田前启动布，现金仍独立保存。 */
  private discard(dt: number): boolean {
    const player = this.game.state.player;

    const bin = this.availableTrashBins().find(
      /** 同层且进入真实多边形才允许丢弃，不从墙外或高台上下远程清背包。 */
      (entry) => this.insideTrash(player, entry),
    );

    if (!bin) {
      this.resetInteraction();

      return false;
    }

    if (this.discardBinId !== bin.id) {
      this.discardClock = 0;
      this.discardBinId = bin.id;
    }

    this.discardClock += dt;

    let index = -1;

    // 从背包末尾找可丢物，保护货物不阻塞其他商品，也不能通过垃圾桶绕过启动布保护。
    for (let position = player.inventory.length - 1; position >= 0; position--) {
      const product = player.inventory[position];

      if (
        isCurrencyInventoryProduct(product, this.game.products) ||
        this.game.carryDecaySystem?.preservesProduct(product)
      )
        continue;

      index = position;
      break;
    }

    if (index < 0) this.discardClock = 0;
    else if (this.discardClock + 1e-8 >= 0.2) {
      this.discardClock = Math.max(0, this.discardClock - 0.2);
      const [product] = player.inventory.splice(index, 1);

      this.game._emit('restaurant-discard', '物品丢入垃圾桶，金币保留', {
        product,
        amount: 1,
        binId: bin.id,
        from: player,
        to: bin.dropPoint,
      });
    }

    const protectedOnly =
      index < 0 &&
      player.inventory.some(
        /** 只有保护布被阻止时解释开田前提，空包或纯金币不显示无关的启动教学。 */
        (product) =>
          !isCurrencyInventoryProduct(product, this.game.products) &&
          this.game.carryDecaySystem?.preservesProduct(product),
      );

    this.game.interaction = {
      kind: 'restaurant-discard',
      name: protectedOnly ? '先开棉田，保留启动布' : '丢弃物品（保留金币）',
      description: protectedOnly ? '开田前不能丢弃启动布' : '每0.2秒丢弃一件背包物品，金币不会丢弃',
      progress: Math.min(1, this.discardClock / 0.2),
      blocked: index < 0,
      ...bin.point,
    };

    return true;
  }

  /** 重开或读档时只清理瞬时丢弃计时，不改变已经提交的实物和账目。 */
  resetInteraction(): void {
    this.discardClock = 0;
    this.discardBinId = null;
  }

  /** 玩家端着大餐时不能再领第二份，旧档多份仍可逐份送出，员工沿用既有任务容量。 */
  canCollectMeal(actor: Actor, station: Station): boolean {
    return (
      actor.id !== this.game.state.player.id ||
      station.id !== this.definition?.kitchenStationId ||
      !actor.inventory.includes(this.definition.product)
    );
  }

  /** 玩家餐桌和厨位操作先于通用拾取，避免清理腾位后顺手拿走厨房成品。 */
  interact(dt: number): boolean {
    if (this.discard(dt)) return true;

    if (!this.active) return false;

    const player = this.game.state.player;
    const definition = this.definition!;

    const serving = this.servingTable(player);
    const takeaway = !serving && definition.cashStationId ? this.takeawayCustomer() : undefined;

    if (takeaway && this.takeaway(takeaway)) {
      this.game.interaction = {
        kind: 'restaurant-takeaway',
        name: '交付外带',
        description: `等位顾客带走一份大餐，支付${takeaway.pendingRestaurantPayment}金币`,
        progress: 1,
        blocked: false,
        x: takeaway.x,
        z: takeaway.z,
      };

      return true;
    }

    const table =
      serving ||
      definition.tables.find(
        /** 没有可送订单时即使手持餐盘也能清理，避免全脏桌造成永久死锁。 */
        (entry) =>
          this.tableOpen(entry) &&
          distance(player, entry.cleanPoint) <= 1.8 &&
          ['dirty', 'cleaning'].includes(
            this.state!.tables.find(
              /** 清理只影响实际存在垃圾的桌面。 */ (saved) => saved.id === entry.id,
            )!.phase,
          ),
      );

    if (table) {
      if (serving) {
        this.serve(player, table);

        this.game.interaction = {
          kind: 'restaurant-serve',
          stationId: table.stationId,
          name: '送餐',
          description: '把大餐送到顾客桌上',
          progress: 1,
          blocked: false,
          ...table.servicePoint,
        };
      } else {
        this.clean(player, table, dt);

        const saved = this.state!.tables.find(
          /** 清理进度来自持久状态，离开再回来不会凭空重置垃圾。 */ (entry) =>
            entry.id === table.id,
        )!;

        this.game.interaction = {
          kind: 'restaurant-clean',
          stationId: table.stationId,
          name: '清理餐桌',
          description: '清干净后顾客才能入座',
          progress: saved.timer / (definition.cleanSeconds ?? 2),
          blocked: false,
          ...table.cleanPoint,
        };
      }

      return true;
    }

    const kitchen = this.game.station(definition.kitchenStationId);

    if (
      kitchen?.active &&
      this.contact(player, kitchen, kitchen.staffPoint || kitchen.usePoint, 'service')
    ) {
      const feedback = this.getKitchenFeedback()!;

      this.game.interaction = {
        kind: 'restaurant-cook',
        stationId: kitchen.id,
        name: '加工大餐',
        description: feedback.text,
        progress: feedback.progress || 0,
        blocked: ['missing', 'full'].includes(feedback.status),
        ...(kitchen.staffPoint || kitchen.usePoint),
      };

      return true;
    }

    return false;
  }

  /** 每帧按真实原料库存记录首次双料投放事实，并推进餐馆专属生产与堂食。 */
  update(dt: number, locked = false): void {
    if (!this.active || this.game.state.paused) return;

    const kitchen = this.game.station(this.definition!.kitchenStationId);

    if ((kitchen?.inputs?.tomato || 0) > 0 && (kitchen?.inputs?.egg || 0) > 0)
      this.state!.firstSupplied = true;

    for (const table of this.definition!.tables) {
      const saved = this.state!.tables.find(
        /** 保存中断清理进度，但释放已离开位置的操作者锁。 */ (entry) => entry.id === table.id,
      )!;

      if (!saved.cleanerId) continue;

      const cleaner =
        saved.cleanerId === 'player'
          ? this.game.state.player
          : this.game.state.workers.find(
              /** 员工途中预约继续有效，已经离开的玩家则允许服务员接手。 */ (worker) =>
                worker.id === saved.cleanerId,
            );

      if (
        !cleaner ||
        (distance(cleaner, table.cleanPoint) > 1.8 && cleaner.restaurantTask?.kind !== 'clean')
      )
        saved.cleanerId = null;
    }

    this.cook(dt, locked);
    this.spawn(dt);
    this.customers(dt);
  }

  /** 选择仍在等餐的最早订单，已被其他服务员预约的桌位不会重复领取。 */
  private waitingTable(worker?: Worker): RestaurantTableDefinition | undefined {
    const candidates = this.definition!.tables.filter(
      /** 玩家送餐可以接手任意桌，员工取餐前排除同事已领取的订单。 */
      (table) =>
        this.state!.tables.find(
          /** 桌子必须已有真正入座的顾客才成为送餐任务。 */ (saved) => saved.id === table.id,
        )?.phase === 'waiting' &&
        (!worker ||
          !this.game.state.workers.some(
            /** 只把另一位持餐或正在取餐的服务员算作预约。 */
            (other) =>
              other.id !== worker.id &&
              other.role === 'waiter' &&
              other.restaurantTask?.tableId === table.id,
          )),
    );

    candidates.sort(
      /** 按实际入座时间服务，防止近桌不断抢占远桌的成品。 */ (a, b) => {
        const time = /** 同一桌只绑定一个顾客，已失效关联安全排在末尾。 */ (
          table: RestaurantTableDefinition,
        ) =>
          this.game.state.customers.find(
            /** 用稳定桌编号读取等待时长，不依赖角色数组排序。 */ (customer) =>
              customer.restaurantTableId === table.id && customer.phase === 'restaurant-food',
          )?.seatedAt ?? Infinity;

        return time(a) - time(b);
      },
    );

    return candidates[0];
  }

  /** 服务员先完成携餐，再处理等位急需清桌，最后服务和清理其余桌位。 */
  private waiter(worker: Worker, dt: number): void {
    const definition = this.definition!;
    const kitchen = this.game.station(definition.kitchenStationId);
    let task = worker.restaurantTask;

    if (worker.inventory.includes(definition.product)) {
      const table =
        definition.tables.find(
          /** 途中若玩家已送达，改送下一位待餐顾客，不丢弃真实餐盘。 */ (entry) =>
            entry.id === task?.tableId &&
            this.state!.tables.find(
              /** 继续携餐前重新核对桌子是否仍在等餐。 */ (saved) => saved.id === entry.id,
            )?.phase === 'waiting',
        ) || this.waitingTable(worker);

      if (table) {
        worker.restaurantTask = { kind: 'serve', tableId: table.id };

        if (this.travel(worker, table.servicePoint, dt) && this.serve(worker, table))
          worker.restaurantTask = null;
      }

      return;
    }

    if (task?.kind === 'clean') {
      const table = definition.tables.find(
        /** 已开始清理的任务不中途切换，但已被玩家清完时立即释放。 */ (entry) =>
          entry.id === task.tableId,
      );

      const saved = this.state!.tables.find(
        /** 桌位已干净后释放旧任务，不能再追加一次清理事件。 */ (entry) =>
          entry.id === task.tableId,
      );

      if (table && saved && ['dirty', 'cleaning'].includes(saved.phase)) {
        if (this.travel(worker, table.cleanPoint, dt)) this.clean(worker, table, dt);

        return;
      }

      worker.restaurantTask = task = null;
    }

    const dirty = this.definition!.tables.filter(
      /** 只有未被其他角色清理的脏桌可领取新任务。 */ (table) => {
        const saved = this.state!.tables.find(
          /** 原生桌编号连接其垃圾状态。 */ (entry) => entry.id === table.id,
        )!;

        return (
          this.tableOpen(table) &&
          ['dirty', 'cleaning'].includes(saved.phase) &&
          (!saved.cleanerId || saved.cleanerId === worker.id)
        );
      },
    ).sort(
      /** 非紧急清理仍按垃圾产生时间处理，避免远桌永久积压。 */ (a, b) =>
        this.state!.tables.find(/** 读取首桌垃圾出现时间。 */ (entry) => entry.id === a.id)!
          .dirtyAt -
        this.state!.tables.find(/** 读取另一桌垃圾出现时间。 */ (entry) => entry.id === b.id)!
          .dirtyAt,
    );

    const emergency =
      this.game.state.customers.some(
        /** 有顾客在入口等位才构成清桌紧急任务。 */ (customer) =>
          customer.phase === 'restaurant-wait',
      ) &&
      !this.state!.tables.some(
        /** 关闭桌位的干净状态不算可用座位。 */ (saved) =>
          saved.phase === 'clean' &&
          this.definition!.tables.some(
            /** 按状态编号找回真实已建成桌。 */ (table) =>
              table.id === saved.id && this.tableOpen(table),
          ),
      );

    const waiting = this.waitingTable(worker);

    if (dirty[0] && (emergency || !waiting || !kitchen?.stock)) {
      worker.restaurantTask = { kind: 'clean', tableId: dirty[0].id };

      this.state!.tables.find(
        /** 领取时立即锁定桌位，下一服务员不可重复接单。 */ (entry) => entry.id === dirty[0].id,
      )!.cleanerId = worker.id;

      if (this.travel(worker, dirty[0].cleanPoint, dt)) this.clean(worker, dirty[0], dt);

      return;
    }

    if (waiting && kitchen?.stock) {
      worker.restaurantTask = { kind: 'fetch', tableId: waiting.id };

      if (
        this.travel(worker, kitchen.outputPoint || kitchen.usePoint, dt) &&
        this.contact(worker, kitchen, kitchen.outputPoint || kitchen.usePoint, 'output') &&
        kitchen.stock > 0
      ) {
        this.game.workerFatigueSystem?.beginCycle(worker);
        kitchen.stock--;
        worker.inventory.push(definition.product);
        worker.restaurantTask.kind = 'serve';

        this.game._emit('pickup', '服务员端起大餐', {
          product: definition.product,
          from: kitchen,
          to: worker,
        });
      }

      return;
    }

    worker.restaurantTask = null;

    const idle = this.game.levelDefinition.jobs.find(
      /** 无任务时回招聘岗位附近，保持取餐位和主通道空闲。 */ (job) => job.id === worker.jobId,
    );

    if (idle) this.travel(worker, idle.spawnPoint || idle, dt);
  }

  /** 按本趟缺额挥割成熟片，走近后才命中；无成熟片时允许已有半批先交货。 */
  private gatherCrops(worker: Worker, source: Station, dt: number, remaining: number): boolean {
    const patch = (source.cropPatches || [])
      .filter(
        /** 未成熟片不能成为采集目标，避免持有半批时无期限等下一次再生。 */
        (entry) => entry.readyAt <= this.game.state.time,
      )
      .sort(
        /** 选择最近成熟片，继续采集时仍使用真实导航和触发区域。 */
        (a, b) => distance(worker, a) - distance(worker, b),
      )[0];

    if (!patch || remaining <= 0) return false;

    if (
      distance(worker, patch) <= (source.mowReach || 6) &&
      this.game.playerInteractions.nativeContact(worker, source, 'output') !== false
    ) {
      worker.path = [];
      worker.target = null;
      worker.restaurantGatherSource = source.id;
      this.game.playerInteractions.mowing.start(worker, source, remaining);
      worker.working = true;
    } else this.travel(worker, this.game._nearestFree(patch), dt);

    return true;
  }

  /** 原料工按配方缺口先补短板，番茄整趟取一份配方，鸡蛋到窝前逐件收取。 */
  private porter(worker: Worker, dt: number): void {
    const definition = this.definition!;
    const kitchen = this.game.station(definition.kitchenStationId);
    const mowing = this.game.playerInteractions.mowing;

    if (worker.mowing) {
      mowing.update(
        worker,
        /** 每帧先完成已有挥刀；旧档出田后立即取消，已命中标志防止重复采收。 */
        (station: Station) =>
          this.game.playerInteractions.nativeContact(worker, station, 'output') !== false,
      );

      if (worker.mowing) {
        worker.working = true;
        worker.moving = false;
        worker.path = [];
        worker.target = null;

        return;
      }
    }

    if (!kitchen?.active) return;

    const carried = worker.inventory.find(
      /** 保留其他岗位遗留的无关物料，只处理本配方原料。 */ (product) =>
        !!kitchen.recipe?.[product],
    );

    if (carried) {
      this.game.workerFatigueSystem?.beginCycle(worker);
      const gathering = this.game.station(worker.restaurantGatherSource);

      const batch = Math.min(
        worker.capacity || 3,
        Math.max(3, kitchen.recipe?.[carried] || 1),
        Math.max(0, kitchen.inputCapacity! - (kitchen.inputs?.[carried] || 0)),
      );

      if (
        gathering?.active &&
        gathering.mowToInventory &&
        gathering.product === carried &&
        worker.inventory.length < batch &&
        this.gatherCrops(worker, gathering, dt, batch - worker.inventory.length)
      )
        return;

      if (
        gathering?.active &&
        !gathering.mowToInventory &&
        gathering.product === carried &&
        gathering.stock > 0 &&
        worker.inventory.length < batch &&
        distance(worker, gathering.usePoint) <= 0.35 &&
        this.contact(worker, gathering, gathering.usePoint, 'output')
      ) {
        if ((worker.clock || 0) + 1e-8 >= (this.game.config.workerPickupInterval ?? 0.2)) {
          worker.clock = 0;
          this.game._act(worker, { s: gathering, kind: 'harvest' });
        }

        return;
      }

      worker.restaurantGatherSource = null;
      const point = kitchen.restaurantInputPoints?.[carried] || kitchen.inputPoint;

      if (!point || !this.travel(worker, point, dt)) return;

      if (
        !this.contact(worker, kitchen, point, 'input') ||
        (kitchen.inputs?.[carried] || 0) >= kitchen.inputCapacity!
      )
        return;

      worker.clock = (worker.clock || 0) + dt;

      if (worker.clock + 1e-8 < (this.game.config.workerDropOffInterval ?? 0.2)) return;

      worker.clock = 0;

      if (
        worker.inventory.filter(
          /** 只在本趟配方原料剩最后一件时标记，其他随身物品不会阻止整批完成。 */
          (product) => !!kitchen.recipe?.[product],
        ).length === 1
      )
        this.game.workerFatigueSystem?.expectCycleCompletion(worker, carried);

      this.game._act(worker, { s: kitchen, kind: 'input', product: carried });

      if (
        !worker.inventory.some(
          /** 一批真实原料全部送完才记一次循环，不按单件或空跑计疲劳。 */
          (product) => !!kitchen.recipe?.[product],
        )
      )
        this.game.workerFatigueSystem?.recordCycle(worker);

      return;
    }

    const products = Object.keys(kitchen.recipe || {}).sort(
      /** 使用可制作份数比较原料短板，不因原料容量不同而长期偏取一种。 */ (a, b) =>
        (kitchen.inputs?.[a] || 0) / kitchen.recipe![a] -
        (kitchen.inputs?.[b] || 0) / kitchen.recipe![b],
    );

    let source: Station | undefined;

    for (const product of products) {
      if ((kitchen.inputs?.[product] || 0) >= kitchen.inputCapacity!) continue;

      source = this.game.state.stations
        .filter(
          /** 仅绑定本章田块和鸡窝，禁止跨章搬走祭祀产线物料。 */ (station) =>
            station.active &&
            station.product === product &&
            station.stock > 0 &&
            [definition.tomatoFieldId, ...definition.eggStationIds].includes(station.id),
        )
        .sort(
          /** 同商品多个鸡窝优先取最近的有货鸡窝。 */ (a, b) =>
            distance(worker, a.usePoint) - distance(worker, b.usePoint),
        )[0];

      if (source) break;
    }

    if (!source) return;

    if (source.mowToInventory) {
      const batch = Math.min(
        worker.capacity || 3,
        Math.max(3, kitchen.recipe?.[source.product!] || 1),
        Math.max(0, kitchen.inputCapacity! - (kitchen.inputs?.[source.product!] || 0)),
      );

      this.gatherCrops(worker, source, dt, batch);

      return;
    }

    if (
      this.travel(worker, source.usePoint, dt) &&
      this.contact(worker, source, source.usePoint, 'output')
    ) {
      worker.clock = (worker.clock || 0) + dt;

      if (worker.clock + 1e-8 < (this.game.config.workerPickupInterval ?? 0.2)) return;

      worker.clock = 0;
      this.game._act(worker, { s: source, kind: 'harvest' });
      worker.restaurantGatherSource = source.id;
    }
  }

  /** 专属岗位由餐馆接管，旧收银、棉田和运布岗位继续走原系统。 */
  updateWorker(worker: Worker, dt: number): boolean {
    if (!this.definition || !['chef', 'porter', 'waiter'].includes(worker.role)) return false;

    if (!this.active) return true;

    worker.moving = false;
    worker.working = false;

    if (this.game.workerFatigueSystem?.isResting(worker)) return true;

    if (worker.role === 'chef') {
      const kitchen = this.game.station(this.definition.kitchenStationId);

      if (kitchen?.active) this.travel(worker, kitchen.staffPoint || kitchen.usePoint, dt);
    } else if (worker.role === 'waiter') this.waiter(worker, dt);
    else {
      const kitchen = this.game.station(this.definition.kitchenStationId);

      // 正式配方四件的搬运工须能背满一份；读档保留旧容量时也同步补足，不改其它岗位。
      worker.capacity = Math.max(worker.capacity || 3, ...Object.values(kitchen?.recipe || {}));
      this.porter(worker, dt);
    }

    return true;
  }

  /** 第二章目标按真实物料和桌况更新，不覆盖未扩张时的第一章教学。 */
  updateObjective(): void {
    if (!this.active) return;

    const definition = this.definition!;

    const missing = this.game.expansions.find(
      /** 主线只提示当前已显露且未建成的餐馆设施。 */ (stage) =>
        stage.visible &&
        !stage.unlocked &&
        stage.stations.some(
          /** 只识别本章真实设施，第一章仍在后台继续经营。 */ (id: string) =>
            [
              definition.tomatoFieldId,
              definition.kitchenStationId,
              ...definition.eggStationIds,
              ...definition.tables.map(/** 收集四桌对应设施标识。 */ (table) => table.stationId),
            ].includes(id),
        ),
    );

    const kitchen = this.game.station(definition.kitchenStationId);

    this.game.state.objective = missing
      ? `建设${missing.name} · ${missing.remaining}金币`
      : this.game.state.customers.some(
            /** 全部桌位脏时优先提示释放座位，防止顾客持续等位离开。 */ (customer) =>
              customer.phase === 'restaurant-wait',
          ) &&
          this.state!.tables.some(
            /** 脏桌确实存在时才提示清理。 */ (table) =>
              ['dirty', 'cleaning'].includes(table.phase),
          )
        ? '清理餐桌，让等位顾客入座'
        : kitchen && kitchen.stock >= kitchen.capacity
          ? '餐台已满，先取餐送给顾客'
          : kitchen?.processing
            ? this.getKitchenFeedback()!.text
            : (kitchen?.inputs?.tomato || 0) < (kitchen?.recipe?.tomato || 1)
              ? '割番茄，背到加工桌的番茄槽'
              : (kitchen?.inputs?.egg || 0) < (kitchen?.recipe?.egg || 1)
                ? '到鸡窝收鸡蛋，背到加工桌的鸡蛋槽'
                : !kitchen?.stock
                  ? '站到加工位制作大餐，或招聘厨师'
                  : '把大餐送给顾客，清桌并领取入口现金台金币';
  }
}
