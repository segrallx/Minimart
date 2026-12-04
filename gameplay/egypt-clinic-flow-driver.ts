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
  observedGame: any = null;
  therapyChoices: any[] = [];

  /** 试玩起点模式只在自然建齐餐厅并挣足首房费用后停止，医馆区域仍需玩家亲自付费。 */
  constructor(options: { stopBeforeClinic?: boolean } = {}) {
    super();
    this.stopBeforeClinic = !!options.stopBeforeClinic;
  }

  /** 记录医馆本章事件，前两章收入只作为真实投资来源而不混入疗养营业统计。 */
  override observe(event: any): void {
    if (
      !event.type.startsWith('clinic-') &&
      event.type !== 'coin-collected' &&
      !(event.type === 'complete' && event.stageId === 'video-finale')
    )
      return;

    const patient = this.observedGame?.state.customers.find(
      /** 在正式事件当帧读取真实患者位置，证明是在房门口实际放钱而非提前发币。 */
      (entry: any) => entry.id === event.customerId,
    );

    this.events.push({
      time: event.time,
      type: event.type,
      roomId: event.roomId,
      customerId: event.customerId,
      amount: event.amount,
      cashSource: event.cashSource,
      operatorId: event.operatorId,
      therapy: event.therapy,
      reason: event.reason,
      waited: event.waited,
      limit: event.limit,
      position: patient ? { x: patient.x, y: patient.y || 0, z: patient.z } : null,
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

  /** 每间房的疗养收入落在自己门口，玩家真实走近该房领币范围，不经过前台结算。 */
  private clinicCash(game: any): any {
    const ids = new Set(
      game.levelDefinition.clinic.rooms.map(
        /** 门口现金只认所属房间设施，不借用前台、祭台或餐厅现金台。 */
        (room: any) => room.stationId,
      ),
    );

    const coin = game.state.cashPickups
      .filter(
        /** 只有已经实际放在医馆房门口的金币才生成领取任务。 */
        (entry: any) => ids.has(entry.cashierId),
      )
      .sort(
        /** 多房同时离院时先走到最近的真实金币堆。 */
        (a: any, b: any) =>
          Math.hypot(a.x - game.state.player.x, a.z - game.state.player.z) -
          Math.hypot(b.x - game.state.player.x, b.z - game.state.player.z),
      )[0];

    if (!coin) return null;

    const station = game.station(coin.cashierId);

    if (!station.cashApproachPoint) throw new Error('疗愈房缺少已保存的门口领币点：' + station.id);

    return {
      kind: 'clinic-cash',
      station: station.id,
      point: station.cashApproachPoint,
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

    const range = game.levelDefinition.simulation?.padRange ?? 4.5;

    const payable = [...game.unlocks, ...game.jobs].filter(
      /** 等待位不能误踩当前任何可付费建设或招聘地贴。 */
      (entry: any) => entry.available && !entry.complete,
    );

    const point = [
      { x: 10, z: -2 },
      { x: -10, z: -2 },
      { x: 12, z: 3 },
      { x: -12, z: 3 },
      { x: 10, z: 7 },
      { x: 0, z: 10 },
    ]
      .map(
        /** 候选随真实地贴移动，避免把鸡窝或墙体附近固定坐标当成安全点。 */
        (offset) => ({ x: pad.x + offset.x, z: pad.z + offset.z }),
      )
      .find(
        /** 既检查完整可达路径，也给所有当前投币范围保留额外净距。 */
        (candidate) =>
          this.reachable(game, candidate) &&
          payable.every(
            /** 招聘与建设采用相同真实付款半径，不能只绕过医馆入口本身。 */
            (entry: any) => Math.hypot(candidate.x - entry.x, candidate.z - entry.z) > range + 1.5,
          ),
      );

    if (!point) throw new Error('医馆解锁地贴旁缺少可达且不误投币的试玩等待位');

    return { kind: 'trial-ready', point };
  }

  /** 首房手动周转后真实招聘清洁员再逐房投资，候诊不能阻断未建首房时的正常筹资。 */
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

    const cleaner = game.jobs.find(
      /** 首轮完整教学结束后才前往现有招聘地贴，不免费雇人或绕过可付状态。 */
      (job: any) => job.id === 'clinic-housekeeper' && job.available && !job.hired,
    );

    if (clinic.openingGuide?.phase === 'done' && cleaner && cleaner.remaining <= state.money)
      return { kind: 'job', key: cleaner.id, point: cleaner };

    for (const room of definition.rooms) {
      const pad = game.unlocks.find(
        /** 每次仅投资前置已通过且尚未启用的真实房间地贴。 */
        (entry: any) =>
          entry.stations.includes(room.stationId) && entry.available && !entry.complete,
      );

      if (pad && pad.remaining <= state.money) return { kind: 'pad', key: pad.id, point: pad };
    }

    if (
      game.unlockSystem?.videoFinaleStageId &&
      definition.rooms.every(
        /** 终点需要六房与全部医馆岗位，先以正常招聘补齐真实前置。 */
        (room: any) =>
          clinic.rooms.some(
            /** 按房号核对建设结果。 */ (saved: any) => saved.id === room.id && saved.built,
          ),
      )
    ) {
      const job = game.jobs.find(
        /** 只招聘正式已显露且能付清的本章岗位，不直接创建员工。 */
        (entry: any) =>
          entry.id.startsWith('clinic-') &&
          entry.available &&
          !entry.hired &&
          entry.remaining <= state.money,
      );

      if (job) return { kind: 'job', key: job.id, point: job };

      const finale = game.unlocks.find(
        /** 沿用正式区域四付款点，余额不足时继续正常医馆经营攒钱。 */
        (entry: any) =>
          entry.id === game.unlockSystem.videoFinaleStageId && entry.available && !entry.complete,
      );

      if (finale && finale.remaining <= state.money)
        return { kind: 'pad', key: finale.id, point: finale };
    }

    if (
      !clinic.rooms.some(
        /** 候诊者可先入场，但未建首房时仍须经营挣钱付房费。 */ (room: any) => room.built,
      )
    )
      return this.funding(game);

    const healing = clinic.rooms
      .filter(
        /** 床侧进度由真实患者和近身服务产生，预约路上可正常等待进入。 */
        (entry: any) => entry.phase === 'healing',
      )
      .sort(
        /** 优先照顾卧床无人治疗时间最长者，避免前号房反复插队使后号房饥饿。 */
        (a: any, b: any) => {
          const patientA = state.customers.find(
            /** 房间预约独占的患者才提供本房的待疗时长。 */
            (patient: any) => patient.id === a.customerId,
          );

          const patientB = state.customers.find(
            /** 路上尚未卧床的患者计零，不把候诊时长重复算入床等待。 */
            (patient: any) => patient.id === b.customerId,
          );

          return (patientB?.clinicBedWait || 0) - (patientA?.clinicBedWait || 0);
        },
      )[0];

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

    if (mission.kind === 'job') return state.hired.includes(mission.key);

    if (mission.kind === 'clinic-heal') return room?.phase !== 'healing';

    if (mission.kind === 'clinic-clean') return room?.phase !== 'dirty';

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

  /** 配有最终地贴时必须等真实付满才结束驱动，旧独立医馆夹具仍以既有经营成就为终点。 */
  private goalComplete(game: any): boolean {
    const finale = game.unlockSystem?.videoFinaleStageId;

    return finale
      ? !!game.state.completed && game.state.unlockedStages.includes(finale)
      : !!game.state.clinic?.completed;
  }

  /** 只发送普通移动与正式疗法选择，长时间无进展时保留诊断，不用传送修复路线。 */
  override update(game: any, dt: number): void {
    if (this.done) return;

    this.observedGame = game;
    this.attach(game);
    this.firstChapter.attach(game);

    const pending = game.clinicSystem.pendingTherapyChoice;

    if (pending) {
      const index = game.levelDefinition.clinic.rooms.findIndex(
        /** 疗法按稳定房号交替，不依赖getter是否复制了房间定义对象。 */
        (room: any) => room.id === pending.id,
      );

      const therapy = index % 2 === 0 ? 'acupuncture' : 'mummy';
      const before = { money: game.state.money, revenue: game.state.clinic.revenue };

      if (!game.clinicSystem.chooseTherapy(pending.id, therapy))
        throw new Error('正常选择已付费房间的疗法失败：' + pending.id);

      const choice = {
        roomId: pending.id,
        therapy,
        before,
        after: { money: game.state.money, revenue: game.state.clinic.revenue },
      };

      if (
        choice.before.money !== choice.after.money ||
        choice.before.revenue !== choice.after.revenue
      )
        throw new Error('疗法名称选择不能改变钱包或疗养收入');

      this.therapyChoices.push(choice);
      this.log(game, 'therapy-choice', choice);
    }

    if (!game.state.unlockedStages.includes('video-expansion')) {
      this.firstChapter.update(game, dt);

      return;
    }

    const state = game.state;

    for (const room of state.clinic?.rooms || [])
      if (room.completedTurnovers > 0) this.completedRooms.add(room.id);

    if (this.goalComplete(game)) {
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
