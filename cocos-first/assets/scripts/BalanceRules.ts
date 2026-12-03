import type { LevelDefinition } from './level/LevelDefinition.ts';
import { CONFIG, PRODUCTS } from './level/LevelDefaults.ts';

/** 每级保存升级后的绝对能力值，并仅引用本关实际完成条件。 */
export interface PlayerUpgradeStep {
  value: number;
  cost: number;
  requires: string[];
  requiresAny?: string[];
  minRank?: number;
}

/** 空配置沿用旧规则；显式禁用时关闭购买入口，不破坏存档已购等级。 */
export interface PlayerUpgradeTrack {
  enabled: boolean;
  levels: PlayerUpgradeStep[];
}

/** 明确区分原版人口补位和定时来客，所有时间均以模拟秒计。 */
export interface CustomerArrivalDefinition {
  mode: 'population' | 'timed';
  interval: number;
  replacementDelay: number;
  firstDelay: number;
}

/** 场景保存的经营数值覆盖；缺省字段保留各店原始参数。 */
export interface BalanceDefinition {
  simulation?: Record<string, number | null>;
  startingMoney?: number;
  productPrices?: Record<string, number>;
  customerArrival?: CustomerArrivalDefinition;
  player?: {
    baseSpeed?: number;
    baseCapacity?: number;
    capacity?: PlayerUpgradeTrack | null;
    speed?: PlayerUpgradeTrack | null;
  };
}

export type PlayerUpgradeType = 'capacity' | 'speed';

const DEFAULT_PLAYER_PRICES = [15, 50, 250, 999];

/** 将外部等级规范为已配置档位，防止旧存档越界读取升级数组。 */
export function clampPlayerUpgradeLevel(value: unknown, count: number): number {
  return Math.min(count, Math.max(0, Math.trunc(Number(value) || 0)));
}

/** 解析基础能力时优先采用场景覆盖，再读取当前运行配置，不从存档派生值反推。 */
export function playerBaseValue(game: any, type: PlayerUpgradeType): number {
  return type === 'capacity'
    ? (game.levelDefinition.balance?.player?.baseCapacity ?? game.config.capacity ?? 3)
    : (game.levelDefinition.balance?.player?.baseSpeed ?? game.config.speed ?? 23);
}

/** 用统一轨道解析自定义升级与兼容档；旧容量费用和稳定升级编号保持原样。 */
export function resolvePlayerUpgradeTrack(game: any, type: PlayerUpgradeType): PlayerUpgradeTrack {
  const authored = game.levelDefinition.balance?.player?.[type];

  if (authored != null) return authored;

  if (type === 'speed') return { enabled: false, levels: [] };

  const prices = game.levelDefinition.upgradeRules?.playerPrices ?? DEFAULT_PLAYER_PRICES;
  const base = playerBaseValue(game, 'capacity');

  return {
    enabled: true,
    levels: prices.map(
      /** 旧容量轨保持每级加一，同时允许当前场景改写基础手持量。 */
      (cost: number, index: number) => ({ value: base + index + 1, cost, requires: [] }),
    ),
  };
}

/** 从基础关卡生成面板继承值；传入原始基准定义，避免把场景草稿误当成默认值。 */
export function buildBalanceDefaults(level: LevelDefinition): BalanceDefinition {
  const inherited = level.balance;
  const simulation = { ...CONFIG, ...level.simulation, ...inherited?.simulation };
  const game = { levelDefinition: level, config: simulation };
  const products = level.productCatalog ?? PRODUCTS;
  const productPrices: Record<string, number> = {};

  for (const [key, product] of Object.entries(products))
    productPrices[key] = inherited?.productPrices?.[key] ?? product.price;

  // 已废弃的旧生成间隔不能作为可编辑默认项，避免保存后出现看似生效的无用参数。
  const { customerInterval: obsoleteInterval, ...editableSimulation } = simulation;

  return JSON.parse(
    JSON.stringify({
      simulation: editableSimulation,
      startingMoney: inherited?.startingMoney ?? level.startingMoney ?? 0,
      productPrices,
      customerArrival: inherited?.customerArrival ?? {
        mode: 'population',
        interval: 0,
        replacementDelay: 0,
        firstDelay: 0,
      },
      player: {
        baseSpeed: playerBaseValue(game, 'speed'),
        baseCapacity: playerBaseValue(game, 'capacity'),
        capacity: resolvePlayerUpgradeTrack(game, 'capacity'),
        speed: resolvePlayerUpgradeTrack(game, 'speed'),
      },
    }),
  );
}

/** 从已购等级和当前配置计算有效能力；关闭购买入口仍保留已购效果。 */
function effectivePlayerValue(game: any, type: PlayerUpgradeType): number {
  const track = resolvePlayerUpgradeTrack(game, type);
  const level = clampPlayerUpgradeLevel(game.state.upgrades[type], track.levels.length);

  return level ? track.levels[level - 1].value : playerBaseValue(game, type);
}

/** 玩家所有移动方式读取同一最终速度，保证升级同时影响摇杆和点击寻路。 */
export function effectivePlayerSpeed(game: any): number {
  return effectivePlayerValue(game, 'speed');
}

/** 统一计算玩家手持上限，避免归一化和读档重新写回硬编码基础容量。 */
export function effectivePlayerCapacity(game: any): number {
  return effectivePlayerValue(game, 'capacity');
}

/** 检查普通对象，拒绝数组和空值绕过数值配置校验。 */
function record(value: unknown): value is Record<string, any> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** 生成全部与任一前置都可满足的节点集合，识别循环阻断的升级门槛。 */
function reachableRequirements(level: LevelDefinition): Set<string> {
  const reachable = new Set(level.initialUnlockedStages);

  const nodes = [
    ...level.stages.map(
      /** 建设身份保持原始稳定编号。 */
      (stage) => ({ key: stage.id, all: stage.requires, any: stage.requiresAny || [] }),
    ),
    ...level.jobs.map(
      /** 招聘条件使用独立命名空间，避免和同名设施混淆。 */
      (job) => ({ key: `job:${job.id}`, all: job.requires, any: job.requiresAny || [] }),
    ),
    ...(level.deliveryTasks || []).map(
      /** 提交任务也可作为真实升级前置。 */
      (task) => ({ key: `task:${task.id}`, all: task.requires, any: [] as string[] }),
    ),
  ];

  let changed = true;

  while (changed) {
    changed = false;

    for (const node of nodes) {
      if (reachable.has(node.key)) continue;

      const all = node.all.every(
        /** 全部条件需要共同可达。 */
        (key) => reachable.has(key),
      );

      const any =
        !node.any.length ||
        node.any.some(
          /** 或条件允许绕开不可达旁支。 */
          (key) => reachable.has(key),
        );

      if (all && any) {
        reachable.add(node.key);
        changed = true;
      }
    }
  }

  return reachable;
}

/** 验证场景数值、商品引用和升级前置；所有错误集中反馈给面板与运行入口。 */
export function validateBalanceDefinition(
  balance: BalanceDefinition | undefined,
  level: LevelDefinition,
): string[] {
  if (balance === undefined) return [];

  if (!record(balance)) return ['经营数值配置必须是对象'];

  const errors: string[] = [];

  const rejectUnknown =
    /** 严格拒绝未消费字段，避免拼错参数保存后静默失效。 */
    (value: object, fields: string[], label: string) => {
      for (const key of Object.keys(value))
        if (!fields.includes(key)) errors.push(`${label}含不支持的字段：${key}`);
    };

  rejectUnknown(
    balance,
    ['simulation', 'startingMoney', 'productPrices', 'customerArrival', 'player'],
    '经营数值',
  );

  const nonnegative =
    /** 费用和延迟必须是有限非负数，不接受字符串隐式转换。 */
    (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0;

  const positive =
    /** 速度等持续参数必须严格大于零。 */
    (value: unknown) => nonnegative(value) && Number(value) > 0;

  const currency =
    /** 当前纸钞系统以整数结算，所有作者现金费用必须为安全非负整数。 */
    (value: unknown) => nonnegative(value) && Number.isSafeInteger(value);

  if (balance.startingMoney !== undefined && !currency(balance.startingMoney))
    errors.push('开局现金必须为非负安全整数');

  if (balance.simulation !== undefined) {
    if (!record(balance.simulation)) errors.push('经营参数必须是对象');
    else {
      const supported = new Set([
        'speed',
        'capacity',
        'customerSpeed',
        'maxCustomers',
        'customerPickupInterval',
        'customerItemWaitTime',
        'customerItemPatienceTime',
        'interactionInterval',
        'workerPickupInterval',
        'workerDropOffInterval',
        'workerJobPause',
        'plantRegrow',
        'wheatRegrow',
        'coinPickupInterval',
        'coinPickupRange',
        'padRange',
        'padDwell',
        'goal',
        ...Object.keys(CONFIG).filter(
          /** 只有废弃的生成间隔不可编辑，其余原生经营参数保持同名消费。 */
          (key) => key !== 'customerInterval',
        ),
        'customerNavigationRadius',
        'customerSlotJitter',
        'customerSpawnMinDistance',
      ]);

      for (const [key, value] of Object.entries(balance.simulation)) {
        if (!supported.has(key)) errors.push(`不支持编辑经营参数：${key}`);
        else if (key === 'maxCustomers') {
          if (value !== null && (!nonnegative(value) || !Number.isInteger(value)))
            errors.push('顾客上限必须为非负整数或空值');
        } else if (key === 'capacity') {
          if (!positive(value) || !Number.isInteger(value)) errors.push('基础手持量必须为正整数');
        } else if (
          [
            'coinPickupDelay',
            'customerSlotJitter',
            'workerJobPause',
            'customerItemWaitTime',
            'customerItemPatienceTime',
          ].includes(key)
        ) {
          if (!nonnegative(value)) errors.push(`经营参数必须为非负有限数：${key}`);
        } else if (!positive(value)) errors.push(`经营参数必须为正有限数：${key}`);
      }
    }
  }

  if (balance.productPrices !== undefined) {
    if (!record(balance.productPrices)) errors.push('商品价格必须是对象');
    else
      for (const [key, value] of Object.entries(balance.productPrices)) {
        const known = Object.prototype.hasOwnProperty.call(level.productCatalog ?? PRODUCTS, key);

        if (!known) errors.push(`商品价格引用不存在的商品：${key}`);

        if (!currency(value)) errors.push(`商品售价必须为非负安全整数：${key}`);
      }
  }

  if (balance.customerArrival !== undefined) {
    const arrival = balance.customerArrival;

    if (!record(arrival)) errors.push('顾客入场配置必须是对象');
    else {
      rejectUnknown(arrival, ['mode', 'interval', 'replacementDelay', 'firstDelay'], '顾客入场');

      if (!['population', 'timed'].includes(arrival.mode)) errors.push('顾客入场模式无效');

      if (!(arrival.mode === 'timed' ? positive(arrival.interval) : nonnegative(arrival.interval)))
        errors.push('定时来客间隔必须大于零，人口模式间隔必须为非负有限数');

      if (!nonnegative(arrival.replacementDelay) || !nonnegative(arrival.firstDelay))
        errors.push('顾客首次及补位延迟必须为非负有限数');
    }
  }

  if (balance.player === undefined) return errors;

  if (!record(balance.player)) return [...errors, '玩家数值配置必须是对象'];

  const player = balance.player;

  rejectUnknown(player, ['baseSpeed', 'baseCapacity', 'capacity', 'speed'], '玩家数值');

  if (player.baseSpeed !== undefined && !positive(player.baseSpeed))
    errors.push('玩家基础速度必须为正有限数');

  if (
    player.baseCapacity !== undefined &&
    (!positive(player.baseCapacity) || !Number.isInteger(player.baseCapacity))
  )
    errors.push('玩家基础手持量必须为正整数');

  const known = new Set([
    ...level.stages.map(/** 建设条件直接引用本关地贴。 */ (stage) => stage.id),
    ...level.jobs.map(/** 招聘条件引用岗位身份。 */ (job) => `job:${job.id}`),
    ...(level.deliveryTasks || []).map(/** 提交条件引用任务身份。 */ (task) => `task:${task.id}`),
  ]);

  const reachable = reachableRequirements(level);

  for (const type of ['capacity', 'speed'] as const) {
    const track = player[type];

    if (track == null) continue;

    if (!record(track) || typeof track.enabled !== 'boolean' || !Array.isArray(track.levels)) {
      errors.push(`玩家${type}升级轨必须包含开关和等级数组`);
      continue;
    }

    rejectUnknown(track, ['enabled', 'levels'], `玩家${type}升级轨`);

    let previous =
      type === 'capacity'
        ? (player.baseCapacity ?? balance.simulation?.capacity ?? level.simulation?.capacity ?? 3)
        : (player.baseSpeed ?? balance.simulation?.speed ?? level.simulation?.speed ?? 23);

    for (let index = 0; index < track.levels.length; index++) {
      const step = track.levels[index];
      const label = `玩家${type}第${index + 1}级`;

      if (!record(step)) {
        errors.push(`${label}必须为对象`);
        continue;
      }

      rejectUnknown(step, ['value', 'cost', 'requires', 'requiresAny', 'minRank'], label);

      if (
        !positive(step.value) ||
        step.value <= previous ||
        (type === 'capacity' && !Number.isInteger(step.value))
      )
        errors.push(`${label}目标值必须递增，手持量必须为整数`);

      previous = step.value;

      if (!currency(step.cost)) errors.push(`${label}价格必须为非负安全整数`);

      if (
        step.minRank !== undefined &&
        (!positive(step.minRank) || !Number.isInteger(step.minRank))
      )
        errors.push(`${label}等级门槛必须为正整数`);

      for (const field of ['requires', 'requiresAny'] as const) {
        const values = step[field];

        if (field === 'requiresAny' && values === undefined) continue;

        if (
          !Array.isArray(values) ||
          values.some(
            /** 条件数组不能混入对象、升级轨或跨关卡身份。 */
            (key) => typeof key !== 'string' || !known.has(key),
          )
        ) {
          errors.push(`${label}${field}含不存在的建设、招聘或任务引用`);
          continue;
        }

        if (new Set(values).size !== values.length) errors.push(`${label}${field}前置重复`);

        const possible =
          field === 'requires'
            ? values.every(/** 全部条件必须可达。 */ (key) => reachable.has(key))
            : !values.length || values.some(/** 任一分支可达即可。 */ (key) => reachable.has(key));

        if (track.enabled && !possible) errors.push(`${label}存在循环或无法完成的前置`);
      }
    }
  }

  return errors;
}
