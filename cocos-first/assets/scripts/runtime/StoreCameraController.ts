import type { Game } from '../Game';
import {
  UnlockCameraDirector,
  unlockCameraTargets,
  UNLOCK_CAMERA_TIMING,
} from './UnlockCameraDirector';
import type {
  CameraHighlightMap,
  CameraHighlightRequest,
  UnlockCameraEvent,
  UnlockCameraTarget,
} from './UnlockCameraDirector';

export interface StoreCameraTask {
  id: string;
  label?: string;
  index?: number;
}

export interface StoreTutorialController {
  readonly currentTask: StoreCameraTask | null;
  onEvent(event: UnlockCameraEvent): void;
  focusTask(): (CameraHighlightRequest & { targets: UnlockCameraTarget[] }) | null;
  update(dt: number): (CameraHighlightRequest & { targets: UnlockCameraTarget[] }) | null;
}

export interface StoreCameraOptions {
  cameraHighlights?: CameraHighlightMap;
  createTutorial?: (game: Game) => StoreTutorialController;
}

/** 共用原版展示、锁控和升级规则；各店显式注入自己的目标表与适用教程。 */
export class StoreCameraController {
  tutorial: StoreTutorialController | null;
  private upgradeMenuRemaining = 0;

  /** 按本店配置建立原版镜头策略；未启用的教程不创建状态，不影响其他店铺存档。 */
  constructor(
    private readonly game: Game,
    private readonly director: UnlockCameraDirector,
    private readonly options: StoreCameraOptions = {},
  ) {
    this.tutorial = options.createTutorial?.(game) || null;
  }

  /** 原升级菜单隐去整个锁控窗口，之后恢复原分类、滚动和卡片状态。 */
  get hidesUpgradeMenu(): boolean {
    return this.upgradeMenuRemaining > 0;
  }

  /** 当前任务由原始任务序列决定，按钮只请求聚焦而不替玩家移动或完成任务。 */
  get currentTask() {
    return this.tutorial?.currentTask || null;
  }

  /** 建设与招聘只读取该店原目标；升级通过真实拥有者而非同名地贴定位。 */
  onEvent(event: UnlockCameraEvent): void {
    this.tutorial?.onEvent(event);

    if (event.type === 'upgrade') {
      this.focusUpgrade(event);

      return;
    }

    if (
      event.type === 'hire' &&
      !this.game.levelDefinition.jobs.some(
        /** 原版招聘镜头只接受当前店铺确实存在的岗位，忽略跨关卡或失效事件。 */ (job) =>
          job.id === event.jobId,
      )
    )
      return;

    const targets = unlockCameraTargets(event, this.options.cameraHighlights);

    if (targets.length) this.show(targets);
  }

  /** 原版升级成功立即聚焦本人或设施，使用 SkillUpgrade 的半秒进出混合。 */
  private focusUpgrade(event: UnlockCameraEvent): void {
    const owner = event.ownerId;

    const upgrade = this.game.upgrades.find(
      /** 事件必须对应本关真实升级项，防止员工标识误解析为设施或任意外部目标。 */ (option) =>
        option.id === event.upgradeId && option.ownerId === owner,
    );

    if (!upgrade || !owner) return;

    this.focusOwner(owner);
  }

  /** 原升级卡片的定位按钮与购买成功共用 SkillUpgrade 镜头，锁控中不重复触发卡片。 */
  focusOwner(owner: string): void {
    if (this.hidesUpgradeMenu) return;

    const upgrade = this.game.upgrades.find(
      /** 只有已开放的玩家、员工和生产设施卡片有可定位的运行时实例。 */ (option) =>
        option.ownerId === owner && option.ownerUnlocked,
    );

    if (!upgrade) return;

    const target: UnlockCameraTarget = {
      kind: owner === 'player' ? 'player' : upgrade.category === 'workers' ? 'worker' : 'facility',
      id: owner,
    };

    this.show([target], { delay: 0, blend: 0.5, ease: 'smooth' });
    this.upgradeMenuRemaining = UNLOCK_CAMERA_TIMING.focus + 0.5;
  }

  /** 复用原包保留的 Transform，即使目标地贴在延迟内完成，也不擅自吞掉镜头。 */
  private show(targets: readonly UnlockCameraTarget[], request: CameraHighlightRequest = {}): void {
    this.director.show(
      targets.map(
        /** 原版目标持有原位，关卡元数据和其他场景不会被附加行为字段污染。 */ (target) => ({
          ...target,
          includeCompleted: true,
        }),
      ),
      { ...request, protected: true },
    );
  }

  /** 原任务按钮只触发即时聚焦，不把任务说明误当自动镜头或自动寻路。 */
  focusTask(): void {
    const plan = this.tutorial?.focusTask();

    if (plan) this.show(plan.targets, plan);
  }

  /** 暂停时由调用方传零，升级菜单恢复和任务提示均使用正常渲染时间而非 QA 加速。 */
  update(dt: number): void {
    this.upgradeMenuRemaining = Math.max(0, this.upgradeMenuRemaining - Math.max(0, dt));
    const plan = this.tutorial?.update(dt);

    if (plan) this.show(plan.targets, plan);
  }

  /** 重开丢弃旧镜头、菜单计时和任务状态，再从本店新建经营状态恢复原任务。 */
  reset(): void {
    this.director.clear();
    this.upgradeMenuRemaining = 0;

    this.tutorial = this.options.createTutorial?.(this.game) || null;
  }
}
