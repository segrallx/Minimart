// 仅供开发验证的完整试玩：只使用普通寻路和真实付费动作，
// 不创建现金或商品、不传送角色，也不直接解锁关卡。
export class FullRunDriver {
  mission: any = null;
  history: any[] = [];
  startedAt = -1;
  done = false;
  enabled = true;
  clock = 0;
  retries = 0;
  priority = [
    'cashierA',
    'tomatoShelf',
    'tomato1',
    'tomato2',
    'eggShelf',
    'chicken1',
    'job:shelfA',
    'sauceShelf',
    'blender',
    'job:cashierA',
    'tile1',
    'wheatShelf',
    'wheat1',
    'flourShelf',
    'mill',
    'wheat2',
    'wheat3',
    'milkShelf',
    'cow',
    'job:farmerA',
    'tile2',
    'breadShelf',
    'oven',
    'cashierB',
    'job:shelfB',
    'wheat4',
    'wheat5',
    'wheat6',
    'wheat7',
    'wheat8',
    'wheat9',
    'job:chefA',
    'job:cashierB',
    'tomato3',
    'tomato4',
    'chicken2',
    'wheat10',
    'wheat11',
    'wheat12',
    'nextMart',
  ];

  /** 计算地面距离，供普通导航任务比较路程和到达状态。 */
  dist(a: any, b: any) {
    return Math.hypot(a.x - b.x, a.z - b.z);
  }

  /** 记录游戏时间、资金和服务数等轨迹，便于核验自然经营而非直接注入进度。 */
  log(g: any, type: string, detail: any = {}) {
    this.history.push({
      time: g.state.time,
      type,
      money: g.state.money,
      served: g.state.served,
      ...detail,
    });
  }

  /** 根据真实建设前置、背包和生产链安排下一次普通移动，始终等待收入支付建设。 */
  plan(g: any) {
    const s = g.state,
      p = s.player,
      stations = s.stations.filter(
        /* 只在已开放设施中规划经营任务，不提前使用锁定生产线。 */ (x) => x.active,
      ),
      bag = p.inventory as string[];

    if (s.initialCash.length) return { kind: 'initial', point: s.initialCash[0] };

    const pads = g.unlocks
      .filter(/* 选出已满足前置且尚未完成的建设垫。 */ (x) => x.available && !x.complete)
      .map(/* 保留建设标识，供整关优先序匹配当前分支。 */ (x) => ({ ...x, key: x.id }))
      .concat(
        g.jobs
          .filter(/* 选出已满足条件且尚未雇佣的岗位垫。 */ (x) => x.available && !x.complete)
          .map(
            /* 给招聘任务增加独立前缀，避免与同名收银设施混淆。 */ (x) => ({
              ...x,
              key: 'job:' + x.id,
            }),
          ),
      );

    const unfinished = this.priority.find(
      /* 按整关顺序寻找尚未完成的建设或招聘步骤，避免跳过生产链验证。 */ (id) =>
        id.startsWith('job:') ? !s.hired.includes(id.slice(4)) : !s.unlockedStages.includes(id),
    );

    // 优先推进下一步必需操作；资金不足时等待营业收入，
    // 避免先买可选田块，导致下一条生产线无法启动。
    let pad = pads.find(/* 匹配下一步真实可用的建设或招聘垫。 */ (x) => x.key === unfinished);

    if (!pad && unfinished) {
      const candidate = pads
        .filter(
          /* 回退规划时先完成其他分支，避免提前买下一超市跳过整关设施。 */ (x) =>
            x.key !== 'nextMart',
        )
        .sort(
          /* 按既定验证顺序安排可用分支，不随低价可选田块分散资金。 */ (a, b) =>
            this.priority.indexOf(a.key) - this.priority.indexOf(b.key),
        );

      pad = candidate[0];
    }

    if (pad && pad.remaining <= s.money) return { kind: 'pad', key: pad.key, point: pad };

    const coins = s.cashPickups;

    if (coins.length >= 3 || (coins.length && s.time % 12 < 2)) {
      const coin = [...coins].sort(
        /* 优先选择离玩家最近的钱堆，并导航到对应收银工作侧拾款。 */ (a, b) =>
          this.dist(p, a) - this.dist(p, b),
      )[0];

      return { kind: 'cash', point: g.station(coin.cashierId).usePoint, cashierId: coin.cashierId };
    }

    const cashier = stations
      .filter(
        /* 优先处理已有顾客且没有员工服务的收银台。 */ (x) =>
          x.kind === 'cashier' && x.queue.length && !s.hired.includes(x.id),
      )
      .sort(
        /* 先为排队人数更多的收银台服务，降低等待和订单流失。 */ (a, b) =>
          b.queue.length - a.queue.length,
      )[0];

    if (cashier && g._cashierReady(cashier))
      return { kind: 'cashier', station: cashier.id, point: cashier.usePoint };

    const covered = /* 判断某商品是否已有理货员工覆盖，以便玩家优先补无人照看的生产线。 */ (
      product,
    ) =>
      s.workers.some(
        /* 仅将负责该商品的理货员工视为自动补货覆盖。 */ (w) =>
          w.role === 'shelf' && w.products?.includes(product),
      );

    if (bag.length) {
      let destinations: any[] = [];

      for (const product of new Set(bag)) {
        for (const shelf of stations.filter(
          /* 为背包商品寻找仍有容量的对应货架，避免满架无效投放。 */ (x) =>
            x.kind === 'shelf' && x.product === product && x.stock < x.capacity,
        ))
          destinations.push({
            kind: 'deliver',
            product,
            station: shelf.id,
            point: shelf.usePoint,
            score: (shelf.stock < 3 ? 30 : 0) + (covered(product) ? 0 : 10),
          });

        for (const machine of stations.filter(
          /* 为背包原料寻找输入未满的加工设施，维持真实生产配方。 */ (x) =>
            x.recipe?.[product] && (x.inputs[product] || 0) < x.inputCapacity,
        ))
          destinations.push({
            kind: 'deliver',
            product,
            station: machine.id,
            point: machine.inputPoint,
            score: (machine.inputs[product] < 1 ? 40 : 10) + (machine.stock < 2 ? 10 : 0),
          });
      }

      destinations.sort(
        /* 先比较缺货任务权重，再比较路程，减少无效往返。 */ (a, b) =>
          b.score - a.score || this.dist(p, a.point) - this.dist(p, b.point),
      );

      if (destinations.length) return destinations[0];

      return {
        kind: 'idle',
        point:
          stations.find(
            /* 没有可接收商品的目标时，以已开放收银工作点作为等待位置。 */ (x) =>
              x.kind === 'cashier',
          )?.usePoint || p,
      };
    }

    const needs = stations
      .filter(
        /* 找出尚未达到验证备货量的货架，继续补足实际需求。 */ (x) =>
          x.kind === 'shelf' && x.stock < Math.min(5, x.capacity),
      )
      .map(
        /* 按缺货程度、员工覆盖和正在购物的顾客数给货架排序。 */ (x) => ({
          shelf: x,
          score:
            (5 - x.stock) * 3 +
            (covered(x.product) ? 0 : 20) +
            s.customers.filter(
              /* 统计正在该商品货架购物的顾客，使紧迫缺货得到优先补充。 */ (c) =>
                c.currentProduct === x.product && c.phase === 'browse',
            ).length *
              5,
        }),
      )
      .sort(/* 优先安排当前缺货分数最高的货架。 */ (a, b) => b.score - a.score);

    const source = /* 递归追溯实际配方的可取原料，限制深度以避免循环任务。 */ (
      product,
      dest,
      point,
      depth = 0,
    ): any => {
      if (depth > 4) return null;

      const producers = stations.filter(
        /* 只把田块和加工设施作为商品来源，排除货架接收端。 */ (x) =>
          x.product === product && (x.kind === 'plant' || x.recipe),
      );

      const ready = producers
        .filter(/* 优先寻找已有产出的来源，避免等待尚未生产的设施。 */ (x) => x.stock > 0)
        .sort(
          /* 在可取来源中选择距离最近的一个，减少测试路线空跑。 */ (a, b) =>
            this.dist(p, a.usePoint) - this.dist(p, b.usePoint),
        )[0];

      if (ready)
        return {
          kind: 'fetch',
          product,
          station: ready.id,
          point: ready.usePoint,
          dest,
          delivery: point,
        };

      for (const machine of producers.filter(
        /* 对尚无产出的加工设施继续检查所缺原料。 */ (x) => x.recipe,
      ))
        for (const ingredient of Object.keys(machine.recipe))
          if ((machine.inputs[ingredient] || 0) < 2) {
            const task = source(ingredient, machine.id, machine.inputPoint, depth + 1);

            if (task) return task;
          }

      return null;
    };

    for (const need of needs) {
      const task = source(need.shelf.product, need.shelf.id, need.shelf.usePoint);

      if (task) return task;
    }

    if (coins.length)
      return {
        kind: 'cash',
        point: g.station(coins[0].cashierId).usePoint,
        cashierId: coins[0].cashierId,
      };

    if (cashier) return { kind: 'cashier', station: cashier.id, point: cashier.usePoint };

    return {
      kind: 'idle',
      point:
        stations.find(
          /* 没有生产任务时回退到已开放收银台，等待下一次有效经营。 */ (x) => x.kind === 'cashier',
        )?.usePoint || p,
    };
  }

  /** 按正常游戏时间推进验证路线，只调用普通寻路并观察任务完成，不创造现金或商品。 */
  update(g: any, dt: number) {
    if (!this.enabled || this.done) return;

    const s = g.state,
      p = s.player;

    if (this.startedAt < 0) {
      this.startedAt = s.time;

      this.log(g, 'start', {
        initialCash: s.initialCash.length,
        activeFacilities: s.stations.filter(
          /* 记录开局实际开放设施数量，证明轨迹从真实新档状态开始。 */ (x) => x.active,
        ).length,
        inventory: [...p.inventory],
        config: {
          speed: g.config.speed,
          capacity: g.config.capacity,
          plantRegrow: g.config.plantRegrow,
        },
      });
    }

    if (
      s.completed &&
      s.stations.filter(
        /* 要求全部首关设施真实开放后才记录完成，避免只购买下一超市便结束验证。 */ (x) => x.active,
      ).length === 31 &&
      s.hired.length === 6
    ) {
      this.done = true;
      g.cancelMove();
      this.log(g, 'complete', { activeFacilities: 31, hired: 6, stats: { ...s.stats } });

      return;
    }

    this.clock += dt;

    if (this.clock < 0.2) return;

    this.clock = 0;
    let m = this.mission;

    if (m) {
      let done = false;

      const age = s.time - m.started,
        near = this.dist(p, m.point) < 2;

      if (m.kind === 'initial') done = !s.initialCash.length;

      if (m.kind === 'pad')
        done = m.key.startsWith('job:')
          ? s.hired.includes(m.key.slice(4))
          : s.unlockedStages.includes(m.key);

      if (m.kind === 'cash')
        done = !s.cashPickups.some(
          /* 检查本次收银台的钱是否已收完，避免提前离开留下未计入钱包的收入。 */ (c) =>
            c.cashierId === m.cashierId,
        );

      if (m.kind === 'cashier')
        done = !g.station(m.station).queue.length || (age > 4 && s.served > m.served);

      if (m.kind === 'fetch')
        done =
          bagFull(p) ||
          (p.inventory.includes(m.product) && age > 2 && g.station(m.station).stock === 0);

      if (m.kind === 'deliver') {
        const d = g.station(m.station);

        done =
          !p.inventory.includes(m.product) ||
          (d.recipe ? d.inputs[m.product] >= d.inputCapacity : d.stock >= d.capacity);
      }

      if (m.kind === 'idle') done = age > 2;

      const deadline = m.kind === 'pad' ? 18 + (m.point.remaining || m.point.cost || 0) * 0.07 : 18;

      if (age > deadline) {
        const waitingForProduct =
          m.kind === 'fetch' && this.dist(p, m.point) <= g.config.interactRange;

        this.log(g, waitingForProduct ? 'resource-wait-replan' : 'route-timeout', {
          mission: m.kind,
          station: m.station,
          key: m.key,
          player: { x: p.x, z: p.z },
          target: m.point,
        });

        done = true;
      }

      if (!done) {
        if (!g._playerPath.length && !near && age > 1 && s.time - (m.retry || 0) > 2) {
          g.moveTo(m.point.x, m.point.z);
          m.retry = s.time;
          this.retries++;
        }

        return;
      }

      this.log(g, 'finished', {
        mission: m.kind,
        station: m.station,
        key: m.key,
        inventory: [...p.inventory],
      });

      this.mission = null;
    }

    const next = this.plan(g);

    if (!next) return;

    this.mission = { ...next, started: s.time, served: s.served };
    g.moveTo(next.point.x, next.point.z);

    this.log(g, 'move', {
      mission: next.kind,
      station: next.station,
      key: next.key,
      target: { x: next.point.x, z: next.point.z },
    });
  }
}

/** 以玩家真实容量判断取货任务是否完成，不绕过背包限制。 */
function bagFull(p: any) {
  return p.inventory.length >= p.capacity;
}
