import { YiquanFlowDriver } from './yiquan-flow-driver.ts';
import { EgyptVideoFlowDriver } from './egypt-video-flow-driver.ts';

/** 只用普通寻路和驻留，从有限开局资金跑通独立医馆，不直接修改钱款、客人或阶段。 */
export class EgyptClinicFlowDriver extends YiquanFlowDriver {
  firstChapter = new EgyptVideoFlowDriver();
  events: any[] = [];
  milestones: Record<string, number> = {};
  override mission: any = null;
  stopBeforeClinic: boolean;
  restaurantReady = false;
  completedRooms = new Set<string>();

  /** 试玩起点模式只在自然建齐餐厅并挣足首房费用后停止，医馆区域仍需玩家亲自付费。 */
  constructor(options: { stopBeforeClinic?: boolean } = {}) {
    super();
    this.stopBeforeClinic = !!options.stopBeforeClinic;
  }

  /** 记录医馆本章事件，前两章收入只作为真实投资来源而不混入疗养营业统计。 */
  override observe(event: any): void {
    if (!event.type.startsWith('clinic-') && event.type !== 'coin-collected') return;

    this.events.push({
      time: event.time,
      type: event.type,
      roomId: event.roomId,
      customerId: event.customerId,
      amount: event.amount,
      operatorId: event.operatorId,
    });

    if (event.type === 'clinic-entered-room') this.milestones.firstPatientInBed ??= event.time;

    if (event.type === 'clinic-healed') this.milestones.firstHealed ??= event.time;

    if (event.type === 'clinic-paid') this.milestones.firstClinicPayment ??= event.time;

    if (event.type === 'clinic-cleaned') this.milestones.firstCleaned ??= event.time;
  }

  /** 依照本关真实设施归属逐项建齐餐厅，既不强迫买招聘，也不跳过侧支鸡窝。 */
  private restaurantInvestment(game: any): any {
    const definition = game.levelDefinition.restaurant;

    const ordered = [
      definition.tomatoFieldId,
      definition.eggStationIds[0],
      definition.kitchenStationId,
      ...definition.tables.map(
        /** 四桌保持真实串行建设，不能把作者中的未来模型视为已建。 */
        (table: any) => table.stationId,
      ),
      ...definition.eggStationIds.slice(1),
    ];

    this.restaurantReady = ordered.every(
      /** 设施必须已被真实地贴启用，配置存在本身不代表发展完成。 */
      (id: string) => game.station(id)?.active,
    );

    if (this.restaurantReady) {
      this.milestones.restaurantComplete ??= game.state.time;

      return null;
    }

    for (const stationId of ordered) {
      if (game.station(stationId)?.active) continue;

      const pad = game.unlocks.find(
        /** 设施对应地贴的真实前置与余额均来自运行配置。 */
        (entry: any) => entry.stations.includes(stationId) && entry.available && !entry.complete,
      );

      if (pad && pad.remaining <= game.state.money)
        return { kind: 'pad', key: pad.id, point: { x: pad.x, z: pad.z } };
    }

    return null;
  }

  /** 本章独立现金必须走到自己的领币范围，不在祭台或餐厅收款区隔空领取。 */
  private clinicCash(game: any): any {
    const id = game.levelDefinition.clinic.cashStationId;

    if (
      !game.state.cashPickups.some(
        /** 只将医馆账单生成的现金作为本趟领取目标。 */
        (coin: any) => coin.cashierId === id,
      )
    )
      return null;

    const station = game.station(id);

    return {
      kind: 'clinic-cash',
      station: id,
      point: station.cashApproachPoint || station.usePoint,
    };
  }

  /** 本章资金未凑齐时，完整复用第一章真实经营和共享工资维护，不注资或造原料。 */
  private funding(game: any): any {
    return { ...this.firstChapter.plan(game), chapterOne: true };
  }

  /** 试玩停在地贴旁的可达空地，避免生成存档期间已经自动投币打开医馆。 */
  private trialParking(game: any): any {
    const pad = game.unlocks.find(
      /** 同一医馆区域只有一个稳定地贴标识。 */
      (entry: any) => entry.id === game.levelDefinition.clinic.requiresStage,
    );

    const point = { x: pad.x + 10, z: pad.z + 7 };

    if (!this.reachable(game, point)) throw new Error('医馆解锁地贴旁缺少可达试玩等待位');

    return { kind: 'trial-ready', point };
  }

  /** 先投资整区和各房，再按真实床况接诊、疗养、收费与清理，房间自动分配仍由正式系统负责。 */
  override plan(game: any): any {
    const definition = game.levelDefinition.clinic;
    const state = game.state;
    const clinic = state.clinic;
    const restaurant = this.restaurantInvestment(game);

    if (!this.restaurantReady) return restaurant || this.funding(game);

    const expansion = game.unlocks.find(
      /** 只读取可付区域地贴，不能在驱动中直接开放整片场地。 */
      (entry: any) => entry.id === definition.requiresStage,
    );

    if (this.stopBeforeClinic) {
      const first = game.unlocks.find(
        /** 首房价格随作者配置变化，试玩储备不硬编码为固定现金。 */
        (entry: any) => entry.stations.includes(definition.rooms[0].stationId),
      );

      if (state.money >= expansion.remaining + first.remaining) return this.trialParking(game);

      return this.funding(game);
    }

    if (!state.unlockedStages.includes(definition.requiresStage))
      return expansion.available && expansion.remaining <= state.money
        ? { kind: 'pad', key: expansion.id, point: expansion }
        : this.funding(game);

    this.milestones.clinicExpanded ??= state.time;
    const cash = this.clinicCash(game);

    if (cash) return cash;

    for (const room of definition.rooms) {
      const pad = game.unlocks.find(
        /** 每次仅投资前置已通过且尚未启用的真实房间地贴。 */
        (entry: any) =>
          entry.stations.includes(room.stationId) && entry.available && !entry.complete,
      );

      if (pad && pad.remaining <= state.money) return { kind: 'pad', key: pad.id, point: pad };
    }

    const patient = state.customers.find(
      /** 付款只处理医馆已离床患者，不让前两章客人进入本章收银任务。 */
      (entry: any) => entry.clinic && entry.phase === 'clinic-pay',
    );

    if (patient)
      return { kind: 'clinic-pay', customerId: patient.id, point: definition.paymentPoint };

    const healing = clinic.rooms.find(
      /** 床侧进度由真实患者和近身服务产生，预约路上可正常等待进入。 */
      (entry: any) => entry.phase === 'healing',
    );

    if (healing) {
      const room = definition.rooms.find(
        /** 房间作者点位可以独立调整，驱动不从床中心猜工作侧。 */
        (entry: any) => entry.id === healing.id,
      );

      return { kind: 'clinic-heal', roomId: room.id, point: room.servicePoint };
    }

    const dirty = clinic.rooms.find(
      /** 真实脏房清理完成才恢复接待，不根据收款数量直接清空房态。 */
      (entry: any) => entry.phase === 'dirty',
    );

    if (dirty) {
      const room = definition.rooms.find(
        /** 清洁和疗养分别读取作者保存的站位。 */
        (entry: any) => entry.id === dirty.id,
      );

      return { kind: 'clinic-clean', roomId: room.id, point: room.cleanPoint };
    }

    if (
      state.customers.some(
        /** 入院队列与餐馆等位始终分离，驱动只响应医馆自己的候诊对象。 */
        (entry: any) => entry.clinic && entry.phase === 'clinic-wait',
      )
    )
      return { kind: 'clinic-admit', point: definition.receptionPoint };

    if (
      !clinic.rooms.some(
        /** 没有首床时继续经营攒钱，不等待不会生成的患者。 */
        (room: any) => room.built,
      )
    )
      return this.funding(game);

    return { kind: 'clinic-wait', point: definition.receptionPoint };
  }

  /** 驻留完成以正式服务状态、真实收款和建造记录为准，既不提交动作也不改客流。 */
  override missionComplete(game: any, mission: any): boolean {
    if (mission.chapterOne) return this.firstChapter.missionComplete(game, mission);

    const state = game.state;

    const room = state.clinic?.rooms.find(
      /** 同一房的预约和本轮进度必须按稳定ID读取。 */
      (entry: any) => entry.id === mission.roomId,
    );

    if (mission.kind === 'pad') return state.unlockedStages.includes(mission.key);

    if (mission.kind === 'clinic-heal') return room?.phase !== 'healing';

    if (mission.kind === 'clinic-clean') return room?.phase !== 'dirty';

    if (mission.kind === 'clinic-pay')
      return !state.customers.some(
        /** 顾客账单完成后进入独立离场，不能只按玩家到台判断已付款。 */
        (entry: any) => entry.id === mission.customerId && entry.phase === 'clinic-pay',
      );

    if (mission.kind === 'clinic-cash')
      return !state.cashPickups.some(
        /** 后续房仍可能在营业，只要求本趟现金实际领取。 */
        (coin: any) => coin.cashierId === mission.station,
      );

    if (mission.kind === 'clinic-admit')
      return (
        state.time - mission.started >= (game.levelDefinition.clinic.receptionSeconds || 2) + 1
      );

    if (mission.kind === 'trial-ready')
      return Math.hypot(state.player.x - mission.point.x, state.player.z - mission.point.z) < 0.35;

    return state.time - mission.started >= 0.5;
  }

  /** 每帧只发送普通移动，长时间无进展时保留任务和床况诊断，不用传送修复路线。 */
  override update(game: any, dt: number): void {
    if (this.done) return;

    this.attach(game);
    this.firstChapter.attach(game);

    if (!game.state.unlockedStages.includes('video-expansion')) {
      this.firstChapter.update(game, dt);

      return;
    }

    const state = game.state;

    for (const room of state.clinic?.rooms || [])
      if (room.completedTurnovers > 0) this.completedRooms.add(room.id);

    if (state.clinic?.completed) {
      this.done = true;
      this.milestones.complete ??= state.time;
      game.cancelMove();
      this.log(game, 'complete', { clinic: state.clinic });

      return;
    }

    if (
      this.mission?.chapterOne &&
      this.mission.kind === 'wait-service' &&
      state.ritual?.phase === 'idle'
    )
      this.mission = null;

    if (this.mission && !this.missionComplete(game, this.mission)) {
      if (state.time - this.mission.started > 90)
        throw new Error(
          JSON.stringify({
            message: '医馆自然流程驻留或行走超过90秒',
            mission: this.mission,
            player: state.player,
            clinic: state.clinic,
            money: state.money,
          }),
        );

      return;
    }

    if (this.mission?.kind === 'trial-ready') {
      this.done = true;
      this.milestones.trialReady ??= state.time;
      game.cancelMove();

      return;
    }

    const next = this.plan(game);

    this.mission = { ...next, started: state.time };
    const found = game.moveTo(next.point.x, next.point.z);

    if (!found && Math.hypot(state.player.x - next.point.x, state.player.z - next.point.z) > 0.35)
      throw new Error(
        JSON.stringify({
          message: '医馆自然流程目标没有连续路径',
          mission: this.mission,
          player: state.player,
        }),
      );

    this.log(game, 'move', this.mission);
  }
}
