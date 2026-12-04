import { distance } from '../simulation/SimulationMath.ts';
import type {
  ProductId,
  SimulationContext,
  Station,
  Worker,
  WorkerTask,
} from '../simulation/SimulationTypes.ts';

/** 管理员工任务选择、行走、批量采集与逐件送货。 */
export class WorkerAI {
  private game: SimulationContext;

  /** 接入共享模拟上下文，让员工任务直接读写同一份经营状态。 */
  constructor(game: SimulationContext) {
    this.game = game;
  }

  /** 查找已开放的目标商品来源；配置了员工分区时只允许在该分区取货。 */
  sources(product: ProductId, worker?: Worker): Station[] {
    return this.game.state.stations.filter(
      /** 仅保留已开放且产出目标商品的采集点或加工设备。 */ (station: Station) =>
        station.active &&
        !station.autoFeedTargets &&
        (worker?.sourceStations
          ? worker.sourceStations.includes(station.id)
          : !worker?.sectionId || station.sectionId === worker.sectionId) &&
        station.product === product &&
        (station.kind === 'plant' || station.kind === 'delivery' || station.recipe),
    );
  }

  /** 优先续送随身货物，再按补货缺口、路程和历史服务次数分配单商品搬运任务。 */
  workerTask(worker: Worker): WorkerTask | null {
    const game = this.game;
    const targetStations = worker.targetStations ?? worker.stations;

    if (game.workerFatigueSystem?.isResting(worker)) return null;

    if (worker.role === 'cashier') return null;

    // 每次行程只搬一种商品，并以员工搬运容量为采集上限。
    if (worker.inventory.length && worker.delivery) {
      const destination = game.station(worker.delivery.id);

      if (destination?.active) {
        return {
          phase: 'deliver',
          point: worker.delivery.point,
          dest: destination.id,
          product: worker.inventory[0],
        };
      }
    }

    const tasks: WorkerTask[] = [];

    if (worker.role === 'shelf') {
      for (const station of game.state.stations) {
        if (
          !station.active ||
          station.kind !== 'shelf' ||
          (targetStations
            ? !targetStations.includes(station.id)
            : worker.sectionId && station.sectionId !== worker.sectionId) ||
          (worker.products && !worker.products.includes(station.product as ProductId)) ||
          station.stock >= station.capacity
        )
          continue;

        for (const source of this.sources(station.product, worker)) {
          if (source.stock <= 0) continue;

          tasks.push({
            phase: 'fetch',
            point: source.usePoint,
            source: source.id,
            dest: station.id,
            product: station.product as ProductId,
            delivery: station.usePoint,
            priority: (station.capacity - station.stock) * 8 - distance(worker, source) * 0.08,
          });
        }
      }
    }

    const job = game.levelDefinition.jobs.find(
      /** 只对关卡明确声明的综合搬运岗位增加投料职责，旧关岗位不改变。 */
      (entry) => entry.id === worker.jobId,
    );

    if (worker.role === 'feed' || (worker.role === 'shelf' && job?.includeFactoryInputs)) {
      for (const id of targetStations || []) {
        const station = game.station(id);

        if (!station?.active || !station.recipe) continue;

        for (const product of Object.keys(station.recipe) as ProductId[]) {
          if (station.inputs[product] >= station.inputCapacity) continue;

          for (const source of this.sources(product, worker)) {
            if (source.stock <= 0) continue;

            tasks.push({
              phase: 'fetch',
              point: source.usePoint,
              source: source.id,
              dest: station.id,
              product,
              delivery: station.inputPoint,
              priority:
                (station.inputCapacity - station.inputs[product]) * 12 -
                distance(worker, source) * 0.05,
            });
          }
        }
      }
    }

    for (const task of tasks) {
      task.priority -= 100 * (worker.services?.[`${task.dest}|${task.product}`] || 0);
    }

    tasks.sort(
      /** 按综合优先级选择最紧缺且较少被该员工服务的目的地。 */ (a, b) => b.priority - a.priority,
    );

    return tasks[0] || null;
  }

  /** 计算任务目的地还能接收的件数；关闭设施不再接收货物。 */
  workerRoom(task: WorkerTask): number {
    const destination = this.game.station(task.dest);

    if (!destination?.active) return 0;

    return Math.max(
      0,
      destination.kind === 'shelf'
        ? destination.capacity - destination.stock
        : destination.inputCapacity - (destination.inputs?.[task.product] || 0),
    );
  }

  /** 将员工切换到已有货物的送达任务，并重新规划到目的地附近的可达位置。 */
  workerDelivery(worker: Worker): boolean {
    const game = this.game;
    const destination = game.station(worker.delivery?.id);

    if (!destination?.active) return false;

    worker.task = {
      phase: 'deliver',
      point: worker.delivery.point,
      dest: destination.id,
      product: worker.inventory[0],
    };

    worker.clock = 0;
    game._go(worker, game._nearestFree(worker.task.point));

    return true;
  }

  /** 推进收银员就位与结账、搬运员行走及定时装卸；未实际到达目标时禁止远程转移。 */
  updateWorkers(dt: number): void {
    const game = this.game;

    for (const worker of game.state.workers) {
      if (game.workerFatigueSystem?.isResting(worker)) {
        worker.path = [];
        worker.target = null;
        worker.moving = false;
        worker.working = false;
        continue;
      }

      worker.clock = (worker.clock || 0) + dt;
      worker.moving = false;
      worker.working = false;

      if (game.clinicSystem?.updateWorker(worker, dt)) continue;

      if (game.restaurantSystem?.updateWorker(worker, dt)) continue;

      if (worker.role === 'mower') {
        game.ritualSystem.updateMower(worker, dt);
        continue;
      }

      if (worker.role === 'cashier') {
        const cashier = game.station(worker.cashierStationId || worker.jobId);

        if (!cashier) continue;

        const staffPoint = cashier.staffPoint || cashier.usePoint;

        if (distance(worker, staffPoint) > 0.3) {
          // 自定义关卡可将固定收银员生在柜台外，使用原始收银员 NavMesh 速度就位，
          // 保持该岗位与搬运员容量、速度属性的区分。
          const destination = staffPoint;

          if (
            !worker.target ||
            distance(worker.target, destination) > 0.01 ||
            !worker.path?.length
          ) {
            game._go(worker, destination);
          }

          const previousX = worker.x;
          const previousZ = worker.z;

          game._walk(worker, dt, game.config.cashierTravelSpeed ?? 9);
          worker.moving = Math.hypot(worker.x - previousX, worker.z - previousZ) > 0.001;

          if (distance(worker, destination) > 0.3) continue;

          worker.yaw = Math.atan2(cashier.x - worker.x, cashier.z - worker.z);
        }

        worker.working = !!cashier.checkout || !!game._cashierReady(cashier);

        if (worker.working && !cashier.checkout) {
          if (game.workerFatigueSystem?.definition) game.checkoutSystem.pay(cashier, worker.id);
          else game._pay(cashier);
        }

        continue;
      }

      if (worker.pauseRemaining > 0) {
        worker.pauseRemaining = Math.max(0, worker.pauseRemaining - dt);
        continue;
      }

      if (!worker.task) {
        worker.task = game._workerTask(worker);

        if (!worker.task) continue;

        worker.clock = 0;
        game._go(worker, game._nearestFree(worker.task.point));
      }

      const previousX = worker.x;
      const previousZ = worker.z;
      const arrived = game._walk(worker, dt, worker.speed);

      worker.moving = Math.hypot(worker.x - previousX, worker.z - previousZ) > 0.001;

      if (!arrived) continue;

      // 无路径也可能表示不可达，必须确认实际到达才能装卸货物。
      if (worker.target && distance(worker, worker.target) > 0.3) {
        worker.task = null;
        worker.path = [];
        continue;
      }

      const task = worker.task;

      const interval =
        task.phase === 'fetch'
          ? game.config.workerPickupInterval
          : game.config.workerDropOffInterval;

      if (worker.clock + 1e-9 < interval) continue;

      worker.clock = 0;

      if (task.phase === 'fetch') {
        this.collect(worker, task);
      } else {
        this.deliver(worker, task);
      }
    }
  }

  /** 逐件收货至员工容量或目的地余量上限；当前来源耗尽时找近处替代来源或先送已有货物。 */
  private collect(worker: Worker, task: WorkerTask): void {
    const game = this.game;
    const source = game.station(task.source);
    const destination = game.station(task.dest);
    const limit = Math.min(worker.capacity, game._workerRoom(task));

    if (!destination?.active) {
      worker.task = null;

      return;
    }

    if (worker.inventory.length >= limit) {
      if (worker.inventory.length) game._workerDelivery(worker);
      else worker.task = null;

      return;
    }

    if (source?.stock > 0) {
      game.workerFatigueSystem?.beginCycle(worker);
      source.stock--;
      worker.inventory.push(task.product);
      worker.delivery = { id: destination.id, point: task.delivery };

      game._emit('pickup', `${worker.name}取货`, {
        from: source,
        to: worker,
        product: task.product,
      });
    }

    if (worker.inventory.length >= Math.min(worker.capacity, game._workerRoom(task))) {
      game._workerDelivery(worker);

      return;
    }

    if (source?.stock) return;

    const other = this.sources(task.product, worker)
      .filter(
        /** 寻找当前来源之外仍有库存的同商品设施。 */ (station: Station) =>
          station.id !== source?.id && station.stock > 0,
      )
      .sort(
        /** 按员工距离排列替代货源，减少补采绕行。 */ (a: Station, b: Station) =>
          distance(worker, a) - distance(worker, b),
      )[0];

    if (other) {
      task.source = other.id;
      task.point = other.usePoint;
      game._go(worker, game._nearestFree(task.point));
    } else if (
      source?.recipe &&
      !source.processing &&
      Object.entries(source.recipe).some(
        /** 检查加工来源是否因原料不足无法继续产货，避免员工空等。 */ ([product, amount]) =>
          source.inputs[product] < amount,
      )
    ) {
      if (worker.inventory.length) game._workerDelivery(worker);
      else worker.task = null;
    }
  }

  /** 逐件将货物交给货架或加工入口；目的地满时保留余货，全部送完才结束任务并休息。 */
  private deliver(worker: Worker, task: WorkerTask): void {
    const game = this.game;
    const destination = game.station(task.dest);

    if (!destination?.active || !worker.inventory.length) {
      worker.task = null;
      worker.delivery = null;

      return;
    }

    const product = worker.inventory[0];
    let delivered = false;

    if (destination.kind === 'shelf' && destination.stock < destination.capacity) {
      destination.stock++;
      game.state.stats.stocked++;
      delivered = true;
    } else if (destination.recipe && destination.inputs[product] < destination.inputCapacity) {
      destination.inputs[product]++;
      delivered = true;
    }

    if (delivered) {
      worker.services = worker.services || {};
      const service = `${destination.id}|${product}`;

      worker.services[service] = (worker.services[service] || 0) + 1;
      worker.inventory.shift();
    }

    // 员工行走期间玩家可能填满目的地；保留余货等待空位，禁止直接塞入加工产出。
    if (!worker.inventory.length) {
      worker.delivery = null;
      worker.task = null;
      worker.target = null;
      worker.path = [];
      worker.pauseRemaining = game.config.workerJobPause;

      if (delivered) game.workerFatigueSystem?.recordCycle(worker);
    }

    // 完成最后一件时先计入整趟工作再通知表现，事件内存档不会遗失第五轮停工。
    if (delivered)
      game._emit('stock', `${worker.name}送达`, {
        from: worker,
        to: destination,
        product,
      });
  }
}
