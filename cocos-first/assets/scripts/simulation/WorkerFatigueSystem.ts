import type { Point, SimulationContext, Worker } from './SimulationTypes.ts';

/** 全员共用同一轮次和工资配置，省略字段使用默认值，关卡显式false时完全禁用。 */
export interface WorkerFatigueDefinition {
  cyclesPerPayment?: number;
  wage?: number;
  payRadius?: number;
  speechRadius?: number;
  payInterval?: number;
  payDwell?: number;
  arrivalSeconds?: number;
  speechCooldown?: number;
  speechDuration?: number;
}

export const WORKER_FATIGUE_DEFAULTS: Required<WorkerFatigueDefinition> = Object.freeze({
  cyclesPerPayment: 10,
  wage: 20,
  payRadius: 3,
  speechRadius: 6,
  payInterval: 0.1,
  payDwell: 0.45,
  arrivalSeconds: 0.35,
  speechCooldown: 4,
  speechDuration: 1.8,
});

/** 工资飞行采用付款当时的角色快照，库存与钱包不能由表现回调再次修改。 */
export interface WorkerWageActorSnapshot extends Point {
  id: string;
  yaw: number;
  inventory?: string[];
  walletMoney?: number;
}

/** 已扣的一枚工资随存档保留，抵达时间和源背包币槽供视觉恢复途中飞行。 */
export interface WorkerWagePayment {
  id: string;
  paymentId: string;
  workerId: string;
  amount: 1;
  sourceIndex: number;
  startedAt: number;
  arrivesAt: number;
  arrivalSeconds: number;
  from: WorkerWageActorSnapshot;
  to: WorkerWageActorSnapshot;
}

/** 每人独立保存工作、部分工资和接近冷却，不按岗位复制多套疲劳规则。 */
export interface WorkerFatigueState {
  version: 1;
  cycles: number;
  totalCycles: number;
  resting: boolean;
  restSequence: number;
  wage: number;
  paid: number;
  arrived: number;
  payments: WorkerWagePayment[];
  dwell: number;
  payNextAt: number;
  speechInside: boolean;
  speechNextAt: number;
  speechUntil: number;
  completedCycleIds: string[];
  activeCycleId: string | null;
  nextCycleId: number;
  pendingCycleCompletion: boolean;
  pendingProduct: string | null;
}

/** 将可选字段补齐，读取作者当前值而不缓存旧章节的配置对象。 */
function resolvedDefinition(input: WorkerFatigueDefinition): Required<WorkerFatigueDefinition> {
  const result = { ...WORKER_FATIGUE_DEFAULTS };

  for (const key of Object.keys(result) as Array<keyof WorkerFatigueDefinition>)
    if (input[key] !== undefined) result[key] = input[key];

  return result;
}

/** 拒绝无法完成的轮次、工资或计时配置，旧关false和缺省字段不触发新规则。 */
export function validateWorkerFatigueDefinition(input?: WorkerFatigueDefinition | false): void {
  if (!input) return;

  const definition = resolvedDefinition(input);

  for (const key of ['cyclesPerPayment', 'wage'] as const)
    if (!Number.isSafeInteger(definition[key]) || definition[key] <= 0)
      throw new Error(`workerFatigue.${key} 必须为有限正整数`);

  for (const key of ['payRadius', 'speechRadius', 'payInterval', 'arrivalSeconds'] as const)
    if (!Number.isFinite(definition[key]) || definition[key] <= 0)
      throw new Error(`workerFatigue.${key} 必须为有限正数`);

  for (const key of ['payDwell', 'speechCooldown', 'speechDuration'] as const)
    if (!Number.isFinite(definition[key]) || definition[key] < 0)
      throw new Error(`workerFatigue.${key} 必须为有限非负数`);
}

/** 以完整工作交易计数，原地停工后逐枚付工资，最后一枚真实到账才允许下一轮工作。 */
export class WorkerFatigueSystem {
  readonly game: SimulationContext;

  /** 连接共享员工与钱包状态，旧关没有配置时不创建疲劳存档。 */
  constructor(game: SimulationContext) {
    this.game = game;
    validateWorkerFatigueDefinition(this.rawDefinition);
  }

  /** 只认关卡显式或章节继承的共享配置，不按role或job建立白名单。 */
  private get rawDefinition(): WorkerFatigueDefinition | false | undefined {
    return (this.game.levelDefinition as { workerFatigue?: WorkerFatigueDefinition | false })
      .workerFatigue;
  }

  /** 每次读取当前关卡配置，使false隔离与独立章节不会复用另一关的参数。 */
  get definition(): Required<WorkerFatigueDefinition> | undefined {
    const input = this.rawDefinition;

    return input ? resolvedDefinition(input) : undefined;
  }

  /** 新员工和已有存档员工走同一初始化入口，旧关禁用时不写任何worker字段。 */
  state(worker: Worker): WorkerFatigueState | undefined {
    const definition = this.definition;

    if (!definition) return undefined;

    if (worker.fatigue?.version === 1) return worker.fatigue;

    worker.fatigue = {
      version: 1,
      cycles: 0,
      totalCycles: 0,
      resting: false,
      restSequence: 0,
      wage: definition.wage,
      paid: 0,
      arrived: 0,
      payments: [],
      dwell: 0,
      payNextAt: 0,
      speechInside: false,
      speechNextAt: 0,
      speechUntil: 0,
      completedCycleIds: [],
      activeCycleId: null,
      nextCycleId: 0,
      pendingCycleCompletion: false,
      pendingProduct: null,
      ...worker.fatigue,
    } satisfies WorkerFatigueState;

    return worker.fatigue;
  }

  /** 所有工作入口都可调用同一停工判定，未启用时始终允许旧系统运行。 */
  isResting(worker: Worker): boolean {
    return this.state(worker)?.resting ?? false;
  }

  /** 首次实际携货时分配本趟稳定标识，换源、分批卸货和读档不会拆成多次工作。 */
  beginCycle(worker: Worker, cycleId?: string): string | null {
    const state = this.state(worker);

    if (!state || state.resting) return null;

    if (!state.activeCycleId) {
      state.activeCycleId = cycleId || `${worker.id}:cycle-${++state.nextCycleId}`;
    }

    return state.activeCycleId;
  }

  /** 在最后一件投递前保存待完成标志，input事件回调当场存档也不会漏记整批工作。 */
  expectCycleCompletion(worker: Worker, product?: string): void {
    const state = this.state(worker);

    if (!state || state.resting) return;

    this.beginCycle(worker);
    state.pendingCycleCompletion = true;
    state.pendingProduct = product || null;
  }

  /** 持久化去重后只计一次完整循环，达到配置轮数后在完成位置清移动而不删除随身物料。 */
  recordCycle(worker: Worker, cycleId?: string): boolean {
    const state = this.state(worker);
    const definition = this.definition;

    if (!state || !definition || state.resting) return false;

    const id = cycleId || state.activeCycleId || `${worker.id}:cycle-${++state.nextCycleId}`;

    if (state.completedCycleIds.includes(id)) return false;

    state.completedCycleIds.push(id);
    state.activeCycleId = null;
    state.pendingCycleCompletion = false;
    state.pendingProduct = null;
    state.totalCycles++;
    state.cycles++;

    if (state.cycles >= definition.cyclesPerPayment) {
      state.resting = true;
      state.restSequence++;
      state.wage = definition.wage;
      state.paid = 0;
      state.arrived = 0;
      state.payments = [];
      state.dwell = 0;
      state.payNextAt = 0;
      state.speechInside = false;
      state.speechUntil = 0;
      this.stop(worker);
    }

    this.game._emit('worker-cycle-complete', '员工完成一轮工作', {
      workerId: worker.id,
      cycleId: id,
      cycles: state.cycles,
      totalCycles: state.totalCycles,
      resting: state.resting,
    });

    if (state.resting)
      this.game._emit('worker-fatigue-rest', '员工休息 · 等待工资', {
        workerId: worker.id,
        wage: state.wage,
        restSequence: state.restSequence,
      });

    return true;
  }

  /** 停工只清导航和动作，保留inventory及delivery以兼容未来角色安全接入。 */
  private stop(worker: Worker): void {
    worker.path = [];
    worker.target = null;
    worker.task = null;
    worker.moving = false;
    worker.working = false;
    worker.mowing = null;
    worker.pauseRemaining = 0;
  }

  /** 用实际三维站位测近身范围，台下靠近高台也按真实高度而非单纯平面距离支付。 */
  private distance(worker: Worker): number {
    const player = this.game.state.player;

    return Math.hypot(worker.x - player.x, worker.z - player.z, (worker.y || 0) - (player.y || 0));
  }

  /** 按保存的到达时刻交付已扣工资，完整提交复工状态后再发事件，途中读档不会重扣。 */
  private settle(worker: Worker, state: WorkerFatigueState): void {
    const now = this.game.state.time;

    const arrived = state.payments.filter(
      /** 只有已到期的工资币能推动复工，不能仅凭已扣二十币提前工作。 */
      (payment) => payment.arrivesAt <= now + 1e-8,
    );

    if (arrived.length) {
      state.payments = state.payments.filter(
        /** 未到达的币继续保留原ID和终点，供重载后的动画与账本读取。 */
        (payment) => payment.arrivesAt > now + 1e-8,
      );

      state.arrived += arrived.length;
    }

    const resumed = state.resting && state.paid >= state.wage && state.arrived >= state.wage;

    if (resumed) {
      state.resting = false;
      state.cycles = 0;
      state.dwell = 0;
      state.payNextAt = 0;
      state.speechInside = false;
      state.speechUntil = 0;
      this.stop(worker);
    }

    for (const payment of arrived)
      this.game._emit('worker-wage-arrived', '员工收到一枚金币', {
        workerId: worker.id,
        paymentId: payment.id,
        amount: 1,
        paid: state.paid,
        arrived: state.arrived,
      });

    if (resumed)
      this.game._emit('worker-fatigue-resumed', '工资已收齐 · 员工继续工作', {
        workerId: worker.id,
        wage: state.wage,
        restSequence: state.restSequence,
      });
  }

  /** 玩家背包当前最后一枚逻辑金币生成一笔持久工资交易，实际视觉槽由渲染器映射。 */
  private pay(
    worker: Worker,
    state: WorkerFatigueState,
    definition: Required<WorkerFatigueDefinition>,
  ): void {
    const game = this.game;
    const player = game.state.player;
    const before = game.state.money;

    if (before < 1 || state.paid >= state.wage) return;

    game.state.money--;
    game.state.stats.workerWages = (game.state.stats.workerWages || 0) + 1;
    state.paid++;
    state.payNextAt = game.state.time + definition.payInterval;
    const paymentId = `${worker.id}:wage-${state.restSequence}-${state.paid}`;

    const payment: WorkerWagePayment = {
      id: paymentId,
      paymentId,
      workerId: worker.id,
      amount: 1,
      sourceIndex: Math.max(0, Math.floor(before) - 1),
      startedAt: game.state.time,
      arrivesAt: game.state.time + definition.arrivalSeconds,
      arrivalSeconds: definition.arrivalSeconds,
      from: {
        id: 'player',
        x: player.x,
        y: player.y || 0,
        z: player.z,
        yaw: player.yaw || 0,
        inventory: [...player.inventory],
        walletMoney: before,
      },
      to: { id: worker.id, x: worker.x, y: worker.y || 0, z: worker.z, yaw: worker.yaw || 0 },
    };

    state.payments.push(payment);
    game._emit('worker-wage-payment', '投一枚金币给员工', { ...payment });
  }

  /** 先结算已有工资，再处理最近员工的接近与逐枚支付；锁控不扣新钱，暂停完全不推进。 */
  update(dt: number, controlsLocked = false): void {
    const definition = this.definition;
    const game = this.game;

    if (!definition || game.state.paused) return;

    const resting: Array<{ worker: Worker; state: WorkerFatigueState }> = [];

    for (const worker of game.state.workers) {
      const state = this.state(worker)!;

      if (
        state.pendingCycleCompletion &&
        (state.pendingProduct
          ? !worker.inventory.includes(state.pendingProduct)
          : !worker.inventory.length)
      )
        this.recordCycle(worker, state.activeCycleId || undefined);

      this.settle(worker, state);

      if (state.resting) {
        this.stop(worker);
        resting.push({ worker, state });
      }
    }

    if (controlsLocked) {
      for (const { state } of resting) {
        state.dwell = 0;
        state.payNextAt = 0;
      }

      return;
    }

    const now = game.state.time;

    const candidates = resting
      .filter(
        /** 付清但仍在途的员工不抢下一位的近身支付目标。 */
        ({ worker, state }) =>
          state.paid < state.wage && this.distance(worker) <= definition.payRadius,
      )
      .sort(
        /** 同距用稳定员工ID消除招聘顺序对支付目标的影响。 */
        (a, b) =>
          this.distance(a.worker) - this.distance(b.worker) ||
          a.worker.id.localeCompare(b.worker.id),
      );

    const recipient = candidates[0]?.worker;

    for (const { worker, state } of resting) {
      const nearSpeech = this.distance(worker) <= definition.speechRadius;

      if (nearSpeech && !state.speechInside && now + 1e-8 >= state.speechNextAt) {
        state.speechNextAt = now + definition.speechCooldown;
        state.speechUntil = now + definition.speechDuration;

        game._emit('worker-wage-request', '给我金币。。。', {
          workerId: worker.id,
          remaining: Math.max(0, state.wage - state.paid),
          speechUntil: state.speechUntil,
        });
      }

      state.speechInside = nearSpeech;

      if (worker !== recipient) {
        state.dwell = 0;
        state.payNextAt = 0;
        continue;
      }

      state.dwell += Math.max(0, dt);

      if (state.dwell + 1e-8 >= definition.payDwell && now + 1e-8 >= state.payNextAt)
        this.pay(worker, state, definition);
    }
  }
}
