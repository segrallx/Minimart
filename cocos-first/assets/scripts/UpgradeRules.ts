import {
  clampPlayerUpgradeLevel,
  effectivePlayerCapacity,
  playerBaseValue,
  resolvePlayerUpgradeTrack,
} from './BalanceRules.ts';

// APK 1.89.5 现金升级规则来自原生取值函数与第一关激活费用。
// 证据见 fidelity-audit/full-run/upgrade-native.txt 与 upgrade-findings.md。
export const WORKER_STACK_PRICE_FACTORS = [1.2, 1.5, 1.8];
export const WORKER_SPEED_PRICE_FACTORS = [1.4, 1.7, 2];
export const FACTORY_STACK_PRICE_FACTORS = [1.6, 2.2];
export const FACTORY_SPEED_PRICE_FACTORS = [1.8, 2.1, 2.4, 3];
export const WORKER_SPEEDS = [9, 11, 13, 15];
export const FACTORY_SPEEDS = [1, 1.2, 1.4, 1.6, 1.8];
export const FACTORY_IDS = ['blender', 'mill', 'oven', 'chicken1', 'chicken2', 'cow'];
export const WORKER_IDS = ['shelfA', 'shelfB', 'chefA', 'farmerA'];

const FACTORY_DURATIONS: any = {
  blender: 4,
  mill: 4,
  oven: 5,
  chicken1: 2.5,
  chicken2: 2.5,
  cow: 3,
};

const OWNER_NAMES: any = {
  player: 'PLAYER',
  shelfA: 'SHELVER A',
  shelfB: 'SHELVER B',
  chefA: 'CHEF',
  farmerA: 'FARMER',
  blender: 'BLENDER',
  mill: 'WHEAT MILL',
  oven: 'OVEN',
  chicken1: 'CHICKEN',
  chicken2: 'CHICKEN 2',
  cow: 'COW',
};

const clampLevel = /** 将外部等级转为合法整数并限制到该分支上限。 */ (value: any, max: number) =>
  Math.min(max, Math.max(0, Math.floor(Number(value) || 0)));

// ARM64 SCVTF / FMUL 在 Mathf.CeilToInt 前使用 float32。
// 改用 float64 或用容差消除近整数误差，都会改变 APK 的实际价格。
export const apkUpgradePrice = /** 复现 APK 的单精度乘法后向上取整，保持升级价格一致。 */ (
  base: number,
  factor: number,
) => Math.ceil(Math.fround(Math.fround(base) * Math.fround(factor)));

/** 按原版分支顺序标记每个拥有者下一项可升级内容，满级分支自动让位。 */
function selectNext(stack: any, speed: any) {
  // FactorySlotUI / WorkerSlotUI 同级优先速度，不同级优先容量；
  // 被选分支已满级时，改为提供另一分支。
  let next = stack.level === speed.level ? speed : stack;

  if (next.complete) next = next === stack ? speed : stack;

  if (!next.complete) next.nextForOwner = true;
}

/** 新店显式绑定设施与真实激活地贴；未配置时保留旧拥有者同名映射。 */
function factoryOwners(game: any) {
  return (
    game.levelDefinition.upgradeRules?.factories ??
    FACTORY_IDS.map(/** 旧店的设施和激活阶段标识一致。 */ (id) => ({ stationId: id, stageId: id }))
  );
}

/** 新店读取当前静态设施的原始生产时长，旧店保留已经核验的固定时长表。 */
function factoryDuration(game: any, id: string): number {
  if (!game.levelDefinition.upgradeRules) return FACTORY_DURATIONS[id];

  return game.levelDefinition.stations.find(
    /** 基础时长不取运行状态，避免每次升级把当前倍速重复应用。 */ (station: any) =>
      station.id === id,
  )?.duration;
}

/** 根据玩家、员工和生产设施的当前等级生成升级项、原版费用与可用状态。 */
export function buildUpgradeOptions(game: any) {
  const state = game.state,
    result: any[] = [];

  for (const type of ['capacity', 'speed'] as const) {
    const track = resolvePlayerUpgradeTrack(game, type);

    if (!track.enabled) continue;

    const level = clampPlayerUpgradeLevel(state.upgrades[type], track.levels.length);
    const complete = level === track.levels.length;
    const step = track.levels[Math.min(level, track.levels.length - 1)];

    const available =
      !complete &&
      game.unlockSystem.requirements(step.requires, step.requiresAny) &&
      game.rank >= (step.minRank ?? 1);

    const previous = level ? track.levels[level - 1].value : playerBaseValue(game, type);

    const player: any = {
      id: type,
      name: type === 'capacity' ? '扩容背包' : '玩家移动速度',
      category: 'workers',
      ownerId: 'player',
      ownerName: OWNER_NAMES.player,
      type: type === 'capacity' ? 'stack' : 'speed',
      iconKey: 'player',
      level,
      max: track.levels.length,
      cost: step?.cost ?? 0,
      available: complete ? true : available,
      ownerUnlocked: true,
      complete,
      nextForOwner: !complete,
      description: `${type === 'capacity' ? '容量' : '速度'} ${previous} → ${step?.value ?? previous}`,
      rank: game.rank,
      currentValue: previous,
      nextValue: complete ? previous : step?.value,
      ...(step
        ? {
            requires: step.requires,
            requiresAny: step.requiresAny || [],
            minRank: step.minRank ?? 1,
          }
        : {}),
      ...(!game.levelDefinition.upgradeRules && !game.levelDefinition.balance?.player?.[type]
        ? {
            legacyRankRequired: [0, 2, 4, 6][Math.min(level, 3)],
            rankGateImplemented: false,
            starPathActive: false,
            upgradeGateSource: 'APK default StarPath disabled',
          }
        : {}),
    };

    const pad = state.upgradePads?.find(
      /** 按轨道身份匹配当前等级地贴，不把速度付款混入背包。 */ (p: any) =>
        p.upgradeId === type && p.level === level,
    );

    player.paid = Math.min(player.cost, pad?.paid || 0);
    player.remaining = complete ? 0 : player.cost - player.paid;
    result.push(player);
  }

  const jobs = game.jobs || [],
    stages = game.expansions || game.unlocks || [];

  for (const id of game.levelDefinition.upgradeRules?.workers ?? WORKER_IDS) {
    const job = jobs.find(/** 按岗位标识取得雇佣基础费用。 */ (j: any) => j.id === id),
      worker = state.workers.find(
        /** 查找该岗位已经雇佣的员工，以决定升级是否可用。 */ (w: any) => w.jobId === id,
      ),
      unlocked = !!worker;

    const stackLevel = clampLevel(worker?.currentStackLevel, 3),
      speedLevel = clampLevel(worker?.currentSpeedLevel, 3),
      base = job?.cost;

    if (!Number.isFinite(base)) continue;

    const common = {
      category: 'workers',
      ownerId: id,
      ownerName: OWNER_NAMES[id] ?? job.name,
      iconKey: id,
      available: unlocked,
      ownerUnlocked: unlocked,
    };

    const stack: any = {
      ...common,
      id: `worker:${id}:stack`,
      name: `${job.name} · 搬运容量`,
      type: 'stack',
      level: stackLevel,
      max: 3,
      cost: apkUpgradePrice(base, WORKER_STACK_PRICE_FACTORS[Math.min(stackLevel, 2)]),
      complete: stackLevel === 3,
      description: `容量 ${3 + stackLevel} → ${Math.min(6, 4 + stackLevel)}`,
    };

    const speed: any = {
      ...common,
      id: `worker:${id}:speed`,
      name: `${job.name} · 移动速度`,
      type: 'speed',
      level: speedLevel,
      max: 3,
      cost: apkUpgradePrice(base, WORKER_SPEED_PRICE_FACTORS[Math.min(speedLevel, 2)]),
      complete: speedLevel === 3,
      description: `速度 ${WORKER_SPEEDS[speedLevel]} → ${WORKER_SPEEDS[Math.min(3, speedLevel + 1)]}`,
    };

    selectNext(stack, speed);
    result.push(stack, speed);
  }

  for (const owner of factoryOwners(game)) {
    const id = owner.stationId;

    const station = game.station(id),
      stage = stages.find(
        /** 按显式绑定取得本工厂真实激活费用，不假定地贴和设施同名。 */ (g: any) =>
          g.id === owner.stageId,
      );

    if (!station || !stage) continue;

    const stackLevel = clampLevel(station.currentFactoryLevel, 2),
      speedLevel = clampLevel(station.currentFactorySpeedLevel, 4),
      unlocked = !!station.active;

    const common = {
      category: station.kind === 'animal' ? 'animals' : 'machines',
      ownerId: id,
      ownerName: OWNER_NAMES[id] ?? station.name,
      iconKey: id,
      available: unlocked,
      ownerUnlocked: unlocked,
    };

    const stack: any = {
      ...common,
      id: `factory:${id}:stack`,
      name: `${station.name} · 容量`,
      type: 'stack',
      level: stackLevel,
      max: 2,
      cost: apkUpgradePrice(stage.cost, FACTORY_STACK_PRICE_FACTORS[Math.min(stackLevel, 1)]),
      complete: stackLevel === 2,
      description: `原料/产出容量 ${4 + stackLevel * 2} → ${Math.min(8, 6 + stackLevel * 2)}`,
    };

    const baseDuration = factoryDuration(game, id);

    const duration = Math.fround(baseDuration / Math.fround(FACTORY_SPEEDS[speedLevel])),
      nextDuration = Math.fround(
        baseDuration / Math.fround(FACTORY_SPEEDS[Math.min(4, speedLevel + 1)]),
      );

    const speed: any = {
      ...common,
      id: `factory:${id}:speed`,
      name: `${station.name} · 生产速度`,
      type: 'speed',
      level: speedLevel,
      max: 4,
      cost: apkUpgradePrice(stage.cost, FACTORY_SPEED_PRICE_FACTORS[Math.min(speedLevel, 3)]),
      complete: speedLevel === 4,
      description: `每件 ${duration.toFixed(2)}秒 → ${nextDuration.toFixed(2)}秒`,
    };

    selectNext(stack, speed);
    result.push(stack, speed);
  }

  return result.map(
    /** 为界面补齐已付金额与剩余费用，满级时不再显示待付款。 */ (option) => ({
      ...option,
      paid: option.paid || 0,
      remaining: option.complete ? 0 : (option.remaining ?? option.cost),
    }),
  );
}

/** 将合法等级同步为容量和速度，并在生产时长改变时保留已经消耗的时间。 */
export function normalizeOwnerUpgrades(game: any) {
  const state = game.state;

  for (const type of ['capacity', 'speed'] as const) {
    const track = resolvePlayerUpgradeTrack(game, type);

    state.upgrades[type] = clampPlayerUpgradeLevel(state.upgrades[type], track.levels.length);
  }

  state.player.capacity = effectivePlayerCapacity(game);

  for (const worker of state.workers) {
    if (!(game.levelDefinition.upgradeRules?.workers ?? WORKER_IDS).includes(worker.jobId))
      continue;

    worker.currentStackLevel = clampLevel(worker.currentStackLevel, 3);
    worker.currentSpeedLevel = clampLevel(worker.currentSpeedLevel, 3);
    worker.capacity = 3 + worker.currentStackLevel;
    worker.speed = WORKER_SPEEDS[worker.currentSpeedLevel];
  }

  for (const owner of factoryOwners(game)) {
    const id = owner.stationId;
    const station = game.station(id);

    if (!station) continue;

    const baseDuration = factoryDuration(game, id);
    const elapsed = (station.processingProgress || 0) * (station.duration || baseDuration);

    station.currentFactoryLevel = clampLevel(station.currentFactoryLevel, 2);
    station.currentFactorySpeedLevel = clampLevel(station.currentFactorySpeedLevel, 4);
    station.capacity = station.inputCapacity = 4 + station.currentFactoryLevel * 2;

    if (station.kind === 'delivery')
      station.deliveryLoadCapacity = 8 + station.currentFactoryLevel * 2;

    station.animationSpeed = Math.fround(FACTORY_SPEEDS[station.currentFactorySpeedLevel]);
    station.duration = Math.fround(baseDuration / station.animationSpeed);

    if (station.processing) station.processingProgress = elapsed / station.duration;
  }
}

/** 重新校验升级项后仅增加对应拥有者的一档等级，再统一更新其派生参数。 */
export function applyUpgradeToOwner(game: any, option: any) {
  const current = buildUpgradeOptions(game).find(
    /** 重新匹配当前有效升级项，避免使用界面过期数据执行升级。 */ (u) => u.id === option?.id,
  );

  if (!current || !current.available || current.complete) return false;

  if (current.ownerId === 'player') game.state.upgrades[current.id]++;
  else if (current.category === 'workers') {
    const worker = game.state.workers.find(
      /** 定位升级项所属员工，防止将等级写入其他岗位。 */ (w: any) => w.jobId === current.ownerId,
    );

    if (!worker) return false;

    const field = current.type === 'stack' ? 'currentStackLevel' : 'currentSpeedLevel';

    worker[field] = (worker[field] || 0) + 1;
  } else {
    const station = game.station(current.ownerId);

    if (!station) return false;

    const field = current.type === 'stack' ? 'currentFactoryLevel' : 'currentFactorySpeedLevel';

    station[field] = (station[field] || 0) + 1;
  }

  normalizeOwnerUpgrades(game);

  return true;
}
