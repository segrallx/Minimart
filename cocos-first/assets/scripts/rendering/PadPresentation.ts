/** 地贴只读取付款结果，不在表现层修改费用、前置关系或自动付款节拍。 */
export interface PadVisualState {
  id: string;
  kind?: string;
  cost: number;
  paid?: number;
  remaining?: number;
  visibleRemaining?: number;
  complete?: boolean;
  available?: boolean;
  visible?: boolean;
  lockedBySection?: boolean;
  sectionGate?: { sectionId: number; expansionId: number };
  nodeName?: string;
}

export interface PadVisualDescriptor {
  title: string;
  icon: string;
  shelf?: boolean;
  hasVisualBlockedGround?: boolean | null;
}

/** 首先按运行时地贴键取原图；新版自定义 ID 可通过保留的原节点名回溯同一 Sprite 描述。 */
export function groundPadDescriptor<T>(
  data: { padDescriptors: Record<string, T>; padNodeDescriptors?: Record<string, T> },
  key: string,
  nodeName?: string,
): T | undefined {
  if (data.padDescriptors[key]) return data.padDescriptors[key];

  if (!nodeName) return undefined;

  const exact = data.padNodeDescriptors?.[nodeName];

  if (exact) return exact;

  return data.padNodeDescriptors?.[nodeName.slice(nodeName.lastIndexOf('/') + 1)];
}

/** 激活关系决定地贴是否出现，Section 门槛只决定能否付款，不能误把已出现的锁定地贴隐藏。 */
export function groundPadVisible(pad: PadVisualState): boolean {
  return !pad.complete && (pad.visible ?? pad.available !== false);
}

/** 原生锁定文字直接拼接 Section 名和所需 Expansion 编号，不把它改成角色等级或自行加一。 */
export function groundPadLockText(
  pad: PadVisualState,
  sectionNames: Record<string, string> = {},
): string {
  const gate = pad.sectionGate;

  if (!pad.lockedBySection || !gate) return '';

  return `${sectionNames[String(gate.sectionId)] || `SECTION ${gate.sectionId}`}\nLevel ${gate.expansionId}`;
}

/** 缓存锁定外观的输入，只在门槛或锁定状态变化时重绘地贴纹理。 */
export function groundPadLockKey(pad: PadVisualState): string {
  return pad.lockedBySection
    ? `${pad.sectionGate?.sectionId ?? ''}:${pad.sectionGate?.expansionId ?? ''}`
    : '';
}

export interface PadAnimationTiming {
  spawnScaleSeconds: number;
  remainingAmountPunchSeconds: number;
  completionScaleToZeroSeconds: number;
}

export interface PadGroundPlacement {
  rootGroundHeight: number;
  blockedGroundLift: number;
  renderPlaneZOffset: number;
}

/** 原有挡地物的地贴由 Native 精确抬高一单位；减去 Editor 定位标记的默认高度。 */
export function groundPadLocalOffset(
  placement: PadGroundPlacement,
  hasVisualBlockedGround: boolean | null | undefined,
): [number, number, number] {
  return [
    0,
    placement.rootGroundHeight + (hasVisualBlockedGround ? placement.blockedGroundLift : 0) - 0.08,
    placement.renderPlaneZOffset,
  ];
}

/** 让招聘和同名设施使用独立缓存，保持与 Editor 地贴引用一致。 */
export function groundPadKey(pad: Pick<PadVisualState, 'id' | 'kind'>): string {
  return pad.kind === 'hire' ? `job:${pad.id}` : pad.id;
}

/** 以模拟系统给出的余额为准；兼容仅暴露已付金额的升级地贴。 */
export function groundPadRemaining(pad: PadVisualState): number {
  return Math.max(0, pad.visibleRemaining ?? pad.remaining ?? pad.cost - (pad.paid || 0));
}

/** 沿用 DOTween 默认 OutQuad，出场与完成均只缩放运行时视觉子节点。 */
export function groundPadScale(
  time: number,
  appearedAt: number,
  retiringAt: number | null,
  timing: PadAnimationTiming,
): number {
  if (retiringAt !== null) {
    const progress = Math.min(
      1,
      Math.max(0, (time - retiringAt) / timing.completionScaleToZeroSeconds),
    );

    return (1 - progress) ** 2;
  }

  const progress = Math.min(1, Math.max(0, (time - appearedAt) / timing.spawnScaleSeconds));

  return 1 - (1 - progress) ** 2;
}

/** 原生零振次、零弹性地贴付款反馈采用单次回弹，结束后精确回到一倍。 */
export function groundAmountScale(time: number, changedAt: number, duration: number): number {
  const progress = (time - changedAt) / duration;

  if (progress <= 0 || progress >= 1) return 1;

  return 1 + 0.15 * Math.sin(progress * Math.PI);
}
