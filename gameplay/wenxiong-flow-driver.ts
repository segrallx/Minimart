interface FlowPoint {
  x: number;
  z: number;
}

interface FlowMission {
  kind: string;
  point: FlowPoint;
  station?: string;
  product?: string;
  key?: string;
  taskId?: string;
  started?: number;
  served?: number;
}

/** 通过正常寻路、驻留和实际商品转移验证文兄关，不注资、不造库存、不直接开锁。 */
export class WenxiongFlowDriver {
  mission: FlowMission | null = null;
  delivery: { station?: string; taskId?: string; product: string } | null = null;
  history: any[] = [];
  done = false;
  probedWithoutShelf = new Set<string>();
  clock = 0;
  priority = [
    'firstHarvest',
    'tomatoShelf',
    'secondHarvest',
    'job:cashier',
    'sauceMachine',
    'sauce',
    'job:shelver',
    'area2',
    'milk',
    'milkSource',
    'job:cashierRight',
    'butterMachine',
    'butter',
    'job:shelverRight',
    'mozzarellaMachine',
    'mozzarella',
  ];

  /** 计算地面距离，用于判定导航是否已经到达正常交互范围。 */
  distance(a: FlowPoint, b: FlowPoint) {
    return Math.hypot(a.x - b.x, a.z - b.z);
  }

  /** 记录来自真实经营状态的轨迹，便于核对钱包、解锁、背包和故障位置。 */
  log(game: any, type: string, detail: any = {}) {
    this.history.push({
      time: game.state.time,
      money: game.state.money,
      served: game.state.served,
      type,
      ...JSON.parse(JSON.stringify(detail)),
    });
  }

  /** 优先使用原工作点；不在真实触发盒内时，在该原生触发几何内寻找可行走站位。 */
  contactPoint(game: any, station: any, side: string): FlowPoint {
    const fallback =
      side === 'input'
        ? station.inputPoint || station.usePoint
        : side === 'output'
          ? station.outputPoint || station.usePoint
          : station.usePoint;

    const contact = game.playerInteractions.nativeContact(fallback, station, side);

    if (
      contact !== false &&
      game.isWalkable(fallback.x, fallback.z) &&
      game.findPath(game.state.player, fallback).length
    )
      return fallback;

    const mats = game.levelDefinition.interactionAreas?.[station.id]?.[side] || [];

    for (const mat of mats) {
      const corners = mat.corners || [];

      const center = {
        x:
          corners.reduce(
            /** 汇总盒角点横坐标以求几何中心。 */ (sum: number, p: FlowPoint) => sum + p.x,
            0,
          ) / corners.length,
        z:
          corners.reduce(
            /** 汇总盒角点纵坐标以求几何中心。 */ (sum: number, p: FlowPoint) => sum + p.z,
            0,
          ) / corners.length,
      };

      for (const radius of [0, 1, 2, 3, 4, 5, 6]) {
        for (let index = 0; index < 16; index++) {
          const angle = (index * Math.PI) / 8;

          const point = {
            x: center.x + Math.cos(angle) * radius,
            z: center.z + Math.sin(angle) * radius,
          };

          if (
            game.isWalkable(point.x, point.z) &&
            game.playerInteractions.nativeContact(point, station, side) &&
            game.findPath(game.state.player, point).length
          )
            return point;
        }
      }
    }

    throw new Error(`没有可达的原生交互点：${station.id}/${side}`);
  }

  /** 沿真实生产配方递归寻找下一件可取商品或应投入的原料，不凭空生成加工品。 */
  source(
    game: any,
    product: string,
    destination: { station?: string; taskId?: string; product: string },
    depth = 0,
  ): FlowMission | null {
    if (depth > 5) throw new Error(`生产配方出现循环：${product}`);

    const producers = game.state.stations.filter(
      /** 货架不是生产来源，仅追溯本关已开放设施。 */ (s: any) =>
        s.active && s.product === product && s.kind !== 'shelf',
    );

    const ready = producers.find(
      /** 优先领取真实产出库存，避免无谓等待。 */ (s: any) => s.stock > 0,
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
      for (const ingredient of Object.keys(producer.recipe || {})) {
        if ((producer.inputs[ingredient] || 0) < 2) {
          return this.source(
            game,
            ingredient,
            { station: producer.id, product: ingredient },
            depth + 1,
          );
        }
      }
    }

    if (producers.length) {
      this.delivery = destination;

      return {
        kind: 'fetch',
        station: producers[0].id,
        product,
        point: this.contactPoint(game, producers[0], 'output'),
      };
    }

    return null;
  }

  /** 根据真实钱包、客流、库存和终点任务选择下一次普通行走目标。 */
  plan(game: any): FlowMission | null {
    const state = game.state;
    const bag = state.player.inventory;

    const nextStage = this.priority.find(
      /** 建设与招聘按同一条穿插主线推进，每个岗位只完成一次。 */ (id) =>
        id.startsWith('job:')
          ? !state.hired.includes(id.slice(4))
          : !state.unlockedStages.includes(id),
    );

    const pad = nextStage?.startsWith('job:')
      ? game.jobs.find(
          /** 招聘仍由普通移动和地贴投币完成，不从驱动直接调用雇佣接口。 */ (p: any) =>
            p.id === nextStage.slice(4) && p.available && !p.complete,
        )
      : game.unlocks.find(
          /** 只走当前已显露且未完成的主线建设地贴。 */ (p: any) =>
            p.id === nextStage && p.available && !p.complete,
        );

    const probeProducts: Record<string, string> = {
      tomatoShelf: 'tomato',
      sauce: 'sauce',
      butter: 'butter',
      mozzarella: 'mozzarella',
    };

    const probeProduct = probeProducts[nextStage || ''] || null;

    if (pad && pad.remaining <= state.money) {
      if (probeProduct && !this.probedWithoutShelf.has(probeProduct)) {
        if (bag.includes(probeProduct)) {
          this.probedWithoutShelf.add(probeProduct);

          this.log(game, 'pre-shelf-production', {
            product: probeProduct,
            inventory: [...state.player.inventory],
            shelfActive: state.stations.some(
              /** 已有产出但尚无开放货架，证明取货不依赖销售点建设。 */
              (station: any) =>
                station.active && station.kind === 'shelf' && station.product === probeProduct,
            ),
          });

          game.discardInventory(probeProduct);
          this.delivery = null;

          return { kind: 'pad', key: nextStage, point: pad };
        }

        if (!bag.length) {
          const probe = this.source(game, probeProduct, {
            taskId: '__probe:' + probeProduct,
            product: probeProduct,
          });

          if (probe) return probe;
        }
      } else return { kind: 'pad', key: nextStage, point: pad };
    }

    if (this.delivery && bag.includes(this.delivery.product)) {
      if (this.delivery.taskId) {
        const task = game.deliveryTasks.find(
          /** 定位当前需要实际交货的终点任务。 */ (t: any) => t.id === this.delivery!.taskId,
        );

        if (task && !task.complete)
          return { kind: 'task', taskId: task.id, product: task.product, point: task };
      } else {
        const station = game.station(this.delivery.station);

        const room =
          station.kind === 'shelf'
            ? station.stock < station.capacity
            : (station.inputs[this.delivery.product] || 0) < station.inputCapacity;

        if (room)
          return {
            kind: 'deliver',
            station: station.id,
            product: this.delivery.product,
            point: this.contactPoint(game, station, 'input'),
          };
      }
    }

    this.delivery = null;

    for (const product of new Set<string>(bag)) {
      const shelf = state.stations.find(
        /** 多余携带商品优先补入有空位的已开放货架。 */ (s: any) =>
          s.active && s.kind === 'shelf' && s.product === product && s.stock < s.capacity,
      );

      if (shelf)
        return {
          kind: 'deliver',
          station: shelf.id,
          product,
          point: this.contactPoint(game, shelf, 'input'),
        };
    }

    const cash = state.cashPickups[0];

    if (cash) {
      const station = game.station(cash.cashierId);

      return { kind: 'cash', station: station.id, point: this.contactPoint(game, station, 'cash') };
    }

    const cashier = state.stations.find(
      /** 两个区域均必须由真实队首顾客就位后才进行收银。 */ (s: any) =>
        s.active && s.kind === 'cashier' && game._cashierReady(s),
    );

    if (cashier)
      return {
        kind: 'cashier',
        station: cashier.id,
        point: this.contactPoint(game, cashier, 'service'),
      };

    if (!nextStage) {
      const task = game.deliveryTasks.find(
        /** 建设完成后逐个完成终点，按任务实际商品取货。 */ (t: any) => t.available && !t.complete,
      );

      if (task) return this.source(game, task.product, { taskId: task.id, product: task.product });
    }

    const shelves = state.stations.filter(
      /** 正常经营保持所有已开放商品可购买，避免客人因缺货卡住。 */ (s: any) =>
        s.active && s.kind === 'shelf' && s.stock < 4,
    );

    shelves.sort(
      /** 优先补最缺货的货架，其余使用稳定顺序。 */ (a: any, b: any) => a.stock - b.stock,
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

  /** 每次只设置普通路径并等待真实交互完成，停滞时保留可复查的完整诊断。 */
  update(game: any, dt: number) {
    if (this.done) return;

    if (game.state.completed) {
      this.done = true;
      game.cancelMove();
      this.log(game, 'complete', { stages: game.state.unlockedStages, stats: game.state.stats });

      return;
    }

    this.clock += dt;

    if (this.clock < 0.2) return;

    this.clock = 0;
    const state = game.state;
    const mission = this.mission;

    if (mission) {
      const age = state.time - mission.started!;
      let complete = false;

      if (mission.kind === 'pad')
        complete =
          (mission.key?.startsWith('job:')
            ? state.hired.includes(mission.key.slice(4))
            : state.unlockedStages.includes(mission.key)) ||
          (state.money === 0 && !state.padCashInFlight.length && age > 1);

      if (mission.kind === 'fetch') {
        const producer = game.station(mission.station);
        const target = this.delivery?.station && game.station(this.delivery.station);

        // 补货员可能已经取走产出或补好目标架；重新规划真实货源，不能站在空机器旁一直等。
        complete =
          state.player.inventory.length >= state.player.capacity ||
          (target?.kind === 'shelf' && target.stock >= 4) ||
          (!producer.stock && !producer.processing && age > 2);
      }

      if (mission.kind === 'deliver') {
        const target = game.station(mission.station);

        complete =
          !state.player.inventory.includes(mission.product) ||
          (target.kind === 'shelf'
            ? target.stock >= target.capacity
            : target.inputs[mission.product!] >= target.inputCapacity);
      }

      if (mission.kind === 'cash')
        complete = !state.cashPickups.some(
          /** 仅等待本柜台落地钞票实际拾取。 */ (c: any) => c.cashierId === mission.station,
        );

      if (mission.kind === 'cashier')
        complete = state.served > mission.served! || !game.station(mission.station).queue.length;

      if (mission.kind === 'task')
        complete =
          !state.player.inventory.includes(mission.product) ||
          game.deliveryTasks.find(
            /** 用真实任务进度确认交付完成。 */ (t: any) => t.id === mission.taskId,
          )?.complete;

      if (mission.kind === 'idle') complete = age > 1;

      if (!complete && age > 35) {
        throw new Error(
          JSON.stringify({
            message: '真实路线或交互超时',
            mission,
            player: state.player,
            interaction: game.interaction,
            station: mission.station && game.station(mission.station),
          }),
        );
      }

      if (!complete) return;

      if (
        mission.kind === 'fetch' &&
        this.delivery?.taskId?.startsWith('__probe:') &&
        state.player.inventory.includes(mission.product)
      ) {
        this.probedWithoutShelf.add(mission.product!);

        this.log(game, 'pre-shelf-production', {
          product: mission.product,
          inventory: [...state.player.inventory],
          shelfActive: state.stations.some(
            /** 已有产出但尚无开放货架，证明取货不依赖销售点建设。 */
            (station: any) =>
              station.active && station.kind === 'shelf' && station.product === mission.product,
          ),
        });

        game.discardInventory(mission.product);
        this.delivery = null;
      }

      this.log(game, 'finished', {
        mission: mission.kind,
        station: mission.station,
        key: mission.key,
        taskId: mission.taskId,
        inventory: [...state.player.inventory],
      });

      this.mission = null;
    }

    const next = this.plan(game);

    if (!next) return;

    this.mission = { ...next, started: state.time, served: state.served };
    game.moveTo(next.point.x, next.point.z);
    this.log(game, 'move', { ...next });
  }
}
