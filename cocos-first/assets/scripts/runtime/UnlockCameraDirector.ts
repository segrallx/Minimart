/** 镜头坐标使用经营层逻辑 Z；渲染层统一处理 Creator 的 Z 轴反向。 */
export interface CameraFocus {
  x: number;
  z: number;
  y?: number;
  lensScale: number;
}

export interface UnlockCameraTarget {
  kind: 'pad' | 'worker' | 'facility' | 'landmark' | 'player';
  id: string;
  /** 原版展示持有 Transform，地贴完成后仍可聚焦其保留的原位。 */
  includeCompleted?: boolean;
  anchor?: 'usePoint' | 'inputPoint' | 'outputPoint';
  /** 原始渲染世界坐标由设施 Editor 增量变换后再转逻辑 Z，不能拿导航站位替代原聚焦 Transform。 */
  sourcePoint?: { x: number; y: number; z: number };
}

/** key 为建设 stageId 或招聘 job:jobId；空表明确禁用旧场景默认映射。 */
export type CameraHighlightMap = Readonly<Record<string, readonly UnlockCameraTarget[]>>;

export interface UnlockCameraEvent {
  type: string;
  stageId?: string;
  jobId?: string;
  ownerId?: string;
  upgradeId?: string;
}

export interface CameraHighlightRequest {
  delay?: number;
  duration?: number;
  lensScale?: number;
  blend?: number;
  ease?: 'native-in' | 'smooth';
  /** 原版展示锁定移动并保留待播镜头，关卡显式重开或切场景仍可清理。 */
  protected?: boolean;
}

/** APK level1 序列化镜头与原生 Invoke 时序；驻留时间包含进入目标的混合。 */
export const UNLOCK_CAMERA_TIMING = {
  delay: 1,
  focus: 2,
  blend: 0.75,
  lensScale: 25 / 35,
} as const;

/** 仅记录 APK 显式建设引用；教程的自动、手动和提醒入口由独立原版任务规则处理。 */
const STAGE_TARGETS: Record<string, string[]> = {
  tomato2: ['eggShelf'],
  chicken1: ['job:shelfA'],
  sauceShelf: ['blender'],
  blender: ['job:cashierA', 'tile1'],
  wheat3: ['milkShelf'],
  milkShelf: ['cow'],
  cow: ['job:farmerA'],
  wheat9: ['job:chefA'],
  oven: ['nextMart'],
};

/** 根据当前场景的建设或招聘映射选择目标；只有未提供表时才兼容经典店原引用。 */
export function unlockCameraTargets(
  event: UnlockCameraEvent,
  cameraHighlights?: CameraHighlightMap,
): UnlockCameraTarget[] {
  if (cameraHighlights !== undefined) {
    const key =
      event.type === 'unlock'
        ? event.stageId
        : event.type === 'hire' && event.jobId
          ? `job:${event.jobId}`
          : undefined;

    if (!key || !cameraHighlights || !Object.prototype.hasOwnProperty.call(cameraHighlights, key))
      return [];

    return (cameraHighlights[key] || []).map(
      /** 复制场景目标，展示推进和解析器不能改变可复用的关卡元数据。 */ (target) => ({ ...target }),
    );
  }

  if (event.type === 'hire' && event.jobId) return [{ kind: 'worker', id: event.jobId }];

  if (event.type !== 'unlock' || !event.stageId) return [];

  if (event.stageId === 'nextMart') return [{ kind: 'landmark', id: 'nextMart' }];

  return (STAGE_TARGETS[event.stageId] || []).map(
    /** 将建设和招聘地贴保留为稳定键，位置在每帧从当前编排解析。 */ (id) => ({
      kind: 'pad',
      id,
    }),
  );
}

/** 对位置和镜头比例使用相同混合权重，避免平移完成时仍突然跳变景别。 */
function blendFocus(from: CameraFocus, to: CameraFocus, weight: number): CameraFocus {
  return {
    x: from.x + (to.x - from.x) * weight,
    z: from.z + (to.z - from.z) * weight,
    y: (from.y || 0) + ((to.y || 0) - (from.y || 0)) * weight,
    lensScale: from.lensScale + (to.lensScale - from.lensScale) * weight,
  };
}

/** 独立管理展示时序，不修改经营、玩家输入或用户缩放值。 */
export class UnlockCameraDirector {
  private targets: UnlockCameraTarget[] = [];
  private phase: 'idle' | 'delay' | 'focus' | 'return' = 'idle';
  private elapsed = 0;
  private pose: CameraFocus | null = null;
  private from: CameraFocus | null = null;
  private delay = UNLOCK_CAMERA_TIMING.delay as number;
  private duration = UNLOCK_CAMERA_TIMING.focus as number;
  private lensScale = UNLOCK_CAMERA_TIMING.lensScale as number;
  private protected = false;
  private lockRemaining = 0;
  private blend = UNLOCK_CAMERA_TIMING.blend as number;
  private ease: 'native-in' | 'smooth' = 'native-in';

  /** 展示开始后按原版窗口锁移动；一秒待播期间仍允许经营和行走。 */
  get blocksMovement(): boolean {
    return this.lockRemaining > 0;
  }

  /** 供原版教程提醒判断是否已有待播或正在展示的镜头，避免互相抢占。 */
  get active(): boolean {
    return this.phase !== 'idle';
  }

  /** 注入即时位置解析器，使修改后的地贴与移动员工均可作为真实展示目标。 */
  constructor(
    private readonly resolve: (target: UnlockCameraTarget) => Omit<CameraFocus, 'lensScale'> | null,
    private readonly cameraHighlights?: CameraHighlightMap,
  ) {}

  /** 新事件替换尚未完成的序列，避免连续解锁把过期地贴排成很长的展示队列。 */
  onEvent(event: UnlockCameraEvent): void {
    const targets = unlockCameraTargets(event, this.cameraHighlights);

    if (!targets.length) return;

    this.show(targets);
  }

  /** 共用同一时序引擎播放建设、教程和升级镜头，按调用类型选择延迟、景别和锁控。 */
  show(targets: readonly UnlockCameraTarget[], request: CameraHighlightRequest = {}): void {
    if (!targets.length) return;

    this.targets = targets.map(
      /** 独立持有本次展示列表，推进时不消耗关卡配置。 */ (target) => ({
        ...target,
      }),
    );

    this.delay = request.delay ?? UNLOCK_CAMERA_TIMING.delay;
    this.duration = request.duration ?? UNLOCK_CAMERA_TIMING.focus;
    this.lensScale = request.lensScale ?? UNLOCK_CAMERA_TIMING.lensScale;
    this.blend = request.blend ?? UNLOCK_CAMERA_TIMING.blend;
    this.ease = request.ease ?? 'native-in';
    this.protected = !!request.protected;
    this.phase = 'delay';
    this.elapsed = 0;
    this.from = null;
  }

  /** 原版受保护展示不被普通移动或菜单取消；其他场景仍保留可中断的兼容行为。 */
  cancel(): void {
    if (this.protected) return;

    this.targets = [];

    if (!this.pose) {
      this.clear();

      return;
    }

    if (this.phase !== 'return') this.beginReturn();
  }

  /** 重开、全图或销毁时彻底丢弃旧序列，防止新存档出现旧关卡镜头。 */
  clear(): void {
    this.targets = [];
    this.phase = 'idle';
    this.elapsed = 0;
    this.pose = null;
    this.from = null;
    this.protected = false;
    this.lockRemaining = 0;
  }

  /** 返回阶段从当前可见姿态开始，终点在每帧重新读取正在移动的玩家。 */
  private beginReturn(): void {
    this.phase = 'return';
    this.elapsed = 0;
    this.from = this.pose;
  }

  /** 跳过已经建成或移除的目标；同一序列中的下一地贴仍使用自己的两秒展示窗口。 */
  private nextTarget(player: CameraFocus): boolean {
    while (this.targets.length && !this.resolve(this.targets[0])) this.targets.shift();

    if (!this.targets.length) {
      if (this.pose) this.beginReturn();
      else this.clear();

      return false;
    }

    this.phase = 'focus';
    this.elapsed = 0;
    this.from = this.pose || player;

    return true;
  }

  /** 使用真实渲染时间推进，QA 经营加速不会把一次镜头展示压缩成同一帧。 */
  update(dt: number, player: { x: number; z: number; y?: number }): CameraFocus | null {
    const follow: CameraFocus = { x: player.x, z: player.z, y: player.y || 0, lensScale: 1 };
    const step = Math.max(0, Number.isFinite(dt) ? dt : 0);

    this.lockRemaining = Math.max(0, this.lockRemaining - step);

    if (this.phase === 'idle') return null;

    this.elapsed += step;

    if (this.phase === 'delay') {
      if (this.elapsed < this.delay) return this.pose;

      const count = this.targets.length;

      if (this.nextTarget(follow) && this.protected)
        this.lockRemaining = count * this.duration + 0.5;
    }

    if (this.phase === 'focus') {
      const target = this.targets.length ? this.resolve(this.targets[0]) : null;

      if (!target || this.elapsed >= this.duration) {
        this.targets.shift();
        this.nextTarget(follow);
      }

      if (this.phase === 'focus') {
        const current = this.resolve(this.targets[0]);

        if (current) {
          const t = Math.min(1, this.elapsed / this.blend);

          // 原 EaseIn 曲线首帧出切线 1.4、尾帧入切线 0；按同一 Hermite 曲线混合。
          const weight =
            this.ease === 'smooth' ? t * t * (3 - 2 * t) : -0.6 * t * t * t + 0.2 * t * t + 1.4 * t;

          this.pose = blendFocus(
            this.from || follow,
            {
              ...current,
              lensScale: this.lensScale,
            },
            weight,
          );
        }
      }
    }

    if (this.phase === 'return') {
      const t = Math.min(1, this.elapsed / this.blend);

      this.pose = blendFocus(this.from || follow, follow, t * t * (3 - 2 * t));

      if (t >= 1) {
        // 返回混合可能比原版锁控窗口长，保留尚未结束的锁定时间直到自然归零。
        const lockRemaining = this.lockRemaining;

        this.clear();
        this.lockRemaining = lockRemaining;

        return null;
      }
    }

    return this.pose;
  }
}
