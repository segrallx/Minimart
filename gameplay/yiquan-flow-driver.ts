interface YiquanPoint {
  x: number;
  z: number;
}

interface YiquanMission {
  kind: string;
  point: YiquanPoint;
  station?: string;
  product?: string;
  key?: string;
  started?: number;
  served?: number;
}

/** 以普通行走和驻留推进一权关，观测真实商品、交易和建设，不修改经营状态。 */
export class YiquanFlowDriver {
  mission: YiquanMission | null = null;
  delivery: { station: string; product: string } | null = null;
  history: any[] = [];
  sales: any[] = [];
  soldProducts = new Set<string>();
  stockedProducts = new Set<string>();
  boundGames = new WeakSet<object>();
  done = false;
  clock = 0;
  lastProgress = 0;
  signature = '';
  includeBranches: boolean;
  includeJobs: boolean;
  priority = [
    'cotton',
    'loom1',
    'gauzeShelf',
    'pillowMachine',
    'pillowShelf',
    'area2',
    'resin1',
    'resinShelf',
    'balmMachine',
    'balmShelf',
    'candleMachine',
    'candleShelf',
  ];

  /** 允许分别验收主线、扩产和招聘，默认覆盖全部建设且不让可选招聘抢走开局本金。 */
  constructor(options: { includeBranches?: boolean; includeJobs?: boolean } = {}) {
    this.includeBranches = options.includeBranches !== false;
    this.includeJobs = !!options.includeJobs;
  }

  /** 只记录来自真实游戏事件的交易，不把取货或库存减少误算为成交。 */
  observe(event: any) {
    if (event.type !== 'sale') return;

    const sale = {
      time: event.time,
      amount: event.amount,
      group: event.from.customerGroupId,
      cashier: event.to.id,
      demand: JSON.parse(JSON.stringify(event.from.demand)),
    };

    this.sales.push(sale);

    for (const line of sale.demand) if (line.quantity > 0) this.soldProducts.add(line.product);
  }

  /** 挂接一次只读事件观测并保留原订阅，浏览器画面和声音继续收到原事件。 */
  attach(game: any) {
    if (this.boundGames.has(game)) return;

    const original = game.onEvent;

    game.onEvent =
      /** 既有表现先处理事件，再把同一事件交给验收记录。 */
      (event: any) => {
        original.call(game, event);
        this.observe(event);
      };

    this.boundGames.add(game);
  }

  /** 保留实际钱包和背包轨迹，定位堵路、缺货或资金断档的发生阶段。 */
  log(game: any, type: string, detail: any = {}) {
    this.history.push({
      time: game.state.time,
      money: game.state.money,
      served: game.state.served,
      type,
      ...JSON.parse(JSON.stringify(detail)),
    });
  }

  /** 接受已到达的站位，其余站位必须存在从当前玩家位置连续可达的路径。 */
  reachable(game: any, point: YiquanPoint) {
    return (
      game.isWalkable(point.x, point.z) &&
      (Math.hypot(point.x - game.state.player.x, point.z - game.state.player.z) < 0.3 ||
        game.findPath(game.state.player, point).length > 0)
    );
  }

  /** 优先真实工作点，必要时只在实际触发几何内部寻找合法站位，不扩大交互距离。 */
  contactPoint(game: any, station: any, side: string): YiquanPoint {
    const fallback =
      side === 'input'
        ? station.inputPoint || station.usePoint
        : side === 'output'
          ? station.outputPoint || station.usePoint
          : station.usePoint;

    if (
      fallback &&
      game.playerInteractions.nativeContact(fallback, station, side) !== false &&
      this.reachable(game, fallback)
    )
      return fallback;

    for (const area of game.levelDefinition.interactionAreas?.[station.id]?.[side] || []) {
      const corners = area.corners || [];

      if (!corners.length) continue;

      const center = { x: 0, z: 0 };

      for (const point of corners) {
        center.x += point.x / corners.length;
        center.z += point.z / corners.length;
      }

      for (const radius of [0, 0.5, 1, 2, 3, 4, 5, 6]) {
        for (let index = 0; index < 16; index++) {
          const angle = (index * Math.PI) / 8;

          const point = {
            x: center.x + Math.cos(angle) * radius,
            z: center.z + Math.sin(angle) * radius,
          };

          if (
            game.playerInteractions.nativeContact(point, station, side) &&
            this.reachable(game, point)
          )
            return point;
        }
      }
    }

    throw new Error(
      JSON.stringify({
        message: '一权关没有可达的真实互动站位',
        station: station.id,
        side,
        fallback,
        player: { x: game.state.player.x, z: game.state.player.z },
      }),
    );
  }

  /** 递归满足本关实际配方；只领取现有或正常生产的产物，不从货架反向取货。 */
  source(
    game: any,
    product: string,
    destination: { station: string; product: string },
    depth = 0,
  ): YiquanMission | null {
    if (depth > 6) throw new Error(`一权关生产配方循环：${product}`);

    const producers = game.state.stations.filter(
      /** 只从开放的采集或加工设施中选择真实来源。 */ (station: any) =>
        station.active && station.kind !== 'shelf' && station.product === product,
    );

    producers.sort(
      /** 先取现有产出，再按距离选择同类棉花点或树脂源。 */ (a: any, b: any) =>
        Number(b.stock > 0) - Number(a.stock > 0) ||
        Math.hypot(a.x - game.state.player.x, a.z - game.state.player.z) -
          Math.hypot(b.x - game.state.player.x, b.z - game.state.player.z),
    );

    const ready = producers.find(
      /** 库存必须来自生产系统，不能用构建设施的阶段状态代替产出。 */ (station: any) =>
        station.stock > 0,
    );

    if (ready) {
      this.delivery = destination;

      return {
        kind: 'fetch',
        station: ready.id,
        product,
        point: this.contactPoint(game, ready, 'output'),
      };
    }

    for (const producer of producers) {
      for (const [ingredient, required] of Object.entries(producer.recipe || {})) {
        if ((producer.inputs[ingredient] || 0) < Number(required))
          return this.source(
            game,
            ingredient,
            { station: producer.id, product: ingredient },
            depth + 1,
          );
      }
    }

    if (!producers.length) return null;

    this.delivery = destination;

    return {
      kind: 'fetch',
      station: producers[0].id,
      product,
      point: this.contactPoint(game, producers[0], 'output'),
    };
  }

  /** 将扩产放在已能持续赚钱的主线之后，招聘仅在显式验收时参与目标。 */
  buildOrder(game: any) {
    const order = [...this.priority];

    if (this.includeBranches) order.push('loom2', 'resin2', 'resin3');

    if (this.includeJobs) for (const job of game.levelDefinition.jobs) order.push(`job:${job.id}`);

    return order;
  }

  /** 判断某个真实货架或机器还有接纳空间，避免满仓时一直驻留。 */
  canDeliver(station: any, product: string) {
    return station.kind === 'shelf'
      ? station.product === product && station.stock < station.capacity
      : !!station.recipe?.[product] && (station.inputs[product] || 0) < station.inputCapacity;
  }

  /** 优先完成当前搬运、收钱和收银，再持续为全部开放商品补货。 */
  plan(game: any): YiquanMission {
    const state = game.state;
    const bag = state.player.inventory;

    const next = this.buildOrder(game).find(
      /** 本关每项建设和招聘使用自己的稳定键。 */ (id: string) =>
        id.startsWith('job:')
          ? !state.hired.includes(id.slice(4))
          : !state.unlockedStages.includes(id),
    );

    const candidates = next?.startsWith('job:') ? game.jobs : game.unlocks;

    const pad = candidates.find(
      /** 仅走向当前真正可见、可支付的目标地贴。 */ (item: any) =>
        (next?.startsWith('job:') ? `job:${item.id}` === next : item.id === next) && item.available,
    );

    if (pad && pad.remaining <= state.money)
      return { kind: next!.startsWith('job:') ? 'hire' : 'pad', key: next, point: pad };

    if (this.delivery && bag.includes(this.delivery.product)) {
      const target = game.station(this.delivery.station);

      if (target?.active && this.canDeliver(target, this.delivery.product))
        return {
          kind: 'deliver',
          station: target.id,
          product: this.delivery.product,
          point: this.contactPoint(game, target, 'input'),
        };
    }

    this.delivery = null;

    for (const product of new Set<string>(bag)) {
      const target = state.stations.find(
        /** 先把已有背包内容交给实际需要它的开放设备，整个验收不主动丢弃物品。 */
        (station: any) => station.active && this.canDeliver(station, product),
      );

      if (target)
        return {
          kind: 'deliver',
          station: target.id,
          product,
          point: this.contactPoint(game, target, 'input'),
        };
    }

    const cash = state.cashPickups[0];

    if (cash) {
      const station = game.station(cash.cashierId);

      return { kind: 'cash', station: station.id, point: this.contactPoint(game, station, 'cash') };
    }

    const cashier = state.stations.find(
      /** 上下两台只在真实队首到位后服务，不改动顾客排队状态。 */ (station: any) =>
        station.active && station.kind === 'cashier' && game._cashierReady(station),
    );

    if (cashier)
      return {
        kind: 'cashier',
        station: cashier.id,
        point: this.contactPoint(game, cashier, 'service'),
      };

    const shelves = state.stations.filter(
      /** 每个开放商品保持少量真实库存，后期仍维护初始区营业。 */ (station: any) =>
        station.active && station.kind === 'shelf' && station.stock < 3,
    );

    shelves.sort(
      /** 未完成首售的商品优先，其次补最低库存，避免永远只经营第一种货物。 */
      (a: any, b: any) =>
        Number(this.soldProducts.has(a.product)) - Number(this.soldProducts.has(b.product)) ||
        a.stock - b.stock,
    );

    for (const shelf of shelves) {
      const source = this.source(game, shelf.product, {
        station: shelf.id,
        product: shelf.product,
      });

      if (source) return source;
    }

    return { kind: 'idle', point: state.player };
  }

  /** 以真实任务结果完成当前驻留，正常路线过长时保留目标、人物、库存和触发诊断。 */
  missionComplete(game: any, mission: YiquanMission) {
    const state = game.state;
    const age = state.time - mission.started!;
    const station = mission.station ? game.station(mission.station) : null;

    if (mission.kind === 'pad')
      return (
        state.unlockedStages.includes(mission.key) ||
        (state.money === 0 && !state.padCashInFlight.length && age > 1)
      );

    if (mission.kind === 'hire') return state.hired.includes(mission.key!.slice(4));

    if (mission.kind === 'fetch')
      return (
        state.player.inventory.length >= state.player.capacity ||
        (state.player.inventory.includes(mission.product) && station.stock <= 0 && age > 1.2)
      );

    if (mission.kind === 'deliver')
      return (
        !state.player.inventory.includes(mission.product) ||
        !this.canDeliver(station, mission.product!)
      );

    if (mission.kind === 'cash')
      return !state.cashPickups.some(
        /** 只等待当前柜台的真实落地纸钞被拾取。 */ (item: any) =>
          item.cashierId === mission.station,
      );

    if (mission.kind === 'cashier') return state.served > mission.served! || !station.queue.length;

    return age > 1;
  }

  /** 每轮只发普通移动命令，完成标准包含建设、两区营业及所有销售商品的真实首售。 */
  update(game: any, dt: number) {
    if (this.done) return;

    this.attach(game);

    for (const station of game.state.stations)
      if (station.kind === 'shelf' && station.stock > 0) this.stockedProducts.add(station.product);

    const outstanding = this.buildOrder(game).some(
      /** 完成标记不阻止继续验收尚未建设的可选产能。 */ (id: string) =>
        id.startsWith('job:')
          ? !game.state.hired.includes(id.slice(4))
          : !game.state.unlockedStages.includes(id),
    );

    const products = game.levelDefinition.stations
      .filter(/** 只检查实际销售商品，棉花等原料无需另造销售口。 */ (s: any) => s.kind === 'shelf')
      .map(/** 相同商品的多架只形成一个首售验收目标。 */ (s: any) => s.product);

    if (
      !outstanding &&
      game.state.completed &&
      products.every(
        /** 必须真实收银，单纯有库存不足以通过。 */ (p: string) => this.soldProducts.has(p),
      )
    ) {
      this.done = true;
      game.cancelMove();
      this.log(game, 'complete', { soldProducts: [...this.soldProducts] });

      return;
    }

    this.clock += dt;

    if (this.clock < 0.2) return;

    this.clock = 0;
    const state = game.state;

    const signature = JSON.stringify([
      state.served,
      state.money,
      state.unlockedStages.length,
      state.hired.length,
      this.soldProducts.size,
    ]);

    if (signature !== this.signature) {
      this.signature = signature;
      this.lastProgress = state.time;
    }

    if (state.time - this.lastProgress > 300)
      throw new Error(
        JSON.stringify({ message: '一权经营连续停滞', mission: this.mission, state }),
      );

    if (this.mission) {
      if (!this.missionComplete(game, this.mission)) {
        if (state.time - this.mission.started! > 120)
          throw new Error(
            JSON.stringify({
              message: '一权真实路线或交互超时',
              mission: this.mission,
              player: state.player,
              interaction: game.interaction,
              station: this.mission.station && game.station(this.mission.station),
            }),
          );

        return;
      }

      this.log(game, 'finished', { mission: this.mission, inventory: [...state.player.inventory] });
    }

    const next = this.plan(game);

    this.mission = { ...next, started: state.time, served: state.served };
    const found = game.moveTo(next.point.x, next.point.z);

    if (!found && Math.hypot(state.player.x - next.point.x, state.player.z - next.point.z) > 0.3)
      throw new Error(
        JSON.stringify({
          message: '一权关下一真实目标没有连续可行路径',
          mission: this.mission,
          player: state.player,
          playerWalkable: game.isWalkable(state.player.x, state.player.z),
          targetWalkable: game.isWalkable(next.point.x, next.point.z),
        }),
      );

    this.log(game, 'move', this.mission);
  }
}
