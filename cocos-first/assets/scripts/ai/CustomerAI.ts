import { AUTHORED_DEMANDS } from '../SlotData.ts';
import type {
  AuthoredCustomerDemand,
  CustomerGroupDefinition,
  PopulationSlot,
} from '../level/LevelDefinition.ts';
import { clamp, distance } from '../simulation/SimulationMath.ts';
import type {
  Customer,
  DemandLine,
  Point,
  ProductId,
  SimulationContext,
  Station,
} from '../simulation/SimulationTypes.ts';

/** 定时客流只保存模拟时刻与人口槽身份，读档后继续剩余等待并采用当前作者配置。 */
export interface CustomerArrivalState {
  version: 1;
  startedAt: number | null;
  lastArrivalAt: number | null;
  slots: Record<string, { customerId: string | null; vacantSince: number | null }>;
}

/** 管理普通顾客的人口、需求、站位预约、购物与耐心状态。 */
export class CustomerAI {
  private game: SimulationContext;

  /** 接入共享模拟上下文，使顾客行为与经营状态使用同一份数据。 */
  constructor(game: SimulationContext) {
    this.game = game;
  }

  /** 创建顾客；分区补员继承人口槽的入口和收银绑定，旧关仍沿用原随机补员。 */
  spawnCustomer(initialSlot: PopulationSlot | null = null, replacement = false): Customer | null {
    const game = this.game;
    const points = game.levelDefinition.customerSpawns;
    const groups = game.levelDefinition.customerGroups;

    if (groups?.length && !initialSlot) {
      const slots = this.activePopulationSlots();

      initialSlot = slots[Math.floor(game._random() * slots.length)] || null;
      replacement = true;
    }

    const group = groups?.find(
      /** 人口槽决定客群，不根据人物当前位置猜测其所属区域。 */
      (entry) => entry.id === initialSlot?.customerGroupId,
    );

    const spawn =
      (replacement ? group?.spawnPoint : undefined) ||
      initialSlot?.initialPosition ||
      points[Math.floor(game._random() * points.length)];

    const spacing = Math.max(
      game.config.customerSpawnMinDistance || 0,
      game.config.customerMinDistance || 0,
    );

    if (
      Number.isFinite(spacing) &&
      spacing > 0 &&
      game.state.customers.some(
        /** 出口旁的离店顾客也占实际空间；等待下帧补位，不把已有角色推开或传送。 */
        (customer) => !customer.remove && distance(customer, spawn) < spacing,
      )
    )
      return null;

    const customer: Customer = {
      id: `customer${game._nextId++}`,
      x: spawn.x,
      z: spawn.z,
      ...(spawn.y !== undefined ? { y: spawn.y } : {}),
      yaw: 0,
      ...(Number.isFinite(game.config.customerNavigationRadius)
        ? { navigationRadius: game.config.customerNavigationRadius }
        : {}),
      phase: initialSlot && !replacement ? 'entering' : 'browse',
      basket: [],
      desired: 0,
      demand: null,
      path: [],
      target: null,
      shelf: null,
      wait: 0,
      color: Math.floor(game._random() * 9),
      hatVariant: Math.floor(game._random() * 8),
      ...(initialSlot ? { populationSlot: initialSlot.id } : {}),
      ...(initialSlot && !replacement ? { entryDelay: 1 } : {}),
      ...(group ? { customerGroupId: group.id, cashierStationId: group.cashierStationId } : {}),
    };

    game.state.customers.push(customer);

    if (!initialSlot || replacement) {
      game._assignDemand(customer);
      game._selectShelf(customer);
    }

    return customer;
  }

  /** 读取当前客群定义；读档仍按人口槽补齐归属，不接受旧存档中的过期收银绑定。 */
  private customerGroup(customer: Customer): CustomerGroupDefinition | undefined {
    const definition = this.game.levelDefinition;

    const slot = definition.customerActivationSlots.find(
      /** 原生人口槽是客群身份的权威来源，人物位置只影响行走。 */
      (entry) => entry.id === customer.populationSlot,
    );

    const id = slot?.customerGroupId || customer.customerGroupId;

    return definition.customerGroups?.find(
      /** 每关只解析自身定义，避免跨关同名客群和柜台串用。 */ (entry) => entry.id === id,
    );
  }

  /** 只向已有完整供应链的客群补员，区域或收银台未开放时不产生等待空单顾客。 */
  private groupAvailable(group: CustomerGroupDefinition): boolean {
    const game = this.game;

    return (
      game._requirements(group.requires || []) &&
      !!game.station(group.cashierStationId)?.active &&
      this.groupProducts(group.products).length > 0
    );
  }

  /** 客群商品只依赖已开放货架和来源，不因临时缺货改变采购范围。 */
  private groupProducts(products: string[]): string[] {
    const stations = this.game.state.stations;

    return products.filter(
      /** 同类商品必须同时存在销售点和已开放产出点，杜绝购买尚未建设的商品。 */
      (product) =>
        stations.some(
          /** 找到当前商品已经开放的销售货架。 */
          (station) => station.active && station.kind === 'shelf' && station.product === product,
        ) &&
        stations.some(
          /** 农作物、动物、加工机和补货车都可成为本关明确的供货来源。 */
          (station) =>
            station.active &&
            station.product === product &&
            (['plant', 'animal', 'machine', 'delivery'].includes(station.kind) ||
              station.demandSource === true),
        ),
    );
  }

  /** 生成本区订单；后期跨区样本保证两侧各买一种，整单始终归出生区收银台。 */
  private assignGroupDemand(customer: Customer, group: CustomerGroupDefinition): void {
    const game = this.game;
    const own = this.groupProducts(group.products);

    const other = this.groupProducts(group.mixedProducts || []).filter(
      /** 跨区商品必须来自另一侧，不能把同一商品重复计为跨区采购。 */
      (product) => !group.products.includes(product),
    );

    const mixed =
      !!group.mixedAfter &&
      game.state.unlockedStages.includes(group.mixedAfter) &&
      own.length > 0 &&
      other.length > 0 &&
      game._random() < clamp(group.mixedChance ?? 0.25, 0, 1);

    const selected = own.length ? [own.splice(Math.floor(game._random() * own.length), 1)[0]] : [];

    if (mixed) selected.push(other[Math.floor(game._random() * other.length)]);
    else if (own.length && game._random() < 0.35)
      selected.push(own[Math.floor(game._random() * own.length)]);

    customer.customerGroupId = group.id;
    customer.cashierStationId = group.cashierStationId;
    customer.mixedShopping = mixed;

    customer.demand = selected.map(
      /** 每种已选商品取一到两件，保持首版搬运与排队节奏可控。 */
      (product) => ({ product, quantity: 1 + Math.floor(game._random() * 2) }),
    );

    customer.desired = customer.demand.reduce(
      /** 合计本次实际清单数量，供购物完成与界面进度使用。 */
      (sum, line) => sum + line.quantity,
      0,
    );

    customer.authoredDemandId = null;
    customer.authoredDemandIndex = null;
    customer.demandCountedProducts = undefined;
    customer.proceduralDemandReleased = true;
  }

  /** 恢复当前作者定义中的客群与柜台，重排尚未开始付款的失效队列。 */
  restoreCustomerGroup(customer: Customer): void {
    const group = this.customerGroup(customer);

    if (!group) return;

    customer.customerGroupId = group.id;
    customer.cashierStationId = group.cashierStationId;

    if (customer.phase !== 'queue' || customer.cashier === group.cashierStationId) return;

    for (const station of this.game.state.stations)
      if (station.kind === 'cashier') {
        const index = station.queue.indexOf(customer.id);

        if (index >= 0) station.queue.splice(index, 1);
      }

    customer.phase = 'checkout-wait';
    customer.path = [];
    customer.target = null;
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
      /** 分区人口槽还要求本客群可营业；旧关不启用分组时保留原开放条件。 */ (
        slot: PopulationSlot,
      ) => {
        if (!opened.has(slot.stage)) return false;

        if (!game.levelDefinition.customerGroups?.length) return true;

        const group = game.levelDefinition.customerGroups.find(
          /** 根据人口槽的作者字段匹配客群。 */ (entry) => entry.id === slot.customerGroupId,
        );

        return !!group && this.groupAvailable(group);
      },
    );
  }

  /** 按当前模拟时钟修复客流旧档；有效绝对时刻保留，缺失记录从载入时刻开始等待。 */
  restoreCustomerArrivalState(): void {
    const game = this.game;

    if (game.levelDefinition.balance?.customerArrival?.mode !== 'timed') {
      game.state.customerArrivalState = null;

      return;
    }

    const now = game.state.time;
    const saved = game.state.customerArrivalState;
    const valid = saved?.version === 1 && saved.slots && typeof saved.slots === 'object';

    const time = /** 只接纳已经发生的模拟时刻，拒绝损坏存档中的未来或非有限值。 */ (
      value: unknown,
    ): number | null =>
      typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= now
        ? value
        : null;

    const state: CustomerArrivalState = {
      version: 1,
      startedAt: valid ? time(saved.startedAt) : null,
      lastArrivalAt: valid ? time(saved.lastArrivalAt) : null,
      slots: {},
    };

    const live = game.state.customers.filter(
      /** 离店角色仍留在画面中，但不能占用营业名额或重绑到空人口槽。 */
      (customer) => customer.phase !== 'exit' && !customer.remove,
    );

    const available = this.activePopulationSlots();
    const activated: string[] = (game.state.customerActivatedSlots ??= []);

    for (const slot of game.levelDefinition.customerActivationSlots) {
      let occupant = live.find(
        /** 已有槽身份优先保留，避免同一顾客在读档时换入口与客群。 */
        (customer) => customer.populationSlot === slot.id,
      );

      if (!occupant && available.includes(slot)) {
        occupant = live.find(
          /** 旧普通店随机补员没有槽身份；仅补上空槽归属，不改变实物订单与当前位置。 */
          (customer) =>
            !customer.populationSlot &&
            (!slot.customerGroupId || customer.customerGroupId === slot.customerGroupId),
        );

        if (occupant) occupant.populationSlot = slot.id;
      }

      const previous = valid ? saved.slots[slot.id] : null;

      state.slots[slot.id] = {
        customerId: occupant?.id || null,
        vacantSince: occupant
          ? null
          : (time(previous?.vacantSince) ?? (activated.includes(slot.id) ? now : null)),
      };

      if (occupant && !activated.includes(slot.id)) activated.push(slot.id);
    }

    // 配置由原版补位切换为定时模式时，先等待当前配置的首延迟，不在载入帧连生多人。
    const cap = game.config.maxCustomers;
    const enabled = !Number.isFinite(cap) || Number(cap) < 0 || Number(cap) >= 1;

    if (state.startedAt === null && available.length && enabled) state.startedAt = now;

    game.state.customerArrivalState = state;
  }

  /** 定时模式每帧最多成功出生一位；入口受阻不消费间隔，离店延迟按各槽独立计算。 */
  private updateTimedCustomerPopulation(activeSlots: PopulationSlot[], limit: number): void {
    const game = this.game;
    const arrival = game.levelDefinition.balance!.customerArrival!;

    if (!game.state.customerArrivalState) this.restoreCustomerArrivalState();

    const state = game.state.customerArrivalState as CustomerArrivalState;
    const now = game.state.time;
    const candidates = activeSlots.slice(0, limit);
    const activated: string[] = (game.state.customerActivatedSlots ??= []);

    const live = game.state.customers.filter(
      /** 成功结账或折返就释放营业人数，画面中的离店角色仍由出生间距另行避让。 */
      (customer) => customer.phase !== 'exit' && !customer.remove,
    );

    for (const slot of game.levelDefinition.customerActivationSlots) {
      const occupant = live.find(
        /** 每槽以稳定身份跟踪最后的营业顾客，不能用顾客总人数猜补员时刻。 */
        (customer) => customer.populationSlot === slot.id,
      );

      const record = (state.slots[slot.id] ??= { customerId: null, vacantSince: null });

      if (occupant) {
        record.customerId = occupant.id;
        record.vacantSince = null;
      } else if (record.customerId) {
        record.customerId = null;
        record.vacantSince = now;
      } else if (activated.includes(slot.id) && record.vacantSince === null) {
        record.vacantSince = now;
      }
    }

    if (!candidates.length) return;

    if (state.startedAt === null) state.startedAt = now;

    const nextAt =
      state.lastArrivalAt === null
        ? state.startedAt + arrival.firstDelay
        : state.lastArrivalAt + arrival.interval;

    if (
      live.length >= limit ||
      now + 1e-9 < nextAt ||
      (state.lastArrivalAt !== null && now <= state.lastArrivalAt)
    )
      return;

    for (const slot of candidates) {
      const record = state.slots[slot.id];

      if (record.customerId) continue;

      const replacement = activated.includes(slot.id);

      if (
        replacement &&
        record.vacantSince !== null &&
        now + 1e-9 < record.vacantSince + arrival.replacementDelay
      )
        continue;

      const customer =
        replacement && !game.levelDefinition.customerGroups?.length
          ? this.spawnCustomer()
          : this.spawnCustomer(slot, replacement);

      if (!customer) continue;

      customer.populationSlot = slot.id;
      record.customerId = customer.id;
      record.vacantSince = null;
      state.lastArrivalAt = now;

      if (!replacement) activated.push(slot.id);

      return;
    }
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

    if (game.levelDefinition.balance?.customerArrival?.mode === 'timed') {
      this.updateTimedCustomerPopulation(activeSlots, limit);

      return;
    }

    game.state.customerArrivalState = null;

    const liveCount = game.state.customers.filter(
      /** 只统计仍在购物流程中的顾客，离店者不占补员名额。 */ (customer: Customer) =>
        customer.phase !== 'exit' && !customer.remove,
    ).length;

    let missing = Math.max(0, limit - liveCount);

    if (!missing) return;

    if (game.levelDefinition.customerGroups?.length) {
      const activated = (game.state.customerActivatedSlots ??= []);

      for (const slot of activeSlots.slice(0, limit)) {
        if (!missing) break;

        const occupied = game.state.customers.some(
          /** 每个人口槽单独补员，离场顾客不阻止同门的新顾客进入。 */
          (customer) =>
            customer.populationSlot === slot.id && customer.phase !== 'exit' && !customer.remove,
        );

        if (occupied) continue;

        const replacement = activated.includes(slot.id);

        if (!this.spawnCustomer(slot, replacement)) continue;

        if (!replacement) activated.push(slot.id);

        missing--;
      }

      return;
    }

    const activated = game.state.customerActivatedSlots || (game.state.customerActivatedSlots = []);

    for (const slot of activeSlots) {
      if (!missing) break;

      if (activated.includes(slot.id)) continue;

      if (!game._spawnCustomer(slot)) continue;

      activated.push(slot.id);
      missing--;
    }

    if (
      activeSlots.some(
        /** 尚未成功出生的首次激活必须继续等待原入口，不能改从随机补位口绕过间距。 */
        (slot) => !activated.includes(slot.id),
      )
    )
      return;

    while (missing-- > 0) if (!game._spawnCustomer()) break;
  }

  /** 选择离顾客最近的出口，排序副本以保护关卡原始配置。 */
  exitPoint(customer: Customer): Point {
    const group = this.customerGroup(customer);

    if (group?.exitPoint) return group.exitPoint;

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

  /** 仅消费关卡明确配置的开局订单前缀，保持分区柜台身份且不占用程序订单配额。 */
  private assignOpeningDemand(
    customer: Customer,
    group: CustomerGroupDefinition | undefined,
  ): boolean {
    const game = this.game;
    const demand = game.levelDefinition.customerDemand;
    const index = game.state.openingDemandIndex || 0;
    const source = demand?.openingOrders?.[index];

    if (!source) return false;

    game.state.openingDemandIndex = index + 1;

    customer.demand = source.types.map(
      /** 按作者保存的商品和数量生成独立订单，不共享可变数组。 */ (type, line) => ({
        product: demand.productTypes[type],
        quantity: source.required[line],
      }),
    );

    customer.desired = customer.demand.reduce(
      /** 合计固定订单数量，供进度与实际取货使用。 */ (sum, line) => sum + line.quantity,
      0,
    );

    customer.authoredDemandId = source.id;
    customer.authoredDemandIndex = index;
    customer.demandToHelpPlayers = false;
    customer.demandUnachievable = this.sourceUnavailable(source);
    customer.demandCountedProducts = undefined;
    customer.proceduralDemandReleased = true;

    if (group) {
      customer.customerGroupId = group.id;
      customer.cashierStationId = group.cashierStationId;
      customer.mixedShopping = false;
    }

    return true;
  }

  /** 仅为尚无清单的顾客生成需求；前期沿用原始需求与救济规则，后期从开放货架随机选择。 */
  assignDemand(customer: Customer): void {
    if (customer.demand?.length) return;

    const game = this.game;

    const group = this.customerGroup(customer);

    if (this.assignOpeningDemand(customer, group)) return;

    if (group) {
      this.assignGroupDemand(customer, group);

      return;
    }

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

  /** 固定展示面布局读档后重新采用作者站位，不能继续走向旧版本缓存的背面目标。 */
  private restoreAuthoredShelfTarget(customer: Customer): void {
    const game = this.game;

    if (game.config.customerSlotJitter !== 0 || customer.phase !== 'browse') return;

    const station = game.station(customer.shelf);
    const point = station?.customerSlots?.[customer.shelfSlot];

    if (!point) return;

    const previous = customer.shelfRequestedPoint;

    if (previous && distance(previous, point) < 1e-7) return;

    customer.shelfRequestedPoint = { ...point };

    customer.shelfApproachPoint = this.shelfApproachPoint(
      customer,
      station,
      customer.shelfSlot,
      point,
    );

    customer.shelfFacingTarget = null;
    customer.shelfFacingElapsed = 0;
    game._go(customer, customer.shelfApproachPoint);
  }

  /** 为剩余需求选货架；显式净距关卡槽满时等待，原版仍保留原生随机复用规则。 */
  selectShelf(customer: Customer): void {
    const game = this.game;

    game._assignDemand(customer);
    const remaining = game._remainingDemand(customer);

    if (!remaining.length) return game._queue(customer);

    const nativeProcedural = game.levelDefinition.customerDemand?.mode === 'procedural';
    const requestedDemand = nativeProcedural ? remaining.slice(0, 1) : remaining;

    let shelves = game.state.stations.filter(
      /** 筛选已开放且满足剩余需求的货架；原槽位全满仍允许随机共享。 */ (station: Station) =>
        station.active &&
        station.kind === 'shelf' &&
        requestedDemand.some(
          /** 判断货架商品是否仍在顾客的未完成清单中。 */ (line: DemandLine) =>
            line.product === station.product,
        ) &&
        station.customerSlots.length > 0,
    );

    if (game.config.customerMinDistance > 0)
      shelves = shelves.filter(
        /** 开启净距的策划关不能把多位顾客指向同一取货槽，满架时在当前位置等空位。 */
        (station) =>
          station.customerSlots.some(
            /** 空槽只考虑当前顾客之外的预约，允许本人继续本轮采购。 */ (_slot, index) =>
              game._shelfSlotFree(station, index, customer.id),
          ),
      );

    if (!shelves.length) {
      if (game.config.customerMinDistance > 0) {
        game._releaseShelf(customer);
        customer.target = null;
      }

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

    // 仅显式固定作者槽的关卡关闭累计扰动；原版关卡保留原随机调用与运算顺序。
    const offset =
      game.config.customerSlotJitter === 0
        ? { x: 0, z: 0 }
        : {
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

  /** 分区顾客固定回出生区收银，旧关优先短队和近台；无空位时等待而不越区排队。 */
  queue(customer: Customer): void {
    const game = this.game;
    const group = this.customerGroup(customer);

    if (group) customer.cashierStationId = group.cashierStationId;

    customer.angry = false;
    game._resetPatience(customer);

    const cashiers = game.state.stations.filter(
      /** 分区顾客只排绑定柜台；旧关仍从全部开放且有空槽的柜台选择。 */ (station: Station) =>
        station.active &&
        station.kind === 'cashier' &&
        (!group || station.id === group.cashierStationId) &&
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
    customer.queueEntryReachedFor = null;
    game._queueTarget(customer, cashier);
  }

  /** 跟随当前队列索引更新行走目标，仅在目标变化时重新规划路线。 */
  queueTarget(customer: Customer, station: Station): void {
    const index = station.queue.indexOf(customer.id);
    const point = station.queueSlots[index];

    if (!point) return;

    const entry = station.queueEntryPoint;

    if (entry && customer.queueEntryReachedFor !== station.id) {
      // 原有队列成员已站好时不强迫重走；新成员从指定队尾入口进入，避免横穿左侧人流。
      if (distance(customer, entry) > 0.3 && distance(customer, point) > 0.3) {
        if (!customer.target || distance(customer.target, entry) > 0.01)
          this.game._go(customer, entry);

        return;
      }

      customer.queueEntryReachedFor = station.id;
      customer.queueFacingTarget = null;
      customer.queueFacingElapsed = 0;
    }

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

      if (
        game.config.customerMinDistance > 0 &&
        customer.phase === 'browse' &&
        customer.shelf &&
        game.state.customers.some(
          /** 旧档重复预约由后登记者重新取空槽，不挪动既有角色或丢弃已购商品。 */
          (other) =>
            other !== customer &&
            game.state.customers.indexOf(other) < game.state.customers.indexOf(customer) &&
            other.shelf === customer.shelf &&
            other.shelfSlot === customer.shelfSlot &&
            ['browse', 'waiting', 'checkout-wait'].includes(other.phase),
        )
      ) {
        game._releaseShelf(customer);
        game._selectShelf(customer);
      }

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

      if (
        customer.phase === 'exit' &&
        game.config.customerExitRadius > 0 &&
        distance(customer, game._exitPoint(customer)) <= game.config.customerExitRadius
      ) {
        // 显式出口触发区只供策划关使用，顾客走出店门后即可离场，不在同一终点像素互相围堵。
        customer.remove = true;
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

      this.restoreAuthoredShelfTarget(customer);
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
