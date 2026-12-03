import { YiquanFlowDriver } from './yiquan-flow-driver.ts';
import { EgyptVideoFlowDriver } from './egypt-video-flow-driver.ts';

interface RestaurantMission {
  kind: string;
  point: { x: number; z: number };
  station?: string;
  product?: string;
  key?: string;
  tableId?: string;
  minimum?: number;
  started?: number;
  served?: number;
  cleaned?: number;
  customerId?: string;
  worker?: string;
  coinId?: string;
  chapterOne?: boolean;
}

/** 从有限启动布开始自然走入餐馆，并以真实站位完成采集、备餐、送餐和清桌。 */
export class EgyptRestaurantFlowDriver extends YiquanFlowDriver {
  firstChapter = new EgyptVideoFlowDriver();
  events: any[] = [];
  milestones: Record<string, number> = {};
  override mission: RestaurantMission | null = null;
  firstManualCycle = false;
  observedAngry = false;
  dirtyAngryBaseline: number | null = null;
  takeawayCustomerId: string | null = null;
  takeawayPaid = false;
  discarded = 0;
  discardHarvested = false;
  discardTarget = 0;
  discardBefore: any = null;
  discardAfter: any = null;
  discardPauseBefore: any = null;
  discardPauseAfter: any = null;
  discardPauseDone = false;
  allFacilitiesReady = false;
  investmentReserve = 0;
  observedGame: any = null;

  /** 保留原始餐馆事件及发生时刻，原料和收入均来自经营规则。 */
  override observe(event: any) {
    const customer = this.observedGame?.state.customers.find(
      /** 收款事件没有携带对象时仍从同一经营上下文读取真实角色位置及幂等标记。 */
      (entry: any) => entry.id === event.customerId,
    );

    const actor = event.from || customer;

    this.events.push({
      time: event.time,
      type: event.type,
      stationId: event.stationId || event.to?.id,
      product: event.product,
      amount: event.amount,
      tableId: event.tableId,
      customerId: event.customerId,
      position: actor ? { x: actor.x, y: actor.y, z: actor.z } : null,
      customer: customer
        ? {
            phase: customer.phase,
            takeaway: !!customer.restaurantTakeaway,
            escaped: !!customer.restaurantEscaped,
            pending: customer.pendingRestaurantPayment,
            paid: !!customer.restaurantPaymentCreated,
            basket: [...customer.basket],
          }
        : null,
      operatorId: event.operatorId,
      workerId: event.workerId,
      jobId: event.jobId,
      from: event.from?.id,
      to: event.to?.id,
    });

    if (event.type === 'pickup' && event.product === 'tomato' && event.to?.id === 'player')
      this.milestones.manualTomato ??= event.time;

    if (event.type === 'pickup' && event.product === 'egg' && event.to?.id === 'player')
      this.milestones.manualEgg ??= event.time;

    if (event.type === 'produced' && event.product === 'meal')
      this.milestones.firstMeal ??= event.time;

    if (event.type === 'restaurant-takeaway') {
      this.takeawayCustomerId = event.customerId;
      this.milestones.takeawayAccepted ??= event.time;
    }

    if (event.type === 'restaurant-finished' && event.customerId === this.takeawayCustomerId) {
      if (event.amount !== 6) throw new Error('真实外带顾客应在入口支付6金币');

      this.takeawayPaid = true;
      this.milestones.takeawayPaid ??= event.time;
    }

    if (event.type === 'restaurant-escaped') this.milestones.firstEscape ??= event.time;

    if (event.type === 'worker-fatigue-rest') this.milestones.firstFatigue ??= event.time;

    if (event.type === 'worker-wage-payment') this.milestones.firstWage ??= event.time;

    if (event.type === 'worker-fatigue-resumed') this.milestones.firstResume ??= event.time;

    if (event.type === 'restaurant-discard') {
      if (!this.discarded && this.observedGame) {
        this.discardBefore = this.moneySnapshot(this.observedGame);
        this.discardBefore.inventory.push(event.product);
      }

      this.discarded += event.amount;
      this.milestones.firstDiscard ??= event.time;
    }
  }

  /** 使用当前设施归属查到建设地贴，避免验证器复制作者阶段编号。 */
  private stageFor(game: any, stationId: string): string | undefined {
    return game.levelDefinition.stages.find(
      /** 每个第二章设施的唯一建设阶段由作者保存的实际 stations 引用决定。 */
      (stage: any) => stage.stations.includes(stationId),
    )?.id;
  }

  /** 先建首条完整供应链，再开放独立岗位与扩容，所有购买仍需实际金币和地贴。 */
  private restaurantInvestment(game: any): RestaurantMission | null {
    const definition = game.levelDefinition.restaurant;

    const stations = [
      definition.tomatoFieldId,
      definition.eggStationIds[0],
      definition.kitchenStationId,
      definition.tables[0].stationId,
    ];

    const keys = stations.map(
      /** 只读取当前关卡实际解锁关系；未绑定设施属于配置错误。 */
      (id: string) => this.stageFor(game, id),
    );

    if (keys.some(/** 缺失的建设引用必须暴露，不能自动免费启用。 */ (key) => !key))
      throw new Error('餐馆自然流程发现首条供应链缺少建设阶段');

    if (this.firstManualCycle && this.takeawayPaid) {
      keys.push(
        'job:restaurant-chef',
        this.stageFor(game, definition.tables[1].stationId),
        'job:restaurant-porter',
        this.stageFor(game, definition.tables[2].stationId),
        'job:restaurant-waiter',
        this.stageFor(game, definition.tables[3].stationId),
        ...definition.eggStationIds.slice(1).map(
          /** 扩容沿真实地贴解锁，不把后续鸡窝提前塞进开局。 */
          (id: string) => this.stageFor(game, id),
        ),
      );
    }

    const next = keys.find(
      /** 岗位和建设各用自己保存的完成集合，互相不代替。 */
      (key: string) =>
        key.startsWith('job:')
          ? !game.state.hired.includes(key.slice(4))
          : !game.state.unlockedStages.includes(key),
    );

    this.investmentReserve = 0;

    if (!next) return null;

    const job = next.startsWith('job:');

    const pad = (job ? game.jobs : game.unlocks).find(
      /** 钱包必须足够支付真实余款，且当前地贴已由前置开放。 */
      (entry: any) => entry.id === (job ? next.slice(4) : next) && entry.available,
    );

    this.investmentReserve = pad?.remaining || 0;

    return pad && pad.remaining <= game.state.money
      ? { kind: job ? 'hire' : 'pad', key: next, point: pad }
      : null;
  }

  /** 现金站位优先采用作者保存的可走近点，祭台仍在台下拾币。 */
  private cashMission(game: any): RestaurantMission | null {
    const cash =
      game.state.cashPickups.find(
        /** 正常现金优先按原生站位领取，小偷沿途落币再逐枚走近。 */
        (coin: any) => coin.source !== 'thief-drop',
      ) || game.state.cashPickups[0];

    if (!cash) return null;

    if (cash.source === 'thief-drop')
      return { kind: 'loot', coinId: cash.id, point: { x: cash.x, z: cash.z } };

    const station = game.station(cash.cashierId);
    const point = station.cashApproachPoint || station.cashPoint;

    return {
      kind: 'cash',
      station: station.id,
      point:
        point &&
        game.playerInteractions.nativeContact(point, station, 'cash') !== false &&
        this.reachable(game, point)
          ? point
          : this.contactPoint(game, station, 'cash'),
    };
  }

  /** 按共享疲劳状态找能实际付清的最近员工，发薪只靠玩家普通走近和驻留。 */
  private wageMission(game: any): RestaurantMission | null {
    const worker = game.state.workers
      .filter(
        /** 已付但尚在飞行的工资不能再扣，余额不足时继续经营而非站员工旁空等。 */
        (entry: any) =>
          entry.fatigue?.resting &&
          entry.fatigue.paid < entry.fatigue.wage &&
          game.state.money >= entry.fatigue.wage - entry.fatigue.paid &&
          (this.done ||
            this.allFacilitiesReady ||
            game.state.money >= this.investmentReserve + entry.fatigue.wage - entry.fatigue.paid ||
            (entry.role === 'cashier' &&
              entry.cashierStationId === game.levelDefinition.ritual.altarStationId &&
              game.station(game.levelDefinition.ritual.supplyStationId).stock > 0)),
      )
      .sort(
        /** 最近员工优先，保留实际路程和跨章供货岗位的工资需求。 */
        (a: any, b: any) =>
          Math.hypot(a.x - game.state.player.x, a.z - game.state.player.z) -
          Math.hypot(b.x - game.state.player.x, b.z - game.state.player.z),
      )[0];

    return worker ? { kind: 'wage', worker: worker.id, point: { x: worker.x, z: worker.z } } : null;
  }

  /** 已招聘但休息的员工不能被算作有效供料、做饭或清桌能力。 */
  private working(game: any, job: string): boolean {
    return game.state.workers.some(
      /** 读取真实岗位员工，而非只检查永久招聘记录。 */
      (worker: any) => worker.id === 'worker-' + job && !worker.fatigue?.resting,
    );
  }

  /** 续验仅领取真实现金、支付工资和走回等待区，不代替三岗位生产或修改模拟状态。 */
  maintain(game: any, dt: number): void {
    this.observedGame = game;
    this.attach(game);
    const wage = this.wageMission(game);

    if (wage && this.mission?.kind !== 'wage') {
      game.cancelMove();
      this.mission = null;
    }

    if (this.mission && !this.missionComplete(game, this.mission)) return;

    const next = wage || this.cashMission(game) || { kind: 'idle', point: this.idlePoint(game) };

    this.mission = { ...next, started: game.state.time };
    game.moveTo(next.point.x, next.point.z);
    this.log(game, 'maintain', this.mission);
  }

  /** 入口等待区旁选择可走空地，避免观察期间玩家占住加工位、门洞或桌边。 */
  private idlePoint(game: any): { x: number; z: number } {
    const definition = game.levelDefinition.restaurant;

    for (const point of definition.waitingPoints || []) {
      const candidate = { x: point.x + 5, z: point.z - 5 };

      if (this.reachable(game, candidate)) return candidate;
    }

    return game.state.player;
  }

  /** 第一轮故意正常等待脏桌阻塞和愤怒离场，再手动清理验证餐桌确实能恢复。 */
  override plan(game: any): RestaurantMission {
    const state = game.state;
    const definition = game.levelDefinition.restaurant;
    const restaurant = state.restaurant;
    const kitchen = game.station(definition.kitchenStationId);
    const bag = state.player.inventory;
    const investment = this.restaurantInvestment(game);
    const wage = this.wageMission(game);

    if (investment) return investment;

    if (this.allFacilitiesReady && definition.trashBin) {
      if (!this.discardHarvested) {
        this.discardTarget ||=
          bag.filter(
            /** 已有番茄不冒充本次真正新割的三颗。 */
            (product: string) => product === 'tomato',
          ).length + 3;

        return {
          kind: 'discard-fetch',
          station: definition.tomatoFieldId,
          product: 'tomato',
          minimum: this.discardTarget,
          point: this.contactPoint(game, game.station(definition.tomatoFieldId), 'output'),
        };
      }

      if (this.discarded >= 2 && !this.discardPauseDone)
        return {
          kind: 'discard-pause',
          point: { x: definition.trashBin.point.x + 5, z: definition.trashBin.point.z },
        };

      if (!this.discardAfter) {
        this.discardBefore ??= this.moneySnapshot(game);

        return { kind: 'discard', point: definition.trashBin.point };
      }

      return { kind: 'await-escape', point: this.idlePoint(game) };
    }

    const dirty = restaurant?.tables.find(
      /** 仅选择实际需要清理的已建餐桌，不根据顾客离场数量猜脏桌。 */
      (table: any) => table.phase === 'dirty' || table.phase === 'cleaning',
    );

    if (dirty && !this.firstManualCycle) {
      this.milestones.firstDirty ??= state.time;
      this.dirtyAngryBaseline ??= restaurant.angryLeft;

      if (!this.observedAngry) return { kind: 'observe-dirty', point: this.idlePoint(game) };

      const table = definition.tables.find(
        /** 逻辑桌标识对应作者保存的清理站位。 */
        (entry: any) => entry.id === dirty.id,
      );

      return { kind: 'clean', tableId: dirty.id, point: table.cleanPoint };
    }

    if (this.firstManualCycle && !this.takeawayPaid) {
      if (this.takeawayCustomerId)
        return { kind: 'await-takeaway-payment', point: this.idlePoint(game) };

      if (bag.includes(definition.product)) {
        const candidates = state.customers
          .filter(
            /** 选择仍有足够耐心的新候位顾客，玩家本人正常走近交餐。 */
            (customer: any) =>
              customer.restaurant && customer.phase === 'restaurant-wait' && customer.wait < 12,
          )
          .sort(
            /** 最近候位顾客优先，路程仍走真实导航。 */
            (a: any, b: any) =>
              Math.hypot(a.x - state.player.x, a.z - state.player.z) -
              Math.hypot(b.x - state.player.x, b.z - state.player.z),
          );

        if (candidates[0]) {
          const customer = candidates[0];

          return {
            kind: 'takeaway',
            customerId: customer.id,
            point: game._nearestFree({ x: customer.x + 1, z: customer.z }),
          };
        }

        return { kind: 'await-customer', point: this.idlePoint(game) };
      }

      if (kitchen.stock > 0)
        return {
          kind: 'fetch',
          station: kitchen.id,
          product: definition.product,
          minimum: 1,
          point: this.contactPoint(game, kitchen, 'output'),
        };
    }

    const cash = this.cashMission(game);

    if (
      cash &&
      (!kitchen.active ||
        !game.station(definition.tables[0].stationId).active ||
        this.firstManualCycle ||
        cash.station?.startsWith('video-table-'))
    )
      return cash;

    if (wage) return wage;

    if (!kitchen.active) return { ...this.firstChapter.plan(game), chapterOne: true };

    const waiting = restaurant?.tables.find(
      /** 餐桌真实进入等待餐点后才成为送餐目标。 */
      (table: any) => table.phase === 'waiting',
    );

    if (
      waiting &&
      bag.includes(definition.product) &&
      (!this.firstManualCycle || this.takeawayPaid)
    ) {
      const table = definition.tables.find(
        /** 送餐点与清理点可分别在Creator修改，验证器不固定偏移。 */
        (entry: any) => entry.id === waiting.id,
      );

      return { kind: 'serve', tableId: waiting.id, point: table.servicePoint };
    }

    if (waiting && kitchen.stock > 0 && !bag.includes(definition.product))
      return {
        kind: 'fetch',
        station: kitchen.id,
        product: definition.product,
        minimum: 1,
        point: this.contactPoint(game, kitchen, 'output'),
      };

    if (dirty && !this.working(game, 'restaurant-waiter')) {
      const table = definition.tables.find(
        /** 尚未聘请服务员时由玩家本人维持清桌闭环。 */
        (entry: any) => entry.id === dirty.id,
      );

      return { kind: 'clean', tableId: dirty.id, point: table.cleanPoint };
    }

    if (
      !waiting &&
      bag.includes(definition.product) &&
      restaurant?.tables.some(
        /** 餐盘已经备好就等顾客真正到座，避免用无限备餐掩盖入座路径卡点。 */
        (table: any) => table.phase === 'reserved',
      )
    )
      return { kind: 'await-seat', point: this.idlePoint(game) };

    for (const product of ['tomato', 'egg']) {
      if (bag.includes(product) && kitchen.inputs[product] < kitchen.inputCapacity)
        return {
          kind: 'deliver',
          product,
          station: kitchen.id,
          point: kitchen.restaurantInputPoints?.[product] || kitchen.inputPoint,
        };
    }

    if (!this.working(game, 'restaurant-porter')) {
      for (const product of ['tomato', 'egg']) {
        if ((kitchen.inputs[product] || 0) >= 3) continue;

        const source = state.stations.find(
          /** 只找该餐馆显式绑定且已经开放的对应原料源。 */
          (station: any) =>
            station.active &&
            station.product === product &&
            (station.id === definition.tomatoFieldId ||
              definition.eggStationIds.includes(station.id)),
        );

        if (!source) continue;

        return {
          kind: 'fetch',
          station: source.id,
          product,
          minimum: product === 'tomato' ? 4 : 3,
          point: this.contactPoint(game, source, 'output'),
        };
      }
    }

    if (
      !this.working(game, 'restaurant-chef') &&
      (kitchen.processing || (kitchen.inputs.tomato > 0 && kitchen.inputs.egg > 0)) &&
      kitchen.stock < kitchen.capacity
    )
      return {
        kind: 'cook',
        station: kitchen.id,
        minimum: kitchen.stock + 1,
        point: kitchen.staffPoint || kitchen.usePoint,
      };

    return { ...this.firstChapter.plan(game), chapterOne: true };
  }

  /** 丢弃期间的钱包、未领取现金和其它正常经营收益分别记账，避免把同时收款算成垃圾桶改钱。 */
  private moneySnapshot(game: any): any {
    return {
      money: game.state.money,
      earned: game.state.earned,
      revenue: game.state.checkoutRevenue,
      cash: game.state.cashPickups.reduce(
        /** 逐枚按实际面额求现金总量，不使用网格数代替金额。 */
        (sum: number, coin: any) => sum + coin.value,
        0,
      ),
      wages: game.state.stats.workerWages || 0,
      lostMoney: game.state.carryDecay?.lostMoney || 0,
      lostProducts: { ...game.state.carryDecay?.lostProducts },
      stolen: game.state.thief?.stolen || 0,
      dropped: game.state.thief?.dropped || 0,
      recovered: game.state.thief?.recovered || 0,
      inventory: [...game.state.player.inventory],
      time: game.state.time,
    };
  }

  /** 所有驻留结束以真实库存、桌状态和支付完成为准，不调用动作提交或解锁接口。 */
  override missionComplete(game: any, mission: RestaurantMission): boolean {
    const state = game.state;
    const age = state.time - mission.started!;
    const bag = state.player.inventory;
    const definition = game.levelDefinition.restaurant;
    const restaurant = state.restaurant;

    if (mission.chapterOne) return this.firstChapter.missionComplete(game, mission);

    if (mission.kind === 'wage') {
      const fatigue = state.workers.find(
        /** 收齐实际在途工资后员工解除罢工才算完成本次发薪。 */
        (worker: any) => worker.id === mission.worker,
      )?.fatigue;

      return !fatigue?.resting || (state.money < 1 && fatigue.paid < fatigue.wage);
    }

    if (mission.kind === 'loot')
      return !state.cashPickups.some(
        /** 地面币必须实际拾回，不能把抵达位置直接算成收入。 */
        (coin: any) => coin.id === mission.coinId,
      );

    if (mission.kind === 'hire')
      return state.hired.includes(mission.key!.slice(4)) || state.money < 1;

    if (mission.kind === 'pad')
      return state.unlockedStages.includes(mission.key) || state.money < 1;

    if (mission.kind === 'cash')
      return !state.cashPickups.some(
        /** 分站收款，不要求这一趟收完仍在营业的其它区域现金。 */
        (coin: any) => coin.cashierId === mission.station,
      );

    if (mission.kind === 'fetch' || mission.kind === 'discard-fetch') {
      const complete =
        bag.filter(
          /** 背包中其它原料不计入本次领取目标。 */
          (product: string) => product === mission.product,
        ).length >= mission.minimum! || bag.length >= state.player.capacity;

      if (complete && mission.kind === 'discard-fetch') this.discardHarvested = true;

      return complete;
    }

    if (mission.kind === 'deliver')
      return (
        !bag.includes(mission.product) ||
        game.station(mission.station).inputs[mission.product!] >=
          game.station(mission.station).inputCapacity
      );

    if (mission.kind === 'cook') return game.station(mission.station).stock >= mission.minimum!;

    if (mission.kind === 'serve') return !bag.includes(definition.product);

    if (mission.kind === 'takeaway')
      return (
        !!this.takeawayCustomerId ||
        !state.customers.some(
          /** 已离开候位状态的对象不能追着强交，下一步重新找真实候位者。 */
          (customer: any) =>
            customer.id === mission.customerId && customer.phase === 'restaurant-wait',
        )
      );

    if (mission.kind === 'await-customer') return age > 1;

    if (mission.kind === 'await-takeaway-payment') return this.takeawayPaid;

    if (mission.kind === 'discard') {
      const complete = !bag.some(
        /** 货币永远不当成垃圾；正常自然背包只包含采集和加工的商品。 */
        (product: string) =>
          !['cash', 'coin', 'coins', 'money', 'gold'].includes(product.toLowerCase()),
      );

      if (complete) this.discardAfter = this.moneySnapshot(game);

      return complete || (this.discarded >= 2 && !this.discardPauseDone);
    }

    if (mission.kind === 'discard-pause') {
      if (Math.hypot(state.player.x - mission.point.x, state.player.z - mission.point.z) > 0.35)
        return false;

      this.discardPauseBefore ??= this.moneySnapshot(game);

      if (state.time - this.discardPauseBefore.time < 1) return false;

      this.discardPauseAfter = this.moneySnapshot(game);

      if (
        JSON.stringify(this.discardPauseAfter.inventory) !==
        JSON.stringify(this.discardPauseBefore.inventory)
      )
        throw new Error('离开垃圾桶原生输入区后仍发生丢弃');

      this.discardPauseDone = true;

      return true;
    }

    if (mission.kind === 'await-escape') return age > 1;

    if (mission.kind === 'observe-dirty') return this.observedAngry;

    if (mission.kind === 'await-seat')
      return restaurant.tables.some(
        /** 预约必须变成真实入座等餐，才允许本趟继续送餐。 */
        (table: any) => table.phase === 'waiting',
      );

    if (mission.kind === 'clean') {
      const table = restaurant.tables.find(
        /** 顾客可在清理完成同帧预约桌位，因此不能只接受clean这个瞬态。 */
        (entry: any) => entry.id === mission.tableId,
      );

      const complete = table && table.phase !== 'dirty' && table.phase !== 'cleaning';

      if (complete && !this.firstManualCycle) {
        this.firstManualCycle = true;
        this.milestones.manualCycle ??= state.time;
      }

      return complete;
    }

    return age >= 0.5;
  }

  /** 前章完全复用既有自然流程；第二章只发普通寻路并在长时间卡点时留下完整诊断。 */
  override update(game: any, dt: number): void {
    this.observedGame = game;

    if (this.done) return;

    if (!this.firstChapter.done) {
      this.firstChapter.update(game, dt);

      if (this.firstChapter.done) this.milestones.expansion ??= game.state.time;

      return;
    }

    this.attach(game);
    const state = game.state;
    const definition = game.levelDefinition.restaurant;
    const restaurant = state.restaurant;

    if (!definition) throw new Error('当前关卡尚未编译第二章餐馆配置');

    if (restaurant?.served > 0) this.milestones.firstRestaurantSale ??= state.time;

    if (this.dirtyAngryBaseline !== null && restaurant?.angryLeft > this.dirtyAngryBaseline) {
      this.observedAngry = true;
      this.milestones.firstAngryExit ??= state.time;
    }

    const allBuilt = [
      definition.tomatoFieldId,
      definition.kitchenStationId,
      ...definition.eggStationIds,
      ...definition.tables.map(
        /** 全部四桌均需真实建设，不将未来作者可见性算已开放。 */
        (table: any) => table.stationId,
      ),
    ].every(
      /** 必须运行站点状态已激活，不能只凭地贴剩余款为零判断。 */
      (id: string) => game.station(id)?.active,
    );

    const allHired = ['restaurant-chef', 'restaurant-porter', 'restaurant-waiter'].every(
      /** 三个员工必须各自支付和记录招聘。 */
      (id) => state.hired.includes(id),
    );

    this.allFacilitiesReady = allBuilt && allHired;

    if (
      allBuilt &&
      allHired &&
      this.firstManualCycle &&
      this.takeawayPaid &&
      (!definition.trashBin || this.discardAfter) &&
      (restaurant.escapedCount || 0) >= 1 &&
      restaurant.served >= 3
    ) {
      this.done = true;
      this.milestones.complete = state.time;
      game.cancelMove();
      this.log(game, 'complete', { milestones: this.milestones });

      return;
    }

    if (
      this.mission &&
      this.mission.kind !== 'wage' &&
      ['idle', 'fetch', 'cook', 'await-seat', 'await-escape', 'wait-service'].includes(
        this.mission.kind,
      ) &&
      this.wageMission(game)
    ) {
      game.cancelMove();
      this.mission = null;
    }

    if (
      this.mission?.chapterOne &&
      this.mission.kind === 'wait-service' &&
      state.ritual?.phase === 'idle'
    ) {
      game.cancelMove();
      this.mission = null;
    }

    if (this.mission && !this.missionComplete(game, this.mission)) {
      if (state.time - this.mission.started! > 90)
        throw new Error(
          JSON.stringify({
            message: '餐馆自然流程真实路线或驻留超过90秒',
            mission: this.mission,
            player: state.player,
            interaction: game.interaction,
            restaurant,
            kitchen: game.station(definition.kitchenStationId),
            hired: state.hired,
            money: state.money,
          }),
        );

      return;
    }

    if (this.mission) this.log(game, 'finished', { mission: this.mission });

    const next = this.plan(game);

    this.mission = { ...next, started: state.time, served: state.served };
    const found = game.moveTo(next.point.x, next.point.z);

    if (!found && Math.hypot(state.player.x - next.point.x, state.player.z - next.point.z) > 0.3)
      throw new Error(
        JSON.stringify({
          message: '餐馆自然目标没有连续可行路径',
          mission: this.mission,
          player: state.player,
          walkable: game.isWalkable(next.point.x, next.point.z),
        }),
      );

    this.log(game, 'move', this.mission);
  }
}
