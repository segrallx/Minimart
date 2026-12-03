'use strict';

const SCENES = {
  Store01_Classic: 'mm',
  Store01_Big: 'mm/big-store1',
  Store03_Portrait: 'mm/store03',
  Store13_Cross: 'mm/store13',
  Store01_Wenxiong: 'mm/wenxiong1',
  Store01_Yiquan: 'mm/yiquan1',
};

const SIMULATION_FIELDS = {
  customerSpeed: { label: '顾客行走速度', min: 0.001, unit: '单位/秒' },
  maxCustomers: { label: '全店顾客上限', min: 0, integer: true, nullable: true, unit: '人' },
  customerPickupInterval: { label: '顾客取货间隔', min: 0.001, unit: '秒/件' },
  customerItemWaitTime: { label: '缺货首次等待', min: 0, unit: '秒' },
  customerItemPatienceTime: { label: '缺货耐心时间', min: 0, unit: '秒' },
};

/** 深拷贝草稿字段，原版默认与当前场景不共享可变引用。 */
function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

/** 数值编辑独立于解锁图权限，只有已安装真实作者组件的已知关卡可写。 */
function supportsBalanceEditing(snapshot) {
  const author = snapshot?.balanceAuthoring;

  return Boolean(
    snapshot?.balanceEditable &&
    SCENES[snapshot.scene?.name] === snapshot.datasetRoot &&
    author?.nodeUuid &&
    author.componentUuid &&
    Number.isInteger(author.componentIndex) &&
    author.componentIndex >= 0,
  );
}

/** 合并当前稀疏覆盖与本关默认，只返回用于展示的最终值。 */
function effectiveBalance(snapshot) {
  const defaults = clone(snapshot?.balanceDefaults || {});
  const rules = snapshot?.balance || {};
  const result = { ...defaults, ...clone(rules) };

  for (const key of ['simulation', 'productPrices', 'customerArrival', 'player'])
    result[key] = { ...(defaults[key] || {}), ...(clone(rules[key]) || {}) };

  for (const key of ['capacity', 'speed']) {
    if (rules.player?.[key] == null) result.player[key] = clone(defaults.player?.[key]);
  }

  if (
    snapshot?.balanceNativeCapacity &&
    rules.player?.capacity == null &&
    result.player.capacity?.levels
  ) {
    result.player.capacity.levels = result.player.capacity.levels.map(
      /** 原版容量每级加一，基础容量覆盖后展示与运行时使用同一递增规则。 */
      (level, index) => ({ ...level, value: result.player.baseCapacity + index + 1 }),
    );
  }

  return result;
}

/** 沿明确字段路径读取数值，商品 ID 不按标点拆分。 */
function readPath(object, path) {
  return path.reduce(
    /** 每段只读取当前对象，缺省保持未覆盖。 */ (value, key) => value?.[key],
    object,
  );
}

/** 修改一个覆盖字段或恢复继承，清除空父对象以保持最小可审查配置。 */
function setOverride(rules, path, value) {
  const result = clone(rules || {});
  let parent = result;
  const ancestors = [];

  for (const key of path.slice(0, -1)) {
    if (!parent[key] || typeof parent[key] !== 'object') parent[key] = {};

    ancestors.push([parent, key]);
    parent = parent[key];
  }

  if (value === undefined) delete parent[path.at(-1)];
  else parent[path.at(-1)] = clone(value);

  for (const [owner, key] of ancestors.reverse()) {
    if (!Object.keys(owner[key]).length) delete owner[key];
  }

  return Object.keys(result).length ? result : null;
}

/** 与原生作者编译保持同一最小结构，空可选条件不制造保存后的假差异。 */
function normalizeBalance(value) {
  const result = clone(value || {});

  for (const kind of ['capacity', 'speed']) {
    for (const level of result.player?.[kind]?.levels || []) {
      if (Array.isArray(level.requiresAny) && !level.requiresAny.length) delete level.requiresAny;

      if (level.minRank === 1) delete level.minRank;
    }
  }

  for (const key of ['player', 'simulation', 'productPrices']) {
    if (result[key] && !Object.keys(result[key]).length) delete result[key];
  }

  return Object.keys(result).length ? result : null;
}

/** 校验有限数、整数和特殊空值，避免空字符串意外被当作零。 */
function validNumber(value, { min = 0, integer = false, nullable = false } = {}) {
  return (
    (nullable && value === null) ||
    (typeof value === 'number' &&
      Number.isFinite(value) &&
      value >= min &&
      (!integer || Number.isSafeInteger(value)))
  );
}

/** 验证经营和升级覆盖；默认数据只读，不允许面板注入其它模拟字段。 */
function validateBalance(snapshot) {
  const rules = snapshot?.balance;
  const issues = [];

  const add = /** 数值问题归入独立配置页，避免错误指向任意地贴。 */ (message) =>
    issues.push({ key: '@balance', message });

  if (rules == null) return issues;

  if (typeof rules !== 'object' || Array.isArray(rules))
    return [{ key: '@balance', message: '经营数值必须为配置对象。' }];

  for (const key of ['simulation', 'productPrices', 'customerArrival', 'player']) {
    if (
      rules[key] !== undefined &&
      (!rules[key] || typeof rules[key] !== 'object' || Array.isArray(rules[key]))
    )
      add(`经营字段必须为配置对象：${key}`);
  }

  if (issues.length) return issues;

  const allowed = ['simulation', 'startingMoney', 'productPrices', 'customerArrival', 'player'];

  for (const key of Object.keys(rules)) {
    if (!allowed.includes(key)) add(`不支持的经营字段：${key}`);
  }

  if (rules.startingMoney !== undefined && !validNumber(rules.startingMoney, { integer: true }))
    add('开局钱包本金必须为非负整数。');

  for (const [key, value] of Object.entries(rules.simulation || {})) {
    const supported =
      key !== 'customerInterval' &&
      (Object.hasOwn(snapshot.balanceDefaults?.simulation || {}, key) ||
        ['customerNavigationRadius', 'customerSlotJitter', 'customerSpawnMinDistance'].includes(
          key,
        ));

    const zeroAllowed = [
      'coinPickupDelay',
      'customerSlotJitter',
      'workerJobPause',
      'customerItemWaitTime',
      'customerItemPatienceTime',
    ].includes(key);

    const spec =
      SIMULATION_FIELDS[key] ||
      (supported ? { min: zeroAllowed ? 0 : 0.001, integer: key === 'capacity' } : null);

    if (!spec || !validNumber(value, spec)) add(`经营参数无效：${spec?.label || key}`);
  }

  for (const [id, price] of Object.entries(rules.productPrices || {})) {
    if (!Object.hasOwn(snapshot.balanceDefaults?.productPrices || {}, id)) add(`商品不存在：${id}`);

    if (!validNumber(price, { integer: true })) add(`商品售价必须为非负整数：${id}`);
  }

  const arrival = rules.customerArrival;

  if (arrival) {
    for (const key of Object.keys(arrival)) {
      if (!['mode', 'interval', 'replacementDelay', 'firstDelay'].includes(key))
        add(`不支持的到店字段：${key}`);
    }

    if (!['population', 'timed'].includes(arrival.mode)) add('到店模式无效。');

    for (const key of ['interval', 'replacementDelay', 'firstDelay']) {
      if (
        !validNumber(arrival[key], {
          min: key === 'interval' && arrival.mode === 'timed' ? 0.001 : 0,
        })
      )
        add(`到店时间参数无效：${key}`);
    }
  }

  const player = rules.player || {};

  for (const key of Object.keys(player)) {
    if (!['baseSpeed', 'baseCapacity', 'capacity', 'speed'].includes(key))
      add(`不支持的玩家字段：${key}`);
  }

  if (player.baseSpeed !== undefined && !validNumber(player.baseSpeed, { min: 0.001 }))
    add('玩家基础速度必须大于零。');

  if (
    player.baseCapacity !== undefined &&
    !validNumber(player.baseCapacity, { min: 1, integer: true })
  )
    add('玩家基础容量必须为正整数。');

  const keys = new Set(
    (snapshot.pads || []).map(/** 前置只接受真实建设、招聘和提交任务键。 */ (pad) => pad.key),
  );

  for (const kind of ['capacity', 'speed']) {
    const track = player[kind];
    const label = kind === 'capacity' ? '手持容量' : '移动速度';

    if (track == null) continue;

    if (
      !track ||
      typeof track !== 'object' ||
      Array.isArray(track) ||
      typeof track.enabled !== 'boolean' ||
      !Array.isArray(track.levels)
    ) {
      add(`${label}升级必须包含启用状态与等级列表。`);

      continue;
    }

    for (const key of Object.keys(track)) {
      if (!['enabled', 'levels'].includes(key)) add(`${label}升级轨含不支持字段：${key}`);
    }

    if (track.enabled && !track.levels.length) add(`${label}升级启用时至少需要一级。`);

    let previous =
      effectiveBalance(snapshot).player[kind === 'capacity' ? 'baseCapacity' : 'baseSpeed'];

    for (const [index, level] of track.levels.entries()) {
      if (!level || typeof level !== 'object' || Array.isArray(level)) {
        add(`${label}第 ${index + 1} 级配置无效。`);

        continue;
      }

      for (const key of Object.keys(level)) {
        if (!['value', 'cost', 'requires', 'requiresAny', 'minRank'].includes(key))
          add(`${label}等级含不支持字段：${key}`);
      }

      if (level.minRank !== undefined && !validNumber(level.minRank, { min: 1, integer: true }))
        add(`${label}等级门槛无效。`);

      if (!Array.isArray(level.requires)) add(`${label}第 ${index + 1} 级全部前置必须为列表。`);

      if (
        !validNumber(level.value, { min: 0.001, integer: kind === 'capacity' }) ||
        level.value <= previous
      )
        add(`${label}第 ${index + 1} 级效果必须高于前一级。`);

      previous = level.value;

      if (!validNumber(level.cost, { integer: true }))
        add(`${label}第 ${index + 1} 级价格必须为非负整数。`);

      for (const field of ['requires', 'requiresAny']) {
        const values = level[field] || [];

        if (
          !Array.isArray(values) ||
          new Set(values).size !== values.length ||
          values.some(/** 失效节点必须明确报错。 */ (key) => !keys.has(key))
        )
          add(`${label}第 ${index + 1} 级包含失效或重复前置。`);
      }
    }
  }

  return issues;
}

module.exports = {
  SIMULATION_FIELDS,
  supportsBalanceEditing,
  effectiveBalance,
  readPath,
  setOverride,
  validateBalance,
  normalizeBalance,
};
