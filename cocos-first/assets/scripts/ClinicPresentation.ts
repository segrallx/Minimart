import type { Point } from './simulation/SimulationTypes.ts';
import { VIDEO_COIN_ICON } from './VideoPresentation.ts';
import { RESTAURANT_CLEAN_ICON } from './RestaurantPresentation.ts';
import type { ClinicState } from './simulation/ClinicSystem.ts';

/** 医馆首轮只复用已有建设、接诊、治疗和清扫点，表现层不推进持久教学阶段。 */
export function clinicOpeningGuide(
  state: { clinic?: ClinicState; unlockedStages?: string[]; hired?: string[] },
  definition?: {
    requiresStage?: string;
    receptionPoint?: Point;
    rooms?: ClinicRoomPresentationDefinition[];
  },
  unlocks: Array<Point & { id: string; complete?: boolean; available?: boolean }> = [],
  jobs: Array<Point & { id: string; hired?: boolean; available?: boolean }> = [],
): (Point & { id: string; build: true; screenEdgeGuide: true; text: string }) | null {
  const clinic = state.clinic;
  const guide = clinic?.openingGuide;

  if (
    !clinic ||
    !guide ||
    !definition ||
    (definition.requiresStage && !state.unlockedStages?.includes(definition.requiresStage))
  )
    return null;

  /** 黄色箭头投向保存的真实业务点，镜头外沿用现有屏边指向能力。 */
  const at = (step: string, point?: Point) =>
    point
      ? {
          ...point,
          y: (point.y || 0) + 0.35,
          id: `guide:clinic-opening-${step}`,
          build: true as const,
          screenEdgeGuide: true as const,
          text: '',
        }
      : null;

  if (guide.phase === 'done') {
    const cleaner = jobs.find(
      /** 首轮手动整理完成后才指招聘，已雇佣的旧档不重复显示这一步经营目标。 */
      (job) => job.id === 'clinic-housekeeper' && !job.hired && job.available,
    );

    return state.hired?.includes('clinic-housekeeper') ? null : at('hire-cleaner', cleaner);
  }

  const rooms = definition.rooms || [];

  const built = clinic.rooms.filter(
    /** 未付款或尚未选择疗法的房间不能承接首次治疗，保持已有建设流程。 */
    (room) => room.built && !room.therapyChoicePending && !!room.therapy,
  );

  if (!built.length) {
    if (
      clinic.rooms.some(
        /** 待选择疗法时由原有选择弹窗接管，不指向未启用的床侧。 */ (room) => room.built,
      )
    )
      return null;

    const pad = unlocks.find(
      /** 直接使用当前可建房间的真实地贴，不重复构造建设前置或价格。 */
      (entry) =>
        !entry.complete &&
        entry.available !== false &&
        rooms.some(/** 作者配置的房间阶段决定建设目标。 */ (room) => room.stageId === entry.id),
    );

    return at('build-room', pad);
  }

  if (guide.phase === 'reception') {
    const dirty = built.find(
      /** 首次治疗失败留下的脏床需先恢复，清扫失败床不会把教学误判为完成。 */
      (room) => room.phase === 'dirty',
    );

    if (dirty)
      return at(
        'recover-room',
        rooms.find(
          /** 恢复箭头只指这一间实际脏房，不推进接诊阶段。 */ (room) => room.id === dirty.id,
        )?.cleanPoint,
      );

    return at('reception', definition.receptionPoint);
  }

  const room = rooms.find(
    /** 治疗和清扫始终绑定首次真实接诊的房间，不跟着其他空床或订单漂移。 */
    (entry) =>
      entry.id === guide.roomId &&
      built.some(/** 读档后该房仍须真正可用。 */ (current) => current.id === entry.id),
  );

  return at(guide.phase, guide.phase === 'clean' ? room?.cleanPoint : room?.servicePoint);
}

/** 仅复用已有垃圾图像，医馆清扫不接入餐厅的顾客、收费或清桌状态。 */
export const CLINIC_CLEAN_ICON = RESTAURANT_CLEAN_ICON;

/** 医馆采用绿色护理标记，与餐盘、原料和工资金币保持清楚区分。 */
export const CLINIC_CARE_ICON =
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">',
      '<rect x="6" y="6" width="52" height="52" rx="14" fill="#dff3d7" ',
      'stroke="#3e8268" stroke-width="3"/>',
      '<path d="M25 15h14v10h10v14H39v10H25V39H15V25h10z" fill="#3e9b72"/>',
      '</svg>',
    ].join(''),
  );

/** 只有已经到床等待或接受治疗的客人躺下，途中、付款及其他章节保持站姿。 */
export function clinicLying(phase?: string): boolean {
  return phase === 'clinic-treat';
}

/** 用角色真实网格的高度中点对准床中心，头部沿逻辑正Z，离床后恢复既有行走变换。 */
export function clinicLyingTransform(
  actor: Point & { yaw?: number },
  halfHeight: number,
): { position: [number, number, number]; rotation: [number, number, number] } {
  const yaw = actor.yaw || 0;

  return {
    position: [
      actor.x - Math.sin(yaw) * halfHeight,
      actor.y ?? 2.35,
      -actor.z + Math.cos(yaw) * halfHeight,
    ],
    rotation: [-90, (-yaw * 180) / Math.PI, 0],
  };
}

/** 治疗百分比只读取模拟层持久进度，非法值归零，不按渲染帧自行累加。 */
export function clinicProgress(value?: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

/** 医馆候诊与卧床等待使用各自真实持久秒数，治疗帧冻结由模拟负责，界面不另走时钟。 */
export function clinicWaitingPatience(
  customer: { phase?: string; wait?: number; clinicBedWait?: number },
  definition?: { waitSeconds?: number; bedWaitSeconds?: number },
): number | null {
  if (customer.phase !== 'clinic-wait' && customer.phase !== 'clinic-treat') return null;

  const waiting = customer.phase === 'clinic-wait';
  const elapsed = waiting ? customer.wait || 0 : customer.clinicBedWait || 0;

  const limit = waiting
    ? (definition?.waitSeconds ?? 30)
    : (definition?.bedWaitSeconds ?? definition?.waitSeconds ?? 30);

  return clinicProgress(1 - elapsed / Math.max(0.01, limit));
}

/** 每房界面只读取这一组持久业务字段，不以墙体或床模型显隐猜测服务状态。 */
export interface ClinicRoomPresentationState {
  id: string;
  phase: string;
  therapy?: 'acupuncture' | 'mummy' | null;
  therapyChoicePending?: boolean;
  customerId?: string | null;
  healingProgress?: number;
  healingActive?: boolean;
  cleanProgress?: number;
  cleaningActive?: boolean;
  cleanerId?: string | null;
  linen?: string;
  cleaned?: boolean;
  hasTrash?: boolean;
}

/** 单房提示使用作者组件编译的世界业务点，调整床位后文字与护理范围一起移动。 */
export interface ClinicRoomPresentationDefinition {
  id: string;
  name?: string;
  stageId?: string;
  stationId?: string;
  cashStationId?: string;
  servicePoint?: Point;
  cleanPoint?: Point;
  bedPoint?: Point;
}

/** 医馆提示保留三态与近身治疗读数；进度主显示由床侧原生三维条负责。 */
export interface ClinicWorldHint extends Point {
  id: string;
  kind: 'clinic-room' | 'clinic-customer' | 'interaction-cue';
  text: string;
  icon?: string;
  product?: string;
  patience: number | null;
}

/** 医馆现金牌只认本区独立设施的真实领币点，不从前两章现金台挑最近目标。 */
interface ClinicHintStation {
  id: string;
  active?: boolean;
  cashApproachPoint?: Point;
  cashPoint?: Point;
}

/** 确认房间已建并且整区开放，避免未来房位提前泄露护理及清洁操作提示。 */
export function clinicRoomVisible(
  state: { stations?: ClinicHintStation[]; unlockedStages?: string[] },
  room: ClinicRoomPresentationDefinition,
): boolean {
  if (room.stageId) return !!state.unlockedStages?.includes(room.stageId);

  return !!state.stations?.some(
    /** 老作者配置未写建设ID时，以同一房间设施的真实启用状态兼容读取。 */
    (station) => station.id === room.stationId && station.active,
  );
}

/** 治疗中的房间保留百分比，离开护理范围时提示继续靠近，脏房则明确需要打扫垃圾。 */
export function clinicRoomText(room: ClinicRoomPresentationState, name: string): string {
  const therapy =
    room.therapy === 'acupuncture' ? '针灸' : room.therapy === 'mummy' ? '木乃伊' : '疗养';

  if (room.therapyChoicePending) return `${name} · 待选疗法`;

  if (room.phase === 'healing') {
    const progress = Math.round(clinicProgress(room.healingProgress) * 100);

    return room.healingActive
      ? `${name} · ${therapy} ${progress}%`
      : `${name} · 靠近${therapy} ${progress}%`;
  }

  if (room.phase === 'dirty') return `${name} · 待打扫`;

  const status = room.customerId ? '已预约' : '空闲';

  return room.therapy ? `${name} · ${therapy}${status}` : `${name} · ${status}`;
}

/** 房态短牌与接诊、收款指示读同一份作者数据，普通商店没有医馆定义时输出为空。 */
export function clinicInteractionHints(
  state: {
    clinic?: { rooms?: ClinicRoomPresentationState[] };
    stations?: ClinicHintStation[];
    unlockedStages?: string[];
    cashPickups?: { cashierId?: string; value?: number }[];
    customers?: { id: string; phase?: string; wait?: number; clinicBedWait?: number }[];
  },
  definition?: {
    requiresStage?: string;
    rooms?: ClinicRoomPresentationDefinition[];
    receptionPoint?: Point;
    waitSeconds?: number;
    bedWaitSeconds?: number;
  },
): ClinicWorldHint[] {
  if (!definition || !state.clinic) return [];

  if (definition.requiresStage && !state.unlockedStages?.includes(definition.requiresStage))
    return [];

  const hints: ClinicWorldHint[] = [];

  /** 固定短牌只标注已有世界点，不回退为原点或从模型枢轴另算坐标。 */
  const add = (id: string, point: Point | undefined, text: string, cash = false): void => {
    if (!point) return;

    hints.push({
      ...point,
      y: (point.y || 0) + 2,
      id,
      kind: 'interaction-cue',
      text,
      product: cash ? 'cash' : 'clinic-care',
      icon: cash ? VIDEO_COIN_ICON : CLINIC_CARE_ICON,
      patience: null,
    });
  };

  add('clinic-reception', definition.receptionPoint, '接诊');

  for (const [index, room] of (definition.rooms || []).entries()) {
    if (!clinicRoomVisible(state, room)) continue;

    const current = state.clinic.rooms?.find(
      /** 房号与数组位置可在地编调整，状态关联始终采用稳定房间ID。 */
      (entry) => entry.id === room.id,
    );

    const point = room.servicePoint || room.bedPoint;

    if (!current || !point) continue;

    const cashSource = room.cashStationId || room.stationId;

    const cash = state.stations?.find(
      /** 门口只认本房真实现金归属，不向前台或隔壁房间借领币点。 */
      (station) => station.id === cashSource && station.active,
    );

    if (
      state.cashPickups?.some(
        /** 只有已落地且能领取的本房金币才显示指示，待付款和在途金额不提前提示。 */
        (coin) => coin.cashierId === cashSource && (coin.value || 0) > 0,
      )
    )
      add(`clinic-cash:${room.id}`, cash?.cashApproachPoint || cash?.cashPoint, '领取金币', true);

    if (current.phase === 'dirty') {
      if ((current.hasTrash ?? true) && !current.cleaningActive && room.cleanPoint)
        hints.push({
          ...room.cleanPoint,
          y: (room.cleanPoint.y || 0) + 2,
          id: `clinic-clean:${room.id}`,
          kind: 'interaction-cue',
          text: '打扫垃圾',
          icon: CLINIC_CLEAN_ICON,
          patience: null,
        });

      continue;
    }

    const number = room.id.match(/(\d+)$/)?.[1] || String(index + 1);
    const name = room.name || `${number.padStart(2, '0')}房`;

    const patient = state.customers?.find(
      /** 房态耐心只取这一床的患者，不使用相邻候诊客人或渲染帧计时。 */
      (entry) => entry.id === current.customerId,
    );

    hints.push({
      ...point,
      // 疗养时为床侧高度5的原生进度条留出投影空间，房态文字不能遮住实际填充。
      y: (point.y || 0) + (current.phase === 'healing' ? 10 : 6),
      id: `clinic-room:${room.id}`,
      kind: 'clinic-room',
      text: clinicRoomText(current, name),
      icon: CLINIC_CARE_ICON,
      patience: patient ? clinicWaitingPatience(patient, definition) : null,
    });
  }

  return hints;
}

/** 医馆客人只显示当前接诊流程，不沿用购物需求数字或餐馆等餐耐心。 */
export function clinicCustomerPresentation(customer: {
  phase?: string;
  clinicRoomId?: string;
  angry?: boolean;
}): {
  text: string;
  icon: string;
} {
  if (customer.angry && customer.phase === 'clinic-exit') return { text: '生气离开', icon: '' };

  const text =
    customer.phase === 'clinic-wait'
      ? '候诊'
      : customer.phase === 'clinic-room'
        ? '去疗愈房'
        : customer.phase === 'clinic-treat'
          ? '疗养中'
          : customer.phase === 'clinic-pay'
            ? '康复 · 离院'
            : '';

  return { text, icon: CLINIC_CARE_ICON };
}
