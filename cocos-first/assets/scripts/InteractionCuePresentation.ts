import { usesVideoPresentation, VIDEO_COIN_ICON } from './VideoPresentation.ts';

/** 开局经营与开田后首轮织布共用黄色世界箭头，实际取到新布后永久结束。 */
export interface VideoOpeningGuide {
  id: string;
  order: 1 | 2 | 3 | 4 | 5 | 6;
  x: number;
  z: number;
  y: number;
  build: true;
  screenEdgeGuide: true;
  text: string;
}

/** 屏边方向仍指向同一真实世界目标，进入安全可见范围后恢复地面向下箭头。 */
export function videoOpeningArrowPlacement(
  targetX: number,
  targetY: number,
  viewport: { left: number; top: number; right: number; bottom: number },
  scale: number,
): { x: number; y: number; edge: boolean; rotation: number } | null {
  if (!Number.isFinite(targetX) || !Number.isFinite(targetY)) return null;

  const centerX = (viewport.left + viewport.right) / 2;
  const centerY = (viewport.top + viewport.bottom) / 2;
  const marginX = Math.max(28, 40 * scale);
  const minX = Math.min(centerX, viewport.left + marginX);
  const maxX = Math.max(centerX, viewport.right - marginX);
  const minY = Math.min(centerY, viewport.top + Math.max(100, 80 * scale));
  const maxY = Math.max(centerY, viewport.bottom - Math.max(96, 52 * scale));

  if (targetX >= minX && targetX <= maxX && targetY >= minY && targetY <= maxY)
    return { x: targetX, y: targetY, edge: false, rotation: 0 };

  const dx = targetX - centerX;
  const dy = targetY - centerY;
  const xRatio = dx > 0 ? (maxX - centerX) / dx : dx < 0 ? (minX - centerX) / dx : Infinity;
  const yRatio = dy > 0 ? (maxY - centerY) / dy : dy < 0 ? (minY - centerY) / dy : Infinity;
  const ratio = Math.min(1, xRatio, yRatio);

  return {
    x: centerX + dx * ratio,
    y: centerY + dy * ratio,
    edge: true,
    rotation: (Math.atan2(dy, dx) * 180) / Math.PI - 90,
  };
}

/** 按本关每单实际用布量指引供料，已开始或完成的首单沿用祭祀记录，不改动经营状态。 */
export function videoOpeningGuide(
  state: any,
  datasetRoot?: string,
  unlocks: any[] = [],
  materialPerService = 1,
): VideoOpeningGuide | null {
  if (!usesVideoPresentation(datasetRoot)) return null;

  /** 以实际工作点生成箭头，取布点的货物高度不抬高地面操作箭头。 */
  const at = (
    step: string,
    order: VideoOpeningGuide['order'],
    point: any,
    ground: number,
  ): VideoOpeningGuide | null =>
    point
      ? {
          id: `guide:video-opening-${step}`,
          order,
          x: point.x,
          z: point.z,
          y: ground + 0.35,
          build: true,
          screenEdgeGuide: true,
          text: '',
        }
      : null;

  const field = state.stations?.find(
    /** 开田后的织布教学沿用同一持久状态，不以背包临时变空重启。 */
    (station: any) => station.id === 'u142' && station.active,
  );

  const loom = state.stations?.find(
    /** 投棉和取布均指向已保存的织布机工作点，不新增地编范围。 */
    (station: any) => station.id === 'u140' && station.active,
  );

  if (field || state.unlockedStages?.includes('build-142')) {
    const phase = state.videoOpeningGuide?.loom;

    if (phase === 'take')
      return at('take-first-woven-cloth', 6, loom?.outputPoint || loom?.usePoint, loom?.y || 0);

    if (phase === 'feed' && state.player?.inventory?.includes('cotton'))
      return at('feed-cotton', 5, loom?.inputPoint, loom?.y || 0);

    return null;
  }

  if ((state.earned || 0) >= 20) {
    const pad = unlocks.find(
      /** 收齐首轮20金币后才指向真正的开田地贴，不用当前钱包替代累计收入。 */
      (entry: any) => entry.id === 'build-142' && !entry.complete,
    );

    return at('open-field', 4, pad, pad?.y || 0);
  }

  const supply = state.stations?.find(
    /** 祭祀供料取真实长桌存货，不将织布机产出当作已经放布。 */
    (station: any) => station.id === 'u11' && station.active,
  );

  const altar = state.stations?.find(
    /** 服务和领金币沿用当前原生祭台编译的工作点。 */
    (station: any) => station.id === 'u145' && station.active,
  );

  const produced =
    (state.ritual?.completed || 0) > 0 ||
    (state.ritual?.dispatched || 0) > 0 ||
    (state.earned || 0) > 0 ||
    state.cashPickups?.some(
      /** 旧档若缺祭祀计数，已落地的本台金币仍证明已完成首轮加工。 */
      (coin: any) => coin.cashierId === altar?.id,
    );

  if ((supply?.stock || 0) >= materialPerService || (state.ritual?.sequence || 0) > 0 || produced) {
    const point = produced
      ? altar?.cashApproachPoint || altar?.cashPoint
      : altar?.staffPoint || altar?.usePoint;

    return at(produced ? 'collect-revenue' : 'ritual', 3, point, point?.y ?? 2.5);
  }

  if (state.player?.inventory?.includes('cloth')) {
    const point = supply?.inputPoint || supply?.usePoint;

    return at('stock-cloth', 2, point, point?.y ?? 2.5);
  }

  return at('take-cloth', 1, loom?.outputPoint || loom?.usePoint, loom?.y || 0);
}

/** 五个操作提示只说明当前动作和工作状态，位置不随货物堆叠高度漂移。 */
export function videoInteractionHints(state: any, datasetRoot?: string): any[] {
  if (!usesVideoPresentation(datasetRoot)) return [];

  const loom = state.stations?.find(
    /** 只绑定当前视频首机，旧1201同名设施不会启用这组提示。 */
    (station: any) => station.id === 'u140' && station.active,
  );

  const supply = state.stations?.find(
    /** 供应长桌使用自身真实补货点，不能贴到布卷高堆顶端。 */
    (station: any) => station.id === 'u11' && station.active,
  );

  const altar = state.stations?.find(
    /** 服务和领币分别引用祭台的两处工作区。 */
    (station: any) => station.id === 'u145' && station.active,
  );

  const hints: any[] = [];

  /** 固定在实际工作点上方显示短标牌，地面框与触发范围仍由原生作者节点负责。 */
  const add = (
    id: string,
    point: any,
    ground: number,
    product: string,
    text: string,
    icon?: string,
  ) => {
    if (point)
      hints.push({
        id,
        x: point.x,
        z: point.z,
        y: ground + 1.5,
        groundY: ground,
        product,
        text,
        icon,
        kind: 'interaction-cue',
        patience: null,
      });
  };

  if (loom) {
    add('loom-cotton-input', loom.inputPoint, loom.y || 0, 'cotton', '投棉');

    add(
      'loom-cloth-output',
      loom.outputPoint || loom.usePoint,
      loom.y || 0,
      'cloth',
      loom.stock > 0 ? '取布' : loom.processing ? '取布 · 织布中' : '取布 · 暂无布料',
    );
  }

  if (supply)
    add(
      'altar-cloth-input',
      supply.inputPoint || supply.usePoint,
      (supply.inputPoint || supply.usePoint)?.y ?? 2.5,
      'cloth',
      '放布',
    );

  if (altar) {
    const processing = state.ritual?.phase && state.ritual.phase !== 'idle';

    add(
      'altar-service',
      altar.staffPoint || altar.usePoint,
      (altar.staffPoint || altar.usePoint)?.y ?? 2.5,
      'cloth',
      processing ? '祭祀处理中' : '祭祀处理',
    );

    const coinPoint = altar.cashApproachPoint || altar.cashPoint;

    add('altar-coin-pickup', coinPoint, coinPoint?.y ?? 2.5, 'cash', '领金币', VIDEO_COIN_ICON);
  }

  return hints;
}

/** 操作文字与真实地面投影分开保存，避让只能移动标牌，不能移动线末端或交互范围。 */
export interface InteractionCueProjectedLabel {
  id: string;
  kind?: string;
  visible?: boolean;
  screenX: number;
  screenY: number;
  anchorX?: number;
  anchorY?: number;
  screenScale?: number;
  cueHeight?: number;
  text?: string;
  product?: string;
  speech?: string;
  progressKind?: string;
}

/** 先在屏幕上抬高操作牌，再避开相邻牌、地面落点及角色气泡，全程不读取DOM布局。 */
export function layoutInteractionCueLabels(
  labels: InteractionCueProjectedLabel[],
  uiScale: number,
  viewport: { left: number; top: number; right: number; bottom: number },
): void {
  const scale = Math.max(0.7, Math.min(1.1, uiScale));

  /** 中英文混排按固定字号估算宽度，尺寸稍留余量，避免每帧触发布局测量。 */
  const textWidth = (text = '', font = 17): number => {
    let width = 0;

    for (const character of text) width += character.charCodeAt(0) > 255 ? font : font * 0.62;

    return width;
  };

  /** 已知字体、图标和内边距决定屏幕矩形，连接线起点使用相同的牌底高度。 */
  const bounds = (x: number, y: number, width: number, height: number) => ({
    left: x - width / 2,
    right: x + width / 2,
    top: y - height / 2,
    bottom: y + height / 2,
  });

  const cues = labels.filter(
    /** 原始地面投影必须可见且有限，屏外操作区不生成悬空连接线。 */
    (label) =>
      label.visible &&
      label.kind === 'interaction-cue' &&
      Number.isFinite(label.anchorX) &&
      Number.isFinite(label.anchorY),
  );

  const occupied = labels
    .filter(
      /** 不移动顾客或工资气泡，仅把它们当前的可见范围当作优先避让区。 */
      (label) =>
        label.visible &&
        ['worker-wage', 'restaurant-customer', 'thief-alert'].includes(label.kind || ''),
    )
    .map(
      /** 工资话泡位于金币泡上方，保留更宽更高的空间，不改变其原造型。 */
      (label) => {
        const wage = label.kind === 'worker-wage';

        const width = wage
          ? Math.max(76, textWidth(label.speech, 15) + 24)
          : textWidth(label.text, 15) + 52;

        const height = wage ? (label.speech ? 115 : 76) : 42;

        return bounds(
          label.screenX,
          label.screenY - (label.speech ? 20 : 0),
          width * uiScale,
          height * uiScale,
        );
      },
    );

  for (const label of cues)
    occupied.push(bounds(label.anchorX!, label.anchorY!, 70 * scale, 40 * scale));

  cues.sort(
    /** 按真实地面投影稳定排布，相机不动时不会因数组或DOM顺序变化而抖动。 */
    (a, b) => a.anchorY! - b.anchorY! || a.anchorX! - b.anchorX! || a.id.localeCompare(b.id),
  );

  const gap = 8;

  for (const label of cues) {
    const width = (textWidth(label.text) + (label.product === 'cash' ? 33 : 23) + 24) * scale;
    const height = ((label.product === 'cash' ? 46 : 36) + (label.progressKind ? 10 : 0)) * scale;
    const minX = viewport.left + width / 2 + gap;
    const maxX = Math.max(minX, viewport.right - width / 2 - gap);
    const minY = viewport.top + height / 2 + gap;
    const maxY = Math.max(minY, viewport.bottom - height / 2 - gap);
    let best = { x: label.anchorX!, y: label.anchorY! - 72, score: Infinity };

    for (let row = 0; row < 9; row++) {
      for (const offset of [0, -width * 0.65 - 16, width * 0.65 + 16, -width - 24, width + 24]) {
        const x = Math.max(minX, Math.min(maxX, label.anchorX! + offset));
        const y = Math.max(minY, Math.min(maxY, label.anchorY! - 72 - row * 48));
        const box = bounds(x, y, width + gap, height + gap);

        const overlap = occupied.reduce(
          /** 重叠面积优先级高于连线长度，确保有空间时宁可错开也不挡操作框或文字。 */
          (area, other) =>
            area +
            Math.max(0, Math.min(box.right, other.right) - Math.max(box.left, other.left)) *
              Math.max(0, Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top)),
          0,
        );

        const score = overlap * 10000 + Math.hypot(x - label.anchorX!, y - label.anchorY!);

        if (score < best.score) best = { x, y, score };
      }
    }

    label.screenX = best.x;
    label.screenY = best.y;
    label.screenScale = scale;
    label.cueHeight = height;
    occupied.push(bounds(best.x, best.y, width, height));
  }
}
