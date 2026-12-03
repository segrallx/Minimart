'use strict';

/** 深拷贝 Creator 原生属性 dump，写入时保留类型、数组元素与 Inspector 元数据。 */
function copy(value) {
  return JSON.parse(JSON.stringify(value));
}

/** 递归填充已确认的原生属性，不允许草稿引入类型外的字段或直接序列化场景文本。 */
function fillDump(original, value, pads) {
  if (!original || !Object.hasOwn(original, 'value'))
    throw new Error('数值属性缺少 Creator 类型信息，请重新读取场景。');

  const result = copy(original);

  if (original.isArray) {
    if (!Array.isArray(value)) throw new Error('数值数组的草稿类型无效。');

    const template = original.elementTypeData || original.value[0];

    if (value.length && !template) throw new Error('Creator 未提供数值数组元素类型。');

    result.value = value.map(
      /** 每个元素重新复制模板，避免各级升级共用可变的前置引用数组。 */
      (entry) => fillDump(template, entry, pads),
    );
  } else if (original.type === 'cc.Node') {
    const pad = pads.get(value);

    if (!pad) throw new Error(`升级前置已不存在：${value}`);

    result.value = { uuid: pad.nodeUuid };
  } else if (original.value && typeof original.value === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Error('数值对象的草稿类型无效。');

    for (const [key, entry] of Object.entries(value)) {
      if (!Object.hasOwn(result.value, key)) throw new Error(`不支持的原生数值字段：${key}`);

      result.value[key] = fillDump(original.value[key], entry, pads);
    }
  } else {
    if (['Number', 'Enum'].includes(original.type) && !Number.isFinite(value))
      throw new Error('数值属性必须是有限数字。');

    if (original.type === 'Boolean' && typeof value !== 'boolean')
      throw new Error('数值开关必须是布尔值。');

    if (original.type === 'String' && typeof value !== 'string')
      throw new Error('数值标识必须是字符串。');

    result.value = value;
  }

  return result;
}

/** 把纯规则映射为固定原生字段；未启用的数值保留 Inspector 原值，只切换继承开关。 */
function authoringValues(rules) {
  const config = rules || {};

  const result = {
    simulationOverrides: Object.entries(config.simulation || {}).map(
      /** 只有上限允许空值，另存开关以避免 Creator 数字属性不能表达 null。 */
      ([key, value]) => ({ key, value: value ?? 0, useNull: value === null }),
    ),
    productPrices: Object.entries(config.productPrices || {}).map(
      /** 目录键映射为可在 Inspector 展开的原生商品数组。 */
      ([productId, price]) => ({ productId, price }),
    ),
    overrideStartingMoney: config.startingMoney !== undefined,
    overrideCustomerArrival: config.customerArrival !== undefined,
    overridePlayerBaseSpeed: config.player?.baseSpeed !== undefined,
    overridePlayerBaseCapacity: config.player?.baseCapacity !== undefined,
  };

  if (config.startingMoney !== undefined) result.startingMoney = config.startingMoney;

  if (config.customerArrival) {
    result.arrivalMode = config.customerArrival.mode === 'timed' ? 1 : 0;
    result.arrivalInterval = config.customerArrival.interval;
    result.replacementDelay = config.customerArrival.replacementDelay;
    result.firstArrivalDelay = config.customerArrival.firstDelay;
  }

  if (config.player?.baseSpeed !== undefined) result.playerBaseSpeed = config.player.baseSpeed;

  if (config.player?.baseCapacity !== undefined)
    result.playerBaseCapacity = config.player.baseCapacity;

  for (const kind of ['capacity', 'speed']) {
    const track = config.player?.[kind];

    result[`${kind}TrackMode`] = track == null ? 0 : track.enabled ? 1 : 2;

    if (track)
      result[`${kind}Levels`] = track.levels.map(
        /** 条件身份转换交给真实 Node dump，避免写入字符串模拟节点引用。 */
        (step) => ({
          value: step.value,
          cost: step.cost,
          prerequisites: step.requires,
          prerequisitesAny: step.requiresAny || [],
          minRank: step.minRank ?? 1,
        }),
      );
  }

  return result;
}

/** 读取真实作者组件身份后准备白名单字段，沿用外层事务的冲突保护、撤销与失败恢复。 */
async function prepareBalanceChanges(base, rules, request, fieldFromNode, sameValue) {
  const author = base.balanceAuthoring;

  if (!author) throw new Error('当前场景尚未准备数值作者组件。');

  const node = await request('scene', 'query-node', author.nodeUuid);

  const pads = new Map(
    base.pads.map(/** 真实业务节点是唯一合法前置引用来源。 */ (pad) => [pad.key, pad]),
  );

  const prepared = [];

  for (const [field, value] of Object.entries(authoringValues(rules))) {
    const identity = {
      componentIndex: author.componentIndex,
      componentUuid: author.componentUuid,
      label: '经营数值与玩家升级',
      field,
    };

    const before = fieldFromNode(node, identity);
    const after = fillDump(before, value, pads);

    if (sameValue(before, after)) continue;

    prepared.push({
      ...identity,
      uuid: author.nodeUuid,
      path: `__comps__.${author.componentIndex}.${field}`,
      before: copy(before),
      after,
    });
  }

  return prepared;
}

module.exports = { fillDump, authoringValues, prepareBalanceChanges };
