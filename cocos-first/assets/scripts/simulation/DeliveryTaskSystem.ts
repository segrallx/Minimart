import type { SimulationContext } from './SimulationTypes.ts';
import { distance } from './SimulationMath.ts';

/** 管理自定义关卡的实物提交；只消费玩家携带的正确商品，旧关卡没有任务时不介入。 */
export class DeliveryTaskSystem {
  private game: SimulationContext;
  private focusId: string | null = null;
  private clock = 0;

  /** 绑定当前模拟上下文，任务定义和存档都由所属关卡提供。 */
  constructor(game: SimulationContext) {
    this.game = game;
  }

  /** 重开、读档或离开任务区后清空驻留计时，避免下一次接触立刻扣物。 */
  resetInteraction() {
    this.focusId = null;
    this.clock = 0;
  }

  /** 仅显式标记的终点任务决定通关，补给任务仍可单独解锁采集设施。 */
  get hasCompletionTasks(): boolean {
    return !!this.game.levelDefinition.deliveryTasks?.some(
      /** 左侧补给任务默认不影响最终经营完成条件。 */ (task) => task.requiredForCompletion,
    );
  }

  /** 按稳定任务标识检查累计交付数量，供建设阶段的任务前置条件查询。 */
  complete(id: string): boolean {
    const task = this.game.levelDefinition.deliveryTasks?.find(
      /** 依赖只能读取当前关卡任务，不能把其他关卡同名进度作为完成。 */ (entry) => entry.id === id,
    );

    return !!task && (this.game.state.deliveryTaskProgress?.[id] || 0) >= task.amount;
  }

  /** 每次读取实时进度和前置状态，让界面与编辑后的任务位置保持一致。 */
  get tasks() {
    return (this.game.levelDefinition.deliveryTasks || []).map(
      /** 单个任务只暴露当前定义与完成数，避免表现层修改静态规则。 */ (task) => ({
        ...task,
        delivered: Math.min(task.amount, this.game.state.deliveryTaskProgress?.[task.id] || 0),
        complete: this.complete(task.id),
        available: this.game._requirements(task.requires),
      }),
    );
  }

  /** 在任务触发半径内按独立节奏交一件物品；有任务接触时占用本帧玩家设施交互。 */
  interact(dt: number): boolean {
    const game = this.game;
    const player = game.state.player;

    const near = this.tasks
      .filter(
        /** 锁定或完成的提交区不消费商品，也不会阻止附近设施正常工作。 */ (task) =>
          task.available && !task.complete && distance(player, task) <= (task.radius ?? 4),
      )
      .sort(
        /** 重叠任务区只处理离玩家最近的一个，避免一帧同时扣除多种货物。 */ (a, b) =>
          distance(player, a) - distance(player, b),
      )[0];

    if (!near) {
      this.resetInteraction();

      return false;
    }

    if (near.id !== this.focusId) {
      this.focusId = near.id;
      this.clock = 0;
    }

    const hasProduct = player.inventory.includes(near.product);
    const interval = Math.max(0.15, game.config.interactionInterval || 0.3);

    this.clock = hasProduct ? this.clock + dt : 0;

    if (hasProduct && this.clock + 1e-8 >= interval) {
      this.clock = 0;

      if (game._takeInventory(player, near.product)) {
        const progress = (game.state.deliveryTaskProgress ??= {});

        progress[near.id] = near.delivered + 1;

        game._emit('delivery-task-progress', `${near.name} ${progress[near.id]}/${near.amount}`, {
          taskId: near.id,
          product: near.product,
          from: { ...player },
          to: { ...near, id: `task:${near.id}` },
        });

        if (this.complete(near.id)) this.finish(near.id);
      }
    }

    const delivered = game.state.deliveryTaskProgress?.[near.id] || 0;

    game.interaction = {
      stationId: `task:${near.id}`,
      kind: 'delivery-task',
      name: near.name,
      description:
        `${game.product(near.product).name} ${delivered}/${near.amount} · ` +
        (hasProduct ? '停留自动提交' : '携带对应商品前来提交'),
      progress: this.clock / interval,
      blocked: !hasProduct,
      x: near.x,
      z: near.z,
    };

    return true;
  }

  /** 先记录完成收据再解锁和派奖，重复进入、后续帧及读档都不能重复领取奖励。 */
  private finish(id: string) {
    const game = this.game;

    const task = game.levelDefinition.deliveryTasks?.find(
      /** 完成奖励使用当前关卡定义，不接受表现层或调用方传入金额。 */ (entry) => entry.id === id,
    );

    if (!task || !this.complete(id)) return;

    const receipts = (game.state.deliveryTaskRewards ??= []);

    if (!receipts.includes(id)) {
      receipts.push(id);
      (game.state.progressionCompletedAt ??= {})[`task:${id}`] = game.state.time;
      game.state.money += task.reward || 0;
      game.state.earned += task.reward || 0;
      game.state.stats.deliveryReward = (game.state.stats.deliveryReward || 0) + (task.reward || 0);

      game._emit('delivery-task-complete', `已完成 ${task.name}`, {
        taskId: id,
        reward: task.reward || 0,
        to: { ...task, id: `task:${id}` },
      });
    }

    for (const stage of task.unlocks || []) game._openStage(stage);

    this.updateCompletion();
  }

  /** 只在全部终点交付任务真实完成时通关，设施建完或可选招聘完成不能提前触发。 */
  private updateCompletion() {
    const required = this.tasks.filter(
      /** 仅统计当前关卡明示纳入通关的任务。 */ (task) => task.requiredForCompletion,
    );

    if (
      required.length &&
      required.every(
        /** 所有终点任务均需足量提交，不能以累计总数替代各品类目标。 */ (task) => task.complete,
      ) &&
      !this.game.state.completed
    ) {
      this.game.state.completed = true;
      this.game._emit('complete', '文兄关1补给目标全部完成！');
    }
  }

  /** 完成数保留在存档中，任务坐标和数量仍使用当前作者配置，恢复时不再次发放奖励。 */
  restoreProgress() {
    const game = this.game;
    const previous = game.state.deliveryTaskProgress || {};
    const progress: Record<string, number> = {};
    const receipts = game.state.deliveryTaskRewards;

    for (const task of game.levelDefinition.deliveryTasks || [])
      progress[task.id] = Math.max(0, Math.min(task.amount, Math.trunc(previous[task.id] || 0)));

    game.state.deliveryTaskProgress = progress;

    game.state.deliveryTaskRewards = Array.isArray(receipts)
      ? receipts.filter(
          /** 移除当前关卡中已删除的奖励标识，保留当前任务的领取收据。 */ (id) =>
            Object.prototype.hasOwnProperty.call(progress, id),
        )
      : this.tasks
          .filter(
            /** 兼容已有完成数但没有收据的存档，按已领取处理以防重复奖励。 */ (task) =>
              task.complete,
          )
          .map(/** 兼容记录只保存当前关卡任务的稳定标识。 */ (task) => task.id);

    if (this.hasCompletionTasks)
      game.state.completed = this.tasks
        .filter(
          /** 编辑任务后重新核对终点集合，不沿用存档中过期的完成布尔值。 */ (task) =>
            task.requiredForCompletion,
        )
        .every(/** 每个终点任务仍按当前数量门槛检查。 */ (task) => task.complete);
  }

  /** 任务关优先提示首次补给，再串联建设和终点交付；旧关卡继续使用原有引导。 */
  updateObjective() {
    if (!this.game.levelDefinition.deliveryTasks?.length) return;

    if (this.game.state.completed) {
      this.game.state.objective = '文兄关1已完成，可继续经营或重置重玩';

      return;
    }

    const tasks = this.tasks;

    const supply = tasks.find(
      /** 尚未完成的补给任务先引导，避免玩家无从得知下一阶段的任务门槛。 */ (task) =>
        task.available && !task.complete && !task.requiredForCompletion,
    );

    const expansion = this.game.expansions.find(
      /** 补给之后以顺序建设为主，终点交付允许玩家在区域开放后自由穿插。 */ (entry: any) =>
        entry.available && !entry.unlocked,
    );

    const next =
      supply ||
      (!expansion
        ? tasks.find(
            /** 建设完成后提示第一个尚需交货的终点任务。 */ (task) =>
              task.available && !task.complete,
          )
        : null);

    if (next)
      this.game.state.objective =
        `${next.name}：提交${this.game.product(next.product).name} ` +
        `${next.delivered}/${next.amount}`;

    this.updateCompletion();
  }
}
