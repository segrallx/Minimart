import { VIDEO_COIN_ICON } from './VideoPresentation.ts';
import type { Point, Station } from './simulation/SimulationTypes.ts';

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

/** 餐馆指示牌只接收从原生作者点编译的设施状态，不复用货物堆的视觉锚点。 */
export interface RestaurantInteractionHint {
  id: string;
  x: number;
  y: number;
  groundY: number;
  z: number;
  product: string;
  text: string;
  kind: 'interaction-cue';
  icon?: string;
  patience: number | null;
  progressKind?: 'cooking';
}

/** 操作短牌与原生框共用站位，交货、取餐、加工、领币及丢弃不另造一套坐标。 */
export function restaurantInteractionHints(
  state: {
    stations?: Station[];
    unlockedStages?: string[];
  },
  definition?: {
    requiresStage?: string;
    kitchenStationId: string;
    cashStationId?: string;
    trashBin?: { point: Point };
    trashBins?: Array<{ id: string; point: Point; requiresStage?: string }>;
  },
  feedback?: {
    engaged: boolean;
    text: string;
    progress: number | null;
    status: string;
  } | null,
): RestaurantInteractionHint[] {
  if (!definition) return [];

  const expanded =
    !definition.requiresStage || state.unlockedStages?.includes(definition.requiresStage);

  const hints: RestaurantInteractionHint[] = [];

  const kitchen = state.stations?.find(
    /** 只显示已经建成的本关厨房，初始隐藏区域不会提前出现操作文字。 */
    (station) => station.id === definition.kitchenStationId && station.active,
  );

  /** 操作文字固定在真实站位上方，库存槽高度或餐盘堆叠不会带走提示。 */
  const add = (id: string, point: Point | undefined, product: string, text: string): void => {
    if (!point) return;

    hints.push({
      id,
      x: point.x,
      y: (point.y || 0) + 1.5,
      groundY: point.y || 0,
      z: point.z,
      product,
      text,
      kind: 'interaction-cue',
      ...(product === 'cash' ? { icon: VIDEO_COIN_ICON } : {}),
      patience: null,
    });
  };

  if (expanded && kitchen) {
    for (const [product, name] of [
      ['tomato', '番茄'],
      ['egg', '鸡蛋'],
    ]) {
      add(
        `restaurant-${product}-input`,
        kitchen.restaurantInputPoints?.[product],
        product,
        `交${name}${(kitchen.inputs?.[product] || 0) >= kitchen.inputCapacity! ? ' MAX' : ''}`,
      );
    }

    add('restaurant-meal-output', kitchen.outputPoint, 'meal', '领取大餐');

    const cooking = kitchen.processing;
    const showFeedback = feedback && (feedback.engaged || cooking || feedback.status === 'full');

    add(
      'restaurant-cook',
      kitchen.staffPoint || kitchen.usePoint,
      'meal',
      showFeedback && feedback.status !== 'ready' ? feedback.text : '加工大餐',
    );

    const cookHint = hints[hints.length - 1];

    if (cookHint?.id === 'restaurant-cook' && cooking) {
      cookHint.patience = feedback?.progress ?? kitchen.processingProgress ?? 0;
      cookHint.progressKind = 'cooking';
    }
  }

  const cash = state.stations?.find(
    /** 现金只指向统一入口存放台，旧档桌边金币不会重新产生每桌领币标签。 */
    (station) => station.id === definition.cashStationId && station.active,
  );

  if (expanded && cash) {
    add('restaurant-cash', cash.cashApproachPoint || cash.cashPoint, 'cash', '入口领金币');
  }

  if (expanded && definition.trashBin)
    add(
      'restaurant-trash-bin',
      definition.trashBin.point,
      'restaurant-clean',
      '丢弃物品（不含金币）',
    );

  for (const bin of definition.trashBins || []) {
    if (bin.requiresStage && !state.unlockedStages?.includes(bin.requiresStage)) continue;

    add(bin.id, bin.point, 'restaurant-clean', '丢弃物品（不含金币）');
  }

  return hints;
}

/** 逃单使用独立红色奔跑标记，不能沿用正常付费顾客的笑脸。 */
export const RESTAURANT_ESCAPE_ICON =
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">',
      '<circle cx="32" cy="32" r="30" fill="#cf4b3e"/>',
      '<circle cx="38" cy="15" r="5" fill="#fff5d9"/>',
      '<path d="m30 27 7-6 8 8 9 1M31 27l-6 12-11 1M27 34l11 7 1 12M28 38l-9 14" ',
      'fill="none" stroke="#fff5d9" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>',
      '<path d="M6 18h14M4 27h12" stroke="#ffd6a4" stroke-width="3" stroke-linecap="round"/>',
      '</svg>',
    ].join(''),
  );

/** 候位外带提示仅接受模拟层选出的真实候选，价格及资格不在表现层重复计算。 */
export function restaurantCustomerPresentation(
  customer: {
    id: string;
    phase: string;
    restaurantTakeaway?: boolean;
    restaurantEscaped?: boolean;
    pendingRestaurantPayment?: number;
  },
  offer?: { customerId: string; amount: number } | null,
): { text: string; icon?: string; tone: 'normal' | 'takeaway' | 'escape'; raised?: boolean } {
  if (customer.restaurantEscaped)
    return { text: '逃单', icon: RESTAURANT_ESCAPE_ICON, tone: 'escape' };

  if (customer.restaurantTakeaway) {
    const amount = customer.pendingRestaurantPayment;

    return {
      text:
        customer.phase === 'restaurant-pay'
          ? amount > 0
            ? `外带 · ${amount}币`
            : '外带 · 付款'
          : '外带',
      icon: RESTAURANT_MEAL_ICON,
      tone: 'takeaway',
    };
  }

  if (customer.phase === 'restaurant-wait' && offer?.customerId === customer.id)
    return {
      text: `可外带 · ${offer.amount}币`,
      icon: RESTAURANT_MEAL_ICON,
      tone: 'takeaway',
      raised: true,
    };

  return {
    text:
      customer.phase === 'restaurant-wait'
        ? '等位'
        : customer.phase === 'restaurant-eat'
          ? '用餐'
          : customer.phase === 'restaurant-pay'
            ? '去付款'
            : customer.phase === 'restaurant-exit'
              ? ''
              : '等餐',
    tone: 'normal',
  };
}

/** 已投影的餐馆标签保留真实世界坐标，操作牌与顾客气泡均只在屏幕上避让。 */
export interface RestaurantProjectedLabel {
  id: string;
  kind?: string;
  visible?: boolean;
  screenX: number;
  screenY: number;
  text?: string;
  product?: string;
  restaurantTone?: string;
  screenScale?: number;
}

/** 顾客气泡向上错开已排布的操作牌和相邻顾客，不改变真实地面框或业务站位。 */
export function separateRestaurantCustomerLabels(
  labels: RestaurantProjectedLabel[],
  uiScale: number,
): void {
  /** 按固定字体和图标尺寸估算气泡范围，避免为防叠字增加每帧DOM布局读取。 */
  const bounds = (label: RestaurantProjectedLabel) => {
    const cue = label.kind === 'interaction-cue';
    const font = cue ? 17 : 15;
    const icon = cue ? (label.product === 'cash' ? 33 : 23) : 24;
    let textWidth = 0;

    for (const character of label.text || '')
      textWidth += character.charCodeAt(0) > 255 ? font : font * 0.62;

    const scale = label.screenScale || uiScale;
    const width = (textWidth + icon + 24) * scale;
    const height = (Math.max(font, icon) + 13) * scale;

    return {
      left: label.screenX - width / 2,
      right: label.screenX + width / 2,
      top: label.screenY - height / 2,
      bottom: label.screenY + height / 2,
      height,
    };
  };

  const occupied = labels
    .filter(
      /** 只保留本餐馆固定操作牌，其他关卡和当前画面外的提示不参与移动。 */
      (label) =>
        label.visible && label.kind === 'interaction-cue' && label.id.startsWith('restaurant-'),
    )
    .map(
      /** 固定牌的范围只读，顾客避让不会把领币或投料牌移离实际站位。 */
      (label) => bounds(label),
    );

  const customers = labels
    .filter(
      /** 只调整本关顾客矩形气泡，原超市圆气泡和地贴箭头保持原样。 */
      (label) => label.visible && label.kind === 'restaurant-customer',
    )
    .sort(
      /** 逃单与外带先保留靠近角色的位置，其余按当前画面由上至下稳定叠放。 */
      (a, b) =>
        Number(b.restaurantTone === 'escape') - Number(a.restaurantTone === 'escape') ||
        Number(b.restaurantTone === 'takeaway') - Number(a.restaurantTone === 'takeaway') ||
        a.screenY - b.screenY ||
        a.id.localeCompare(b.id),
    );

  const gap = 5 * uiScale;

  for (const label of customers) {
    let box = bounds(label);

    for (let attempt = 0; attempt < occupied.length + 1; attempt++) {
      const overlaps = occupied.filter(
        /** 矩形留出少量可读间距，既处理现金牌遮挡也处理候位气泡互相覆盖。 */
        (other) =>
          box.left < other.right + gap &&
          box.right > other.left - gap &&
          box.top < other.bottom + gap &&
          box.bottom > other.top - gap,
      );

      if (!overlaps.length) break;

      const top = Math.min(
        ...overlaps.map(
          /** 同时撞到多个牌时一次移到最上方，避免对顺序敏感的来回抖动。 */
          (other) => other.top,
        ),
      );

      label.screenY = top - gap - box.height / 2;
      box = bounds(label);
    }

    occupied.push(box);
  }
}
