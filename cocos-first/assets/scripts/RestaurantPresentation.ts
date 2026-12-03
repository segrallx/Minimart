/** 餐馆界面采用独立图标，成品餐盘与番茄、鸡蛋原料保持清楚区分。 */
export const RESTAURANT_MEAL_ICON =
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">',
      '<ellipse cx="32" cy="39" rx="29" ry="19" fill="#2585b5" stroke="#203d46" stroke-width="2"/>',
      '<ellipse cx="32" cy="36" rx="25" ry="15" fill="#f5e8cd"/>',
      '<ellipse cx="23" cy="32" rx="11" ry="9" fill="#edc45e"/>',
      '<ellipse cx="41" cy="32" rx="12" ry="9" fill="#fff6db"/>',
      '<circle cx="42" cy="30" r="5" fill="#f4a52e"/>',
      '<path d="M15 43q-3-12 8-6q12-5 7 8" fill="#64a64c"/>',
      '<circle cx="38" cy="43" r="5" fill="#df4734"/>',
      '<circle cx="48" cy="41" r="5" fill="#df4734"/>',
      '</svg>',
    ].join(''),
  );

/** 桌面清理图标只表示垃圾状态，不参与库存、收费或桌位判定。 */
export const RESTAURANT_CLEAN_ICON =
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">',
      '<path d="M19 18h29l-3 38H22z" fill="#7d9d9e" stroke="#334f55" stroke-width="3"/>',
      '<path d="M15 17h36M28 16V9h13v7M29 27v20M38 27v20" ',
      'fill="none" stroke="#334f55" stroke-width="4" stroke-linecap="round"/>',
      '<path d="m12 31-7 7 7 7M51 35l8 8-8 8" fill="none" stroke="#e7ba44" stroke-width="4"/>',
      '</svg>',
    ].join(''),
  );

/** 餐馆角色仅在到达餐桌后使用入座姿态，等位和途中角色继续正常行走。 */
export function restaurantSeated(phase?: string): boolean {
  return phase === 'restaurant-food' || phase === 'restaurant-eat';
}

/** 用现有顾客网格弯腿就座；这是本关程序姿态，保留原角色和上身闲置动画。 */
export function restaurantSeatedPositions(
  source: Float32Array,
  target?: Float32Array,
): Float32Array {
  const result = target?.length === source.length ? target : new Float32Array(source.length);

  result.set(source);

  for (let index = 0; index < result.length; index += 3) {
    const y = source[index + 1];

    if (y >= 1.45) {
      result[index + 1] = y + 0.35;
    } else if (y >= 0.72) {
      const thigh = (y - 0.72) / (1.45 - 0.72);

      result[index + 1] = 1.6 + thigh * 0.2;
      result[index + 2] += 1 - thigh;
    } else {
      const shin = Math.max(0, y / 0.72);

      result[index + 1] = shin * 1.6;
      result[index + 2] += 1.15 - shin * 0.15;
    }
  }

  return result;
}

/** 已做好的大餐使用手前端盘槽，原料数量不影响餐盘堆叠高度。 */
export function restaurantMealPlacement(index: number) {
  return { position: [0, 2.5 + Math.max(0, index) * 0.55, 1.7], yaw: 0 };
}
