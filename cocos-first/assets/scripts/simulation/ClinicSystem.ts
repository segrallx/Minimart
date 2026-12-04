import type { Actor, Customer, Point, SimulationContext, Worker } from './SimulationTypes.ts';
import { copy, distance } from './SimulationMath.ts';

export type ClinicTherapy = 'acupuncture' | 'mummy';

/** 六间房分别保存作者点位，床面与玩家操作面不得混用。 */
export interface ClinicRoomDefinition {
  id: string;
  stationId: string;
  stageId?: string;
  bedPoint: Point;
  bedYaw?: number;
  servicePoint: Point;
  serviceArea?: Point[];
  cleanPoint: Point;
  cleanArea?: Point[];
  doorPoint?: Point;
  doorCashPoint?: Point;
  cashStationId?: string;
}

/** 仅显式配置的医馆进入本系统，所有业务坐标均读取作者场景。 */
export interface ClinicDefinition {
  requiresStage: string;
  rooms: ClinicRoomDefinition[];
  cashStationId: string;
  receptionStationId?: string;
  laundryStationId?: string;
  spawnPoint: Point;
  exitPoint: Point;
  waitingPoints: Point[];
  receptionPoint: Point;
  receptionArea?: Point[];
  nurseIdlePoint?: Point;
  housekeeperIdlePoint?: Point;
  paymentPoint: Point;
  depositPoint?: Point;
  paymentWaitingPoints?: Point[];
  laundryPoint: Point;
  linenPoint: Point;
  bounds?: { minX: number; maxX: number; minZ: number; maxZ: number };
  gates?: Array<Point & { id: string; width: number }>;
  receptionJobId?: string;
  nurseJobId?: string;
  housekeeperJobId?: string;
  treatmentSeconds?: number;
  receptionSeconds?: number;
  paymentSeconds?: number;
  cleanSeconds?: number;
  spawnSeconds?: number;
  waitSeconds?: number;
  bedWaitSeconds?: number;
  maxCustomers?: number;
  interactionRadius?: number;
  price?: number;
}

/** 建设资格、疗养、清洁和布草分开保存，避免空房预约与清洁收款互相覆盖。 */
export interface ClinicRoomState {
  id: string;
  built: boolean;
  therapy: ClinicTherapy | null;
  therapyChoicePending: boolean;
  phase: 'empty' | 'healing' | 'dirty';
  customerId: string | null;
  healingProgress: number;
  healingActive: boolean;
  healingUpdatedAt: number;
  cleanProgress: number;
  cleaningActive: boolean;
  cleaningUpdatedAt: number;
  linen: 'clean' | 'dirty' | 'none';
  cleaned: boolean;
  hasTrash: boolean;
  operatorId: string | null;
  cleanerId: string | null;
  cycleNumber: number;
  dirtyCycle: string | null;
  completedTurnovers: number;
  lastWorkAt: number;
  lastCleanAt: number;
}

/** 每位客人的结账与换床独立到达，均完成才提交一次完整周转。 */
export interface ClinicTurnover {
  customerId: string;
  roomId: string;
  paid: boolean;
  cleaned: boolean;
  completed: boolean;
  amount: number;
  abandoned?: boolean;
}

/** 医馆独立保存六房、患者账单和收入，外章客流与结算不进入本账本。 */
export interface ClinicState {
  /** 首次接诊、治疗和清扫各自实际完成后推进，绑定同一患者和房号并永久保存。 */
  openingGuide?: {
    phase: 'reception' | 'treat' | 'clean' | 'done';
    roomId?: string;
    customerId?: string;
  };
  version: 1;
  rooms: ClinicRoomState[];
  nextCustomer: number;
  spawnClock: number;
  roomCursor: number;
  served: number;
  revenue: number;
  angryLeft: number;
  turnovers: number;
  firstTurnover: boolean;
  completed: boolean;
  records: ClinicTurnover[];
  cashDeposits: Array<{
    customerId: string;
    remaining: number;
    roomId?: string;
    sourceStationId?: string;
  }>;
}

/** 配置错误在开局时明确拒绝，避免患者走到无效房间或永久无法完成进度条。 */
export function validateClinicDefinition(definition: ClinicDefinition): void {
  if (!definition.requiresStage || !definition.cashStationId || !definition.rooms.length)
    throw new Error('医馆必须声明区域、现金台和独立房间');

  const ids = definition.rooms.map(
    /** 房号必须稳定且唯一，不能用数组位置作为存档键。 */
    (room) => room.id,
  );

  if (ids.some(/** 空房号不能绑定作者节点。 */ (id) => !id) || new Set(ids).size !== ids.length)
    throw new Error('医馆房号必须非空且唯一');

  const areas = [
    definition.receptionArea,
    ...definition.rooms.flatMap(
      /** 疗养和清洁操作框独立检查，空框不能误当作允许全图操作。 */
      (room) => [room.serviceArea, room.cleanArea],
    ),
  ].filter(
    /** 没有保存多边形的旧作者配置继续使用距离接触。 */
    (area): area is Point[] => area !== undefined,
  );

  if (areas.some(/** 有效接触范围至少需要三个顶点。 */ (area) => area.length < 3))
    throw new Error('医馆交互区域至少需要三个顶点');

  for (const key of [
    'treatmentSeconds',
    'receptionSeconds',
    'paymentSeconds',
    'cleanSeconds',
    'spawnSeconds',
    'waitSeconds',
    'bedWaitSeconds',
    'interactionRadius',
  ] as const) {
    const value = definition[key];

    if (value !== undefined && (!Number.isFinite(value) || value <= 0))
      throw new Error(`医馆 ${key} 必须为有限正数`);
  }

  for (const key of ['price'] as const) {
    const value = definition[key];

    if (value !== undefined && (!Number.isSafeInteger(value) || value <= 0))
      throw new Error(`医馆 ${key} 必须为正整数`);
  }

  for (const point of [
    definition.spawnPoint,
    definition.exitPoint,
    definition.receptionPoint,
    definition.paymentPoint,
    definition.laundryPoint,
    definition.linenPoint,
    ...definition.waitingPoints,
    ...(definition.receptionArea || []),
    ...areas.flat(),
    ...(definition.paymentWaitingPoints || []),
    ...definition.rooms.flatMap(
      /** 取床、治疗和清洁点都必须是作者保存的有限坐标。 */
      (room) => [
        room.bedPoint,
        room.servicePoint,
        room.cleanPoint,
        room.doorCashPoint || room.doorPoint,
      ],
    ),
    ...[definition.depositPoint].filter(
      /** 可选独立付款点未配置时沿用现金台顾客站位。 */ (point): point is Point => !!point,
    ),
  ])
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.z))
      throw new Error('医馆业务点必须使用有限坐标');
}

/** 独立医馆接待、近身疗养和离院结算复用底层寻路与金币表现，不复用外章客流。 */
export class ClinicSystem {
  readonly game: SimulationContext;

  /** 医馆只持有当前关卡门面，旧关没有配置时不创建本章状态。 */
  constructor(game: SimulationContext) {
    this.game = game;

    if (this.definition) validateClinicDefinition(this.definition);
  }

  /** 每次读取当前配置，支持作者保存后的布局而不缓存旧点位。 */
  get definition(): ClinicDefinition | undefined {
    return (this.game.levelDefinition as unknown as { clinic?: ClinicDefinition }).clinic;
  }

  /** 旧档幂等补齐新章字段，不能清空钱包、预约、治疗进度或在途物品。 */
  get state(): ClinicState | undefined {
    const definition = this.definition;

    if (!definition || !this.game.state) return undefined;

    const state = (this.game.state.clinic ??= {
      version: 1,
      rooms: [],
      nextCustomer: 1,
      spawnClock: definition.spawnSeconds ?? 6,
      roomCursor: 0,
      served: 0,
      revenue: 0,
      angryLeft: 0,
      turnovers: 0,
      firstTurnover: false,
      completed: false,
      records: [],
      cashDeposits: [],
    }) as ClinicState;

    state.records ??= [];
    state.cashDeposits ??= [];

    for (const room of definition.rooms)
      if (
        !state.rooms.some(/** 位置变更不改变房号对应的历史状态。 */ (entry) => entry.id === room.id)
      )
        state.rooms.push({
          id: room.id,
          built: false,
          therapy: null,
          therapyChoicePending: false,
          phase: 'empty',
          customerId: null,
          healingProgress: 0,
          healingActive: false,
          healingUpdatedAt: -1,
          cleanProgress: 0,
          cleaningActive: false,
          cleaningUpdatedAt: -1,
          linen: 'none',
          cleaned: true,
          hasTrash: false,
          operatorId: null,
          cleanerId: null,
          cycleNumber: 0,
          dirtyCycle: null,
          completedTurnovers: 0,
          lastWorkAt: -1,
          lastCleanAt: -1,
        });

    for (const room of state.rooms) {
      if (room.therapy === undefined && room.therapyChoicePending === undefined) {
        const definition = this.roomDefinition(room.id);
        const previouslyBuilt = room.built || !!this.game.station(definition?.stationId)?.active;

        room.therapy = previouslyBuilt ? 'acupuncture' : null;
        room.therapyChoicePending = false;
      } else {
        room.therapy ??= null;
        room.therapyChoicePending ??= false;
      }
    }

    if (!state.openingGuide) {
      const successful = state.records.find(
        /** 旧档已成功清扫的治疗记录足以结束教学，不要求玩家再重复做一轮。 */
        (record) => !record.abandoned && record.cleaned,
      );

      const current = state.records.find(
        /** 尚未清扫的有效预约用于恢复治疗中或待打扫的原步骤。 */
        (record) =>
          !record.abandoned &&
          !record.cleaned &&
          state.rooms.some(
            /** 当前患者必须仍占该房或已留下自己的待清扫床位。 */
            (room) =>
              room.customerId === record.customerId || room.dirtyCycle === record.customerId,
          ),
      );

      const room =
        current &&
        state.rooms.find(
          /** 旧档关联使用真实房号，不能拿另一房的脏床冒充首轮已治疗。 */
          (entry) => entry.id === current.roomId,
        );

      state.openingGuide =
        successful || state.firstTurnover || state.turnovers > 0
          ? { phase: 'done' }
          : current
            ? {
                phase: room?.dirtyCycle === current.customerId ? 'clean' : 'treat',
                roomId: current.roomId,
                customerId: current.customerId,
              }
            : { phase: 'reception' };
    }

    return state;
  }

  /** 每次返回房号顺序中首个已建待选房，刷新页面仍沿用存档中的待选状态。 */
  get pendingTherapyChoice(): ClinicRoomDefinition | null {
    if (!this.active) return null;

    return (
      this.definition!.rooms.find(
        /** 只有真实付清建设且尚未选择名称的房间才进入弹层。 */
        (definition) =>
          this.state!.rooms.some(
            /** 独立房态防止一房的选择误覆盖其它房间。 */
            (room) => room.id === definition.id && room.built && room.therapyChoicePending,
          ),
      ) || null
    );
  }

  /** 选择只保存疗法名称，不扣款或改治疗时长；锁房、重复选择和未知名称全部拒绝。 */
  chooseTherapy(roomId: string, therapy: ClinicTherapy): boolean {
    if (!this.active || !['acupuncture', 'mummy'].includes(therapy)) return false;

    const definition = this.roomDefinition(roomId);

    const room = this.state!.rooms.find(
      /** 查找当前房间自己的待选记录，不能把选项应用到最近房间。 */
      (entry) => entry.id === roomId,
    );

    if (
      !definition ||
      !room?.built ||
      !room.therapyChoicePending ||
      room.therapy ||
      !this.game.station(definition.stationId)?.active
    )
      return false;

    room.therapy = therapy;
    room.therapyChoicePending = false;

    this.game._emit(
      'clinic-therapy-chosen',
      therapy === 'acupuncture' ? '已选择针灸疗法' : '已选择木乃伊疗法',
      { roomId, therapy },
    );

    return true;
  }

  /** 只有同一个真实区域建设阶段完成后，才允许客流、后勤和房间营业。 */
  get active(): boolean {
    return (
      !!this.definition && this.game.state.unlockedStages.includes(this.definition.requiresStage)
    );
  }

  /** 第二房需要首轮收费和清洁都完成，其它真实建设沿用配置中的直接前置。 */
  canUnlockStage(id: string): boolean {
    return id !== 'build-clinic-room-02' || !!this.state?.firstTurnover;
  }

  /** 医馆设施不走通用货架售货或玩家收银动作，避免一件物料被两套业务消费。 */
  isClinicStation(id: string): boolean {
    const definition = this.definition;

    return (
      !!definition &&
      [
        definition.cashStationId,
        definition.receptionStationId,
        definition.laundryStationId,
        ...definition.rooms.map(
          /** 每个房间设施均由本系统处理预约和服务。 */ (room) => room.stationId,
        ),
      ].includes(id)
    );
  }

  /** 重开或读档只清临时显示，不让房间已完成的治疗或整理回到零。 */
  resetInteraction(): void {
    if (!this.game.state) return;

    for (const room of this.state?.rooms || []) {
      room.healingActive = false;
      room.cleaningActive = false;
      room.cleaningUpdatedAt = -1;
    }
  }

  /** 对编辑后失效的房间预约保守释放，在途服务与已发生收费仍按各自唯一归属恢复。 */
  afterLoad(): void {
    const state = this.state;

    if (!state) return;

    const customers = this.patients();

    for (const room of state.rooms) {
      room.healingActive = false;
      room.cleaningActive = false;
      room.cleaningUpdatedAt = -1;
      room.hasTrash = room.phase === 'dirty';
      room.healingUpdatedAt = -1;
      room.lastWorkAt = -1;
      room.lastCleanAt = -1;

      if (
        room.customerId &&
        !customers.some(
          /** 已有患者才可保留预约，不用重载重新生成另一名患者。 */
          (customer) => customer.id === room.customerId,
        )
      ) {
        room.customerId = null;

        if (room.phase === 'healing') {
          room.phase = 'dirty';
          room.linen = 'dirty';
          room.cleaned = false;
          room.hasTrash = true;
        }
      }
    }

    for (const customer of customers) {
      customer.clinicLastServiceAt = -1;
      customer.clinicAtPayment = false;
      customer.clinicAtReception = false;

      customer.clinicBedWait = Number.isFinite(customer.clinicBedWait)
        ? Math.max(0, customer.clinicBedWait)
        : 0;

      if (customer.phase === 'clinic-pay') {
        customer.path = [];
        customer.target = null;

        if (customer.clinicPaymentCreated || customer.clinicAbandoned || customer.angry)
          customer.phase = 'clinic-exit';
      }

      if (customer.phase === 'clinic-treat') {
        const room = this.roomDefinition(customer.clinicRoomId);

        if (room) {
          customer.x = room.bedPoint.x;
          customer.z = room.bedPoint.z;
          customer.y = room.bedPoint.y ?? 2.35;
        }
      }
    }

    for (const deposit of state.cashDeposits) {
      if (deposit.sourceStationId && deposit.sourceStationId !== this.definition!.cashStationId)
        continue;

      const roomId =
        deposit.roomId ||
        state.records.find(
          /** 旧版前台待出币账本仍可由唯一患者账单追溯所属房间。 */
          (record) => record.customerId === deposit.customerId,
        )?.roomId ||
        customers.find(
          /** 尚在院内的旧客人补充缺失账单的房号，不重新产生收入。 */
          (customer) => customer.id === deposit.customerId,
        )?.clinicRoomId;

      const room = this.roomDefinition(roomId);

      deposit.roomId = roomId;
      deposit.sourceStationId = room?.stationId || this.definition!.cashStationId;
    }

    const legacyRoom = this.definition!.rooms.find(
      /** 旧前台散币无法追溯患者时，保守归并至首个已建房门口并保留标记。 */
      (room) => this.game.station(room.stationId)?.active,
    );

    if (legacyRoom)
      for (const coin of this.game.state.cashPickups) {
        if (coin.cashierId !== this.definition!.cashStationId) continue;

        coin.cashierId = legacyRoom.stationId;
        coin.clinicLegacyCash = true;
      }

    for (const room of this.definition!.rooms) {
      const station = this.game.station(room.stationId);

      if (station) this.game._cashSlotLayout(station);
    }
  }

  /** 统一按稳定房号读取作者点，未知房号保持为空而不回退到第一张床。 */
  private roomDefinition(id: string): ClinicRoomDefinition | undefined {
    return this.definition?.rooms.find(/** 原生作者和存档由房号关联。 */ (room) => room.id === id);
  }

  /** 只获取医馆患者，餐馆和其它关卡的顾客不占本章容量。 */
  private patients(): Customer[] {
    return this.game.state.customers.filter(
      /** 医馆明确持有自己的患者标记。 */ (customer) => customer.clinic,
    );
  }

  /** 多边形包含边缘并支持凹形，运行范围与Creator保存的操作框一致。 */
  private insideArea(point: Point, corners: Point[]): boolean {
    let inside = false;

    for (let index = 0; index < corners.length; index++) {
      const a = corners[index];
      const b = corners[(index + 1) % corners.length];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const length = dx * dx + dz * dz;

      const t = length
        ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.z - a.z) * dz) / length))
        : 0;

      if ((point.x - a.x - t * dx) ** 2 + (point.z - a.z - t * dz) ** 2 <= 1e-12) return true;

      if (a.z > point.z !== b.z > point.z && point.x < a.x + ((point.z - a.z) * dx) / dz)
        inside = !inside;
    }

    return inside;
  }

  /** 作者操作框优先于旧半径，仍要求同层且无遮挡，不隔墙执行服务。 */
  private contact(actor: Point, point: Point, area?: Point[]): boolean {
    return (
      (area?.length
        ? this.insideArea(actor, area)
        : distance(actor, point) <= (this.definition!.interactionRadius ?? 2.1)) &&
      Math.abs((actor.y || 0) - (point.y || 0)) <= 1.5 &&
      this.game._clearLine(actor, point, 0.05)
    );
  }

  /** 前台只使用接诊操作区，旧前台收费点不再承担任何自动扣款或收款。 */
  private receptionContact(actor: Actor): boolean {
    return this.contact(actor, this.definition!.receptionPoint, this.definition!.receptionArea);
  }

  /** 寻路失败时留在原地等待，不能在导航不可达时远程服务或瞬移患者。 */
  private travel(actor: Actor | Customer, point: Point, dt: number): boolean {
    const floor = { x: point.x, y: 0, z: point.z };

    if (distance(actor, floor) <= 0.4) {
      actor.moving = false;
      actor.path = [];
      actor.target = null;

      return true;
    }

    if (!actor.target || distance(actor.target, floor) > 0.01 || !actor.path?.length)
      this.game._go(actor, floor);

    const before = { x: actor.x, z: actor.z };

    this.game._walk(actor, dt, actor.speed ?? this.game.config.customerSpeed ?? 9);
    actor.moving = distance(before, actor) > 0.001;

    return distance(actor, floor) <= 0.4;
  }

  /** 每间床只有自己建设完成后才营业，反复读档不重置已治疗或待清理状态。 */
  private syncBuiltRooms(): void {
    const state = this.state!;

    for (const definition of this.definition!.rooms) {
      const room = state.rooms.find(
        /** 房间建设与床位状态通过稳定房号绑定。 */
        (entry) => entry.id === definition.id,
      )!;

      if (room.built || !this.game.station(definition.stationId)?.active) continue;

      room.built = true;
      room.linen = 'clean';

      const owner =
        definition.stageId ||
        this.game.levelDefinition.stages.find(
          /** 兼容旧作者未保存stageId时的真实设施建设归属。 */
          (stage) => stage.stations.includes(definition.stationId),
        )?.id;

      const initial = owner
        ? this.game.levelDefinition.initialUnlockedStages.includes(owner)
        : !!this.game.levelDefinition.stations.find(
            /** 无独立建设阶段的初始化床位沿用其初始开放状态。 */
            (station) => station.id === definition.stationId,
          )?.active;

      if (initial || room.therapy) {
        room.therapy ??= 'acupuncture';
        room.therapyChoicePending = false;
      } else room.therapyChoicePending = true;
    }
  }

  /** 解锁即允许首客从原生入口候诊，后续沿正常节奏和候诊容量，不给未建房预约床位。 */
  private spawn(dt: number): void {
    const definition = this.definition!;
    const state = this.state!;

    const open = state.rooms.filter(
      /** 未选疗法仍不计可用床位，区域开放后的候诊容量由真实排队点单独提供。 */
      (room) => room.built && !room.therapyChoicePending && !!room.therapy,
    );

    state.spawnClock += dt;
    const patients = this.patients();
    const firstArrival = state.nextCustomer === 1 && !patients.length;

    const limit = Math.min(
      definition.maxCustomers ?? 9,
      open.length + definition.waitingPoints.length,
    );

    if (
      (!firstArrival && state.spawnClock < (definition.spawnSeconds ?? 6)) ||
      patients.length >= limit ||
      patients.filter(
        /** 候诊人数不能超过保存的真实排队点。 */
        (customer) => customer.phase === 'clinic-wait',
      ).length >= definition.waitingPoints.length ||
      patients.some(
        /** 入口有人时延迟下一名入院，不让同帧角色叠在门口。 */
        (customer) => distance(customer, definition.spawnPoint) < 3,
      )
    )
      return;

    state.spawnClock = 0;

    const patient: Customer = {
      id: `clinic-customer-${state.nextCustomer++}`,
      ...copy(definition.spawnPoint),
      y: 0,
      yaw: 0,
      phase: 'clinic-wait',
      clinic: true,
      clinicRoomId: null,
      clinicPaymentCreated: false,
      clinicPaymentProgress: 0,
      clinicReceptionProgress: 0,
      clinicLastServiceAt: -1,
      clinicBedWait: 0,
      clinicBill: definition.price ?? 30,
      enteredAt: this.game.state.time,
      wait: 0,
      desired: 0,
      demand: null,
      basket: [],
      inventory: [],
      path: [],
      target: null,
    };

    this.game.state.customers.push(patient);
    this.game._emit('clinic-arrival', '顾客来到医馆候诊', { customerId: patient.id });
  }

  /** 空床按轮询选择，让后来建设的房间也能得到真实客流。 */
  private emptyRoom(): ClinicRoomState | undefined {
    const state = this.state!;

    for (let offset = 0; offset < this.definition!.rooms.length; offset++) {
      const index = (state.roomCursor + offset) % this.definition!.rooms.length;

      const room = state.rooms.find(
        /** 使用稳定房号而不是状态数组顺序。 */
        (entry) => entry.id === this.definition!.rooms[index].id,
      )!;

      if (
        room.built &&
        !room.therapyChoicePending &&
        room.therapy &&
        room.phase === 'empty' &&
        !room.customerId &&
        room.linen === 'clean'
      ) {
        state.roomCursor = (index + 1) % this.definition!.rooms.length;

        return room;
      }
    }

    return undefined;
  }

  /** 接诊员与玩家只在前台为候诊顾客分房，不再承担康复收费。 */
  private reception(actor: Actor, dt: number): boolean {
    const definition = this.definition!;
    const patients = this.patients();

    if (!this.receptionContact(actor)) return false;

    const patient = patients.find(
      /** 接诊顺序由到院顺序决定，不跳过前面的候诊者。 */
      (customer) => customer.phase === 'clinic-wait' && customer.clinicAtReception,
    );

    if (
      !patient ||
      !this.state!.rooms.some(
        /** 无空床时不能先办手续预占锁定房。 */
        (room) =>
          room.built &&
          !room.therapyChoicePending &&
          !!room.therapy &&
          room.phase === 'empty' &&
          !room.customerId &&
          room.linen === 'clean',
      )
    )
      return false;

    if (patient.clinicLastServiceAt === this.game.state.time) return true;

    patient.clinicLastServiceAt = this.game.state.time;
    patient.clinicReceptionProgress += dt;
    actor.working = true;

    if (patient.clinicReceptionProgress + 1e-8 < (definition.receptionSeconds ?? 2)) return true;

    const room = this.emptyRoom();

    if (!room) return true;

    room.customerId = patient.id;
    room.cycleNumber++;
    patient.clinicRoomId = room.id;
    patient.phase = 'clinic-room';
    patient.path = [];
    patient.target = null;

    this.state!.records.push({
      customerId: patient.id,
      roomId: room.id,
      paid: false,
      cleaned: false,
      completed: false,
      amount: 0,
    });

    if (this.state!.openingGuide?.phase === 'reception')
      this.state!.openingGuide = { phase: 'treat', roomId: room.id, customerId: patient.id };

    this.workerCycle(actor, `clinic:admit:${patient.id}`);

    this.game._emit('clinic-admitted', '接诊完成，顾客前往疗愈房', {
      customerId: patient.id,
      roomId: room.id,
      operatorId: actor.id,
    });

    return true;
  }

  /** 患者实际入床后才疗养，离床到本房门口自动放币，再从本章出口离开。 */
  private customers(dt: number, controlsLocked: boolean): void {
    let waitingIndex = 0;

    for (const patient of this.patients()) {
      patient.moving = false;

      if (patient.phase === 'clinic-exit') {
        if (this.travel(patient, this.definition!.exitPoint, dt)) patient.remove = true;

        continue;
      }

      if (patient.phase === 'clinic-wait') {
        const point = this.definition!.waitingPoints[waitingIndex++] || this.definition!.spawnPoint;

        patient.clinicAtReception = this.travel(patient, point, dt);
        patient.wait += dt;

        if (patient.wait + 1e-8 >= (this.definition!.waitSeconds ?? 30))
          this.abandon(patient, 'waiting-timeout');

        continue;
      }

      if (patient.phase === 'clinic-treat') {
        const definition = this.roomDefinition(patient.clinicRoomId);

        const room = this.state!.rooms.find(
          /** 卧床耐心只属于当前床上的真实患者，不能跨房复用其它人的治疗标记。 */
          (entry) => entry.id === patient.clinicRoomId && entry.customerId === patient.id,
        );

        if (!definition || !room || room.phase !== 'healing') continue;

        patient.clinicBedWait ??= 0;
        const nurseWorked = room.healingUpdatedAt === this.game.state.time;

        const playerWillWork =
          !controlsLocked &&
          this.contact(this.game.state.player, definition.servicePoint, definition.serviceArea);

        // 玩家交互在本系统之后执行，因此使用同一真实操作框判断本帧是否会获得疗养。
        if (!nurseWorked && !playerWillWork) patient.clinicBedWait += dt;

        if (
          patient.clinicBedWait + 1e-8 >=
          (this.definition!.bedWaitSeconds ?? this.definition!.waitSeconds ?? 30)
        )
          this.abandon(patient, 'bed-timeout', room);

        continue;
      }

      if (patient.phase === 'clinic-pay') {
        if (patient.clinicPaymentCreated || patient.clinicAbandoned || patient.angry) {
          patient.phase = 'clinic-exit';
          patient.path = [];
          patient.target = null;

          continue;
        }

        const room = this.roomDefinition(patient.clinicRoomId);
        const deposit = room && (room.doorCashPoint || room.doorPoint);

        if (deposit && this.travel(patient, deposit, dt)) this.pay(patient);

        continue;
      }

      if (patient.phase !== 'clinic-room') continue;

      const definition = this.roomDefinition(patient.clinicRoomId);

      const room = this.state!.rooms.find(
        /** 入房必须继续持有该房的独占预约。 */
        (entry) => entry.id === patient.clinicRoomId && entry.customerId === patient.id,
      );

      if (!definition || !room) continue;

      if (this.travel(patient, definition.servicePoint, dt)) {
        patient.x = definition.bedPoint.x;
        patient.z = definition.bedPoint.z;
        patient.y = definition.bedPoint.y ?? 2.35;
        patient.yaw = definition.bedYaw ?? 0;
        patient.phase = 'clinic-treat';
        patient.clinicBedWait ??= 0;
        room.phase = 'healing';
        room.healingProgress = 0;

        this.game._emit('clinic-entered-room', '顾客已入床，靠近开始疗养', {
          customerId: patient.id,
          roomId: room.id,
        });
      }
    }

    this.game.state.customers = this.game.state.customers.filter(
      /** 医馆与餐馆都只在真正走到出口后移除角色。 */ (customer) => !customer.remove,
    );
  }

  /** 候诊与床上断疗超时都真实离院，躺过的床留下垃圾且不产生收入或成功周转。 */
  private abandon(
    patient: Customer,
    reason: 'waiting-timeout' | 'bed-timeout',
    room?: ClinicRoomState,
  ): void {
    if (patient.clinicAbandoned) return;

    patient.angry = true;
    patient.clinicAbandoned = true;
    patient.clinicAbandonReason = reason;
    patient.phase = 'clinic-exit';
    patient.path = [];
    patient.target = null;
    patient.clinicAtReception = false;
    patient.clinicAtPayment = false;
    this.state!.angryLeft++;

    if (this.state!.openingGuide?.customerId === patient.id)
      this.state!.openingGuide = { phase: 'reception' };

    if (room) {
      const definition = this.roomDefinition(room.id)!;

      patient.x = definition.servicePoint.x;
      patient.z = definition.servicePoint.z;
      patient.y = 0;
      room.customerId = null;
      room.phase = 'dirty';
      room.cleaned = false;
      room.hasTrash = true;
      room.linen = 'dirty';
      room.cleanProgress = 0;
      room.cleaningActive = false;
      room.cleaningUpdatedAt = -1;
      room.healingActive = false;
      room.healingUpdatedAt = -1;
      room.operatorId = null;
      room.cleanerId = null;
      room.dirtyCycle = patient.id;

      const record = this.state!.records.find(
        /** 未完成的账单保留放弃标记，清扫不能把这次失败服务补成成功收入。 */
        (entry) => entry.customerId === patient.id,
      );

      if (record) record.abandoned = true;
    }

    this.game._emit(
      'clinic-angry',
      room ? '患者等候疗养太久，生气离院' : '候诊太久，顾客生气离开',
      {
        customerId: patient.id,
        roomId: room?.id,
        reason,
        waited: room ? patient.clinicBedWait : patient.wait,
        limit: room
          ? (this.definition!.bedWaitSeconds ?? this.definition!.waitSeconds ?? 30)
          : (this.definition!.waitSeconds ?? 30),
        from: { id: patient.id, x: patient.x, y: patient.y || 0, z: patient.z },
      },
    );
  }

  /** 玩家或护士必须一直在床侧，进度保留但远离时不再自行倒计时。 */
  private heal(actor: Actor, definition: ClinicRoomDefinition, dt: number): boolean {
    const room = this.state!.rooms.find(
      /** 服务仅对本房当前患者生效。 */
      (entry) => entry.id === definition.id,
    )!;

    const patient = this.patients().find(
      /** 预约路上或离床后都不出现治疗进度。 */
      (entry) => entry.id === room.customerId && entry.phase === 'clinic-treat',
    );

    if (
      !patient ||
      room.phase !== 'healing' ||
      !this.contact(actor, definition.servicePoint, definition.serviceArea)
    )
      return false;

    room.healingActive = true;
    room.healingUpdatedAt = this.game.state.time;
    room.operatorId = actor.id;
    actor.working = true;

    if (room.lastWorkAt === this.game.state.time) return true;

    room.lastWorkAt = this.game.state.time;

    room.healingProgress = Math.min(
      1,
      room.healingProgress + dt / (this.definition!.treatmentSeconds ?? 4),
    );

    if (room.healingProgress + 1e-8 >= 1) this.finishHealing(patient, room, actor);

    return true;
  }

  /** 疗养结束立即留下垃圾，患者先去本房门口放币，房间必须另行打扫。 */
  private finishHealing(patient: Customer, room: ClinicRoomState, actor?: Actor): void {
    room.healingProgress = 1;
    room.healingActive = false;
    room.phase = 'dirty';
    room.linen = 'dirty';
    room.cleaned = false;
    room.hasTrash = true;
    room.cleanProgress = 0;
    room.cleaningActive = false;
    room.cleaningUpdatedAt = -1;
    room.customerId = null;
    room.dirtyCycle = patient.id;
    patient.phase = 'clinic-pay';
    const bedside = this.roomDefinition(room.id)!.servicePoint;

    patient.x = bedside.x;
    patient.z = bedside.z;
    patient.y = 0;
    patient.clinicAtPayment = false;
    patient.path = [];
    patient.target = null;

    const guide = this.state!.openingGuide;

    if (guide?.phase === 'treat' && guide.customerId === patient.id && guide.roomId === room.id)
      guide.phase = 'clean';

    const operator = actor || this.actor(room.operatorId);

    if (operator) this.workerCycle(operator, `clinic:heal:${patient.id}`);

    this.game._emit('clinic-healed', '疗养完成，顾客前往本房门口放下金币', {
      customerId: patient.id,
      roomId: room.id,
      amount: patient.clinicBill,
    });
  }

  /** 顾客实际走到所属房门后自动放币，先提交幂等账单再生成本房金币。 */
  private pay(patient: Customer): void {
    if (patient.clinicPaymentCreated || patient.clinicAbandoned || patient.angry) return;

    const room = this.roomDefinition(patient.clinicRoomId);
    const station = room && this.game.station(room.stationId);

    if (!station?.active) return;

    const state = this.state!;
    const amount = patient.clinicBill;

    patient.clinicPaymentCreated = true;
    patient.phase = 'clinic-exit';
    patient.path = [];
    patient.target = null;
    state.served++;
    state.revenue += amount;

    const record = state.records.find(
      /** 付款和清洁通过同一患者账单合并周转。 */
      (entry) => entry.customerId === patient.id,
    );

    if (record) {
      record.paid = true;
      record.amount = amount;
    }

    state.cashDeposits.push({
      customerId: patient.id,
      remaining: amount,
      roomId: patient.clinicRoomId,
      sourceStationId: station.id,
    });

    const completed = this.commitTurnovers();

    this.settleCash();

    this.game._emit('clinic-paid', '顾客在本房门口放下金币后离院', {
      customerId: patient.id,
      roomId: patient.clinicRoomId,
      cashSource: station.id,
      from: { id: patient.id, x: patient.x, y: patient.y || 0, z: patient.z },
      amount,
    });

    if (completed) this.emitCompletion();
  }

  /** 先保存待出币余款再逐枚提交现金，任何落币事件内存档都能继续剩余金额。 */
  private settleCash(): void {
    const state = this.state!;

    for (const deposit of state.cashDeposits) {
      const roomId =
        deposit.roomId ||
        state.records.find(
          /** 兼容旧版没有出币来源字段的已记账余款。 */
          (record) => record.customerId === deposit.customerId,
        )?.roomId;

      const source =
        deposit.sourceStationId ||
        this.roomDefinition(roomId)?.stationId ||
        this.definition!.cashStationId;

      const station = this.game.station(source);

      if (!station?.active) continue;

      const room =
        this.roomDefinition(roomId) ||
        this.definition!.rooms.find(
          /** 兼容只有来源设施而没有房号的待出币记录。 */ (entry) => entry.stationId === source,
        );

      const origin = room?.doorCashPoint || room?.doorPoint || station.cashPoint || station;
      const cashSnapshot = { ...station, x: origin.x, z: origin.z };

      while (deposit.remaining > 0) {
        deposit.remaining--;
        this.game._spawnCash(1, cashSnapshot);
      }
    }

    state.cashDeposits = state.cashDeposits.filter(
      /** 只保留尚未在真实现金台生成的钱，已到账部分不因读档再生。 */
      (deposit) => deposit.remaining > 0,
    );
  }

  /** 清洁也要求床侧持续停留，完成后独立恢复这间房，不借用餐桌或外章补给。 */
  private clean(actor: Actor, definition: ClinicRoomDefinition, dt: number): boolean {
    const state = this.state!;

    const room = state.rooms.find(
      /** 只修改当前房间，不清理邻房或提前释放占用床。 */
      (entry) => entry.id === definition.id,
    )!;

    if (
      room.phase !== 'dirty' ||
      (actor.id !== this.game.state.player.id && this.needsOpeningClean(room)) ||
      !this.contact(actor, definition.cleanPoint, definition.cleanArea)
    )
      return false;

    room.cleaningActive = true;
    room.cleaningUpdatedAt = this.game.state.time;

    if (room.lastCleanAt === this.game.state.time) return true;

    room.lastCleanAt = this.game.state.time;

    room.cleanProgress = Math.min(
      1,
      room.cleanProgress + dt / (this.definition!.cleanSeconds ?? 2),
    );

    room.cleanerId = actor.id;
    actor.working = true;

    if (room.cleanProgress + 1e-8 < 1) return true;

    room.cleaned = true;
    room.hasTrash = false;
    room.linen = 'clean';
    room.phase = 'empty';
    room.healingProgress = 0;
    room.healingActive = false;
    room.cleanProgress = 0;
    room.cleaningActive = false;
    room.cleanerId = null;
    room.operatorId = null;

    const record = state.records.find(
      /** 收费与清洁关联同一离床患者，顺序可交换。 */
      (entry) => entry.customerId === room.dirtyCycle,
    );

    if (record) record.cleaned = true;

    const cycle = room.dirtyCycle;

    const guide = state.openingGuide;

    if (guide?.phase === 'clean' && guide.roomId === room.id && guide.customerId === cycle)
      guide.phase = 'done';

    room.dirtyCycle = null;
    const completed = this.commitTurnovers();

    this.workerCycle(actor, `clinic:clean:${cycle}`);

    this.game._emit('clinic-cleaned', '疗愈房清理完成，可以再次接客', {
      roomId: room.id,
      operatorId: actor.id,
    });

    if (completed) this.emitCompletion();

    return true;
  }

  /** 只有同一轮账单和换床都已完成，才更新首房教学和章节目标。 */
  private commitTurnovers(): boolean {
    const state = this.state!;

    for (const record of state.records) {
      if (record.completed || record.abandoned || !record.paid || !record.cleaned) continue;

      record.completed = true;
      state.turnovers++;
      state.firstTurnover = true;

      const room = state.rooms.find(
        /** 周转归属回到稳定房号，不按当前在床患者计数。 */
        (entry) => entry.id === record.roomId,
      );

      if (room) room.completedTurnovers++;
    }

    if (
      !state.completed &&
      state.turnovers >= 12 &&
      state.rooms.every(
        /** 每间房都必须真实营业，不能用单房重复刷满本章目标。 */
        (room) => room.built && room.completedTurnovers > 0,
      )
    ) {
      state.completed = true;

      return true;
    }

    return false;
  }

  /** 先提交周转与员工完整任务，再发送章节反馈，事件内存档不会漏记疲劳。 */
  private emitCompletion(): void {
    this.game._emit('clinic-complete', '六房医馆经营目标完成，继续接待顾客', {
      turnovers: this.state!.turnovers,
    });
  }

  /** 玩家和员工由同一ID查找，临时任务只保存ID而不把角色对象复制进存档。 */
  private actor(id?: string | null): Actor | undefined {
    return this.game.state.player.id === id
      ? this.game.state.player
      : this.game.state.workers.find(
          /** 员工对象始终取本局唯一实例。 */ (worker) => worker.id === id,
        );
  }

  /** 三种岗位都按稳定服务事务计一次共享疲劳，休息员工不继续提交工作。 */
  private workerCycle(actor: Actor, cycleId: string): void {
    if (!actor.jobId) return;

    const worker = actor as Worker;

    if (this.game.workerFatigueSystem?.isResting(worker)) {
      worker.clinicPendingCycles ??= [];

      if (!worker.clinicPendingCycles.includes(cycleId)) worker.clinicPendingCycles.push(cycleId);

      return;
    }

    this.game.workerFatigueSystem?.recordCycle(worker, cycleId);
  }

  /** 玩家靠近操作面即可显示并推进疗养或清理进度，不要求背负任何补给。 */
  interact(dt: number): boolean {
    if (!this.active || this.game.state.paused) return false;

    const player = this.game.state.player;

    if (this.reception(player, dt)) return true;

    for (const room of this.definition!.rooms)
      if (this.heal(player, room, dt) || this.clean(player, room, dt)) return true;

    return false;
  }

  /** 护理员真实走到床侧持续治疗，患者、进度和疲劳均与玩家服务共用。 */
  private nurse(worker: Worker, dt: number): void {
    const patient = this.patients().find(
      /** 优先服务最早入床且仍未完成疗养的患者。 */
      (entry) =>
        entry.phase === 'clinic-treat' &&
        this.state!.rooms.some(
          /** 已经变脏或失去预约的旧角色标记不能让护理员继续占床。 */
          (room) =>
            room.id === entry.clinicRoomId &&
            room.built &&
            room.phase === 'healing' &&
            room.customerId === entry.id,
        ),
    );

    if (!patient) {
      this.idle(worker, this.definition!.nurseIdlePoint, dt);

      return;
    }

    const room = this.roomDefinition(patient.clinicRoomId)!;

    if (this.travel(worker, room.servicePoint, dt)) this.heal(worker, room, dt);
  }

  /** 首次成功疗养留下的教学床须由玩家清扫，已有员工也不能提前替玩家完成该步骤。 */
  private needsOpeningClean(room: ClinicRoomState): boolean {
    const guide = this.state!.openingGuide;

    return (
      guide?.phase === 'clean' && guide.roomId === room.id && guide.customerId === room.dirtyCycle
    );
  }

  /** 清洁员只整理非首轮教学床，未到点或正在休息都不能远程翻房。 */
  private housekeeper(worker: Worker, dt: number): void {
    const room = this.state!.rooms.find(
      /** 优先让最早可恢复的脏房重新接客。 */
      (entry) =>
        entry.built && entry.phase === 'dirty' && entry.hasTrash && !this.needsOpeningClean(entry),
    );

    if (!room) {
      this.idle(worker, this.definition!.housekeeperIdlePoint, dt);

      return;
    }

    const definition = this.roomDefinition(room.id)!;

    if (this.travel(worker, definition.cleanPoint, dt)) this.clean(worker, definition, dt);
  }

  /** 没有本岗任务时真实走回独立待命位，不占另一岗位的床侧工作点。 */
  private idle(worker: Worker, point: Point | undefined, dt: number): void {
    const destination =
      point ||
      this.game.levelDefinition.jobs.find(
        /** 老作者配置缺少专门待命节点时，沿用该员工岗位的出生点。 */
        (job) => job.id === worker.jobId,
      )?.spawnPoint;

    if (destination) this.travel(worker, destination, dt);
  }

  /** 三个新增岗位全部接共享疲劳，休息时不移动或继续推进服务进度。 */
  updateWorker(worker: Worker, dt: number): boolean {
    if (!this.definition || !worker.role.startsWith('clinic-')) return false;

    if (!this.active || this.game.workerFatigueSystem?.isResting(worker)) return true;

    worker.moving = false;
    worker.working = false;

    if (worker.role === 'clinic-receptionist') {
      if (this.travel(worker, this.definition.receptionPoint, dt)) this.reception(worker, dt);
    } else if (worker.role === 'clinic-nurse') this.nurse(worker, dt);
    else if (worker.role === 'clinic-housekeeper') this.housekeeper(worker, dt);

    return true;
  }

  /** 统一推进医馆独立客流，玩家治疗只能由床侧实际交互累计。 */
  update(dt: number, controlsLocked = false): void {
    if (!this.definition || this.game.state.paused) return;

    const state = this.state!;

    for (const room of state.rooms) {
      if (room.healingUpdatedAt !== this.game.state.time) room.healingActive = false;

      if (room.cleaningUpdatedAt !== this.game.state.time) room.cleaningActive = false;
    }

    if (!this.active) return;

    this.syncBuiltRooms();
    this.settleCash();
    this.customers(dt, controlsLocked);
    this.spawn(dt);

    for (const worker of this.game.state.workers) {
      if (this.game.workerFatigueSystem?.isResting(worker)) continue;

      while (
        worker.clinicPendingCycles?.length &&
        !this.game.workerFatigueSystem?.isResting(worker)
      )
        this.workerCycle(worker, worker.clinicPendingCycles.shift());
    }
  }

  /** 区域地贴可用且玩家靠近时提示入章，解锁后仅在医馆内接管前台目标。 */
  updateObjective(): void {
    const definition = this.definition;

    if (!definition) return;

    const player = this.game.state.player;

    if (!this.active) {
      const expansion = this.game.expansions.find(
        /** 只提示真实满足直接前置的唯一整区地贴，不提前覆盖旧章教学。 */
        (stage) => stage.id === definition.requiresStage && stage.available && !stage.unlocked,
      );

      if (expansion && distance(player, expansion) <= 30)
        this.game.state.objective = '踩下第3章地贴，开放疗养区域';

      return;
    }

    const bounds = definition.bounds;

    const north =
      Math.max(
        ...definition.rooms.map(
          /** 无边界旧作者配置用最北床位保守分章。 */
          (room) => room.bedPoint.z,
        ),
        definition.receptionPoint.z,
      ) + 12;

    if (
      bounds
        ? player.x < bounds.minX ||
          player.x > bounds.maxX ||
          player.z < bounds.minZ ||
          player.z > bounds.maxZ
        : player.z > north
    )
      return;

    const state = this.state!;

    const doorCash = this.game.state.cashPickups.some(
      /** 只提示本章房门现金，不把餐馆或祭台收入混成疗养操作。 */
      (coin) =>
        definition.rooms.some(
          /** 六房每个现金池用所属房间设施标识独立登记。 */
          (room) => room.stationId === coin.cashierId,
        ),
    );

    const healing = state.rooms.find(
      /** 需要玩家近身处理的病床给出明确操作。 */
      (room) => room.phase === 'healing',
    );

    const dirty = state.rooms.find(
      /** 有脏房时提示下一步真实布草操作。 */
      (room) => room.phase === 'dirty',
    );

    this.game.state.objective = doorCash
      ? '到疗愈房门口领取金币'
      : healing
        ? '靠近疗愈房床侧，停留填满进度条'
        : dirty
          ? '靠近待清理床位，停留整理恢复空房'
          : !state.rooms.some(
                /** 房间未建时优先引导付费建设，候诊者不代表已有可用床位。 */ (room) => room.built,
              )
            ? '建设01疗愈房，开始接待顾客'
            : this.patients().some(
                  /** 仅有候诊者时才提示接诊，不对空大厅误报。 */
                  (patient) => patient.phase === 'clinic-wait',
                )
              ? '到台后绿色接诊框，为候诊顾客分房'
              : '继续建设疗愈房，接诊、疗养和清理';
  }
}
