import { AUTHORED_DEMANDS } from '../SlotData.ts';
import type { AuthoredCustomerDemand } from '../level/LevelDefinition.ts';
import { clamp, distance } from '../simulation/SimulationMath.ts';
import type {
  Customer,
  DemandLine,
  Point,
  ProductId,
  SimulationContext,
  Station,
} from '../simulation/SimulationTypes.ts';

interface PopulationSlot {
  id: string;
  stage: string;
  initialPosition: Point;
}

/** 管理普通顾客的人口、需求、站位预约、购物与耐心状态。 */
export class CustomerAI {
  private game: SimulationContext;

  /** 接入共享模拟上下文，使顾客行为与经营状态使用同一份数据。 */
  constructor(game: SimulationContext) {
    this.game = game;
  }

  /** 创建顾客；首次激活使用关卡指定出生位并延迟进场，补员立即开始购物。 */
  spawnCustomer(initialSlot: PopulationSlot | null = null): Customer {
    const game = this.game;
    const points = game.levelDefinition.customerSpawns;

    const spawn =
      initialSlot?.initialPosition || points[Math.floor(game._random() * points.length)];

    const customer: Customer = {
      id: `customer${game._nextId++}`,
      x: spawn.x,
      z: spawn.z,
      ...(spawn.y !== undefined ? { y: spawn.y } : {}),
      yaw: 0,
      ...(Number.isFinite(game.config.customerNavigationRadius)
        ? { navigationRadius: game.config.customerNavigationRadius }
        : {}),
      phase: initialSlot ? 'entering' : 'browse',
      basket: [],
      desired: 0,
      demand: null,
      path: [],
      target: null,
      shelf: null,
      wait: 0,
      color: Math.floor(game._random() * 9),
      hatVariant: Math.floor(game._random() * 8),
      ...(initialSlot ? { entryDelay: 1, populationSlot: initialSlot.id } : {}),
    };

    game.state.customers.push(customer);

    if (!initialSlot) {
      game._assignDemand(customer);
      game._selectShelf(customer);
    }

    return customer;
  }

  /** 汇总已开放阶段对应的人口槽，同时兼容旧存档中已拥有的设施。 */
  private activePopulationSlots(): PopulationSlot[] {
    const game = this.game;
    const opened = new Set<string>(game.state.unlockedStages);

    // 保留旧存档中已拥有设施对人口槽激活的兼容行为。
    for (const station of game.state.stations) {
      if (station.active) opened.add(station.id);
    }

    return game.levelDefinition.customerActivationSlots.filter(
      /** 仅保留前置阶段或旧设施已经开放的人口槽。 */ (slot: PopulationSlot) =>
        opened.has(slot.stage),
    );
  }

  /** 按已激活人口槽补齐在店人数；首次使用原始出生位，后续补员遵守可选人数上限。 */
  updateCustomerPopulation(): void {
    const game = this.game;
    const activeSlots = this.activePopulationSlots();
    const override = game.config.maxCustomers;

    const limit =
      Number.isFinite(override) && Number(override) >= 0
        ? Math.min(activeSlots.length, Math.floor(Number(override)))
        : activeSlots.length;

    const liveCount = game.state.customers.filter(
      /** 只统计仍在购物流程中的顾客，离店者不占补员名额。 */ (customer: Customer) =>
        customer.phase !== 'exit' && !customer.remove,
    ).length;

    let missing = Math.max(0, limit - liveCount);

    if (!missing) return;

    const activated = game.state.customerActivatedSlots || (game.state.customerActivatedSlots = []);

    for (const slot of activeSlots) {
      if (!missing) break;

      if (activated.includes(slot.id)) continue;

      activated.push(slot.id);
      game._spawnCustomer(slot);
      missing--;
    }

    while (missing-- > 0) game._spawnCustomer();
  }

  /** 选择离顾客最近的出口，排序副本以保护关卡原始配置。 */
  exitPoint(customer: Customer): Point {
    // 只排序副本，保持关卡原始出口顺序不变。
    return [...this.game.levelDefinition.customerExits].sort(
      /** 按到顾客的距离排列出口，优先使用最近位置。 */ (a: Point, b: Point) =>
        distance(customer, a) - distance(customer, b),
    )[0];
  }

  /** 沿用 APK 的需求可达性门槛；番茄和鸡蛋豁免，其余商品需同时开放货架与生产设施。 */
  private sourceUnavailable(source: AuthoredCustomerDemand): boolean {
    const productTypes: Record<number, ProductId> = this.game.levelDefinition.customerDemand
      ?.productTypes ?? {
      1: 'tomato',
      3: 'sauce',
      10: 'egg',
    };

    const stations = this.game.state.stations;

    // 原生 IsDemandAchievable 对番茄和鸡蛋豁免此供应链门槛。
    return source.types.some(
      /** 检查任一种受门槛限制的商品是否缺少可用供应链。 */ (type) =>
        type !== 1 &&
        type !== 10 &&
        (!stations.some(
          /** 确认目标商品已有开放货架可供顾客取货。 */ (station: Station) =>
            station.active && station.kind === 'shelf' && station.product === productTypes[type],
        ) ||
          !stations.some(
            /** 确认目标商品已有开放加工设备可供生产。 */ (station: Station) =>
              station.active &&
              (station.kind === 'plant' ||
                station.kind === 'machine' ||
                station.kind === 'animal') &&
              station.product === productTypes[type],
          )),
    );
  }

  /** 刷新解锁供应链缓存；原版两端解锁均即时补入新类型，完整列表每十秒重建并按枚举排序。 */
  private proceduralProducts(): ProductId[] {
    const game = this.game;

    const products = Object.keys(game.products)
      .filter(
        /** 不依赖库存数量，只要求同类货架和生产来源都已经解锁。 */ (id) =>
          game.state.stations.some(
            /** 多个同类货架只占一个需求候选类型。 */ (station) =>
              station.active && station.kind === 'shelf' && station.product === id,
          ) &&
          game.state.stations.some(
            /** 自动产出与卡车等显式货源也属于原版工厂解锁表，不限定为配方设备。 */ (station) =>
              station.active &&
              station.product === id &&
              (station.kind === 'plant' ||
                station.kind === 'machine' ||
                station.kind === 'animal' ||
                station.demandSource === true),
          ),
      )
      .sort(
        /** 原 UpdateObjectDemandList 按商品枚举升序生成，而非按货架或资源导出顺序。 */ (a, b) =>
          game.product(a).objectType - game.product(b).objectType,
      );

    const previous = game.state.proceduralSupplyProducts as ProductId[] | undefined;

    if (
      !previous?.length ||
      game.state.time - (game.state.proceduralSupplyUpdatedAt ?? -10) >= 10
    ) {
      game.state.proceduralSupplyProducts = products;
      game.state.proceduralSupplyUpdatedAt = game.state.time;
    } else {
      for (const id of products) if (!previous.includes(id)) previous.push(id);
    }

    return [...game.state.proceduralSupplyProducts];
  }

  /** 复现原程序需求的候选、类型配额与失败六次重置；数量上限依过滤前抽取的种类数决定。 */
  private assignProceduralDemand(customer: Customer): void {
    const game = this.game;
    const available = this.proceduralProducts();
    const counts = (game.state.proceduralDemandCounts ??= {});
    const failures = (game.state.proceduralDemandFailures ??= {});

    customer.demand = [];
    customer.demandCountedProducts = [];
    customer.proceduralDemandReleased = false;

    if (!available.length) {
      const fallback = game.levelDefinition.customerDemand.orders[0];

      customer.demand = fallback.types.map(
        /** 空供应链时原版复制第一份场景需求，不生成空篮或另猜商品数量。 */ (type, index) => ({
          product: game.levelDefinition.customerDemand.productTypes[type],
          quantity: fallback.required[index],
        }),
      );

      customer.demandCountedProducts = customer.demand.map(
        /** 原回退分支不增加配额，但付款完成仍对原始每个类型减一，允许计数为负。 */ (line) =>
          line.product,
      );
    } else {
      const typeCount = 1 + Math.floor(game._random() * Math.min(available.length, 5));

      for (let index = available.length - 1; index >= 1; index--) {
        const id = available[index];

        if ((failures[id] || 0) >= 6) {
          failures[id] = 0;
          counts[id] = 0;
        }

        if ((counts[id] || 0) >= game.product(id).demandQuota) {
          failures[id] = (failures[id] || 0) + 1;
          available.splice(index, 1);
        }
      }

      const selectedTypeCount = Math.min(typeCount, available.length);

      for (let index = 0; index < selectedTypeCount; index++) {
        const product = available.splice(Math.floor(game._random() * available.length), 1)[0];
        const maximum = typeCount === 3 || typeCount === 4 ? 3 : 2;

        customer.demand.push({ product, quantity: 1 + Math.floor(game._random() * maximum) });
        counts[product] = (counts[product] || 0) + 1;
        customer.demandCountedProducts.push(product);
      }
    }

    customer.authoredDemandId = null;
    customer.authoredDemandIndex = null;

    customer.desired = customer.demand.reduce(
      /** 总目标件数由最终选中的类型和数量决定，配额计数仍每类型只加一。 */ (sum, line) =>
        sum + line.quantity,
      0,
    );
  }

  /** 仅在实际支付成功时释放原订单每个类型的配额；缺货删数量与空篮折返不释放。 */
  completeDemand(customer: Customer): void {
    if (customer.proceduralDemandReleased || !customer.demandCountedProducts) return;

    const counts = this.game.state.proceduralDemandCounts || {};

    for (const id of customer.demandCountedProducts) counts[id] = (counts[id] || 0) - 1;

    customer.proceduralDemandReleased = true;
  }

  /** 仅为尚无清单的顾客生成需求；前期沿用原始需求与救济规则，后期从开放货架随机选择。 */
  assignDemand(customer: Customer): void {
    if (customer.demand?.length) return;

    const game = this.game;

    const demandConfig = game.levelDefinition.customerDemand;

    if (demandConfig?.mode === 'procedural') {
      this.assignProceduralDemand(customer);

      return;
    }

    const productTypes: Record<number, ProductId> = demandConfig?.productTypes ?? {
      1: 'tomato',
      3: 'sauce',
      10: 'egg',
    };

    const orders = demandConfig?.orders ?? AUTHORED_DEMANDS;
    const codeProceduralStart = demandConfig?.startCodeProceduralFromIndex ?? 61;
    const randomTailStart = demandConfig?.startProceduralFromIndex ?? 45;
    const basicDemandCount = demandConfig?.basicDemandUpToIndex ?? 34;

    if (game.state.currentDemandIndex < codeProceduralStart) {
      const pressure =
        game.state.customers.filter(
          /** 统计其他未离店且需求不可达的顾客，用于触发原始救济需求。 */ (other: Customer) =>
            other.id !== customer.id && other.phase !== 'exit' && other.demandUnachievable,
        ).length / Math.max(1, this.activePopulationSlots().length);

      const help =
        game.state.currentDemandIndex > 24 &&
        pressure >= (demandConfig?.maxUnachievablePressure ?? 0.4);

      let index = help
        ? Math.floor(game._random() * basicDemandCount)
        : game.state.temporaryDemandIndex || 0;

      if (!help && index >= randomTailStart)
        index = randomTailStart + Math.floor(game._random() * (orders.length - randomTailStart));

      const source = orders[index];

      customer.demandToHelpPlayers = help;
      customer.demandUnachievable = this.sourceUnavailable(source);
      game.state.temporaryDemandIndex = index + 1;
      customer.authoredDemandIndex = index;
      customer.authoredDemandId = source.id;

      customer.demand = source.types.map(
        /** 将原始商品类型及对应数量转换为模拟使用的购物清单。 */ (type: number, i: number) => ({
          product: productTypes[type],
          quantity: source.required[i],
        }),
      );
    } else {
      const available: ProductId[] = [
        ...new Set(
          game.state.stations
            .filter(
              /** 仅从已经开放的货架提取随机需求候选。 */ (station: Station) =>
                station.active && station.kind === 'shelf',
            )
            .map(
              /** 将候选货架转换为其销售商品标识。 */ (station: Station) =>
                station.product as ProductId,
            ),
        ),
      ];

      if (!available.length) available.push(Object.keys(game.products)[0]);

      const typeCount = 1 + Math.floor(game._random() * Math.min(available.length, 5));

      customer.demand = [];

      for (let i = 0; i < typeCount; i++) {
        const index = Math.floor(game._random() * available.length);
        const product = available.splice(index, 1)[0];
        const maximum = typeCount === 3 || typeCount === 4 ? 3 : 2;

        customer.demand.push({
          product,
          quantity: 1 + Math.floor(game._random() * maximum),
        });
      }

      customer.authoredDemandId = null;
      customer.authoredDemandIndex = null;
    }

    customer.desired = customer.demand.reduce(
      /** 累加清单数量，记录本次购物的总目标件数。 */ (sum: number, line: DemandLine) =>
        sum + line.quantity,
      0,
    );
  }

  /** 返回尚未买足的商品需求，以购物篮的实际件数判断完成情况。 */
  remainingDemand(customer: Customer): DemandLine[] {
    return (customer.demand || []).filter(
      /** 保留购物篮件数仍低于需求数量的清单项。 */ (line: DemandLine) =>
        customer.basket.filter(
          /** 统计购物篮中与当前需求相同的商品。 */ (product) => product === line.product,
        ).length < line.quantity,
    );
  }

  /** 检查原货架站位是否仍有顾客占用，供原生优先空槽规则选择。 */
  shelfSlotFree(station: Station, index: number, customerId: string): boolean {
    return !this.game.state.customers.some(
      /** 检测其他顾客的站位预约与等待位置是否阻塞该取货点。 */ (customer: Customer) =>
        customer.id !== customerId &&
        ((customer.shelf === station.id &&
          customer.shelfSlot === index &&
          ['browse', 'checkout-wait', 'waiting'].includes(customer.phase)) ||
          (customer.phase === 'waiting' && distance(customer, station.customerSlots[index]) < 0.5)),
    );
  }

  /** 清除顾客的货架预约，使其他顾客可以使用该站位。 */
  releaseShelf(customer: Customer): void {
    customer.shelf = null;
    customer.shelfSlot = null;
    customer.shelfSlotId = null;
    customer.shelfApproachPoint = null;
    customer.shelfRequestedPoint = null;
    customer.shelfFacingTarget = null;
    customer.shelfFacingElapsed = 0;
  }

  /** 读取站位对应的原注视点，并同步该站位本轮累积的世界坐标扰动。 */
  private shelfLookAtPoint(station: Station, index: number): Point {
    const lookAt = station.lookAtPoints?.[index] || station;
    const offset = station.customerSlotOffsets?.[index];

    return {
      ...lookAt,
      x: lookAt.x + (offset?.x || 0),
      z: lookAt.z + (offset?.z || 0),
    };
  }

  /** 沿原 DOLookAt 的一秒默认 OutQuad 转向独立目标，按购物或排队分别保存过渡。 */
  private faceLookAt(customer: Customer, lookAt: Point, kind: 'shelf' | 'queue', dt: number): void {
    const targetKey = `${kind}FacingTarget`;
    const startKey = `${kind}FacingStart`;
    const elapsedKey = `${kind}FacingElapsed`;

    if (customer[targetKey] == null) {
      customer[startKey] = customer.yaw;
      customer[targetKey] = Math.atan2(lookAt.x - customer.x, lookAt.z - customer.z);
      customer[elapsedKey] = 0;
    }

    customer[elapsedKey] = Math.min(1, customer[elapsedKey] + dt);

    const progress = 1 - (1 - customer[elapsedKey]) ** 2;
    const difference = customer[targetKey] - customer[startKey];
    const shortest = Math.atan2(Math.sin(difference), Math.cos(difference));

    customer.yaw = customer[startKey] + shortest * progress;
  }

  /** 到货架后读取本槽子注视目标，避免不同边缘的推车朝共同中心汇聚。 */
  private faceShelf(customer: Customer, station: Station, dt: number): void {
    this.faceLookAt(customer, this.shelfLookAtPoint(station, customer.shelfSlot), 'shelf', dt);
  }

  /** 将原世界扰动目标投到连通导航区域，近似网格孤岛则沿用本槽最近的可达投影。 */
  private shelfApproachPoint(
    customer: Customer,
    station: Station,
    index: number,
    requested: Point,
  ): Point {
    const game = this.game;
    const candidate = { ...requested, ...game._nearestFree(requested, customer.navigationRadius) };

    const layoutKey =
      station.customerSlots
        .map(
          /** 只按作者站位坐标识别导航投影缓存，编辑布局后不能沿用旧世界位置。 */ (slot) =>
            `${slot.id}:${slot.x}:${slot.z}`,
        )
        .join('|') + `:${customer.navigationRadius ?? game.config.radius}`;

    if (station.customerApproachLayoutKey !== layoutKey) {
      station.customerApproachPoints = [];
      station.customerApproachLayoutKey = layoutKey;
    }

    const previous = station.customerApproachPoints || (station.customerApproachPoints = []);

    if (game.findPath(customer, candidate).length) {
      previous[index] = { ...candidate };
      customer.shelfNavigationFallback = false;

      return candidate;
    }

    // 原 NavMesh 与矩形网格并不相同；不能把墙外“可站立”孤岛当作可达目标反复重寻路。
    const original = station.customerSlots[index];

    let fallback = {
      ...requested,
      ...game._nearestFree(previous[index] || original, customer.navigationRadius),
    };

    if (!game.findPath(customer, fallback).length)
      fallback = { ...requested, ...game._nearestFree(original, customer.navigationRadius) };

    customer.shelfNavigationFallback = true;

    return fallback;
  }

  /** 为剩余需求选择原货架；槽满时允许重叠取位，缺货架才等待，买齐后转去结账。 */
  selectShelf(customer: Customer): void {
    const game = this.game;

    game._assignDemand(customer);
    const remaining = game._remainingDemand(customer);

    if (!remaining.length) return game._queue(customer);

    const nativeProcedural = game.levelDefinition.customerDemand?.mode === 'procedural';
    const requestedDemand = nativeProcedural ? remaining.slice(0, 1) : remaining;

    const shelves = game.state.stations.filter(
      /** 筛选已开放且满足剩余需求的货架；原槽位全满仍允许随机共享。 */ (station: Station) =>
        station.active &&
        station.kind === 'shelf' &&
        requestedDemand.some(
          /** 判断货架商品是否仍在顾客的未完成清单中。 */ (line: DemandLine) =>
            line.product === station.product,
        ) &&
        station.customerSlots.length > 0,
    );

    if (!shelves.length) {
      const unlocked = game.state.stations.some(
        /** 判断是否已有匹配货架，以区分等待空位与等待解锁。 */ (station: Station) =>
          station.active &&
          station.kind === 'shelf' &&
          requestedDemand.some(
            /** 确认开放货架销售的商品仍有未完成需求。 */ (line: DemandLine) =>
              line.product === station.product,
          ),
      );

      customer.phase = 'waiting';
      customer.wait = 0;
      customer.path = [];
      customer.waitingForLockedDemand = !unlocked;

      if (customer.waitingForLockedDemand) {
        if (customer.angry) {
          for (const line of remaining) {
            line.quantity = customer.basket.filter(
              /** 按已拿到的件数收缩无法满足的需求，避免愤怒顾客继续等待锁定商品。 */ (product) =>
                product === line.product,
            ).length;
          }

          if (customer.basket.length) return game._queue(customer);

          game._releaseShelf(customer);
          game._resetPatience(customer);
          customer.phase = 'exit';
          game._go(customer, game._exitPoint(customer));

          return;
        }

        // 未开放货架没有可占用站位，仍维持同商品的耐心生命周期，避免无限等待。
        const line = remaining[0];

        if (
          customer.currentProduct !== line.product ||
          customer.patienceStageProduct !== line.product
        ) {
          game._resetPatience(customer);
          customer.patienceStageProduct = line.product;
        }

        customer.currentProduct = line.product;
        customer.currentRequired = line.quantity;

        customer.currentCollected = customer.basket.filter(
          /** 统计当前等待商品已入篮的件数，供耐心与需求展示使用。 */ (product) =>
            product === line.product,
        ).length;
      }

      return;
    }

    customer.waitingForLockedDemand = false;

    const fresh = shelves.filter(
      /** 优先选择尚未入篮的商品货架，减少重复往返。 */ (station: Station) =>
        !customer.basket.includes(station.product as ProductId),
    );

    const choice = fresh.length ? fresh : shelves;

    const station = nativeProcedural
      ? [...choice].sort(
          /** 原版先买清单当前类型；同类架优先库存最多，平手沿原货架登记顺序。 */ (a, b) =>
            b.stock - a.stock || (a.demandShelfOrder ?? 0) - (b.demandShelfOrder ?? 0),
        )[0]
      : choice[Math.floor(game._random() * choice.length)];

    let index = station.customerSlots.findIndex(
      /** 先沿原数组顺序寻找空槽；全部占用后由下一分支随机复用。 */ (
        _slot: Point,
        slotIndex: number,
      ) => game._shelfSlotFree(station, slotIndex, customer.id),
    );

    if (index < 0) index = Math.floor(game._random() * station.customerSlots.length);

    const point = station.customerSlots[index];
    const offsets = station.customerSlotOffsets || (station.customerSlotOffsets = []);
    const previous = offsets[index] || { x: 0, z: 0 };

    const offset = {
      x: previous.x + game._random() * 2 - 1,
      z: previous.z + game._random() * 2 - 1,
    };

    // 原 RequestShelfSlot 修改槽位世界坐标；子注视点同移，但不改 APK 静态定义。
    offsets[index] = offset;

    const requested = { ...point, x: point.x + offset.x, z: point.z + offset.z };

    const approach = this.shelfApproachPoint(customer, station, index, requested);

    if (
      customer.currentProduct !== station.product ||
      customer.patienceStageProduct !== station.product
    ) {
      game._resetPatience(customer);
      customer.patienceStageProduct = station.product;
      customer.angry = false;
    }

    customer.currentProduct = station.product;

    customer.currentRequired = customer.demand.find(
      /** 取得所选货架商品的目标采购数量。 */ (line: DemandLine) =>
        line.product === station.product,
    ).quantity;

    customer.currentCollected = customer.basket.filter(
      /** 统计已拿到的同类商品，初始化本轮取货进度。 */ (product) => product === station.product,
    ).length;

    customer.shelf = station.id;
    customer.shelfSlot = index;
    customer.shelfSlotId = point.id;
    customer.shelfRequestedPoint = requested;
    customer.shelfApproachPoint = approach;
    customer.shelfFacingTarget = null;
    customer.shelfFacingElapsed = 0;
    customer.phase = 'browse';
    customer.wait = 0;
    game._go(customer, approach);
  }

  /** 优先加入人数更少且更近的收银队伍；无空位时保留待结账状态重试。 */
  queue(customer: Customer): void {
    const game = this.game;

    customer.angry = false;
    game._resetPatience(customer);

    const cashiers = game.state.stations.filter(
      /** 只考虑已经开放且队列仍有站位的收银台。 */ (station: Station) =>
        station.active &&
        station.kind === 'cashier' &&
        station.queue.length < station.queueSlots.length,
    );

    cashiers.sort(
      /** 优先短队，同长度时选择离顾客更近的收银台。 */ (a: Station, b: Station) =>
        a.queue.length - b.queue.length || distance(customer, a) - distance(customer, b),
    );

    const cashier = cashiers[0];

    if (!cashier) {
      customer.phase = 'checkout-wait';
      customer.wait = 0;
      customer.path = [];

      return;
    }

    game._releaseShelf(customer);

    if (!cashier.queue.includes(customer.id)) cashier.queue.push(customer.id);

    customer.cashier = cashier.id;
    customer.phase = 'queue';
    customer.target = null;
    customer.path = [];
    customer.queueFacingTarget = null;
    customer.queueFacingElapsed = 0;
    game._queueTarget(customer, cashier);
  }

  /** 跟随当前队列索引更新行走目标，仅在目标变化时重新规划路线。 */
  queueTarget(customer: Customer, station: Station): void {
    const index = station.queue.indexOf(customer.id);
    const point = station.queueSlots[index];

    if (!point) return;

    if (customer.queueSlot !== index || customer.queueSlotId !== point.id) {
      customer.queueFacingTarget = null;
      customer.queueFacingElapsed = 0;
    }

    customer.queueSlot = index;
    customer.queueSlotId = point.id;

    if (!customer.target || distance(customer.target, point) > 0.01) this.game._go(customer, point);
  }

  /** 开始新的商品耐心阶段，重置计时、进度与可见状态。 */
  resetPatience(customer: Customer): void {
    customer.itemStageElapsed = 0;
    customer.patienceVisible = false;
    customer.patienceProgress = 0;
    customer.patienceRemaining = this.game.config.customerItemPatienceTime;
  }

  /** 推进当前商品的等待和耐心计时；超时按已取数量结束采购，再选择其他商品或离店。 */
  updateItemPatience(customer: Customer, dt: number): boolean {
    const game = this.game;

    // APK 从到达货架起累计 3+10 秒计时；成功取货不重置，换商品或结账才重置。
    customer.itemStageElapsed = (customer.itemStageElapsed || 0) + dt;
    customer.patienceVisible = customer.itemStageElapsed >= game.config.customerItemWaitTime;

    customer.patienceProgress = clamp(
      (customer.itemStageElapsed - game.config.customerItemWaitTime) /
        game.config.customerItemPatienceTime,
      0,
      1,
    );

    customer.patienceRemaining =
      game.config.customerItemPatienceTime * (1 - customer.patienceProgress);

    if (
      customer.itemStageElapsed + 1e-9 <
      game.config.customerItemWaitTime + game.config.customerItemPatienceTime
    )
      return false;

    const line = customer.demand.find(
      /** 定位正在等待的商品需求，供超时后截断数量。 */ (item: DemandLine) =>
        item.product === customer.currentProduct,
    );

    if (!line) return false;

    const taken = customer.basket.filter(
      /** 统计当前商品已经取到的件数，避免超时丢弃已购商品。 */ (product) =>
        product === customer.currentProduct,
    ).length;

    if (taken >= line.quantity) return false;

    line.quantity = taken;
    customer.currentRequired = taken;
    customer.demandChanged = true;
    customer.angry = true;
    customer.isPatienceTimerComplete = true;

    customer.desired = customer.demand.reduce(
      /** 重新汇总超时调整后的总目标件数。 */ (sum: number, item: DemandLine) =>
        sum + item.quantity,
      0,
    );

    game._emit('customer-patience', '顾客等候过久，结束当前商品采购', {
      customerId: customer.id,
      product: customer.currentProduct,
      taken,
    });

    if (game._remainingDemand(customer).length) game._selectShelf(customer);
    else if (customer.basket.length) game._queue(customer);
    else {
      game._releaseShelf(customer);
      game._resetPatience(customer);
      customer.phase = 'exit';
      game._go(customer, game._exitPoint(customer));
    }

    return true;
  }

  /** 按进场、等待、排队、取货和离店状态推进顾客；取货间隔与耐心均沿用模拟配置。 */
  updateCustomers(dt: number): void {
    const game = this.game;

    for (const customer of game.state.customers) {
      customer.moving = !!customer.path?.length;

      if (customer.phase === 'entering') {
        customer.entryDelay = Math.max(0, customer.entryDelay - dt);

        if (customer.entryDelay <= 1e-7) {
          customer.phase = 'browse';
          game._assignDemand(customer);
          game._selectShelf(customer);
        }

        continue;
      }

      if (
        customer.phase === 'checkout' ||
        (customer.phase === 'exit' && customer.exitStartedAt === game.state.time)
      )
        continue;

      if (customer.phase === 'waiting') {
        if (customer.waitingForLockedDemand && game._updateItemPatience(customer, dt)) continue;

        customer.wait += dt;

        if (customer.wait > 1.5) {
          customer.wait = 0;
          game._selectShelf(customer);
        }

        continue;
      }

      if (customer.phase === 'checkout-wait') {
        customer.wait += dt;

        if (customer.wait > 0.5) {
          customer.wait = 0;
          game._queue(customer);
        }

        continue;
      }

      if (customer.phase === 'queue') {
        const station = game.station(customer.cashier);

        game._queueTarget(customer, station);

        if (game._walk(customer, dt, game.config.customerSpeed)) {
          const lookAt = station.lookAtPoints?.[customer.queueSlot] || station;

          this.faceLookAt(customer, lookAt, 'queue', dt);
        }

        continue;
      }

      const arrived = game._walk(customer, dt, game.config.customerSpeed);

      if (!arrived) continue;

      if (customer.phase === 'exit') {
        customer.remove = true;
        continue;
      }

      if (customer.phase !== 'browse') continue;

      const station = game.station(customer.shelf);
      const point = customer.shelfApproachPoint || station?.customerSlots[customer.shelfSlot];

      if (!point) {
        game._selectShelf(customer);
        continue;
      }

      if (distance(customer, point) > 0.3) {
        game._go(customer, point);
        continue;
      }

      if (game._updateItemPatience(customer, dt)) continue;

      this.faceShelf(customer, station, dt);
      customer.wait += dt;

      if (customer.wait < game.config.customerPickupInterval) continue;

      customer.wait = 0;

      if (station.stock) {
        station.stock--;
        customer.basket.push(station.product as ProductId);

        game._emit('customer-pickup', game.product(station.product).name, {
          from: station,
          to: customer,
          product: station.product,
          slotId: point.id,
          point: {
            x: point.x,
            y: point.y,
            z: point.z,
          },
        });
      }

      customer.currentCollected = customer.basket.filter(
        /** 统计本轮货架商品已入篮的件数，判断是否转去下一个目标。 */ (product) =>
          product === station.product,
      ).length;

      if (!game._remainingDemand(customer).length) game._queue(customer);
      else if (customer.currentCollected >= customer.currentRequired) game._selectShelf(customer);
    }

    game.state.customers = game.state.customers.filter(
      /** 移除已经走到出口的顾客，让后续补员接续经营。 */ (customer: Customer) => !customer.remove,
    );
  }
}
