import { YiquanFlowDriver } from './yiquan-flow-driver.ts';

interface VideoMission {
  kind: string;
  point: { x: number; z: number };
  station?: string;
  key?: string;
  started?: number;
  served?: number;
  harvested?: number;
  minimum?: number;
  worker?: string;
  coinId?: string;
}

/** 只发普通寻路和驻留命令，测量新视频关从有限启动库存到员工分工的真实事件节奏。 */
export class EgyptVideoFlowDriver extends YiquanFlowDriver {
  events: any[] = [];
  milestones: Record<string, number> = {};
  ownClothRestocked = false;
  initialStockTaken = false;
  override mission: VideoMission | null = null;

  /** 所有节拍来自实际经营事件，不把墙钟或期望秒数当作完成条件。 */
  override observe(event: any) {
    const recorded = {
      time: event.time,
      type: event.type,
      stationId: event.stationId || event.to?.id,
      stageId: event.stageId,
      jobId: event.jobId,
      amount: event.amount,
      product: event.product,
      operatorId: event.operatorId,
      workerId: event.workerId,
      from: event.from?.id,
      to: event.to?.id,
    };

    this.events.push(recorded);

    if (event.type === 'pickup' && event.product === 'cloth')
      this.milestones.firstPickup ??= event.time;

    if (event.type === 'ritual-start') {
      this.milestones.firstServiceStart ??= event.time;

      if (event.operatorId !== 'player') this.milestones.altarWorkerService ??= event.time;
    }

    if (event.type === 'worker-fatigue-rest') this.milestones.firstWorkerRest ??= event.time;

    if (event.type === 'worker-wage-payment') this.milestones.firstWagePayment ??= event.time;

    if (event.type === 'worker-fatigue-resumed') this.milestones.firstWorkerResumed ??= event.time;

    if (event.type === 'worker-mow') this.milestones.cottonWorkerHarvest ??= event.time;

    if (event.type === 'stock' && event.from?.id === 'worker-worker-3')
      this.milestones.transporterFirstDelivery ??= event.time;

    if (event.type === 'ritual-coffin') this.milestones.firstCoffin ??= event.time;

    if (event.type === 'ritual-dispatched') this.milestones.firstDispatch ??= event.time;

    if (event.type === 'coin-collected') this.milestones.firstCash ??= event.time;

    if (event.type === 'mow-transfer' || (event.type === 'pickup' && event.product === 'cotton'))
      this.milestones.firstHarvest ??= event.time;

    if (event.type === 'input' && event.product === 'cotton') {
      if (event.from?.id === 'player') this.milestones.firstCottonDelivered ??= event.time;
      else if (event.from?.id === 'worker-cotton-mower')
        this.milestones.cottonWorkerDelivery ??= event.time;
    }

    if (event.type === 'produced' && event.product === 'cloth')
      this.milestones.firstOwnCloth ??= event.time;

    if (
      event.type === 'stock' &&
      event.product === 'cloth' &&
      event.from?.id === 'player' &&
      this.milestones.firstOwnCloth !== undefined
    ) {
      this.ownClothRestocked = true;
      this.milestones.ownClothSupplied ??= event.time;
    }

    if (event.type === 'hire') {
      if (event.jobId === 'worker-4') this.milestones.altarWorker ??= event.time;

      if (event.jobId === 'cotton-mower') this.milestones.cottonWorker ??= event.time;

      if (event.jobId === 'worker-3') this.milestones.transporter ??= event.time;
    }
  }

  /** 记录真实开放状态，包含地贴结算到达后才完成的支付，不能提前记作已建成。 */
  private checkpoints(game: any) {
    if (game.state.unlockedStages.includes('build-142'))
      this.milestones.cottonField ??= game.state.time;

    if (game.state.unlockedStages.includes('video-expansion'))
      this.milestones.expansion ??= game.state.time;

    if (game.state.earned >= 20) this.milestones.firstIncomeCollected ??= game.state.time;
  }

  /** 按已保存的实际费用决定下一项投资，先跑通自产布再招聘服务员工。 */
  private investment(game: any): VideoMission | null {
    const keys = [
      'build-142',
      'job:worker-4',
      'job:cotton-mower',
      'job:worker-3',
      'video-expansion',
    ];

    const next = keys.find(
      /** 已完成投资只读存档实际记录，不直接跳阶段。 */ (key) =>
        key.startsWith('job:')
          ? !game.state.hired.includes(key.slice(4))
          : !game.state.unlockedStages.includes(key),
    );

    if (!next || (next.startsWith('job:') && !this.ownClothRestocked)) return null;

    const pads = next.startsWith('job:') ? game.jobs : game.unlocks;

    const pad = pads.find(
      /** 只有真实显露且钱包能补齐余款时才去支付，避免无钱长站。 */
      (item: any) =>
        item.id === (next.startsWith('job:') ? next.slice(4) : next) &&
        item.available &&
        item.remaining <= game.state.money,
    );

    return pad ? { kind: next.startsWith('job:') ? 'hire' : 'pad', key: next, point: pad } : null;
  }

  /** 员工休息时先支付实际欠薪，只有钱包足够付清才驻留，避免无人产币时空等。 */
  private wageMission(game: any): VideoMission | null {
    const worker = game.state.workers
      .filter(
        /** 所有当前与未来岗位都读取共享疲劳状态，不列举固定招聘ID。 */
        (entry: any) =>
          entry.fatigue?.resting &&
          entry.fatigue.paid < entry.fatigue.wage &&
          game.state.money >= entry.fatigue.wage - entry.fatigue.paid,
      )
      .sort(
        /** 走到最近可付清的员工处，保持驱动只有普通移动和真实驻留。 */
        (a: any, b: any) =>
          Math.hypot(a.x - game.state.player.x, a.z - game.state.player.z) -
          Math.hypot(b.x - game.state.player.x, b.z - game.state.player.z),
      )[0];

    return worker ? { kind: 'wage', worker: worker.id, point: { x: worker.x, z: worker.z } } : null;
  }

  /** 读取最近可割的真实棉片工作点，成熟片耗尽后保持等待再生，不凭空补原料。 */
  private mow(game: any): VideoMission {
    const field = game.station('u142');
    const point = this.contactPoint(game, field, 'output');

    return {
      kind: 'mow',
      station: field.id,
      point,
      harvested: game.state.stats.harvested,
      minimum: 6,
    };
  }

  /** 先完成有限启动物料、首笔收入与开田，再循环真实生产供料和支付招聘。 */
  override plan(game: any): VideoMission {
    const state = game.state;
    const altar = game.station(game.levelDefinition.ritual.altarStationId);
    const supply = game.station(game.levelDefinition.ritual.supplyStationId);
    const loom = game.station('u140');
    const field = game.station('u142');
    const bag = state.player.inventory;
    const investment = this.investment(game);

    const wage = this.wageMission(game);

    if (wage) return wage;

    if (investment) return investment;

    if (bag.includes('cotton'))
      return {
        kind: 'feed-cotton',
        station: loom.id,
        point: this.contactPoint(game, loom, 'input'),
      };

    if (bag.includes('cloth'))
      return {
        kind: 'deliver',
        station: supply.id,
        point: this.contactPoint(game, supply, 'input'),
      };

    if (
      state.cashPickups.some(
        /** 小偷沿途金币需要走到实际位置，不能在祭台Mat隔空收。 */
        (coin: any) => coin.source !== 'thief-drop',
      )
    )
      return {
        kind: 'cash',
        station: altar.id,
        point: this.contactPoint(game, altar, 'cash'),
      };

    const loot = state.cashPickups.find(
      /** 零售收益领完后按真实地面掉币位置逐个走近拾回。 */
      (coin: any) => coin.source === 'thief-drop',
    );

    if (loot) return { kind: 'loot', coinId: loot.id, point: { x: loot.x, z: loot.z } };

    if (field.active && !state.stats.harvested) return this.mow(game);

    const staffed = state.workers.some(
      /** 雇佣后岗位自己就位，验收角色不再替已存在的服务员工工作。 */
      (worker: any) =>
        worker.role === 'cashier' &&
        worker.cashierStationId === altar.id &&
        !worker.fatigue?.resting,
    );

    if (supply.stock > 0 && state.ritual?.phase === 'idle' && !staffed)
      return {
        kind: 'service',
        station: altar.id,
        point: this.contactPoint(game, altar, 'service'),
      };

    if (!this.initialStockTaken || (supply.stock < 3 && loom.stock > 0))
      return {
        kind: 'fetch',
        station: loom.id,
        point: this.contactPoint(game, loom, 'output'),
        minimum: this.initialStockTaken ? Math.min(3, loom.stock) : 2,
      };

    const mowerWorking = state.workers.some(
      /** 已招聘但罢工的棉田工不算正在供料，玩家应能回到手动循环。 */
      (worker: any) => worker.role === 'mower' && !worker.fatigue?.resting,
    );

    if (field.active && !mowerWorking && loom.inputs.cotton < 8) return this.mow(game);

    if (state.ritual?.phase !== 'idle')
      return {
        kind: 'wait-service',
        station: altar.id,
        point: this.contactPoint(game, altar, 'cash'),
      };

    if (loom.processing || loom.inputs.cotton > 0 || mowerWorking)
      return {
        kind: 'fetch',
        station: loom.id,
        point: this.contactPoint(game, loom, 'output'),
        minimum: 2,
      };

    return { kind: 'idle', point: state.player };
  }

  /** 驻留结束以实际库存、出棺、钱款与解锁记录为准；不调用任何状态注入接口。 */
  override missionComplete(game: any, mission: VideoMission) {
    const state = game.state;
    const age = state.time - mission.started!;

    if (mission.kind === 'mow')
      return state.stats.harvested - mission.harvested! >= mission.minimum!;

    if (mission.kind === 'service') return state.ritual?.phase !== 'idle';

    if (mission.kind === 'wait-service') return state.cashPickups.length > 0;

    if (mission.kind === 'fetch') {
      const ready =
        state.player.inventory.filter(
          /** 多物料背包不能用棉花件数代替本趟应取的布卷。 */
          (product: string) => product === 'cloth',
        ).length >= mission.minimum!;

      if (ready) this.initialStockTaken = true;

      return ready;
    }

    if (mission.kind === 'deliver') return !state.player.inventory.includes('cloth');

    if (mission.kind === 'feed-cotton') return !state.player.inventory.includes('cotton');

    if (mission.kind === 'cash')
      return !state.cashPickups.some(
        /** 沿途掉币不延长祭台收款任务，下一步会走向那枚真实地币。 */
        (coin: any) => coin.source !== 'thief-drop',
      );

    if (mission.kind === 'loot')
      return !state.cashPickups.some(
        /** 目标金币真正被收走才结束，不能只凭走到附近。 */
        (coin: any) => coin.id === mission.coinId,
      );

    if (mission.kind === 'wage')
      return !state.workers.find(
        /** 最后一枚工资到身体后休息标志才取消，扣钱完成不等于已复工。 */
        (worker: any) => worker.id === mission.worker && worker.fatigue?.resting,
      );

    if (mission.kind === 'hire') return state.hired.includes(mission.key!.slice(4));

    if (mission.kind === 'pad') return state.unlockedStages.includes(mission.key);

    return age > 0.2;
  }

  /** 逐帧只设置一次目标，沿游戏自身路径与触发区执行，超时保留完整卡点。 */
  override update(game: any, _dt: number) {
    if (this.done) return;

    this.attach(game);
    this.checkpoints(game);

    if (
      this.milestones.expansion !== undefined &&
      this.milestones.altarWorkerService !== undefined &&
      this.milestones.cottonWorkerHarvest !== undefined &&
      (!game.station('u142').mowToInventory ||
        this.milestones.cottonWorkerDelivery !== undefined) &&
      this.milestones.transporterFirstDelivery !== undefined &&
      (game.state.ritual?.dispatched || 0) >= 3
    ) {
      this.done = true;
      game.cancelMove();
      this.log(game, 'complete', { milestones: this.milestones });

      return;
    }

    if (
      this.mission &&
      this.mission.kind !== 'wage' &&
      ['fetch', 'wait-service', 'idle'].includes(this.mission.kind) &&
      this.wageMission(game)
    ) {
      game.cancelMove();
      this.mission = null;
    }

    if (
      this.mission?.kind === 'wait-service' &&
      game.state.workers.some(
        /** 等收入时祭台工可能刚结束第五轮，必须重规划而不是永远站在收钱区。 */
        (worker: any) => worker.role === 'cashier' && worker.fatigue?.resting,
      ) &&
      game.state.ritual?.phase === 'idle'
    )
      this.mission = null;

    if (this.mission) {
      if (!this.missionComplete(game, this.mission)) {
        if (game.state.time - this.mission.started! > 60)
          throw new Error(
            JSON.stringify({
              message: '视频关自然流程停滞超过60秒',
              mission: this.mission,
              player: game.state.player,
              money: game.state.money,
              hired: game.state.hired,
              ritual: game.state.ritual,
              station: this.mission.station && game.station(this.mission.station),
            }),
          );

        return;
      }

      this.log(game, 'finished', { mission: this.mission, inventory: game.state.player.inventory });
    }

    const next = this.plan(game);

    this.mission = { ...next, started: game.state.time, served: game.state.served };
    const found = game.moveTo(next.point.x, next.point.z);

    if (
      !found &&
      Math.hypot(game.state.player.x - next.point.x, game.state.player.z - next.point.z) > 0.3
    )
      throw new Error(
        JSON.stringify({
          message: '视频关自然目标没有连续可行路径',
          mission: this.mission,
          player: game.state.player,
        }),
      );

    this.log(game, 'move', this.mission);
  }

  /** 实际时点减去目标时点，负值是提前、正值是延后；未达到保留空值。 */
  pacing() {
    return [
      ['cottonField', 20],
      ['altarWorker', 40],
      ['cottonWorker', 50],
      ['transporter', 58],
      ['expansion', 65],
    ].map(
      /** 每项独立展示实际偏差，不因为完成闭环就宣称节奏完全还原。 */
      ([milestone, target]) => {
        const actual = this.milestones[milestone];

        return {
          milestone,
          target,
          actual: actual ?? null,
          delta: actual === undefined ? null : actual - Number(target),
        };
      },
    );
  }
}
