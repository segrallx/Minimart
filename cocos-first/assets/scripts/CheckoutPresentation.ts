import { characterRootPosition } from './CharacterTransform.ts';

/** 原 sceneType4 才使用活动篮；普通小店和大店均按原 MatCustomer 分支选择纸箱。 */
export function checkoutPackageData(data: any, sceneType = 1): any {
  const selection = data.packageSelection;
  const key = selection?.sceneTypeOverrides?.[String(sceneType)] || selection?.defaultVariant;

  return data.variants?.[key] || data;
}

/** 在实例自己的缓冲上采样原封盖骨骼，开放片段循环而封盖末帧保持，不跳回开箱。 */
export function sampleCheckoutPackage(
  clip: any,
  time: number,
  positions: Float32Array,
  normals: Float32Array,
): void {
  const duration = clip.duration;
  const elapsed = Math.max(0, Number.isFinite(time) ? time : 0);
  const t = clip.loop && duration > 0 ? elapsed % duration : Math.min(duration, elapsed);
  let left = 0;

  while (left + 1 < clip.times.length && clip.times[left + 1] <= t) left++;

  const right = Math.min(left + 1, clip.times.length - 1);
  const span = clip.times[right] - clip.times[left];
  const weight = span > 0 ? (t - clip.times[left]) / span : 0;
  const from = clip.frames[left];
  const to = clip.frames[right];
  const fromNormals = clip.normalFrames[left];
  const toNormals = clip.normalFrames[right];

  for (let index = 0; index < positions.length; index++) {
    positions[index] = from[index] + (to[index] - from[index]) * weight;
    normals[index] = fromNormals[index] + (toNormals[index] - fromNormals[index]) * weight;
  }
}

// 还原 APK 的结账阶段外观，模拟状态与阶段时序始终由 Game 决定。
const clamp01 =
  /** 将结账动画进度限制在有效区间，避免阶段切换时轨迹外推。 */
  (v: number) => Math.max(0, Math.min(1, v));

/** 只显示尚未装箱的顾客货物，结账外则保留完整购物篮外观。 */
export function visibleCustomerItems(c: any) {
  const items = c.basket || [];

  return c.phase === 'checkout'
    ? items.slice(0, Math.max(0, items.length - (c.checkoutPacked || 0)))
    : items;
}

/** 判断顾客何时持有打包箱，要求已有商品且已到取箱或离店阶段。 */
export function holdsCheckoutPackage(c: any) {
  return (
    (c.basket?.length || 0) > 0 &&
    (c.phase === 'exit' ||
      ['pickup', 'payment-wait', 'cash-flight', 'complete'].includes(c.checkoutPhase))
  );
}

/** 按原关闭阶段的 0.2 秒缓出曲线缩小购物车，取箱后保持隐藏。 */
export function checkoutCartScale(phase: string, timer: number) {
  if (phase === 'closing') {
    const remaining = 1 - clamp01(timer / 0.20000000298023224);

    return remaining * remaining;
  }

  return ['pickup', 'payment-wait', 'cash-flight', 'complete'].includes(phase) ? 0 : 1;
}

/** 复现打包箱出现时的回弹缩放，其他结账阶段保持完整尺寸。 */
export function checkoutBoxScale(phase: string, timer: number, duration: number) {
  if (phase !== 'appearing') return 1;

  const t = clamp01(timer / duration) - 1;

  return 1 + 2.70158 * t * t * t + 1.70158 * t * t;
}

/** 把局部槽位按根节点偏航角转换到世界坐标，供持物和交接共用。 */
export function transformPoint(local: number[], position: number[], yawDegrees: number) {
  const a = (yawDegrees * Math.PI) / 180,
    c = Math.cos(a),
    s = Math.sin(a);

  return [
    position[0] + c * local[0] + s * local[2],
    position[1] + local[1],
    position[2] - s * local[0] + c * local[2],
  ];
}

/** 沿起终点插值并叠加抛物线高度，零跳高时退化为直线。 */
export function jumpPoint(from: number[], to: number[], progress: number, power = 4) {
  const t = clamp01(progress);

  return [
    from[0] + (to[0] - from[0]) * t,
    from[1] + (to[1] - from[1]) * t + 4 * power * t * (1 - t),
    from[2] + (to[2] - from[2]) * t,
  ];
}

/** 沿最短角度差插值朝向，避免跨越正负 180 度时绕远旋转。 */
export function interpolateYaw(from: number, to: number, t: number) {
  const d = ((((to - from + 180) % 360) + 360) % 360) - 180;

  return from + d * clamp01(t);
}

/**
 * 用 Catmull 插值重建原取箱路径，经 BoxSlot 局部 Y=3 的中点抵达局部零点，
 * 保留真实空间路点约束，无需引入 DOTween 的样条实现。
 */
export function pickupBoxPoint(from: number[], to: number[], progress: number) {
  const t = clamp01(progress),
    middle = [(from[0] + to[0]) / 2, to[1] + 3, (from[2] + to[2]) / 2],
    points = [from, middle, to],
    segment = t < 0.5 ? 0 : 1,
    u = t < 0.5 ? t * 2 : (t - 0.5) * 2;

  const p1 = points[segment],
    p2 = points[segment + 1],
    p0 = segment
      ? from
      : from.map(
          /** 反射首段前置控制点，让路径从起点平滑进入中间路点。 */
          (v, i) => 2 * v - middle[i],
        ),
    p3 = segment
      ? to.map(
          /** 反射末段后置控制点，让路径平滑收束到手部目标槽位。 */
          (v, i) => 2 * v - middle[i],
        )
      : to;

  return p1.map(
    /** 逐坐标计算当前分段的 Catmull 插值，保留中点处的连续轨迹。 */
    (v, i) =>
      0.5 *
      (2 * v +
        (-p0[i] + p2[i]) * u +
        (2 * p0[i] - 5 * v + 4 * p2[i] - p3[i]) * u * u +
        (-p0[i] + 3 * v - 3 * p2[i] + p3[i]) * u * u * u),
  );
}

/** 循环分配收银台现金输出槽并按层抬高，没有槽位数据时使用台面后备点。 */
export function cashArrivalSlot(station: any, index: number) {
  const slots = station.cashOutputSlots || [];

  if (!slots.length) return { x: station.x, y: 2.45, z: station.z };

  const s = slots[index % slots.length];

  return { x: s.x, y: s.y + Math.floor(index / slots.length) * 0.18, z: s.z };
}

/**
 * 依据付款快照的顾客导航根、模型父层后退及原 CashSlot 计算出钞点，
 * 避免后续离店移动改变原出发位置。
 */
export function cashDeparturePoint(snapshot: any, station: any, cashSlot: number[]) {
  const facing = Math.atan2(station.x - snapshot.x, station.z - snapshot.z),
    rootYaw = 180 - (facing * 180) / Math.PI;

  const origin = characterRootPosition({ ...snapshot, role: 'customer', y: 0 }, facing);

  return transformPoint(cashSlot, origin, rootYaw);
}
