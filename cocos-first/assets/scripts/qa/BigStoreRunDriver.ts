import type { Game } from '../Game';

type Point = { x: number; z: number };
type Task = {
  kind: string;
  point: Point;
  key?: string;
  station?: string;
  product?: string;
  cashierId?: string;
  cashId?: string;
  delivery?: string;
  started?: number;
  served?: number;
  retry?: number;
  deadline?: number;
  inventoryBefore?: string[];
  stockBefore?: number;
};
type Bundle = { keys: string[]; cost: number; shelf?: string; product?: string };

/** 大店整关的普通输入验证器：从关卡依赖和配方规划经营，只行走、停留及取消移动。 */
export class BigStoreRunDriver {
  mission: Task | null = null;
  history: any[] = [];
  startedAt = -1;
  done = false;
  enabled = true;
  clock = 0;
  retries = 0;
  goal: Bundle | null = null;
  delivery: { station: string; product: string } | null = null;
  stockedProducts: string[] = [];
  lastLedgerAt = -1;
  lastProgress = '';
  private pads: Record<string, any> = {};
  private stationOwners: Record<string, string[]> = {};
  private dependencyPlans: Record<string, string[]> | null = null;
  private supplyStartedAt: Record<string, number> = {};

  /** 比较逻辑地面距离，所有导航仍由游戏的正常 moveTo 计算路径。 */
  dist(a: Point, b: Point): number {
    return Math.hypot(a.x - b.x, a.z - b.z);
  }

  /** 留下模拟时间、资金及服务数，供浏览器与纯 Node 复核同一条普通输入路线。 */
  log(g: Game, type: string, detail: any = {}): void {
    this.history.push({
      time: g.state.time,
      type,
      money: g.state.money,
      served: g.state.served,
      ...detail,
    });
  }

  /** 岗位使用独立命名空间读取完成状态，避免招聘与同名设施建设混淆。 */
  private complete(g: Game, key: string): boolean {
    return key.startsWith('job:')
      ? g.state.hired.includes(key.slice(4))
      : g.state.unlockedStages.includes(key);
  }

  /** 合并依赖清单并保留首次出现顺序，不使用 Creator 松散转换不支持的集合展开。 */
  private merge(a: string[], b: string[]): string[] {
    const result = a.slice();

    for (const key of b) if (!result.includes(key)) result.push(key);

    return result;
  }

  /** 根据本局真实剩余费用计价，部分地贴付款后不会再次计入已投入的钱。 */
  private price(keys: string[]): number {
    let cost = 0;

    for (const key of keys) cost += this.pads[key]?.remaining || 0;

    return cost;
  }

  /** 从实时选项建立阶段、岗位与设施索引，保留 APK 首次配置所形成的唯一标识。 */
  private index(g: Game): void {
    this.pads = {};
    this.stationOwners = {};
    this.dependencyPlans = null;

    for (const pad of g.unlocks) {
      this.pads[pad.id] = { ...pad, key: pad.id };

      for (const id of pad.stations) {
        if (!this.stationOwners[id]) this.stationOwners[id] = [];

        this.stationOwners[id].push(pad.id);
      }
    }

    for (const job of g.jobs) this.pads['job:' + job.id] = { ...job, key: 'job:' + job.id };
  }

  /** 以可达性固定点展开 AND、OR 与分区门槛，缓存整张图，避免大店旁路反复递归。 */
  private buildDependencyPlans(g: Game): Record<string, string[]> {
    const plans: Record<string, string[]> = {};
    const ids = Object.keys(this.pads);

    for (const key of ids) if (this.complete(g, key)) plans[key] = [];

    for (let pass = 0; pass <= ids.length * 2; pass++) {
      let changed = false;

      for (const key of ids) {
        if (this.complete(g, key)) continue;

        const pad = this.pads[key];
        let keys: string[] = [];
        let reachable = true;

        for (const required of pad.requires || []) {
          if (!plans[required]) {
            reachable = false;

            break;
          }

          keys = this.merge(keys, plans[required]);
        }

        if (!reachable) continue;

        if (pad.requiresAny?.length) {
          let best: string[] | null = null;

          for (const required of pad.requiresAny) {
            if (!plans[required]) continue;

            const branch = this.merge(keys, plans[required]);

            if (!best || this.price(branch) < this.price(best)) best = branch;
          }

          if (!best) continue;

          keys = best;
        }

        if (!g.unlockSystem.sectionUnlocked(pad.sectionGate)) {
          let best: string[] | null = null;

          for (const tile of g.levelDefinition.sectionTiles || []) {
            if (
              tile.sectionId !== pad.sectionGate.sectionId ||
              tile.expansionId < pad.sectionGate.expansionId
            )
              continue;

            if (tile.initiallyUnlocked) {
              best = keys;

              break;
            }

            for (const required of tile.unlockedBy) {
              if (!plans[required]) continue;

              const branch = this.merge(keys, plans[required]);

              if (!best || this.price(branch) < this.price(best)) best = branch;
            }
          }

          if (!best) continue;

          keys = best;
        }

        if (keys.includes(key)) continue;

        const candidate = this.merge(keys, [key]);
        const old = plans[key];

        if (
          !old ||
          this.price(candidate) < this.price(old) ||
          (this.price(candidate) === this.price(old) && candidate.length < old.length)
        ) {
          plans[key] = candidate;
          changed = true;
        }
      }

      if (!changed) break;
    }

    return plans;
  }

  /** 读取合法闭包并延后原完成事件地贴，先建设其余全部目标，避免浏览器过早弹出通关界面。 */
  private dependencies(g: Game, key: string): string[] | null {
    if (!this.dependencyPlans) this.dependencyPlans = this.buildDependencyPlans(g);

    const plan = this.dependencyPlans[key];
    const completion = g.levelDefinition.completionStageId;

    if (
      plan &&
      completion &&
      plan.includes(completion) &&
      !this.complete(g, completion) &&
      !this.completionReady(g)
    )
      return null;

    return plan?.slice() || null;
  }

  /** 为尚未开放设施选择最便宜的合法建设来源，已开放设施不重复预算。 */
  private stationBundle(g: Game, station: any): string[] | null {
    if (station.active) return [];

    let best: string[] | null = null;

    for (const key of this.stationOwners[station.id] || []) {
      const branch = this.dependencies(g, key);

      if (branch && (!best || this.price(branch) < this.price(best))) best = branch;
    }

    return best;
  }

  /** 沿实际配方追溯可建设货源，优先同分区并拒绝配方循环，不假设商品数量和链深度。 */
  private productionBundle(
    g: Game,
    product: string,
    section: string | undefined,
    visiting: string[] = [],
  ): string[] | null {
    const identity = (section || '') + ':' + product;

    if (visiting.includes(identity)) return null;

    const producers: any[] = [];

    for (const station of g.state.stations)
      if (
        station.product === product &&
        (station.kind === 'plant' || station.kind === 'delivery' || station.recipe) &&
        (!section || station.sectionId === section)
      )
        producers.push(station);

    if (!producers.length && section) return this.productionBundle(g, product, undefined, visiting);

    let best: string[] | null = null;

    for (const producer of producers) {
      let keys = this.stationBundle(g, producer);

      if (!keys) continue;

      for (const ingredient of Object.keys(producer.recipe || {})) {
        const branch = this.productionBundle(
          g,
          ingredient,
          producer.sectionId,
          visiting.concat(identity),
        );

        if (!branch) {
          keys = null;

          break;
        }

        keys = this.merge(keys, branch);
      }

      if (keys && (!best || this.price(keys) < this.price(best))) best = keys;
    }

    return best;
  }

  /** 为某货架预算完整可盈利链，包括其真实配方来源及所在分区收银台，避免先花光开局资金。 */
  private shelfBundle(g: Game, shelf: any): Bundle | null {
    let keys = this.stationBundle(g, shelf);
    const production = this.productionBundle(g, shelf.product, shelf.sectionId);

    if (!keys || !production) return null;

    keys = this.merge(keys, production);
    let cashierKeys: string[] | null = null;

    for (const station of g.state.stations) {
      if (station.kind !== 'cashier' || (shelf.sectionId && station.sectionId !== shelf.sectionId))
        continue;

      const branch = this.stationBundle(g, station);

      if (branch && (!cashierKeys || this.price(branch) < this.price(cashierKeys)))
        cashierKeys = branch;
    }

    if (!cashierKeys) return null;

    keys = this.merge(keys, cashierKeys);

    return { keys, cost: this.price(keys), shelf: shelf.id, product: shelf.product };
  }

  /** 只有已能实际服务的招聘才优先，避免在首条生产线尚未闭环时支出无法工作的员工费用。 */
  private usefulJob(g: Game, job: any): boolean {
    if (!job.available || job.complete) return false;

    if (job.role === 'cashier') return !!g.station(job.cashierStationId || job.id)?.active;

    for (const station of g.state.stations) {
      if (!station.active || !this.worksAt(job, station)) continue;

      if (
        job.role === 'shelf' &&
        station.kind === 'shelf' &&
        (!job.products || job.products.includes(station.product))
      )
        return true;

      if (job.role === 'feed' && station.recipe) return true;
    }

    return false;
  }

  /** 已有收入来源后及时雇用能实际工作的员工，不把整条扩店预算当作永远不能动用的储备。 */
  private recruitTask(g: Game): Task | null {
    if (g.state.served <= 0) return null;

    let best: any = null;

    for (const job of g.jobs) {
      if (!this.usefulJob(g, job) || job.remaining > g.state.money) continue;

      if (!best || job.remaining < best.remaining) best = job;
    }

    if (!best) return null;

    const key = 'job:' + best.id;
    const pad = this.pads[key];

    return { kind: 'pad', key, point: this.paymentPoint(g, pad) };
  }

  /** 先完成成本最低的整条商品链，经营开始后穿插有效招聘，最后补齐全部地贴而非提前购买终点。 */
  private chooseGoal(g: Game): Bundle | null {
    let best: Bundle | null = null;

    if (g.state.served > 0) {
      for (const job of g.jobs) {
        if (!this.usefulJob(g, job)) continue;

        const keys = this.dependencies(g, 'job:' + job.id);

        if (!keys) continue;

        const candidate = { keys, cost: this.price(keys) };

        if (!best || candidate.cost < best.cost) best = candidate;
      }

      if (best && best.cost <= g.state.money) return best;
    }

    best = null;

    for (const station of g.state.stations) {
      if (station.kind !== 'shelf') continue;

      const candidate = this.shelfBundle(g, station);

      if (!candidate || !candidate.keys.length) continue;

      if (!best || candidate.cost < best.cost) best = candidate;
    }

    if (best) return best;

    for (const key of Object.keys(this.pads)) {
      if (this.complete(g, key)) continue;

      if (key === g.levelDefinition.completionStageId && this.remainingTargets(g) > 1) continue;

      const keys = this.dependencies(g, key);

      if (!keys) continue;

      const candidate = { keys, cost: this.price(keys) };

      if (!best || candidate.cost < best.cost) best = candidate;
    }

    return best;
  }

  /** 动态统计本关所有建设和岗位，独立于旧店的固定设施数与静态优先表。 */
  private remainingTargets(g: Game): number {
    let remaining = 0;

    for (const key of Object.keys(this.pads)) if (!this.complete(g, key)) remaining++;

    return remaining;
  }

  /** 显式 PPtr 目标列表优先于旧 stations 和分区回退，空列表表示该岗位没有可服务目标。 */
  private worksAt(worker: any, station: any): boolean {
    const targets = worker.targetStations ?? worker.stations;

    return targets
      ? targets.includes(station.id)
      : !worker.sectionId || worker.sectionId === station.sectionId;
  }

  /** 全部其他地贴和真实销售商品都已验证后才支付终点，防止浏览器通关弹层阻断剩余经营。 */
  private completionReady(g: Game): boolean {
    if (this.remainingTargets(g) > 1) return false;

    for (const station of g.state.stations)
      if (station.kind === 'shelf' && !this.stockedProducts.includes(station.product as string))
        return false;

    return true;
  }

  /** 按岗位绑定及分区检查理货覆盖，重复商品在不同分区不能互相冒充已自动化。 */
  private covered(g: Game, shelf: any): boolean {
    for (const worker of g.state.workers)
      if (
        worker.role === 'shelf' &&
        this.worksAt(worker, shelf) &&
        (!worker.products || worker.products.includes(shelf.product))
      )
        return true;

    return false;
  }

  /** 优先在实际收钱多边形内停留，避免柜台工作点与出钞区域分离时永远领不到钱。 */
  private cashPoint(g: Game, cashier: any): Point {
    if (g._insideCashPickupTrigger(cashier.usePoint, cashier.id)) return cashier.usePoint;

    const area = cashier.cashPickupArea || [];
    let x = 0;
    let z = 0;

    for (const point of area) {
      x += point.x;
      z += point.z;
    }

    return area.length ? { x: x / area.length, z: z / area.length } : cashier.usePoint;
  }

  /** 番茄去原树根，动物和机器校验各自原输出Mat，旧员工站位在盒外时改选真实可走接触点。 */
  private pickupPoint(g: Game, station: any): Point {
    return station.kind === 'plant' && station.product === 'tomato'
      ? g._nearestFree({ x: station.x, z: station.z })
      : g.playerInteractions.navigationPoint(station, 'output') ||
          station.outputPoint ||
          station.usePoint;
  }

  /** 付款站位既要当前可达，也要避开即将建成设施的原导航盒，防止 QA 站进新柜台。 */
  private paymentPoint(g: Game, pad: any): Point {
    const rectangles: any[] = [];

    for (const id of pad.stations || []) {
      const station = g.station(id);

      if (!station || station.active) continue;

      if (station.navigationObstacles) rectangles.push(...station.navigationObstacles);
      else if (station.kind !== 'plant')
        rectangles.push({
          x1: station.x - station.width / 2,
          x2: station.x + station.width / 2,
          z1: station.z - station.depth / 2,
          z2: station.z + station.depth / 2,
        });
    }

    const safe = /** 按真实玩家半径检验付款点，不改变障碍、角色位置或经营配置。 */ (
      point: Point,
    ): boolean => {
      if (!g.isWalkable(point.x, point.z)) return false;

      for (const box of rectangles) {
        const x = Math.max(box.x1, Math.min(box.x2, point.x));
        const z = Math.max(box.z1, Math.min(box.z2, point.z));

        if (Math.hypot(point.x - x, point.z - z) < g.config.radius + 0.05) return false;
      }

      return true;
    };

    if (safe(pad)) return pad;

    let best: Point | null = null;

    // 原逐币付款范围为严格小于 4.5，在框内选站位仍完全通过正常移动和停留付款。
    for (const radius of [1, 2, 3, 4, 4.25])
      for (let index = 0; index < 24; index++) {
        const angle = (index * Math.PI) / 12;

        const point = {
          x: pad.x + Math.cos(angle) * radius,
          z: pad.z + Math.sin(angle) * radius,
        };

        if (!safe(point)) continue;

        if (!best || this.dist(g.state.player, point) < this.dist(g.state.player, best))
          best = point;
      }

    return best || pad;
  }

  /** 优先续送指定原料，其他随身商品按货架缺货与机器输入缺口安排，保持所有转移由正常交互完成。 */
  private deliveryTask(g: Game): Task | null {
    let best: Task | null = null;
    let score = -Infinity;

    for (const product of g.state.player.inventory) {
      for (const station of g.state.stations) {
        if (!station.active) continue;

        const shelf = station.kind === 'shelf' && station.product === product;
        const machine = !!station.recipe?.[product];

        const room = shelf
          ? station.capacity - station.stock
          : machine
            ? station.inputCapacity - (station.inputs[product] || 0)
            : 0;

        if (room <= 0) continue;

        const point = shelf ? station.usePoint : station.inputPoint;

        const priority =
          (this.delivery?.station === station.id && this.delivery.product === product ? 1000 : 0) +
          (shelf ? (station.stock < 2 ? 80 : 20) : (station.inputs[product] || 0) < 1 ? 90 : 10) -
          this.dist(g.state.player, point) * 0.02;

        if (priority <= score) continue;

        score = priority;
        best = { kind: 'deliver', point, station: station.id, product };
      }
    }

    return best;
  }

  /** 沿缺货商品的实际配方寻找现货或缺失原料；玩家可跨区搬运，等待中的作物允许正常生长。 */
  private supplyTask(
    g: Game,
    product: string,
    destination: any,
    visiting: string[] = [],
  ): Task | null {
    const identity = (destination.sectionId || '') + ':' + product;

    if (visiting.includes(identity)) return null;

    let ready: any = null;
    const producers: any[] = [];

    for (const source of g.state.stations) {
      if (
        !source.active ||
        source.product !== product ||
        (source.kind !== 'plant' && source.kind !== 'delivery' && !source.recipe)
      )
        continue;

      producers.push(source);

      if (
        source.stock > 0 &&
        (!ready ||
          this.dist(g.state.player, source.usePoint) < this.dist(g.state.player, ready.usePoint))
      )
        ready = source;
    }

    if (ready)
      return {
        kind: 'fetch',
        product,
        station: ready.id,
        point: this.pickupPoint(g, ready),
        delivery: destination.id,
      };

    for (const producer of producers) {
      if (!producer.recipe) continue;

      for (const ingredient of Object.keys(producer.recipe)) {
        if (
          (producer.inputs[ingredient] || 0) >=
          Math.min(Math.max(producer.recipe[ingredient], 2), producer.inputCapacity)
        )
          continue;

        const task = this.supplyTask(g, ingredient, producer, visiting.concat(identity));

        if (task) return task;
      }
    }

    for (const producer of producers)
      if (producer.kind === 'plant' || producer.kind === 'delivery')
        return {
          kind: 'fetch',
          product,
          station: producer.id,
          point: this.pickupPoint(g, producer),
          delivery: destination.id,
        };

    return null;
  }

  /** 在预算内推进当前完整链；资金不足时收银、领钱、按动态商品目录补货，绝不直接调用解锁。 */
  plan(g: Game): Task {
    const s = g.state;
    const p = s.player;

    this.index(g);

    if (s.initialCash.length) {
      let note = s.initialCash[0];

      for (const candidate of s.initialCash)
        if (this.dist(p, candidate) < this.dist(p, note)) note = candidate;

      return { kind: 'initial', point: note, cashId: note.id };
    }

    if (this.goal) {
      let unfinished = false;

      for (const key of this.goal.keys) if (!this.complete(g, key)) unfinished = true;

      if (!unfinished) this.goal = null;
    }

    if (!this.goal) {
      this.goal = this.chooseGoal(g);

      if (this.goal) this.log(g, 'goal', { ...this.goal });
    }

    const recruitment = this.recruitTask(g);

    if (recruitment) return recruitment;

    if (this.goal)
      for (const key of this.goal.keys) {
        const pad = this.pads[key];

        if (pad?.available && !this.complete(g, key) && pad.remaining <= s.money)
          return { kind: 'pad', key, point: this.paymentPoint(g, pad) };
      }

    // 已搬到身上的原料先送达，避免每次经过收款循环都把新商品生产链无限延后。
    if (p.inventory.length) {
      const delivery = this.deliveryTask(g);

      if (delivery) return delivery;
    }

    let cashier: any = null;
    let cash: any = null;
    let coinCount = 0;

    for (const coin of s.cashPickups) {
      const station = g.station(coin.cashierId);

      if (!station) continue;

      if (!cash || this.dist(p, station.usePoint) < this.dist(p, cash.usePoint)) cash = station;

      coinCount++;
    }

    if (cash && (coinCount >= 3 || !this.goal || this.goal.cost > s.money))
      return { kind: 'cash', point: this.cashPoint(g, cash), cashierId: cash.id };

    for (const station of s.stations) {
      if (!station.active || station.kind !== 'cashier' || !station.queue.length) continue;

      let employee = false;

      for (const worker of s.workers)
        if (worker.role === 'cashier' && (worker.cashierStationId || worker.jobId) === station.id)
          employee = true;

      if (
        !employee &&
        g._cashierReady(station) &&
        (!cashier || station.queue.length > cashier.queue.length)
      )
        cashier = station;
    }

    if (cashier) return { kind: 'cashier', station: cashier.id, point: cashier.usePoint };

    if (p.inventory.length < p.capacity) {
      const needs: any[] = [];

      for (const shelf of s.stations) {
        if (!shelf.active || shelf.kind !== 'shelf' || shelf.stock >= Math.min(5, shelf.capacity))
          continue;

        let demand = 0;

        for (const customer of s.customers)
          if (customer.currentProduct === shelf.product && customer.phase === 'browse') demand++;

        needs.push({
          shelf,
          score:
            (5 - shelf.stock) * 3 +
            (this.covered(g, shelf) ? 0 : 20) +
            demand * 5 +
            Math.max(0, s.time - (this.supplyStartedAt[shelf.id] ?? 0)) * 0.2,
        });
      }

      needs.sort(
        /** 缺货最紧急的商品优先，同分时按原始设施顺序保持路线可重复。 */
        (a, b) => b.score - a.score,
      );

      for (const need of needs) {
        const task = this.supplyTask(g, need.shelf.product as string, need.shelf);

        if (task) {
          this.supplyStartedAt[need.shelf.id] = s.time;

          return task;
        }
      }
    }

    if (cash) return { kind: 'cash', point: this.cashPoint(g, cash), cashierId: cash.id };

    for (const station of s.stations)
      if (station.active && station.kind === 'cashier')
        return { kind: 'idle', station: station.id, point: station.usePoint };

    return { kind: 'idle', point: { x: p.x + 6, z: p.z } };
  }

  /** 记录资金与销售现金守恒，付款进度、商品覆盖和路径超时均可与同时间游戏状态对照。 */
  private ledger(g: Game, force = false): void {
    const s = g.state;
    const progress = s.unlockedStages.length + ':' + s.hired.length;

    if (!force && progress === this.lastProgress && s.time - this.lastLedgerAt < 30) return;

    this.lastProgress = progress;
    this.lastLedgerAt = s.time;
    let ground = 0;
    let flight = 0;
    let active = 0;
    let constructionPaid = 0;
    let jobPaid = 0;

    for (const id of Object.keys(s.expansionPaid || {})) constructionPaid += s.expansionPaid[id];

    for (const id of Object.keys(s.jobPaid || {})) jobPaid += s.jobPaid[id];

    for (const coin of s.cashPickups) ground += coin.value;

    for (const station of s.stations) {
      if (station.active) active++;

      if (station.checkout?.phase === 'cash-flight' && !station.checkout.cashLanded)
        flight += station.checkout.total;
    }

    this.log(g, 'ledger', {
      initialCollected: s.stats.initialCashCollected || 0,
      earned: s.earned,
      spent: s.stats.upgradeSpent,
      checkoutRevenue: s.checkoutRevenue,
      constructionPaid,
      jobPaid,
      paymentLedgerOK: constructionPaid + jobPaid === s.stats.upgradeSpent,
      ground,
      flight,
      walletOK: s.money === (s.stats.initialCashCollected || 0) + s.earned - s.stats.upgradeSpent,
      revenueOK: s.checkoutRevenue === s.earned + ground + flight,
      unlocked: s.unlockedStages.length,
      hired: s.hired.length,
      activeFacilities: active,
      remainingTargets: this.remainingTargets(g),
      inventory: s.player.inventory.slice(),
    });
  }

  /** 从实际货架库存记录商品已进入销售链的证据，完成判定不依赖旧店的七商品常量。 */
  private observeProducts(g: Game): void {
    for (const station of g.state.stations) {
      if (!station.active || station.kind !== 'shelf' || !station.stock) continue;

      const product = station.product as string;

      if (this.stockedProducts.includes(product)) continue;

      this.stockedProducts.push(product);
      this.log(g, 'product-stocked', { product, station: station.id, stock: station.stock });
    }
  }

  /** 检查任务真实完成及停留进度，长距离导航和逐币支付分别留足时间并保留失败证据。 */
  private taskFinished(g: Game, task: Task): boolean {
    const s = g.state;
    const age = s.time - task.started!;
    let finished = false;

    if (task.kind === 'initial') {
      finished = true;

      for (const note of s.initialCash) if (note.id === task.cashId) finished = false;
    }

    if (task.kind === 'pad') finished = this.complete(g, task.key!);

    if (task.kind === 'cash') {
      finished = true;

      for (const coin of s.cashPickups) if (coin.cashierId === task.cashierId) finished = false;
    }

    const station = task.station ? g.station(task.station) : null;

    if (task.kind === 'cashier')
      finished = !station?.queue.length || (age > 3 && s.served > task.served!);

    if (task.kind === 'fetch') {
      const has = s.player.inventory.includes(task.product!);

      finished =
        s.player.inventory.length >= s.player.capacity || (has && age > 1 && !station?.stock);

      if (finished && has) this.delivery = { station: task.delivery!, product: task.product! };
    }

    if (task.kind === 'deliver') {
      const full = station?.recipe
        ? station.inputs[task.product!] >= station.inputCapacity
        : station?.stock >= station?.capacity;

      finished = !s.player.inventory.includes(task.product!) || full;

      if (finished) this.delivery = null;
    }

    if (task.kind === 'idle') finished = age > 2;

    if (!finished && age > task.deadline!) {
      const waiting =
        task.kind === 'fetch' && this.dist(s.player, task.point) <= g.config.interactRange;

      this.log(g, waiting ? 'resource-wait-replan' : 'route-timeout', {
        mission: task.kind,
        key: task.key,
        station: task.station,
        player: { x: s.player.x, z: s.player.z },
        target: task.point,
        interaction: g.interaction,
        inventory: s.player.inventory.slice(),
        paid: task.key ? this.pads[task.key]?.paid : undefined,
      });

      return true;
    }

    return finished;
  }

  /** 推进同一套浏览器与 Node 驱动；唯一写入玩法的操作是正常移动及完成后的取消移动。 */
  update(g: Game, dt: number): void {
    if (!this.enabled || this.done) return;

    if (this.startedAt < 0) {
      this.startedAt = g.state.time;
      this.index(g);
      let initialValue = 0;

      for (const note of g.state.initialCash) initialValue += note.value;

      this.log(g, 'start', {
        levelId: g.levelDefinition.id,
        initialCash: g.state.initialCash.length,
        initialCashValue: initialValue,
        targets: Object.keys(this.pads).length,
        products: Object.keys(g.products),
        inventory: g.state.player.inventory.slice(),
      });
    }

    this.observeProducts(g);
    this.ledger(g);
    this.clock += dt;

    if (this.clock < 0.2) return;

    this.clock = 0;
    this.index(g);
    let uncovered = false;

    for (const station of g.state.stations)
      if (station.kind === 'shelf' && !this.stockedProducts.includes(station.product as string))
        uncovered = true;

    if (!this.remainingTargets(g) && g.state.completed && !uncovered) {
      this.done = true;
      g.cancelMove();
      this.ledger(g, true);
      let activeFacilities = 0;
      const inactiveFacilities: string[] = [];

      for (const station of g.state.stations) {
        if (station.active) activeFacilities++;
        else inactiveFacilities.push(station.id);
      }

      this.log(g, 'complete', {
        configuredFacilities: g.state.stations.length,
        activeFacilities,
        inactiveFacilities,
        targets: Object.keys(this.pads).length,
        hired: g.state.hired.length,
        stockedProducts: this.stockedProducts.slice(),
        stats: { ...g.state.stats },
      });

      return;
    }

    const task = this.mission;

    if (task) {
      if (!this.taskFinished(g, task)) {
        if (
          !g._playerPath.length &&
          this.dist(g.state.player, task.point) > 2 &&
          g.state.time - (task.retry || task.started!) > 2
        ) {
          g.moveTo(task.point.x, task.point.z);
          task.retry = g.state.time;
          this.retries++;
        }

        return;
      }

      this.log(g, 'finished', {
        mission: task.kind,
        key: task.key,
        station: task.station,
        inventoryBefore: task.inventoryBefore,
        inventory: g.state.player.inventory.slice(),
        stockBefore: task.stockBefore,
        stock: task.station ? g.station(task.station)?.stock : undefined,
      });

      this.mission = null;
    }

    const next = this.plan(g);
    const travel = this.dist(g.state.player, next.point) / g.config.speed;
    const pad = next.key ? this.pads[next.key] : null;

    this.mission = {
      ...next,
      started: g.state.time,
      served: g.state.served,
      deadline: Math.max(30, travel * 4 + 10) + (pad ? pad.remaining * 0.08 + 2 : 0),
      inventoryBefore: g.state.player.inventory.slice(),
      stockBefore: next.station ? g.station(next.station)?.stock : undefined,
    };

    const reachable = g.moveTo(next.point.x, next.point.z);

    this.log(g, 'move', {
      mission: next.kind,
      key: next.key,
      station: next.station,
      product: next.product,
      target: { x: next.point.x, z: next.point.z },
      reachable,
    });
  }
}
