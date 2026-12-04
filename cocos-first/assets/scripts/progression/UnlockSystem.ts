import type { SimulationContext } from '../simulation/SimulationTypes.ts';
import { distance, clamp } from '../simulation/SimulationMath.ts';
import { buildUpgradeOptions, applyUpgradeToOwner } from '../UpgradeRules.ts';
import type { SectionGate } from '../level/LevelDefinition.ts';

/** 管理解锁、招聘与升级的纯模拟逻辑，不依赖渲染器或引擎。 */
export class UnlockSystem {
  game: SimulationContext;

  /** 接入模拟上下文，使解锁、招聘和升级共享经营进度。 */
  constructor(game: SimulationContext) {
    this.game = game;
  }

  /** 只有视频关明确保存的区域四终点可在持续经营模式下结束，其它关保持原规则。 */
  get videoFinaleStageId(): string | undefined {
    const definition = this.game.levelDefinition;

    return definition.datasetRoot === 'mm/unity-egypt1201-video' &&
      definition.completionStageId === 'video-finale' &&
      definition.stages.some(
        /** 终点必须是本关真实建设地贴，不能只凭字符串提前完成。 */ (stage) =>
          stage.id === 'video-finale',
      )
      ? 'video-finale'
      : undefined;
  }

  /** 旧医馆成就不等于终点付款；读档只以已解锁区域四恢复结束状态，不发奖励或重播事件。 */
  restoreCompletion(): void {
    const finale = this.videoFinaleStageId;

    if (finale) this.game.state.completed = this.game.state.unlockedStages.includes(finale);
  }

  /** 终点沿用正式解锁记录和完成事件，只在全部余款真实落地后提交一次。 */
  private completeStage(id: string): void {
    const game = this.game;
    const finale = this.videoFinaleStageId === id;

    if (
      game.state.completed ||
      !game.state.unlockedStages.includes(id) ||
      id !== (game.levelDefinition.completionStageId || 'nextMart') ||
      (!finale &&
        (game.levelDefinition.continuousOperation ||
          game.deliveryTaskSystem.hasCompletionTasks ||
          game.levelDefinition.completionAllPads))
    )
      return;

    game.state.completed = true;
    game._emit('complete', finale ? '游戏结束' : '第一家超市经营目标达成！', { stageId: id });
  }

  /** 把从零累计的等级经验转换为对外展示的等级。 */
  get rank() {
    const game = this.game;

    return game.state.playerLevelXP + 1;
  }

  /** 按当前拥有者和升级等级构建可选项目，供菜单与地贴共用。 */
  get upgrades() {
    const game = this.game;

    return buildUpgradeOptions(game);
  }

  /** 附加门槛必须全部完成；激活来源列表非空时，还需其中任一来源完成。 */
  requirements(req: string[], anyReq: string[] = []) {
    const game = this.game;

    const completed = /** 岗位和建设分别读取招聘与解锁记录，统一供与、或条件使用。 */ (
      id: string,
    ) =>
      id.startsWith('task:')
        ? game.deliveryTaskSystem.complete(id.slice(5))
        : id.startsWith('job:')
          ? game.state.hired.includes(id.slice(4))
          : game.state.unlockedStages.includes(id);

    return req.every(completed) && (!anyReq.length || anyReq.some(completed));
  }

  /** 逐来源核对原激活延时；旧存档缺少时间戳时视为历史已完成，避免读档后重复等待。 */
  private activationReady(
    req: string[],
    anyReq: string[] = [],
    delays: Record<string, number> = {},
  ): boolean {
    if (!this.requirements(req, anyReq)) return false;

    return (
      !anyReq.length ||
      anyReq.some(
        /** 任一已完成且延时已到的来源就能显露，不要求等待另一条更慢的支路。 */
        (source) => {
          if (!this.requirements([source])) return false;

          const delay = delays[source] || 0;
          const completedAt = this.game.state.progressionCompletedAt?.[source];

          return (
            !delay ||
            !Number.isFinite(completedAt) ||
            this.game.state.time + 1e-7 >= completedAt! + delay
          );
        },
      )
    );
  }

  /** 复现大店分区门槛：首分区首扩张直接开放，其他门槛取已解锁地块的最大扩张序号。 */
  sectionUnlocked(gate?: SectionGate): boolean {
    if (
      !gate ||
      gate.sectionId === 0 ||
      gate.expansionId === 0 ||
      (gate.sectionId === 1 && gate.expansionId === 1)
    )
      return true;

    let maximum = -1;

    for (const tile of this.game.levelDefinition.sectionTiles || []) {
      if (tile.sectionId !== gate.sectionId) continue;

      if (
        tile.initiallyUnlocked ||
        tile.unlockedBy.some(
          /** 任一原激活事件完成即可令该地块参与分区计数。 */ (id) => this.requirements([id]),
        )
      )
        maximum = Math.max(maximum, tile.expansionId);
    }

    return maximum >= gate.expansionId;
  }

  /** 原锁定地贴每一秒重查分区；首次显露立即检查，避免查询次数影响收款时点。 */
  private sectionGateOpen(id: string, gate: SectionGate | undefined, visible: boolean): boolean {
    if (!gate) return true;

    const states = (this.game._sectionGateStates ??= new Map());

    if (!visible) {
      states.delete(id);

      return false;
    }

    let state = states.get(id);

    if (!state) {
      state = { open: this.sectionUnlocked(gate), nextCheck: this.game.state.time + 1 };
      states.set(id, state);
    } else if (!state.open && this.game.state.time + 1e-7 >= state.nextCheck) {
      state.open = this.sectionUnlocked(gate);
      state.nextCheck = this.game.state.time + 1;
    }

    return state.open;
  }

  /** 仅对显式采用原全地贴分母的关卡检查全部建设与招聘，终点地贴不提前代表百分之百。 */
  private updateAllPadCompletion(): void {
    const game = this.game;

    if (
      game.levelDefinition.continuousOperation ||
      !game.levelDefinition.completionAllPads ||
      game.state.completed ||
      game.deliveryTaskSystem.hasCompletionTasks
    )
      return;

    if (
      game.levelDefinition.stages.every(
        /** 每个建设地贴都必须存在实际完成记录。 */ (stage) =>
          game.state.unlockedStages.includes(stage.id),
      ) &&
      game.levelDefinition.jobs.every(
        /** 招聘地贴也属于原经营进度分母，不能只统计设施。 */ (job) =>
          game.state.hired.includes(job.id),
      )
    ) {
      game.state.completed = true;
      game._emit('complete', '第一家超市经营目标达成！');
    }
  }

  /** 将阶段静态配置与当前存档支付、解锁进度合并为建设选项。 */
  get expansions() {
    const game = this.game;

    return game.levelDefinition.stages.map(
      /** 区分激活来源决定的可见状态与分区门槛决定的收款状态。 */ (g, i) => {
        const visible =
          this.activationReady(g.requires, g.requiresAny, g.requiresAnyDelays) &&
          (game.clinicSystem?.canUnlockStage(g.id) ?? true);

        const sectionOpen = this.sectionGateOpen(`stage:${g.id}`, g.sectionGate, visible);

        return {
          ...g,
          unlocked: game.state.unlockedStages.includes(g.id),
          visible,
          lockedBySection: visible && !sectionOpen,
          available: visible && sectionOpen,
          remaining: Math.max(0, g.cost - (game.state.expansionPaid?.[g.id] || 0)),
          paid: game.state.expansionPaid?.[g.id] || 0,
          visibleRemaining: Math.max(
            0,
            g.cost - (game.state.expansionPaid?.[g.id] || 0) + this.cashInFlight(g.id, false),
          ),
        };
      },
    );
  }

  /** 为建设选项补充统一完成字段，兼容现有展示接口。 */
  get unlocks() {
    const game = this.game;

    return game.expansions.map(
      /** 将阶段解锁状态映射为通用完成状态。 */ (g) => ({ ...g, complete: g.unlocked }),
    );
  }

  /** 将岗位定义与存档招聘和支付进度合并，供招聘界面及地贴使用。 */
  get jobs() {
    const game = this.game;

    return game.levelDefinition.jobs.map(
      /** 岗位显露依赖激活链，分区锁只阻止收款而不隐藏已出现的地贴。 */ (j) => {
        const visible = this.activationReady(j.requires, j.requiresAny, j.requiresAnyDelays);
        const sectionOpen = this.sectionGateOpen(`job:${j.id}`, j.sectionGate, visible);

        return {
          ...j,
          hired: game.state.hired.includes(j.id),
          complete: game.state.hired.includes(j.id),
          visible,
          lockedBySection: visible && !sectionOpen,
          available: visible && sectionOpen,
          paid: game.state.jobPaid?.[j.id] || 0,
          visibleRemaining: Math.max(
            0,
            j.cost - (game.state.jobPaid?.[j.id] || 0) + this.cashInFlight(j.id, true),
          ),
          remaining: Math.max(0, j.cost - (game.state.jobPaid?.[j.id] || 0)),
        };
      },
    );
  }

  /** 校验前置条件与余额后一次性补足建设余款，再开放对应阶段。 */
  unlock(id: string) {
    const game = this.game;
    const g = game.expansions.find(/** 定位本次请求解锁的建设选项。 */ (g) => g.id === id);

    if (
      !g ||
      g.unlocked ||
      !g.available ||
      this.cashInFlight(id, false) > 0 ||
      game.state.money < g.remaining
    )
      return false;

    game.state.money -= g.remaining;
    game.state.stats.upgradeSpent += g.remaining;

    return game._openStage(g.id);
  }

  /** 实际开放阶段和所属设施，刷新寻路障碍，并在终点阶段标记经营目标完成。 */
  openStage(id: string) {
    const game = this.game;

    const index = game.levelDefinition.stages.findIndex(
      /** 查找阶段定义索引，以便按原始配置激活所属设施。 */ (g) => g.id === id,
    );

    if (
      index < 0 ||
      game.state.unlockedStages.includes(id) ||
      game.clinicSystem?.canUnlockStage(id) === false ||
      !this.activationReady(
        game.levelDefinition.stages[index].requires,
        game.levelDefinition.stages[index].requiresAny,
        game.levelDefinition.stages[index].requiresAnyDelays,
      ) ||
      !this.sectionUnlocked(game.levelDefinition.stages[index].sectionGate)
    )
      return false;

    game.state.stage++;
    game.state.unlockedStages.push(id);
    (game.state.progressionCompletedAt ??= {})[id] = game.state.time;

    for (const s of game.state.stations)
      if (game.levelDefinition.stages[index].stations.includes(s.id)) s.active = s.unlocked = true;

    this.completeStage(id);

    this.updateAllPadCompletion();

    game.obstacles = game.navigation.buildObstacles();
    game._navCache.clear();

    game._emit('unlock', `已开放 ${game.levelDefinition.stages[index].name}`, {
      stage: index,
      stageId: id,
    });

    return true;
  }

  /** 校验招聘条件与余额后补足招聘余款，再创建员工。 */
  hire(id: string) {
    const game = this.game;
    const j = game.jobs.find(/** 定位本次请求招聘的岗位。 */ (j) => j.id === id);

    if (
      !j ||
      j.hired ||
      !j.available ||
      this.cashInFlight(id, true) > 0 ||
      game.state.money < j.remaining
    )
      return false;

    game.state.money -= j.remaining;
    game.state.stats.upgradeSpent += j.remaining;

    return game._applyHire(id);
  }

  /** 按岗位出生点创建员工并记录招聘状态；收银员保留专用属性，其余岗位初始化搬运能力。 */
  applyHire(id: string) {
    const game = this.game;
    const j = game.jobs.find(/** 取得岗位当前招聘状态，防止重复创建员工。 */ (j) => j.id === id);

    if (!j || j.hired) return false;

    if (
      j.requiresAnyDelays &&
      !this.activationReady(j.requires, j.requiresAny, j.requiresAnyDelays)
    )
      return false;

    const cashier = j.role === 'cashier' ? game.station(j.cashierStationId || j.id) : null;
    const spawn = j.spawnPoint || (j.role === 'cashier' ? cashier?.usePoint : j);

    if (!spawn) return false;

    game.state.hired.push(id);
    (game.state.progressionCompletedAt ??= {})[`job:${id}`] = game.state.time;

    game.state.workers.push({
      ...j,
      id: 'worker-' + id,
      jobId: id,
      x: spawn.x,
      z: spawn.z,
      ...(spawn.y !== undefined ? { y: spawn.y } : {}),
      yaw: 0,
      inventory: [],
      ...(j.role === 'cashier'
        ? {}
        : {
            capacity: 3,
            speed: 9,
            currentStackLevel: 0,
            currentSpeedLevel: 0,
          }),
      path: [],
      target: null,
      task: null,
      moving: false,
    });

    if (id === 'cashierA') game.state.upgrades.cashier = 1;

    if (id === 'shelfA') game.state.upgrades.helper = 1;

    this.updateAllPadCompletion();

    game._emit('hire', `已招聘 ${j.name}`, { jobId: id });

    return true;
  }

  /** 把升级选项同步到地贴；升级等级变化时清除旧级别付款进度。 */
  syncUpgradePads() {
    const game = this.game;
    const options = game.upgrades;

    for (const pad of game.state.upgradePads) {
      const option = options.find(
        /** 找到地贴所对应的升级选项，读取当前等级与费用。 */ (u) => u.id === pad.upgradeId,
      );

      if (pad.level !== option.level) pad.paid = 0;

      pad.name = option.name;
      pad.cost = option.cost;
      pad.level = option.level;
      pad.complete = option.complete;
      pad.paid = option.complete ? option.cost : clamp(pad.paid ?? 0, 0, option.cost);
      pad.progress = option.complete ? 1 : pad.paid / pad.cost;
      pad.active = pad.active ?? false;
    }
  }

  /** 把已满足条件的升级应用到所属角色，并同步地贴与交互状态，发送升级反馈。 */
  applyUpgrade(id: string, source: string = 'menu') {
    const game = this.game;
    const option = game.upgrades.find(/** 定位要实际应用的升级选项。 */ (x) => x.id === id);

    if (!option || option.complete || !option.available) return false;

    if (!applyUpgradeToOwner(game, option)) return false;

    if (source === 'pad') game._padAwaitLeave.add(`pad-${id}`);

    game._syncUpgradePads();
    game._padClock = 0;
    game._padDwell = 0;
    game._padFocusId = null;

    game._emit('upgrade', option.name, {
      upgradeId: id,
      ownerId: option.ownerId,
      level: game.upgrades.find(
        /** 升级完成后重新读取当前等级，保证反馈使用最新状态。 */ (x) => x.id === id,
      )?.level,
      paid: option.cost,
    });

    return true;
  }

  /** 供菜单一次性补齐升级余款，只有条件和余额满足时才应用升级。 */
  upgrade(id: string) {
    const game = this.game;

    game._syncUpgradePads();

    const option = game.upgrades.find(
      /** 定位菜单请求的升级项目及其剩余费用。 */ (x) => x.id === id,
    );

    if (!option || option.complete || !option.available || game.state.money < option.remaining)
      return false;

    game.state.money -= option.remaining;
    game.state.stats.upgradeSpent += option.remaining;

    return game._applyUpgrade(id);
  }

  /** 保留升级地贴的逐帧调用接口；当前未启用地贴付款逻辑，避免改变现有循环接入。 */
  updateUpgradePads(dt: number) {
    const game = this.game;
  }

  /** 区分已预留款与已落地款，防止多张在途纸币重复覆盖同一余款。 */
  private cashInFlight(id: string, isJob: boolean): number {
    let amount = 0;

    for (const bill of this.game.state.padCashInFlight || []) {
      if (bill.id === id && bill.isJob === isJob) amount += bill.amount;
    }

    return amount;
  }

  /** 原版到达回调才推进可见进度并激活设施；锁控期间和读档后也必须完成已扣的款。 */
  settlePadCash() {
    const game = this.game;
    const pending = game.state.padCashInFlight || [];

    const arrived = pending.filter(
      /** 到达判定采用模拟时钟，暂停时不让设施提前开放。 */ (bill) =>
        bill.arrivesAt <= game.state.time + 1e-7,
    );

    if (!arrived.length) return;

    game.state.padCashInFlight = pending.filter(
      /** 先移除本帧全部到达项，再判断同一地贴是否仍有尾款在飞。 */ (bill) =>
        bill.arrivesAt > game.state.time + 1e-7,
    );

    for (const bill of arrived) {
      if (this.cashInFlight(bill.id, bill.isJob) > 0) continue;

      const pad = (bill.isJob ? this.jobs : this.expansions).find(
        /** 保存的标识只在当前关卡定义中查找，不能激活其他店的同名设施。 */ (entry) =>
          entry.id === bill.id,
      );

      if (!pad || pad.remaining > 0) continue;

      if (bill.isJob) game._applyHire(bill.id);
      else game._openStage(bill.id);
    }
  }

  /** 离开原收现金触发区时仅重置增额与倍率，保留玩家已累计的进入延迟和支付计时。 */
  private leaveExpansionPad() {
    const game = this.game;

    game._expansionFocus = null;
    game._expansionCashAmount = 1;
    game._expansionIncreaseClock = 0;
    game._expansionMultiplier = 1;
    game._expansionStopIncrease = false;
  }

  /** 按原玩家逐帧递增单笔金额与支付频率；大额地贴加快扣款，但不改总价或追帧连付。 */
  updateExpansionPads(dt: number) {
    this.settlePadCash();
    const game = this.game;

    const p = game.state.player,
      candidates = [
        ...game.expansions
          .filter(/** 仅纳入前置已满足且尚未开放的建设地贴。 */ (g) => g.available && !g.unlocked)
          .map(
            /** 为建设项补充统一地贴标识和非招聘标记。 */ (g) => ({
              ...g,
              padId: g.id,
              isJob: false,
            }),
          ),
        ...game.jobs
          .filter(/** 仅纳入前置已满足且尚未招聘的岗位地贴。 */ (j) => j.available && !j.hired)
          .map(
            /** 为岗位补充带前缀的地贴标识，区分招聘与建设支付记录。 */ (j) => ({
              ...j,
              padId: 'job:' + j.id,
              isJob: true,
            }),
          ),
      ];

    const g = candidates.sort(
      /** 按玩家距离排列候选地贴，使同一帧只向最近目标投入。 */ (a, b) =>
        distance(p, a) - distance(p, b),
    )[0];

    // 只有关卡显式覆盖才改变付款半径；旧关仍使用原4.5，不能误读全局历史默认5。
    const range = game.levelDefinition.simulation?.padRange ?? 4.5;
    const near = g && distance(p, g) < range;

    if (!near) {
      this.leaveExpansionPad();

      return;
    }

    if (game._expansionFocus !== g.padId) {
      // 当前单目标近似在切换最近地贴时模拟一次退出和进入，不能继承上一垫的高额单笔。
      this.leaveExpansionPad();
      game._expansionFocus = g.padId;
      game._expansionIncreaseAmount = Math.ceil(g.remaining / game.config.padCashIncreaseDivisor);
    }

    // 原字段均为 float；逐次写回 float32，保留不同帧率下的原阈值和每帧一次行为。
    game._expansionDwell = Math.fround((game._expansionDwell || 0) + dt);

    if (game._expansionDwell < game.config.padDwell) return;

    if (g.remaining <= 0 && this.cashInFlight(g.id, g.isJob) === 0) {
      if (g.isJob) game._applyHire(g.id);
      else game._openStage(g.id);

      return;
    }

    game._expansionIncreaseClock = Math.fround((game._expansionIncreaseClock || 0) + dt);

    if (game._expansionIncreaseClock >= game.config.padCashIncreaseInterval) {
      if (!game._expansionStopIncrease) game._expansionCashAmount += game._expansionIncreaseAmount;

      game._expansionIncreaseClock = 0;
    }

    const multiplier = game._expansionMultiplier;

    game._expansionClock = Math.fround((game._expansionClock || 0) + Math.fround(dt * multiplier));

    game._expansionMultiplier = Math.fround(
      multiplier + Math.fround(dt * game.config.padCashPaymentSpeedIncrease),
    );

    if (game._expansionClock < game.config.padPaymentInterval) return;

    game._expansionClock = 0;

    // 原余额检查晚于计时与增额；钱用尽后留在同一垫子上仍会继续累计加速。
    if (g.remaining <= game.config.padCashTailThreshold) {
      game._expansionCashAmount = 1;
      game._expansionStopIncrease = true;
    } else game._expansionStopIncrease = false;

    if (game.state.money < 1 || g.remaining <= 0) return;

    const amount = Math.min(game._expansionCashAmount, game.state.money, g.remaining);

    if (amount < game._expansionCashAmount) {
      game._expansionCashAmount = amount;
      game._expansionStopIncrease = true;
    }

    const field = g.isJob ? 'jobPaid' : 'expansionPaid';

    game.state[field] = game.state[field] || {};
    game.state[field][g.id] = (game.state[field][g.id] || 0) + amount;
    game.state.money -= amount;
    game.state.stats.upgradeSpent += amount;

    (game.state.padCashInFlight ??= []).push({
      id: g.id,
      isJob: g.isJob,
      amount,
      arrivesAt: game.state.time + game.config.padCashFlightDuration,
    });

    game._emit('expansion-payment', `建设投入 ${amount} 金币`, {
      stageId: g.id,
      paid: game.state[field][g.id],
      cost: g.cost,
      isJob: g.isJob,
      amount,
      from: { id: p.id, x: p.x, y: p.y || 0, z: p.z, yaw: p.yaw },
      to: { id: g.id, x: g.x, y: g.y || 0, z: g.z, kind: g.isJob ? 'hire' : 'build' },
    });
  }

  /** 根据开店资金、首个生产点、补货和首单进度生成引导文案，并补认最终阶段完成状态。 */
  updateObjective() {
    const game = this.game,
      p = game.state.player;

    if (game.state.initialCash.length && game.state.money < 4)
      game.state.objective = '先走到前方地面纸钞旁，收取开店资金';
    else if (
      !(
        game.station('tomato1') ||
        game.state.stations.find(
          /** 在自定义关卡中寻找首个采集设施，兼容缺少默认番茄设施标识的布局。 */ (station) =>
            station.kind === 'plant',
        ) ||
        game.state.stations[0]
      )?.active
    ) {
      const next = game.expansions.find(
        /** 开店阶段选择首个前置满足且未开放的建设目标。 */ (g) => g.available && !g.unlocked,
      );

      game.state.objective = next
        ? `走到地贴建造 ${next.name} · ${next.remaining} 金币`
        : '开始建设超市';
    } else if (game.state.stats.stocked === 0)
      game.state.objective = p.inventory.length
        ? '把番茄送到室内番茄架，靠近即可补货'
        : '到番茄采集点旁，靠近自动采集';
    else if (game.state.served === 0) game.state.objective = '到结算台后方停留，为排队顾客结账';
    else {
      const next = game.expansions.find(
          /** 经营阶段选择下一项可建设的阶段作为优先引导。 */ (g) => g.available && !g.unlocked,
        ),
        job = game.jobs.find(
          /** 没有待建设阶段时，选择尚可招聘的岗位作为后续引导。 */ (j) => j.available && !j.hired,
        );

      game.state.objective = next
        ? `下一步：${next.name} · ${next.remaining} 金币`
        : job
          ? `招聘 ${job.name} · ${job.cost} 金币`
          : '超市持续营业中';
    }

    this.updateAllPadCompletion();

    this.completeStage(game.levelDefinition.completionStageId || 'nextMart');
  }
}
