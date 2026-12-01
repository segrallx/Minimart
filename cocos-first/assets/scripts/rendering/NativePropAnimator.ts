export interface NativePropTransition {
  to: number;
  duration: number;
  fixedDuration: boolean;
  hasExitTime: boolean;
  exitTime: number;
  conditions: { parameter: string; mode: number }[];
}

export interface NativePropState {
  name: string;
  clip: string | null;
  speed: number;
  loop: boolean;
  transitions: NativePropTransition[];
}

export interface NativePropMachine {
  initialState: number;
  states: NativePropState[];
}

/** 两张新店使用各自原 Animator 状态表；退出点和布尔生产条件不能由动作名字代替。 */
export class NativePropAnimator {
  private state: number;
  private elapsed = 0;
  private blending = 0;
  private transition = 0;

  /** 仅接受由当前原 Controller 导出的状态与片段，缺少有效默认动作时立即报错。 */
  constructor(
    private readonly machine: NativePropMachine,
    private readonly clips: Record<string, { duration: number }>,
  ) {
    this.state = machine.initialState;

    if (!this.current.clip || !clips[this.current.clip])
      throw new Error('原设施 Animator 缺少默认片段');
  }

  /** 按状态下标查回真实状态，避免把默认动作偷偷替换为另一片段。 */
  private get current(): NativePropState {
    const result = this.machine.states[this.state];

    if (!result) throw new Error('原设施 Animator 状态引用失效');

    return result;
  }

  /** 原小于一圈的 ExitTime 每次循环触发一次；错过该帧后应等下一圈，不能立即切换。 */
  private crossedExit(previous: number, current: number, exit: number, loop: boolean): boolean {
    if (exit >= 1 || !loop) return previous < exit && current >= exit;

    const next = Math.max(0, Math.floor(previous - exit) + 1) + exit;

    return next <= current + 1e-9;
  }

  /** 保留原状态速度、固定或归一化混合时长以及不可打断的原过渡窗口。 */
  update(producing: boolean, dt: number, animationRate = 1) {
    const rate = Number.isFinite(animationRate) ? Math.max(0, animationRate) : 1;
    const scaledDt = Math.max(0, dt) * rate;
    const source = this.current;
    const duration = this.clips[source.clip!].duration;
    const previous = this.elapsed;

    this.elapsed += scaledDt * source.speed;

    if (!source.loop) this.elapsed = Math.min(duration, this.elapsed);

    this.blending = Math.max(0, this.blending - scaledDt);

    if (this.blending <= 0) {
      for (const transition of source.transitions) {
        const conditionsMet = transition.conditions.every(
          /** 当前已核对的 Controller 只使用 isInProduction 的 If 和 IfNot 条件。 */
          (condition) => {
            if (condition.parameter !== 'isInProduction' || ![1, 2].includes(condition.mode))
              throw new Error('原设施 Animator 包含未核对条件');

            return condition.mode === 1 ? producing : !producing;
          },
        );

        if (!conditionsMet) continue;

        if (
          transition.hasExitTime &&
          !this.crossedExit(
            previous / duration,
            this.elapsed / duration,
            transition.exitTime,
            source.loop,
          )
        )
          continue;

        const target = this.machine.states[transition.to];

        if (!target?.clip || !this.clips[target.clip])
          throw new Error('原设施 Animator 目标动作缺失');

        this.transition = transition.fixedDuration
          ? transition.duration
          : (transition.duration * duration) / Math.max(1e-6, source.speed);

        this.blending = this.transition;
        this.state = transition.to;
        this.elapsed = 0;

        break;
      }
    }

    return {
      action: this.current.clip!,
      time: this.elapsed,
      transition: Math.max(1e-6, this.transition),
      blendDt: scaledDt,
    };
  }
}
