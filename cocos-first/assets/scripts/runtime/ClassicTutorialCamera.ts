import type { Game } from '../Game';
import type { SimulationState } from '../simulation/SimulationTypes';
import type { UnlockCameraTarget } from './UnlockCameraDirector';
import type {
  AuthoredProgressionPlan,
  AuthoredTutorialCheckpoint,
  AuthoredTutorialTask,
  CameraCue,
} from './ProgressionPlan';

export interface ClassicTutorialCameraPlan {
  targets: UnlockCameraTarget[];
  delay: number;
  duration: number;
  lensScale: number;
  blend: number;
  protected: boolean;
  ease?: 'native-in' | 'smooth';
}

export interface ClassicTutorialTask {
  id: string;
  name: string;
  label: string;
  target: UnlockCameraTarget;
  action:
    'unlock' | 'hire' | 'pickup' | 'stock' | 'queue' | 'checkout' | 'input' | 'cash' | 'capacity';
  actionType: number;
  product?: string;
}

export interface ClassicTutorialOptions {
  progressionPlan?: AuthoredProgressionPlan | null;
  signature?: string;
}

interface TutorialCheckpoint {
  version: 1;
  index: number;
  firstShelfShown?: boolean;
}

/** 顺序来自 level1 TaskManager 的原始子节点；箭头目标本身不意味着自动拉镜头。 */
export const CLASSIC_TUTORIAL_TASKS: readonly ClassicTutorialTask[] = [
  {
    id: 'waitForTomatoes',
    name: '建造番茄田',
    label: '',
    target: { kind: 'pad', id: 'tomato1' },
    action: 'unlock',
    actionType: 8,
  },
  {
    id: 'pickUpTomatoes',
    name: '采摘番茄',
    label: '采摘番茄',
    target: {
      kind: 'facility',
      id: 'tomato1',
      sourcePoint: { x: 16, y: 2, z: 25 },
      includeCompleted: true,
    },
    action: 'pickup',
    actionType: 1,
    product: 'tomato',
  },
  {
    id: 'ServeTomatoes',
    name: '补货番茄架',
    label: '补货番茄架',
    target: {
      kind: 'facility',
      id: 'tomatoShelf',
      sourcePoint: { x: 16.5, y: 0, z: -16.999998 },
      includeCompleted: true,
    },
    action: 'stock',
    actionType: 4,
    product: 'tomato',
  },
  {
    id: 'waitForQueue',
    name: '等待顾客排队',
    label: '',
    target: { kind: 'facility', id: 'cashierA', includeCompleted: true },
    action: 'queue',
    actionType: 7,
  },
  {
    id: 'checkoutCustomer',
    name: '为顾客收银',
    label: '为顾客收银',
    target: { kind: 'facility', id: 'cashierA', includeCompleted: true },
    action: 'checkout',
    actionType: 6,
  },
  {
    id: 'waitForChicken',
    name: '建造鸡舍',
    label: '',
    target: { kind: 'pad', id: 'chicken1' },
    action: 'unlock',
    actionType: 8,
  },
  {
    id: 'feedChicken',
    name: '用番茄喂鸡',
    label: '用番茄喂鸡',
    target: {
      kind: 'facility',
      id: 'chicken1',
      sourcePoint: { x: -8.64517, y: 0.1, z: 25.435655 },
      includeCompleted: true,
    },
    action: 'input',
    actionType: 2,
    product: 'tomato',
  },
  {
    id: 'pickUpEgg',
    name: '收取鸡蛋',
    label: '收取鸡蛋',
    target: {
      kind: 'facility',
      id: 'chicken1',
      sourcePoint: { x: -14.554011, y: 0.1, z: 24.393731 },
      includeCompleted: true,
    },
    action: 'pickup',
    actionType: 1,
    product: 'egg',
  },
  {
    id: 'serveEgg',
    name: '补货鸡蛋架',
    label: '补货鸡蛋架',
    target: {
      kind: 'facility',
      id: 'eggShelf',
      sourcePoint: { x: -5, y: 0, z: -18 },
      includeCompleted: true,
    },
    action: 'stock',
    actionType: 4,
    product: 'egg',
  },
  {
    id: 'PlayerCash',
    name: '攒够15金币',
    label: '',
    target: { kind: 'player', id: 'player', includeCompleted: true },
    action: 'cash',
    actionType: 12,
  },
  {
    id: 'upgradePlayerStack',
    name: '升级搬运容量',
    label: '升级搬运容量',
    target: { kind: 'player', id: 'player', includeCompleted: true },
    action: 'capacity',
    actionType: 9,
  },
  {
    id: 'waitForBlender',
    name: '建造搅拌机',
    label: '',
    target: { kind: 'pad', id: 'blender' },
    action: 'unlock',
    actionType: 8,
  },
  {
    id: 'blendTomatoes',
    name: '投入番茄制作番茄酱',
    label: '投入番茄制作番茄酱',
    target: {
      kind: 'facility',
      id: 'blender',
      sourcePoint: { x: 32, y: 2, z: -40 },
      includeCompleted: true,
    },
    action: 'input',
    actionType: 2,
    product: 'tomato',
  },
  {
    id: 'pickUpSauces',
    name: '收取番茄酱',
    label: '收取番茄酱',
    target: {
      kind: 'facility',
      id: 'blender',
      sourcePoint: { x: 32, y: 2, z: -40 },
      includeCompleted: true,
    },
    action: 'pickup',
    actionType: 1,
    product: 'sauce',
  },
  {
    id: 'serveSauces',
    name: '补货番茄酱架',
    label: '补货番茄酱架',
    target: {
      kind: 'facility',
      id: 'sauceShelf',
      sourcePoint: { x: 10.499998, y: 0, z: -43.009998 },
      includeCompleted: true,
    },
    action: 'stock',
    actionType: 4,
    product: 'sauce',
  },
];

/** 保留原任务按钮的立即展示参数；原教程切步只更新目标和箭头，不强行开镜。 */
function taskPlan(target: UnlockCameraTarget): ClassicTutorialCameraPlan {
  return {
    targets: [{ ...target }],
    delay: 0,
    duration: 2,
    lensScale: 25 / 35,
    blend: 0.75,
    protected: true,
  };
}

/** 管理小店独立教程检查点，避免把员工劳动、旧档进度或大店事件误当新手引导。 */
export class ClassicTutorialCamera {
  private state: SimulationState | null = null;
  private checkpoint: TutorialCheckpoint | null = null;
  private index = 0;
  private activationDelay = 1;
  private firstHighlightDelay: number | null = null;
  private shelfHighlightDelay: number | null = null;
  private smartReminder: { target: UnlockCameraTarget; remaining: number } | null = null;
  private authoredCheckpoint: AuthoredTutorialCheckpoint | null = null;
  private enteredTaskId: string | null = null;
  private taskAuto: CameraCue | null = null;
  private authoredReminder: { taskId: string; remaining: number; cue: CameraCue } | null = null;
  private shelfCue: CameraCue | null = null;

  /** 构造只绑定状态；展示由明确的任务按钮或已证实的外部提醒入口发起。 */
  constructor(
    private readonly game: Game,
    private readonly options: ClassicTutorialOptions = {},
  ) {
    this.syncState();
  }

  /** 方案只从经典店构造器显式注入，空值始终选择原版任务与检查点。 */
  private get plan(): AuthoredProgressionPlan | null {
    if (this.game.levelDefinition.datasetRoot && this.game.levelDefinition.datasetRoot !== 'mm')
      return null;

    return this.options.progressionPlan || null;
  }

  /** 将作者任务转换为现有 HUD 任务形状，不复制或修改原任务数组。 */
  private taskAt(index: number): ClassicTutorialTask | null {
    if (!this.plan) return CLASSIC_TUTORIAL_TASKS[index] || null;

    const task = this.plan.tasks[index];

    if (!task) return null;

    const actionTypes = {
      unlock: 8,
      hire: 8,
      pickup: 1,
      stock: 4,
      queue: 7,
      checkout: 6,
      input: 2,
      cash: 12,
      capacity: 9,
    };

    return { ...task, target: { ...task.target }, actionType: actionTypes[task.action] };
  }

  /** 检查已经完成的建设或招聘，事件键保留岗位命名空间。 */
  private padCompleted(key: string): boolean {
    return key.startsWith('job:')
      ? this.state.hired.includes(key.slice(4))
      : this.state.unlockedStages.includes(key);
  }

  /** 自定义展示复制全部目标与时序，并保留原受保护展示锁控。 */
  private cuePlan(cue: CameraCue): ClassicTutorialCameraPlan {
    return {
      ...cue,
      targets: cue.targets.map(
        /** 播放器可以扩展展示目标标志，不能反向污染作者方案。 */
        (target) => ({ ...target }),
      ),
      protected: true,
    };
  }

  /** 每个方案签名单独保存稳定任务 ID，不从旧版数字检查点推断自定义劳动进度。 */
  private syncAuthoredState(): void {
    const signature = this.options.signature;

    if (!signature) throw new Error('自定义教程缺少内容签名，无法安全恢复任务进度。');

    const savedPlans = (this.state.authoredProgressionTutorials ??= {});
    const saved = savedPlans[signature] as AuthoredTutorialCheckpoint | undefined;

    const taskIds = new Set(
      this.plan.tasks.map(/** 当前方案任务身份独立于其排列位置。 */ (task) => task.id),
    );

    const valid =
      saved?.version === 1 &&
      Array.isArray(saved.completedTaskIds) &&
      saved.completedTaskIds.every(
        /** 不接受属于其他方案或已删除任务的完成记录。 */
        (id) => typeof id === 'string' && taskIds.has(id),
      );

    this.authoredCheckpoint = valid
      ? saved
      : { version: 1, completedTaskIds: [], currentTaskId: null, firstShelfShown: false };

    savedPlans[signature] = this.authoredCheckpoint;
    const completed = new Set(this.authoredCheckpoint.completedTaskIds);

    const next = this.plan.tasks.findIndex(
      /** 顺序由当前方案决定，完成状态以稳定 ID 匹配而不是沿用旧序号。 */
      (task) => !completed.has(task.id),
    );

    this.index = next < 0 ? this.plan.tasks.length : next;
    this.authoredCheckpoint.currentTaskId = this.plan.tasks[this.index]?.id || null;
    this.activationDelay = this.plan.tasks[this.index]?.activationDelay || 0;
  }

  /** 大店即使误创建本控制器也不写教程字段，保证场景存档彻底隔离。 */
  private get enabled(): boolean {
    return !this.game.levelDefinition.datasetRoot?.includes('big-store');
  }

  /** 只在恢复无教程字段的旧档时推断已完成行为，正常新档仍按原任务事件推进。 */
  private inferLegacyIndex(): number {
    const state = this.game.state;
    const opened = new Set(state.unlockedStages);
    const inventory = state.player.inventory;
    const eggShelf = this.game.station('eggShelf');
    const sauceShelf = this.game.station('sauceShelf');
    const blender = this.game.station('blender');
    const chicken = this.game.station('chicken1');

    if (state.completed || opened.has('tile1') || opened.has('wheatShelf')) return 15;

    if (sauceShelf?.active && (sauceShelf.stock || 0) > 0) return 15;

    if (inventory.includes('sauce')) return 14;

    if ((blender?.stock || 0) > 0 || (blender?.inputs?.tomato || 0) > 0) return 13;

    if (opened.has('blender')) return 12;

    if ((state.upgrades?.capacity || 0) > 0) return 11;

    if (eggShelf?.active && (eggShelf.stock || 0) > 0) return state.money >= 15 ? 10 : 9;

    if (inventory.includes('egg')) return 8;

    if ((chicken?.stock || 0) > 0 || (chicken?.inputs?.tomato || 0) > 0) return 7;

    if (opened.has('chicken1')) return 6;

    if ((state.served || 0) > 0 || (state.checkoutRevenue || 0) > 0) return 5;

    if (!opened.has('tomato1')) return 0;

    if (
      state.customers.some(
        /** 旧档已有排队或结账顾客时跳过等待排队任务。 */ (customer) =>
          ['queue', 'checkout'].includes(customer.phase),
      )
    )
      return 4;

    if ((state.stats?.stocked || 0) > 0) return 3;

    if (inventory.includes('tomato') || (state.stats?.harvested || 0) > 0) return 2;

    return opened.has('tomato1') ? 1 : 0;
  }

  /** 重开或载档替换状态时重绑检查点，不携带上一局尚未完成的镜头计时。 */
  private syncState(): void {
    if (!this.enabled || this.state === this.game.state) return;

    this.state = this.game.state;

    if (this.plan) {
      this.syncAuthoredState();
      this.firstHighlightDelay = null;
      this.shelfHighlightDelay = null;
      this.smartReminder = null;
      this.enteredTaskId = null;
      this.taskAuto = null;
      this.authoredReminder = null;
      this.shelfCue = null;

      return;
    }

    const saved = this.state.classicCameraTutorial as TutorialCheckpoint | undefined;

    const valid =
      saved?.version === 1 &&
      Number.isInteger(saved.index) &&
      saved.index >= 0 &&
      saved.index <= 15;

    this.checkpoint = valid
      ? saved
      : {
          version: 1,
          index: this.inferLegacyIndex(),
          firstShelfShown: this.state.unlockedStages.includes('tomatoShelf'),
        };

    this.state.classicCameraTutorial = this.checkpoint;
    this.index = this.checkpoint.index;
    this.activationDelay = 1;
    this.firstHighlightDelay = null;
    this.shelfHighlightDelay = null;
    this.smartReminder = null;
  }

  /** 任务切换的一秒间隙没有可点击目标，防止重复点击已经完成的上一步。 */
  get currentTask(): (ClassicTutorialTask & { index: number }) | null {
    this.syncState();

    const task = this.enabled && this.activationDelay <= 0 ? this.taskAt(this.index) : null;

    return task ? { ...task, target: { ...task.target }, index: this.index } : null;
  }

  /** 当前目标只通过任务按钮立即展示；没有任务时不补造默认目标。 */
  focusTask(): ClassicTutorialCameraPlan | null {
    const task = this.currentTask;

    if (!task) return null;

    if (this.plan) {
      const cue = this.plan.tasks[this.index]?.manual;

      return cue ? this.cuePlan(cue) : null;
    }

    return taskPlan(task.target);
  }

  /** 保留原 SkipFirstTask 的显式入口；未找到原调用路径，因此不在构造或解锁时自行调用。 */
  skipFirstTask(): void {
    this.syncState();

    if (this.enabled && this.index === 0) this.firstHighlightDelay = 3.5;
  }

  /** 保留 SmartTaskManager 外部确认后才调度的十秒提醒；完成目标会取消待发镜头。 */
  scheduleSmartReminder(target: UnlockCameraTarget): void {
    this.syncState();

    if (!this.enabled || target.kind !== 'pad') return;

    const task = this.currentTask;

    if (this.plan) {
      const reminder = this.plan.tasks[this.index]?.reminder;

      if (task && reminder)
        this.authoredReminder = { taskId: task.id, remaining: reminder.after, cue: reminder.cue };

      return;
    }

    if (task && ![5, 7, 8, 12].includes(task.actionType)) return;

    this.smartReminder = { target: { ...target }, remaining: 10 };
  }

  /** 原等待排队和等待现金任务不更新 PlayerPrefs 检查点，重进时从上次永久进度恢复。 */
  private completeTask(): void {
    const task = this.taskAt(this.index);

    if (!task || this.activationDelay > 0) return;

    this.index++;

    if (this.plan) {
      this.authoredCheckpoint.completedTaskIds.push(task.id);

      while (
        this.index < this.plan.tasks.length &&
        this.authoredCheckpoint.completedTaskIds.includes(this.plan.tasks[this.index].id)
      )
        this.index++;

      this.authoredCheckpoint.currentTaskId = this.plan.tasks[this.index]?.id || null;
      this.activationDelay = this.plan.tasks[this.index]?.activationDelay || 0;
      this.enteredTaskId = null;
      this.taskAuto = null;
      this.authoredReminder = null;

      return;
    }

    this.activationDelay = 1;

    if (![5, 7, 12].includes(task.actionType)) this.checkpoint.index = this.index;
  }

  /** 普通商品事件必须来自玩家并命中原交互设施，员工代劳和同商品其他设施均不计数。 */
  onEvent(event: { type: string; [detail: string]: any }): void {
    this.syncState();

    // 原片首货架完成约一秒后展示番茄垫；APK 建设组件无引用，故只保留这一个实测特例。
    if (
      !this.plan &&
      this.enabled &&
      event.type === 'unlock' &&
      event.stageId === 'tomatoShelf' &&
      this.index === 0 &&
      !this.state.unlockedStages.includes('tomato1') &&
      !this.checkpoint.firstShelfShown
    ) {
      this.checkpoint.firstShelfShown = true;
      this.shelfHighlightDelay = 1;
    }

    const special = this.plan?.firstShelf;

    const eventKey =
      event.type === 'unlock' ? event.stageId : event.type === 'hire' ? `job:${event.jobId}` : null;

    if (
      this.enabled &&
      special &&
      eventKey === special.eventKey &&
      this.taskAt(this.index)?.id === special.taskId &&
      !this.padCompleted(special.unlessCompletedKey) &&
      !this.authoredCheckpoint.firstShelfShown
    ) {
      this.authoredCheckpoint.firstShelfShown = true;
      this.shelfHighlightDelay = special.cue.delay;
      this.shelfCue = special.cue;
    }

    const task = this.currentTask;

    if (!task) return;

    let completed = false;

    if (task.action === 'unlock')
      completed = event.type === 'unlock' && event.stageId === task.target.id;
    else if (task.action === 'hire')
      completed = event.type === 'hire' && event.jobId === task.target.id.replace(/^job:/, '');
    else if (task.action === 'pickup')
      completed =
        event.type === 'pickup' &&
        event.product === task.product &&
        event.from?.id === task.target.id &&
        event.to?.id === 'player';
    else if (task.action === 'stock' || task.action === 'input')
      completed =
        event.type === task.action &&
        event.product === task.product &&
        event.from?.id === 'player' &&
        event.to?.id === task.target.id;
    else if (task.action === 'checkout')
      completed =
        event.type === 'checkout-complete' &&
        event.stationId === (this.plan ? task.target.id : 'cashierA');
    else if (task.action === 'capacity')
      completed =
        event.type === 'upgrade' &&
        event.ownerId === (this.plan ? task.target.id : 'player') &&
        event.upgradeId ===
          (this.plan ? this.plan.tasks[this.index].upgradeId || 'capacity' : 'capacity') &&
        (!this.plan ||
          this.authoredUpgradeLevel(this.plan.tasks[this.index]) >=
            this.plan.tasks[this.index].capacityLevel);
    else if (task.action === 'cash')
      completed =
        ['coin-collected', 'initial-cash-collected'].includes(event.type) &&
        this.state.money >= (this.plan ? this.plan.tasks[this.index].cashThreshold : 15);

    if (completed) this.completeTask();
  }

  /** 激活任务时原生会检查已经完成的建设、升级及现有队列，其余劳动仍等待真实事件。 */
  private checkImmediateCompletion(): void {
    const task = this.currentTask;

    if (!task) return;

    if (this.plan) {
      const authored = this.plan.tasks[this.index];

      const completed =
        task.action === 'unlock'
          ? this.padCompleted(task.target.id)
          : task.action === 'hire'
            ? this.state.hired.includes(task.target.id.replace(/^job:/, ''))
            : task.action === 'cash'
              ? this.state.money >= authored.cashThreshold
              : task.action === 'capacity'
                ? this.authoredUpgradeLevel(authored) >= authored.capacityLevel
                : task.action === 'queue' &&
                  this.state.customers.some(
                    /** 自定义排队目标必须命中本任务的真实收银台。 */
                    (customer) =>
                      customer.cashier === task.target.id &&
                      ['queue', 'checkout'].includes(customer.phase),
                  );

      if (completed) this.completeTask();

      return;
    }

    if (task.action === 'unlock' && this.state.unlockedStages.includes(task.target.id))
      this.completeTask();
    else if (['cash', 'capacity'].includes(task.action) && this.state.upgrades.capacity >= 1)
      this.completeTask();
    else if (
      task.action === 'queue' &&
      this.state.customers.some(
        /** 收银台已登记队列时原 SetTrigger 会立即补发排队完成事件。 */ (customer) =>
          customer.cashier === 'cashierA' && ['queue', 'checkout'].includes(customer.phase),
      )
    )
      this.completeTask();
  }

  /** 任务升级目标读取真实拥有者等级，玩家容量保留旧存档字段兼容。 */
  private authoredUpgradeLevel(task: AuthoredTutorialTask): number {
    const id = task.upgradeId || 'capacity';

    if (task.target.id === 'player' && id === 'capacity') return this.state.upgrades?.capacity || 0;

    return (
      this.game.upgrades?.find(
        /** 所有者和项目 ID 均匹配才可认为此项升级已完成。 */
        (option) => option.ownerId === task.target.id && option.id === id,
      )?.level || 0
    );
  }

  /** 自定义任务首次激活只调度显式配置的入口，箭头目标本身不意味着自动展示。 */
  private enterAuthoredTask(): void {
    const task = this.currentTask;

    if (!this.plan || !task || this.enteredTaskId === task.id) return;

    this.enteredTaskId = task.id;
    const authored = this.plan.tasks[this.index];

    this.taskAuto = authored.auto;

    this.authoredReminder = authored.reminder
      ? { taskId: task.id, remaining: authored.reminder.after, cue: authored.reminder.cue }
      : null;
  }

  /** 推进任务切步和显式提醒；正常任务切步不会产生自动镜头，也不等待镜头空闲后重播。 */
  update(dt: number): ClassicTutorialCameraPlan | null {
    this.syncState();

    if (!this.enabled || this.game.state.paused) return null;

    const delta = Math.max(0, Number.isFinite(dt) ? dt : 0);
    const startingIndex = this.index;
    const startingDelay = this.activationDelay;

    if (this.activationDelay > 0) this.activationDelay = Math.max(0, this.activationDelay - delta);

    if (this.plan && this.activationDelay < 1e-7) this.activationDelay = 0;

    this.checkImmediateCompletion();

    if (this.shelfHighlightDelay !== null) {
      this.shelfHighlightDelay -= delta;

      if (this.shelfHighlightDelay <= (this.plan ? 1e-7 : 0)) {
        this.shelfHighlightDelay = null;

        if (this.plan && this.shelfCue) return this.cuePlan({ ...this.shelfCue, delay: 0 });

        return taskPlan({ kind: 'pad', id: 'tomato1', includeCompleted: true });
      }
    }

    if (this.firstHighlightDelay !== null) {
      this.firstHighlightDelay -= delta;

      if (this.firstHighlightDelay <= 0) {
        this.firstHighlightDelay = null;

        return this.focusTask();
      }
    }

    if (this.smartReminder) {
      const reminder = this.smartReminder;
      const id = reminder.target.id;

      const completed = id.startsWith('job:')
        ? this.state.hired.includes(id.slice(4))
        : this.state.unlockedStages.includes(id);

      if (completed) {
        this.smartReminder = null;

        return null;
      }

      reminder.remaining -= delta;

      if (reminder.remaining <= 0) {
        this.smartReminder = null;

        // 原提醒直接调用 ImmediateHighlightFor，会替换正在进行的展示，而非另排队列。
        return taskPlan(reminder.target);
      }
    }

    if (this.plan) {
      this.enterAuthoredTask();

      if (this.authoredReminder && this.currentTask?.id === this.authoredReminder.taskId) {
        const activeDelta = this.index === startingIndex ? Math.max(0, delta - startingDelay) : 0;

        this.authoredReminder.remaining -= activeDelta;
      }

      if (this.taskAuto) {
        const cue = this.taskAuto;

        this.taskAuto = null;

        return this.cuePlan(cue);
      }

      if (this.authoredReminder) {
        const reminder = this.authoredReminder;

        if (this.currentTask?.id !== reminder.taskId) this.authoredReminder = null;
        else {
          if (reminder.remaining <= 1e-7) {
            this.authoredReminder = null;

            return this.cuePlan(reminder.cue);
          }
        }
      }
    }

    return null;
  }
}
