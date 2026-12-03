import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const require = createRequire(import.meta.url);

const {
  fillDump,
  authoringValues,
} = require('../cocos-first/extensions/minimart-unlock-editor/balance-transaction.cjs');

const {
  applyTransaction,
} = require('../cocos-first/extensions/minimart-unlock-editor/transaction.cjs');

/** 构造带元数据的标量 dump，验证编排写入保留 Creator Inspector 的类型信息。 */
function scalar(value) {
  return {
    type: typeof value === 'boolean' ? 'Boolean' : typeof value === 'number' ? 'Number' : 'String',
    value,
    displayName: '原生字段',
  };
}

/** 结构数组采用 Creator 现场查询的 elementTypeData.value 形状，不以 JSON 字符串代替。 */
function array(type, fields) {
  return {
    type,
    isArray: true,
    value: [],
    elementTypeData: { type, value: fields, displayName: '原生元素' },
  };
}

/** 递归提取属性实际值，让测试通过真实序列化结构读回编译结果。 */
function unwrap(dump) {
  if (dump.isArray) return dump.value.map(unwrap);

  if (dump.type === 'cc.Node') return dump.value.uuid;

  if (dump.value && typeof dump.value === 'object')
    return Object.fromEntries(
      Object.entries(dump.value).map(
        /** 结构对象的每个值仍是独立属性 dump。 */ ([key, field]) => [key, unwrap(field)],
      ),
    );

  return dump.value;
}

/** 生成最小有效作者快照与原生组件，测试数值写入和回滚而不是只验证映射函数。 */
function harness(failAt = 0) {
  const snapshot = {
    version: 1,
    scene: { name: 'Store01_Big', uuid: 'scene' },
    levelId: 'big',
    datasetRoot: 'mm/big-store1',
    editable: false,
    balanceEditable: true,
    balanceAuthoring: { nodeUuid: 'level', componentUuid: 'balance', componentIndex: 1 },
    balance: null,
    padFocus: null,
    padFocusDefaults: { shelf: { appear: false, unlock: false } },
    balanceDefaults: { productPrices: { tomato: 1 }, player: { baseSpeed: 23, baseCapacity: 3 } },
    pads: [
      {
        key: 'shelf',
        label: '货架',
        nodeUuid: 'shelf-node',
        componentUuid: 'shelf-comp',
        componentIndex: 0,
        kind: 'build',
        cost: 3,
        all: [],
        any: [],
        stationIds: [],
      },
    ],
    initialUnlockedStages: [],
    sectionTiles: [],
    metadata: {},
  };

  const fields = {
    uuid: scalar('balance'),
    simulationOverrides: array('BalanceNumberOverride', {
      key: scalar(''),
      value: scalar(0),
      useNull: scalar(false),
    }),
    productPrices: array('BalanceProductPrice', { productId: scalar(''), price: scalar(1) }),
    overrideStartingMoney: scalar(false),
    startingMoney: scalar(0),
    overrideCustomerArrival: scalar(false),
    arrivalMode: scalar(0),
    arrivalInterval: scalar(2),
    replacementDelay: scalar(0),
    firstArrivalDelay: scalar(0),
    overridePlayerBaseSpeed: scalar(false),
    playerBaseSpeed: scalar(23),
    overridePlayerBaseCapacity: scalar(false),
    playerBaseCapacity: scalar(3),
    capacityTrackMode: scalar(0),
    speedTrackMode: scalar(0),
  };

  let writes = 0;
  const calls = [];

  const padFields = {
    uuid: scalar('shelf-comp'),
    focusOverride: scalar(false),
    focusOnAppear: scalar(false),
    focusOnUnlock: scalar(false),
  };

  /** 每次从原生属性重新编译，独立验证读回而不直接复制输入草稿。 */
  async function readGraph() {
    const result = structuredClone(snapshot);
    const rules = {};
    const simulation = unwrap(fields.simulationOverrides);
    const prices = unwrap(fields.productPrices);

    if (simulation.length)
      rules.simulation = Object.fromEntries(
        simulation.map(
          /** 空上限通过独立开关恢复。 */ (entry) => [
            entry.key,
            entry.useNull ? null : entry.value,
          ],
        ),
      );

    if (prices.length)
      rules.productPrices = Object.fromEntries(
        prices.map(/** 保留各商品真实价格。 */ (entry) => [entry.productId, entry.price]),
      );

    if (fields.overrideStartingMoney.value) rules.startingMoney = fields.startingMoney.value;

    if (fields.overridePlayerBaseSpeed.value)
      rules.player = { baseSpeed: fields.playerBaseSpeed.value };

    result.balance = Object.keys(rules).length ? rules : null;

    result.padFocus = padFields.focusOverride.value
      ? { shelf: { appear: padFields.focusOnAppear.value, unlock: padFields.focusOnUnlock.value } }
      : null;

    return result;
  }

  /** 模拟 Creator 在消息写入后断线，检查当前失败字段也被纳入恢复。 */
  async function request(channel, message, arg) {
    assert.equal(channel, 'scene');
    calls.push(message);

    if (message === 'query-node' && arg === 'shelf-node')
      return { __comps__: [{ value: structuredClone(padFields) }] };

    if (message === 'query-node')
      return { __comps__: [{ value: {} }, { value: structuredClone(fields) }] };

    if (message === 'begin-recording') return 'undo';

    if (message === 'end-recording' || message === 'cancel-recording') return true;

    assert.equal(message, 'set-property');
    const field = arg.path.split('.').at(-1);

    const target = arg.uuid === 'shelf-node' ? padFields : fields;

    target[field] = structuredClone(arg.dump);
    writes++;

    if (writes === failAt) throw new Error('写入后连接失败');

    return true;
  }

  return { readGraph, request, calls, fields };
}

test(
  'native upgrade arrays retain typed fields and real node references',
  /** 验证多级结构和空 Node[] 的类型模板真正展开，不把 ID 当成引用。 */ () => {
    const nodes = {
      type: 'cc.Node',
      isArray: true,
      value: [],
      elementTypeData: { type: 'cc.Node', value: { uuid: '' } },
    };

    const original = array('BalanceUpgradeStep', {
      value: scalar(4),
      cost: scalar(15),
      prerequisites: nodes,
      prerequisitesAny: structuredClone(nodes),
      minRank: scalar(1),
    });

    const rules = {
      player: {
        speed: {
          enabled: true,
          levels: [{ value: 28, cost: 20, requires: ['job:cashier'], requiresAny: ['shelf'] }],
        },
      },
    };

    const values = authoringValues(rules);

    const after = fillDump(
      original,
      values.speedLevels,
      new Map([
        ['job:cashier', { nodeUuid: 'cashier-node' }],
        ['shelf', { nodeUuid: 'shelf-node' }],
      ]),
    );

    assert.deepEqual(unwrap(after), [
      {
        value: 28,
        cost: 20,
        prerequisites: ['cashier-node'],
        prerequisitesAny: ['shelf-node'],
        minRank: 1,
      },
    ]);

    assert.equal(after.elementTypeData.displayName, '原生元素');
    assert.deepEqual(original.value, []);

    assert.throws(
      /** 消失的条件必须阻止写入。 */ () => fillDump(original, values.speedLevels, new Map()),
      /前置已不存在/,
    );
  },
);

test(
  'balance-only edit applies to a read-only graph and preserves real component identity',
  /** 验证大店数值权限独立于地贴权限，保存后从原生属性编译回同一份配置。 */ async () => {
    const editor = harness();
    const base = await editor.readGraph();
    const draft = structuredClone(base);

    draft.balance = {
      productPrices: { tomato: 4 },
      simulation: { maxCustomers: null },
      startingMoney: 25,
      player: { baseSpeed: 27 },
    };

    const applied = await applyTransaction({ base, draft, ...editor });

    assert.deepEqual(applied.balance, draft.balance);

    assert.equal(
      editor.calls.filter(
        /** 一次数值保存只能产生一条原生撤销记录。 */ (name) => name === 'begin-recording',
      ).length,
      1,
    );

    assert.equal(editor.calls.at(-1), 'end-recording');
    assert.equal(editor.fields.uuid.value, 'balance');
  },
);

test(
  'failed native balance write restores the complete pre-edit state',
  /** 验证结构数组已经改变后出现失败也可还原，不能只取消撤销记录。 */ async () => {
    const editor = harness(2);
    const base = await editor.readGraph();
    const draft = structuredClone(base);

    draft.balance = {
      productPrices: { tomato: 4 },
      simulation: { maxCustomers: 5 },
      startingMoney: 25,
    };

    await assert.rejects(applyTransaction({ base, draft, ...editor }), /已恢复应用前/);
    assert.deepEqual(await editor.readGraph(), base);
    assert.equal(editor.calls.at(-1), 'cancel-recording');
  },
);

test(
  'two node focus switches save through real pad fields and restore inheritance',
  /** 验证双开关不依赖隐藏 JSON，取消覆盖只恢复继承而不改变地贴价格或身份。 */ async () => {
    const editor = harness();
    const base = await editor.readGraph();
    const draft = structuredClone(base);

    draft.padFocus = { shelf: { appear: true, unlock: false } };

    const applied = await applyTransaction({ base, draft, ...editor });

    assert.deepEqual(applied.padFocus, draft.padFocus);
    assert.equal(applied.pads[0].cost, 3);

    const restored = await applyTransaction({ base: applied, draft: base, ...editor });

    assert.deepEqual(restored, base);
  },
);

test(
  'scene snapshots ignore matrix rounding noise but detect actual position changes',
  /** 验证现场发现的末位浮点抖动不会阻止保存，真实作者位移仍进入冲突快照。 */ () => {
    const source = readFileSync(
      new URL('../cocos-first/extensions/minimart-unlock-editor/scene.cjs', import.meta.url),
      'utf8',
    );

    const module = { exports: {} };

    vm.runInNewContext(source + '\nmodule.exports.positionOf = positionOf;', {
      module,
      exports: module.exports,
      require: createRequire(
        new URL('../cocos-first/extensions/minimart-unlock-editor/scene.cjs', import.meta.url),
      ),
    });

    const first = module.exports.positionOf({
      worldPosition: { x: 0.9400000000000044, y: 0.28, z: 4.554000000000006 },
    });

    const drift = module.exports.positionOf({
      worldPosition: { x: 0.9400000000000045, y: 0.28, z: 4.554000000000006 },
    });

    const moved = module.exports.positionOf({ worldPosition: { x: 0.941, y: 0.28, z: 4.554 } });

    assert.equal(JSON.stringify(first), JSON.stringify(drift));
    assert.notEqual(JSON.stringify(first), JSON.stringify(moved));
  },
);
