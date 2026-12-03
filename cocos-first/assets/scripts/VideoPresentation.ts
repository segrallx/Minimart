/** 新视频关的货币和背负表现开关；不修改其它关卡或共享资源缓存。 */
export const VIDEO_DATASET_ROOT = 'mm/unity-egypt1201-video';

/** 金币图标采用代码原生矢量，所有本关货币入口复用同一图形。 */
export const VIDEO_COIN_ICON =
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">',
      '<ellipse cx="32" cy="37" rx="25" ry="23" fill="#b66c18" stroke="#603c10" stroke-width="3"/>',
      '<circle cx="32" cy="29" r="25" fill="#ffcc38" stroke="#72440c" stroke-width="3"/>',
      '<circle cx="32" cy="29" r="18" fill="#ffdf63" stroke="#d58d20" stroke-width="3"/>',
      '<path d="m32 16 4 8 9 1-7 7 2 9-8-5-8 5 2-9-7-7 9-1z" fill="#e69d20"/>',
      '<path d="M17 16q7-9 18-8" fill="none" stroke="#fff3a5" stroke-width="4" stroke-linecap="round"/>',
      '</svg>',
    ].join(''),
  );

/** 视频关及其后续派生章节共用金币和背负表现，旧1201与普通店保持原样。 */
export function usesVideoPresentation(datasetRoot?: string): boolean {
  return datasetRoot === VIDEO_DATASET_ROOT || !!datasetRoot?.startsWith(VIDEO_DATASET_ROOT + '-');
}

/** 视频金币仅跳起短弧，世界Y不继承旧纸钞八单位高抛或地贴缩放。 */
export const VIDEO_COIN_JUMP_HEIGHT = 0.8;

/** 放大本视频关币面并保留薄片厚度，后背0.23层距仍能读出独立金币。 */
export function videoCoinGeometry<T extends { positions: number[] }>(source: T): T {
  return {
    ...source,
    positions: source.positions.map(
      /** 只复制后压薄Y并放大XZ币面，原1201缓存中的硬币顶点保持逐字节不变。 */
      (value, index) => value * (index % 3 === 1 ? 0.52 : 1.25),
    ),
  };
}

/** 棉花和布料共用后背三列高堆，最多显示二十层，库存数量仍由模拟完整保存。 */
export function videoCarryPlacement(index: number) {
  const visibleIndex = Math.min(59, Math.max(0, index));

  return {
    position: [((visibleIndex % 3) - 1) * 0.85, 2.05 + Math.floor(visibleIndex / 3) * 0.53, -1.45],
    yaw: 0,
  };
}

/** 金币单竖柱二十四片后再并列；有物料时移到背侧，避免盖住三列棉花。 */
export function videoWalletPlacement(index: number, carriesProducts = false) {
  const visibleIndex = Math.min(47, Math.max(0, index));

  return {
    position: [
      (carriesProducts ? 1.85 : 0) + Math.floor(visibleIndex / 24) * 0.75,
      2.05 + (visibleIndex % 24) * 0.23,
      -1.45,
    ],
    yaw: 0,
  };
}

/** 可见金币数量封顶四十八，每片记录所代表的整数金额，合计始终等于真实钱包。 */
export function videoWalletValues(money: number): number[] {
  const amount = Math.max(0, Math.floor(Number.isFinite(money) ? money : 0));
  const count = Math.min(48, amount);
  const unit = count ? Math.floor(amount / count) : 0;
  const remainder = count ? amount % count : 0;

  return Array.from(
    { length: count },
    /** 余数逐片分配，不因可见数量上限丢失钱包金额。 */
    (_, index) => unit + (index < remainder ? 1 : 0),
  );
}
