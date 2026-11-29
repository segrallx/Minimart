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
      id.startsWith('job:')
        ? game.state.hired.includes(id.slice(4))
        : game.state.unlockedStages.includes(id);

    return req.every(completed) && (!anyReq.length || anyReq.some(completed));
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

    if (!game.levelDefinition.completionAllPads || game.state.completed) return;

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
        const visible = game._requirements(g.requires, g.requiresAny);
        const sectionOpen = this.sectionGateOpen(`stage:${g.id}`, g.sectionGate, visible);

        return {
          ...g,
          unlocked: game.state.unlockedStages.includes(g.id),
          visible,
          lockedBySection: visible && !sectionOpen,
          available: visible && sectionOpen,
          remaining: Math.max(0, g.cost - (game.state.expansionPaid?.[g.id] || 0)),
          paid: game.state.expansionPaid?.[g.id] || 0,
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
        const visible = game._requirements(j.requires, j.requiresAny);
        const sectionOpen = this.sectionGateOpen(`job:${j.id}`, j.sectionGate, visible);

        return {
          ...j,
          hired: game.state.hired.includes(j.id),
          complete: game.state.hired.includes(j.id),
          visible,
          lockedBySection: visible && !sectionOpen,
          available: visible && sectionOpen,
          paid: game.state.jobPaid?.[j.id] || 0,
          remaining: Math.max(0, j.cost - (game.state.jobPaid?.[j.id] || 0)),
        };
      },
    );
  }

  /** 校验前置条件与余额后一次性补足建设余款，再开放对应阶段。 */
  unlock(id: string) {
    const game = this.game;
    const g = game.expansions.find(/** 定位本次请求解锁的建设选项。 */ (g) => g.id === id);

    if (!g || g.unlocked || !g.available || game.state.money < g.remaining) return false;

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
      !game._requirements(
        game.levelDefinition.stages[index].requires,
        game.levelDefinition.stages[index].requiresAny,
      ) ||
      !this.sectionUnlocked(game.levelDefinition.stages[index].sectionGate)
    )
      return false;

    game.state.stage++;
    game.state.unlockedStages.push(id);

    for (const s of game.state.stations)
      if (game.levelDefinition.stages[index].stations.includes(s.id)) s.active = s.unlocked = true;

    if (
      !game.levelDefinition.completionAllPads &&
      id === (game.levelDefinition.completionStageId || 'nextMart')
    ) {
      game.state.completed = true;
      game._emit('complete', '第一家超市经营目标达成！');
    }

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

    if (!j || j.hired || !j.available || game.state.money < j.remaining) return false;

    game.state.money -= j.remaining;
    game.state.stats.upgradeSpent += j.remaining;

    return game._applyHire(id);
  }

  /** 按岗位出生点创建员工并记录招聘状态；收银员保留专用属性，其余岗位初始化搬运能力。 */
  applyHire(id: string) {
    const game = this.game;
    const j = game.jobs.find(/** 取得岗位当前招聘状态，防止重复创建员工。 */ (j) => j.id === id);

    if (!j || j.hired) return false;

    const cashier = j.role === 'cashier' ? game.station(j.cashierStationId || j.id) : null;
    const spawn = j.spawnPoint || (j.role === 'cashier' ? cashier?.usePoint : j);

    if (!spawn) return false;

    game.state.hired.push(id);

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

  /** 在最近的可建设或招聘地贴上停稳后逐币投入，累计足额时自动开放阶段或招聘员工。 */
  updateExpansionPads(dt: number) {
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

    if (!g) return;

    const near = !p.moving && distance(p, g) < 4.5;

    if (!near) {
      game._expansionFocus = null;
      game._expansionDwell = 0;
      game._expansionClock = 0;

      return;
    }

    if (game._expansionFocus !== g.padId) {
      game._expansionFocus = g.padId;
      game._expansionDwell = 0;
      game._expansionClock = 0;
    }

    game._expansionDwell = (game._expansionDwell || 0) + dt;

    if (game._expansionDwell < 0.4) return;

    if (g.remaining <= 0) {
      if (g.isJob) game._applyHire(g.id);
      else game._openStage(g.id);

      return;
    }

    if (game.state.money < 1) return;

    game._expansionClock = (game._expansionClock || 0) + dt;

    if (game._expansionClock < 0.035) return;

    game._expansionClock = 0;
    const field = g.isJob ? 'jobPaid' : 'expansionPaid';

    game.state[field] = game.state[field] || {};
    game.state[field][g.id] = (game.state[field][g.id] || 0) + 1;
    game.state.money--;
    game.state.stats.upgradeSpent++;

    game._emit('expansion-payment', '建设投入 1 金币', {
      stageId: g.id,
      paid: game.state[field][g.id],
      cost: g.cost,
      isJob: g.isJob,
      amount: 1,
      from: { id: p.id, x: p.x, y: p.y || 0, z: p.z, yaw: p.yaw },
      to: { id: g.id, x: g.x, y: g.y || 0, z: g.z, kind: g.isJob ? 'hire' : 'build' },
    });

    if (game.state[field][g.id] >= g.cost) {
      if (g.isJob) game._applyHire(g.id);
      else game._openStage(g.id);
    }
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

    if (
      !game.levelDefinition.completionAllPads &&
      game.state.unlockedStages.includes(game.levelDefinition.completionStageId || 'nextMart') &&
      !game.state.completed
    ) {
      game.state.completed = true;
      game._emit('complete', '第一家超市经营目标达成！');
    }
  }
}
