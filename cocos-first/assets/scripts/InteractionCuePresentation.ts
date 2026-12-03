import { usesVideoPresentation, VIDEO_COIN_ICON } from './VideoPresentation.ts';

/** 开局四步使用同一黄色世界箭头，第三步可等待玩家实际领取首轮收益。 */
export interface VideoOpeningGuide {
  id: string;
  order: 1 | 2 | 3 | 4;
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

/** 从真实存货、祭祀记录及已领取收益恢复开局进度，不另存教学标记或改动经营状态。 */
export function videoOpeningGuide(
  state: any,
  datasetRoot?: string,
  unlocks: any[] = [],
): VideoOpeningGuide | null {
  if (!usesVideoPresentation(datasetRoot)) return null;

  const field = state.stations?.find(
    /** 开田后立即交回正常招聘引导，读档时同样不会重新播放四步开局。 */
    (station: any) => station.id === 'u142' && station.active,
  );

  if (field || state.unlockedStages?.includes('build-142')) return null;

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

  if ((supply?.stock || 0) > 0 || (state.ritual?.sequence || 0) > 0 || produced) {
    const point = produced
      ? altar?.cashApproachPoint || altar?.cashPoint
      : altar?.staffPoint || altar?.usePoint;

    return at(produced ? 'collect-revenue' : 'ritual', 3, point, point?.y ?? 2.5);
  }

  if (state.player?.inventory?.includes('cloth')) {
    const point = supply?.inputPoint || supply?.usePoint;

    return at('stock-cloth', 2, point, point?.y ?? 2.5);
  }

  const loom = state.stations?.find(
    /** 首步只引向首台织布机的真实取货位，不增加送棉或割草教程。 */
    (station: any) => station.id === 'u140' && station.active,
  );

  return at('take-cloth', 1, loom?.outputPoint || loom?.usePoint, loom?.y || 0);
}

/** 五个操作提示只读取实际经营点和当前库存，位置不随货物堆叠高度漂移。 */
export function videoInteractionHints(state: any, datasetRoot?: string): any[] {
  if (!usesVideoPresentation(datasetRoot)) return [];

  const cotton = (state.player?.inventory || []).filter(
    /** 提示背上的真实棉花量，不把钱包或布卷计入投料数量。 */
    (product: string) => product === 'cotton',
  ).length;

  const cloth = (state.player?.inventory || []).filter(
    /** 放布提示和投棉分开，携错货物时仍能看清需要送到哪个框。 */
    (product: string) => product === 'cloth',
  ).length;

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
        product,
        text,
        icon,
        kind: 'interaction-cue',
        patience: null,
      });
  };

  if (loom) {
    add(
      'loom-cotton-input',
      loom.inputPoint,
      loom.y || 0,
      'cotton',
      cotton ? `投棉 · 背上${cotton}` : '投棉 · 搬棉到此',
    );

    add(
      'loom-cloth-output',
      loom.outputPoint || loom.usePoint,
      loom.y || 0,
      'cloth',
      loom.stock > 0
        ? `取布 · ${loom.stock}卷`
        : loom.processing
          ? '取布 · 织布中'
          : '取布 · 暂无布料',
    );
  }

  if (supply)
    add(
      'altar-cloth-input',
      supply.inputPoint || supply.usePoint,
      (supply.inputPoint || supply.usePoint)?.y ?? 2.5,
      'cloth',
      cloth ? `放布 · 带${cloth}卷` : `放布 · ${supply.stock || 0}卷`,
    );

  if (altar) {
    const processing = state.ritual?.phase && state.ritual.phase !== 'idle';

    const waitingCash = (state.cashPickups || [])
      .filter(
        /** 只累计当前祭台已落地的可领取金币，钱包和在途收入不重复计算。 */
        (coin: any) => coin.cashierId === altar.id,
      )
      .reduce(
        /** 纸币兼容状态的value字段仍是精确金币金额。 */
        (sum: number, coin: any) => sum + (coin.value || 1),
        0,
      );

    add(
      'altar-service',
      altar.staffPoint || altar.usePoint,
      (altar.staffPoint || altar.usePoint)?.y ?? 2.5,
      'cloth',
      processing ? '祭祀处理中' : '祭祀处理',
    );

    const coinPoint = altar.cashApproachPoint || altar.cashPoint;
    const cashCapacity = state.ritual?.cashCapacity ?? 300;

    const cashText =
      waitingCash >= cashCapacity
        ? `金币 MAX · ${waitingCash}`
        : waitingCash > 0
          ? `领金币 · ${waitingCash}/${cashCapacity}`
          : '领金币 · 暂无';

    add('altar-coin-pickup', coinPoint, coinPoint?.y ?? 2.5, 'cash', cashText, VIDEO_COIN_ICON);
  }

  return hints;
}
