/** 交接表现沿用原动画时长，库存与金钱状态始终由 Game 管理。 */
export type InteractionTransferKind =
  'pickup' | 'customer-pickup' | 'stock' | 'input' | 'cash' | 'payment' | 'discard';

export const INTERACTION_TIMING = Object.freeze({
  pickup: 0.15000000596046448,
  pickupScaleUp: 0.07500000298023224,
  pickupScaleDown: 0.25,
  pickupVisual: 0.32500000298023224,
  stock: 0.3499999940395355,
  milkRotation: 0.5,
  initialCash: 0.3499999940395355,
  cash: 0.5,
  payment: 0.44999998807907104,
  discard: 0.35,
});

// 槽位来自原 APK 的 Player_Chef/Vehicle/CashSlot，对应 Transform 12507。
export const PLAYER_CASH_SLOT = [0, 1.7999999523162842, 0.10999999940395355];

// 原 MatActivateController 构造字段 0x110..118，目标属于地贴根的局部空间。
export const PAD_CASH_TARGET = [0, -1, 0];

export const SHELF_JUMP_HEIGHT: Readonly<Record<string, number>> = Object.freeze({
  wheat: 7,
  tomato: 5,
  flour: 1,
  sauce: 1,
  bread: 1,
  egg: 3,
  milk: 0,
});

export const clampProgress =
  /** 将交接进度限制到零至一，避免起止时间边界使位置与缩放超调。 */
  (value: number): number => Math.max(0, Math.min(1, value));

/** 按原补间曲线计算移动或旋转进度：现金显式使用 Linear，普通货物沿用 OutQuad。 */
export function transferProgress(
  kind: InteractionTransferKind,
  elapsed: number,
  duration: number,
): number {
  const t = clampProgress(elapsed / duration);

  return kind === 'cash' || kind === 'payment' ? t : 1 - (1 - t) ** 2;
}

/** 在起终点之间叠加两段 OutQuad/Yoyo 跳跃，跳高方向由接收方的局部上轴给出。 */
export function transferPosition(
  from: number[],
  to: number[],
  progress: number,
  jumpVector: number[] = [0, 0, 0],
): number[] {
  const t = clampProgress(progress);
  const half = t <= 0.5 ? t * 2 : (1 - t) * 2;
  const jump = 1 - (1 - half) ** 2;

  return from.map(
    /** 逐坐标合成直线位移与跳跃偏移，使旋转过的设施仍沿自己的上方向抛接。 */
    (value, index) => value + (to[index] - value) * t + jumpVector[index] * jump,
  );
}

/** 仅对领取货物叠加原始放大至 1.5 再回落的脉冲，现金和投放保持原尺寸。 */
export function transferScale(kind: InteractionTransferKind, elapsed: number): number {
  if (kind !== 'pickup' && kind !== 'customer-pickup') return 1;

  if (elapsed <= INTERACTION_TIMING.pickupScaleUp) {
    const t = clampProgress(elapsed / INTERACTION_TIMING.pickupScaleUp);

    return 1 + 0.5 * (1 - (1 - t) ** 2);
  }

  const t = clampProgress(
    (elapsed - INTERACTION_TIMING.pickupScaleUp) / INTERACTION_TIMING.pickupScaleDown,
  );

  return 1.5 - 0.5 * (1 - (1 - t) ** 2);
}
