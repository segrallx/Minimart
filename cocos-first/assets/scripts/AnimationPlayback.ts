// 仅处理采样与表现，保持原片段时长和模拟玩法不变。
const constantClips = new WeakMap<object, boolean>();

/** 原始片段在加载后不再改写；共享静止判定，避免每个同类角色重复扫描整段帧数据。 */
function constantClip(clip: any, flat: boolean): boolean {
  const cached = constantClips.get(clip);

  if (cached !== undefined) return cached;

  const first = flat ? [clip.frames[0]] : clip.frames[0];

  for (let frame = 1; frame < clip.frames.length; frame++) {
    const current = flat ? [clip.frames[frame]] : clip.frames[frame];

    for (let renderer = 0; renderer < first.length; renderer++) {
      for (let vertex = 0; vertex < first[renderer].length; vertex++) {
        if (current[renderer][vertex] !== first[renderer][vertex]) {
          constantClips.set(clip, false);

          return false;
        }
      }
    }
  }

  constantClips.set(clip, true);

  return true;
}

/** 按原时间轴插值；循环动作末段衔接首帧，显式非循环的原设施动作保留最后一帧。 */
export function sampleInterval(clip: any, time: number) {
  const count = clip.frames.length,
    duration = clip.duration;

  if (count < 2 || !(duration > 0)) return { left: 0, right: 0, alpha: 0 };

  const t =
      clip.loop === false
        ? Math.max(0, Math.min(duration, time))
        : ((time % duration) + duration) % duration,
    times = clip.times;

  const stamp =
    /** 优先读取导出的真实帧时间，旧数据缺失时间轴时才按帧率推算。 */
    (i: number) => times?.[i] ?? Math.min(duration, i / (clip.fps || 20));

  let lo = 0,
    hi = count - 1;

  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;

    if (stamp(mid) <= t) lo = mid;
    else hi = mid;
  }

  const start = stamp(lo),
    end = Math.min(duration, stamp(hi));

  // Run 烘焙末帧与首帧略有差异，最后采样区间接回首帧，避免每轮循环时突跳。
  const endpoint =
    clip.loop !== false && hi === count - 1 && Math.abs(stamp(hi) - duration) < 0.0001;

  return {
    left: lo,
    right: endpoint ? 0 : hi,
    alpha: Math.max(0, Math.min(1, (t - start) / Math.max(0.000001, end - start))),
  };
}

/** 沿最短角差平滑角色朝向，并按帧时长限制转身速度以避免瞬间翻转。 */
export function smoothYaw(current: number, target: number, dt: number) {
  const delta = Math.atan2(Math.sin(target - current), Math.cos(target - current));

  const elapsed = Math.max(0, dt),
    step = delta * (1 - Math.exp(-20 * elapsed)),
    limit = 18 * elapsed;

  return current + Math.max(-limit, Math.min(limit, step));
}

/** 在复用顶点缓冲上采样并混合角色或配饰姿态，避免每帧分配完整网格。 */
export class PosePlayback {
  clips: any;
  positions: Float32Array[];
  from: Float32Array[];
  action = '';
  blend = 1;
  transition = 0.12;
  revision = 0;
  private sampledClip: any;
  private sampledLeft = -1;
  private sampledRight = -1;
  private sampledAlpha = -1;
  private sampledWeight = -1;

  /** 从首个姿态建立可复用的顶点与过渡缓冲；单网格配饰和多网格身体统一处理。 */
  constructor(clips: any, flat = false) {
    this.clips = clips;
    const first = Object.values<any>(clips)[0].frames[0];

    this.positions = (flat ? [first] : first).map(
      /** 为每个网格复制独立顶点缓冲，逐帧插值时不改动原始动画数据。 */
      (p: any) => new Float32Array(p),
    );

    this.from = this.positions.map(
      /** 单独保存过渡起点，防止播放输出覆盖动作切换前的姿态。 */
      (p) => new Float32Array(p),
    );

    this.flat = flat;
  }

  flat: boolean;

  /** 采样并混合当前姿态；静止片段、暂停及非循环终点的相同采样不重复覆写缓冲。 */
  update(action: string, time: number, dt: number) {
    const clip = this.clips[action] || this.clips[Object.keys(this.clips)[0]];

    if (this.action !== action) {
      if (this.action) {
        this.from.forEach(
          /** 冻结每个网格切换瞬间的姿态，作为本次动作过渡的起点。 */
          (p, i) => p.set(this.positions[i]),
        );

        this.blend = 0;
      }

      this.action = action;
      // 不同动作名可能引用同一片段，切换后的混合起点改变时不能沿用旧采样签名。
      this.sampledClip = undefined;
    }

    this.blend = Math.min(1, this.blend + Math.max(0, dt) / this.transition);

    const w = this.blend * this.blend * (3 - 2 * this.blend);

    const { left, right, alpha } = constantClip(clip, this.flat)
      ? { left: 0, right: 0, alpha: 0 }
      : sampleInterval(clip, time);

    if (
      this.sampledClip === clip &&
      this.sampledLeft === left &&
      this.sampledRight === right &&
      this.sampledAlpha === alpha &&
      this.sampledWeight === w
    )
      return false;

    this.sampledClip = clip;
    this.sampledLeft = left;
    this.sampledRight = right;
    this.sampledAlpha = alpha;
    this.sampledWeight = w;

    const l = this.flat ? [clip.frames[left]] : clip.frames[left],
      r = this.flat ? [clip.frames[right]] : clip.frames[right];

    for (let n = 0; n < this.positions.length; n++) {
      const out = this.positions[n],
        a = l[n],
        b = r[n],
        from = this.from[n];

      for (let i = 0; i < out.length; i++) {
        const target = a[i] + (b[i] - a[i]) * alpha;

        out[i] = w === 1 ? target : from[i] + (target - from[i]) * w;
      }
    }

    this.revision++;

    return true;
  }
}

/** 扫描该网格所有片段的顶点并补足边缘余量，避免动画伸展时被包围盒误裁剪。 */
export function animationBounds(clips: any, renderer = 0, flat = false, padding = 0.1) {
  const min = { x: Infinity, y: Infinity, z: Infinity },
    max = { x: -Infinity, y: -Infinity, z: -Infinity };

  for (const clip of Object.values<any>(clips))
    for (const frame of clip.frames) {
      const p = flat ? frame : frame[renderer];

      for (let i = 0; i < p.length; i += 3) {
        min.x = Math.min(min.x, p[i]);
        max.x = Math.max(max.x, p[i]);
        min.y = Math.min(min.y, p[i + 1]);
        max.y = Math.max(max.y, p[i + 1]);
        min.z = Math.min(min.z, p[i + 2]);
        max.z = Math.max(max.z, p[i + 2]);
      }
    }

  min.x -= padding;
  min.y -= padding;
  min.z -= padding;
  max.x += padding;
  max.y += padding;
  max.z += padding;

  return { minPos: min, maxPos: max };
}
