import assert from 'node:assert/strict';
import test from 'node:test';
import model from '../cocos-first/extensions/minimart-unlock-editor/model.cjs';
import balance from '../cocos-first/extensions/minimart-unlock-editor/balance-model.cjs';
import panelModule from '../cocos-first/extensions/minimart-unlock-editor/panel/balance.cjs';
import renderer from '../cocos-first/extensions/minimart-unlock-editor/panel/renderer.cjs';
import fs from 'node:fs';
import { Game, createDefaultLevelDefinition } from './Game.ts';
import {
  buildBalanceDefaults,
  effectivePlayerCapacity,
  effectivePlayerSpeed,
} from '../cocos-first/assets/scripts/BalanceRules.ts';

/** 创建真实形状的数值快照，同时覆盖只读图场景的独立写权限。 */
function snapshot() {
  return {
    version: 1,
    scene: { name: 'Store03_Portrait', uuid: 'portrait' },
    datasetRoot: 'mm/store03',
    editable: false,
    balanceEditable: true,
    balanceAuthoring: {
      nodeUuid: 'balance-node',
      componentUuid: 'balance-comp',
      componentIndex: 0,
    },
    balance: null,
    balanceDefaults: {
      startingMoney: 0,
      simulation: { customerSpeed: 10, maxCustomers: null },
      productPrices: { tomato: 5 },
      customerArrival: { mode: 'population', interval: 0, replacementDelay: 0, firstDelay: 0 },
      player: {
        baseSpeed: 23,
        baseCapacity: 3,
        capacity: { enabled: true, levels: [{ value: 4, cost: 15, requires: [] }] },
        speed: { enabled: false, levels: [] },
      },
    },
    pads: [
      {
        key: 'shelf',
        kind: 'build',
        label: '货架',
        nodeUuid: 'shelf',
        componentUuid: 'shelf-comp',
        componentIndex: 0,
        cost: 10,
        all: [],
        any: [],
        stationIds: [],
      },
    ],
    sectionTiles: [],
    initialUnlockedStages: [],
    metadata: {},
  };
}

test(
  '数值权限独立于图权限且差异保留最小覆盖和并发保护',
  /** 大店等只开放数值时不能越权修改地贴。 */ () => {
    const base = snapshot();
    const draft = model.cloneSnapshot(base);

    draft.balance = { productPrices: { tomato: 9 } };
    assert.equal(model.supportsBalanceEditing(base), true);

    assert.deepEqual(model.diffDraft(base, draft), [
      { key: '@balance', field: 'rules', before: null, after: draft.balance },
    ]);

    assert.deepEqual(model.validateGraph(draft).errors, []);

    assert.throws(
      /** 数值变化也必须使旧快照失效。 */ () => model.assertUnchanged(base, draft),
      /过期/,
    );

    draft.pads[0].cost = 8;
    assert.throws(/** 独立权限不放开只读地贴。 */ () => model.diffDraft(base, draft), /只读/);
    draft.pads[0].cost = 10;
    base.balanceAuthoring = null;
    draft.balanceAuthoring = null;

    assert.throws(
      /** 缺少真实作者组件不能伪造可编辑标记。 */ () => model.diffDraft(base, draft),
      /作者组件/,
    );
  },
);

test(
  '恢复字段继承清除空对象但不会展开整份默认',
  /** 多个独立覆盖互不覆盖且默认对象保持不变。 */ () => {
    const base = snapshot();
    let current = balance.setOverride(null, ['productPrices', 'tomato'], 8);

    current = balance.setOverride(current, ['player', 'baseSpeed'], 26);
    assert.deepEqual(current, { productPrices: { tomato: 8 }, player: { baseSpeed: 26 } });
    const actual = balance.effectiveBalance({ ...base, balance: current });

    assert.equal(actual.productPrices.tomato, 8);
    assert.equal(actual.player.baseSpeed, 26);
    assert.equal(actual.player.capacity.levels[0].value, 4);
    assert.equal(base.balanceDefaults.player.baseSpeed, 23);
    current = balance.setOverride(current, ['player', 'baseSpeed'], undefined);
    current = balance.setOverride(current, ['productPrices', 'tomato'], undefined);
    assert.equal(current, null);
  },
);

test(
  '价格、能力与前置配置拒绝负值、非整数、未知字段和失效节点',
  /** 坏输入应在应用前明确反馈，不进入运行时。 */ () => {
    const base = snapshot();

    for (const rules of [
      { productPrices: { tomato: 1.5 } },
      { productPrices: { unknown: 5 } },
      { simulation: { customerInterval: 2 } },
      { player: { baseCapacity: 0 } },
      {
        player: {
          speed: { enabled: true, levels: [{ value: 25, cost: 10, requires: ['unknown'] }] },
        },
      },
      { player: { capacity: { enabled: true, levels: [{ value: 3, cost: 10, requires: [] }] } } },
    ])
      assert(balance.validateBalance({ ...base, balance: rules }).length > 0);

    assert.deepEqual(
      balance.validateBalance({
        ...base,
        balance: {
          player: {
            speed: { enabled: true, levels: [{ value: 26, cost: 100, requires: ['shelf'] }] },
          },
        },
      }),
      [],
    );

    assert(
      model
        .analyzeImpacts(base, { ...base, balance: { startingMoney: 100 } })
        .some(/** 数值单独变化也需给出新档复核提示。 */ (issue) => issue.key === '@balance'),
    );
  },
);

/** 足以执行真实数值表单模块的最小 DOM，不复制模块的状态逻辑。 */
class Element {
  /** 标准输入属性为测试赋值和读取提供同一对象。 */
  constructor(tag, document) {
    this.tagName = tag;
    this.ownerDocument = document;
    this.children = [];
    this.dataset = {};
    this.listeners = new Map();
    this.value = '';
  }

  /** 模拟元素拼接并维护所属容器。 */
  append(...nodes) {
    for (const node of nodes) {
      node.parentNode = this;
      this.children.push(node);
    }
  }

  /** 重绘移除陈旧元素引用，防止过期控件继续提交。 */
  replaceChildren() {
    for (const node of this.children) node.parentNode = null;

    this.children = [];
  }

  /** 属性赋值保留原生可访问性标签供检查。 */
  setAttribute(key, value) {
    this[key] = value;
  }

  /** 注册模块级事件，挂载计数可用于检测泄漏。 */
  addEventListener(type, handler) {
    this.listeners.set(type, handler);
  }

  /** 仅匹配当前回调时解除监听。 */
  removeEventListener(type, handler) {
    if (this.listeners.get(type) === handler) this.listeners.delete(type);
  }

  /** 根据父链检查元素是否属于当前渲染树。 */
  contains(node) {
    return node === this || Boolean(node?.parentNode && this.contains(node.parentNode));
  }

  /** 面板事件只查找自己的声明式按钮。 */
  closest() {
    return this.dataset.balanceAction ? this : this.parentNode?.closest();
  }
}

/** 展平真实渲染树，检查字段和按钮确实存在。 */
function nodes(root) {
  return [root, ...root.children.flatMap(nodes)];
}

/** 将真实模块连到草稿回路，避免测试只验证与实现镜像的纯函数。 */
function harness() {
  const document = {
    createElement: /** 所有控件保留同一文档身份。 */ (tag) => new Element(tag, document),
  };

  const container = new Element('div', document);

  const host = {
    document,
    draft: snapshot(),
    readOnly: false,
    changes: 0,
    canEditBalance: /** 模拟宿主独立的数值权限。 */ () => !host.readOnly,
    replaceDraft: /** 草稿更改与真实宿主一致触发重绘。 */ (draft) => {
      host.draft = draft;
      host.changes += 1;
      panel.render(draft, panel.section);
    },
  };

  const panel = new panelModule.BalancePanel(host);

  panel.mount(container);
  panel.render(host.draft);

  return { panel, host, container };
}

test(
  '表单编辑只保存目标覆盖、继承恢复与只读查看不误写',
  /** 执行真实输入和按钮事件而非直接替换结果。 */ () => {
    const { panel, host, container } = harness();

    const input = nodes(container).find(
      /** 定位实际商品覆盖输入。 */ (node) =>
        node.dataset.balancePath === '["productPrices","tomato"]' && node.tagName === 'input',
    );

    input.value = '9';
    panel.handleChange(input);
    assert.deepEqual(host.draft.balance, { productPrices: { tomato: 9 } });

    const reset = nodes(container).find(
      /** 恢复该字段必须清除覆盖。 */ (node) =>
        node.dataset.balanceAction === 'reset' &&
        node.dataset.path === '["productPrices","tomato"]',
    );

    panel.handleClick(reset);
    assert.equal(host.draft.balance, null);
    host.readOnly = true;
    panel.render(host.draft);

    assert(
      nodes(container)
        .filter(/** 只读状态下所有可写标量均禁用。 */ (node) => node.tagName === 'input')
        .every(/** 不依赖颜色表达只读。 */ (node) => node.disabled),
    );

    assert.equal(host.changes, 2);
    panel.dispose();
    assert.equal(container.listeners.size, 0);
  },
);

test(
  '速度升级从继承禁用切为可购买曲线且条件只使用当前地贴',
  /** 默认无速度轨，明确开启后才生成自定义等级。 */ () => {
    const { panel, host, container } = harness();

    panel.render(host.draft, 'upgrades');

    const mode = nodes(container).find(
      /** 查找速度而非容量轨的选择器。 */ (node) => node.dataset.trackMode === 'speed',
    );

    mode.value = 'custom';
    panel.handleChange(mode);
    assert.equal(host.draft.balance.player.speed.enabled, true);
    assert.equal(host.draft.balance.player.speed.levels[0].value, 25);
    assert.deepEqual(host.draft.balance.player.speed.levels[0].requires, []);

    const add = nodes(container).find(
      /** 新档位操作使用稳定轨道身份。 */ (node) =>
        node.dataset.balanceAction === 'add-level' && node.dataset.kind === 'speed',
    );

    panel.handleClick(add);
    assert.equal(host.draft.balance.player.speed.levels.length, 2);

    const requires = nodes(container).find(
      /** 真实前置列表只能引用当前场景节点。 */ (node) =>
        node.dataset.trackKind === 'speed' && node.dataset.trackField === 'requires',
    );

    assert.deepEqual(
      requires.children.map(/** 选项值保持运行时完整键。 */ (node) => node.value),
      ['shelf'],
    );
  },
);

test(
  '界面只保留读取与保存，保存按内部应用后原生保存顺序完成',
  /** 不要求策划理解草稿与独立测试进度。 */ async () => {
    const template = fs.readFileSync(
      new URL(
        '../cocos-first/extensions/minimart-unlock-editor/panel/template.html',
        import.meta.url,
      ),
      'utf8',
    );

    const toolbar = template.slice(
      template.indexOf('<div class="toolbar"'),
      template.indexOf('<div id="notice"'),
    );

    assert.deepEqual(
      [...toolbar.matchAll(/data-action="([^"]+)"/g)].map(
        /** 检查真实声明按钮而非旧方法仍存在。 */ (match) => match[1],
      ),
      ['load', 'save'],
    );

    assert(!template.includes('data-view="progression"'));
    assert(!template.includes('data-action="simulate-mode"'));
    const panel = Object.create(renderer.UnlockEditorPanel.prototype);
    const operations = [];
    const draft = { ...snapshot(), balance: { startingMoney: 100 } };

    Object.assign(panel, {
      base: snapshot(),
      draft,
      canApply: /** 已准备的数值作者允许只读图场景保存。 */ () => true,
      checks: /** 本测试关注操作顺序，结构校验由模型用例覆盖。 */ () => ({ errors: [] }),
      request: /** 原生回包与预期写入后的快照一致。 */ async (name, payload) => {
        operations.push(name);
        assert(payload.base);

        return draft;
      },
      acceptSnapshot: /** 与真实宿主一致清除已应用差异。 */ (value) => {
        panel.base = value;
        panel.draft = value;
      },
      setNotice: /** 记录最终已保存反馈。 */ (message) => {
        panel.notice = message;
      },
    });

    await panel.save();
    assert.deepEqual(operations, ['apply-draft', 'save-scene']);
    assert.match(panel.notice, /已保存/);
  },
);

test(
  '保存应用失败保留尚未保存的编辑且不继续保存场景',
  /** IPC错误不能清除用户输入或伪报保存成功。 */ async () => {
    const panel = Object.create(renderer.UnlockEditorPanel.prototype);
    const base = snapshot();
    const draft = { ...snapshot(), balance: { startingMoney: 100 } };
    const operations = [];

    Object.assign(panel, {
      base,
      draft,
      canApply: /** 写入权限已经由宿主验证。 */ () => true,
      checks: /** 输入在模型层已经校验通过。 */ () => ({ errors: [] }),
      request: /** 模拟原生写入检测到外部修改。 */ async (name) => {
        operations.push(name);
        throw new Error('场景已变化');
      },
    });

    await assert.rejects(/** 让宿主统一展示保存失败。 */ () => panel.save(), /场景已变化/);
    assert.equal(panel.draft, draft);
    assert.equal(panel.base, base);
    assert.deepEqual(operations, ['apply-draft']);
  },
);

test(
  '到店规则任一字段修改保存完整四字段并整组恢复继承',
  /** 原生组件按一组覆盖开关序列化，面板不能生成不完整到店配置。 */ () => {
    const { panel, host, container } = harness();

    const mode = nodes(container).find(
      /** 查找实际到店模式选择器。 */ (node) => node.dataset.valueType === 'string',
    );

    mode.value = 'timed';
    panel.handleChange(mode);

    assert.deepEqual(host.draft.balance.customerArrival, {
      mode: 'timed',
      interval: 1,
      replacementDelay: 0,
      firstDelay: 0,
    });

    const reset = nodes(container).find(
      /** 任一时间字段的继承都恢复整组。 */ (node) =>
        node.dataset.balanceAction === 'reset' &&
        node.dataset.path === '["customerArrival","interval"]',
    );

    panel.handleClick(reset);
    assert.equal(host.draft.balance, null);
  },
);

test(
  '原生默认容量曲线跟随基础量显示且可选等级字段规范化',
  /** 显示值与运行时每级加一一致，不把空可选字段写回造成指纹变化。 */ () => {
    const base = snapshot();

    base.balanceNativeCapacity = true;
    base.balance = { player: { baseCapacity: 8 } };
    assert.equal(balance.effectiveBalance(base).player.capacity.levels[0].value, 9);

    assert.deepEqual(
      balance.normalizeBalance({
        simulation: {},
        productPrices: {},
        player: {
          speed: {
            enabled: true,
            levels: [{ value: 26, cost: 10, requires: [], requiresAny: [], minRank: 1 }],
          },
        },
      }),
      { player: { speed: { enabled: true, levels: [{ value: 26, cost: 10, requires: [] }] } } },
    );
  },
);

test(
  '节点镜头默认只展示且第一次修改形成该节点完整覆盖',
  /** 两个勾选框不应把整张原版默认表转换为自定义镜头。 */ () => {
    const { host, container } = harness();
    const panel = Object.create(renderer.UnlockEditorPanel.prototype);

    Object.assign(panel, {
      document: host.document,
      draft: {
        ...snapshot(),
        padFocus: null,
        padFocusDefaults: { shelf: { appear: true, unlock: false } },
      },
      selectedKey: 'shelf',
      canApply: /** 数值作者权限允许独立编辑镜头聚焦。 */ () => true,
      replaceDraft: /** 本用例只检验编辑数据，不调用整页重绘。 */ (draft) => {
        panel.draft = draft;
      },
    });

    panel.renderPadFocus(container, panel.draft.pads[0]);

    const checkboxes = nodes(container).filter(
      /** 实际渲染节点聚焦的两个控件。 */ (node) => node.dataset.padFocus,
    );

    assert.deepEqual(
      checkboxes.map(/** 勾选值来自本关原版默认。 */ (node) => node.checked),
      [true, false],
    );

    assert.equal(panel.draft.padFocus, null);
    checkboxes[1].checked = true;
    panel.handleChange(checkboxes[1]);
    assert.deepEqual(panel.draft.padFocus, { shelf: { appear: true, unlock: true } });
    const base = { ...snapshot(), padFocus: null, padFocusDefaults: panel.draft.padFocusDefaults };

    assert.deepEqual(model.diffDraft(base, panel.draft), [
      { key: '@level', field: 'padFocus', before: null, after: panel.draft.padFocus },
    ]);

    assert.deepEqual(model.validateGraph(panel.draft).errors, []);
    panel.draft.padFocus.shelf.appear = 'yes';

    assert(
      model
        .validateGraph(panel.draft)
        .errors.some(
          /** 非布尔值必须在写入前被拒绝。 */ (issue) => issue.message.includes('镜头聚焦'),
        ),
    );
  },
);

test(
  '表单禁用继承与自定义升级只停止购买，读档及重新启用均保留已购能力',
  /** 从真实表单生成运行配置，覆盖此前禁用会清空等级表的回归。 */ () => {
    const cases = [
      { kind: 'capacity', custom: false },
      { kind: 'capacity', custom: true },
      { kind: 'speed', custom: true },
    ];

    for (const { kind, custom } of cases) {
      const definition = createDefaultLevelDefinition();

      if (custom) {
        definition.balance = {
          player: {
            [kind]: {
              enabled: true,
              levels: [
                { value: kind === 'capacity' ? 6 : 27, cost: 10, requires: [] },
                { value: kind === 'capacity' ? 9 : 31, cost: 20, requires: [] },
              ],
            },
          },
        };
      }

      const game = new Game({ levelDefinition: definition });

      game.state.money = 1000;
      assert.equal(game.upgrade(kind), true);
      const saved = game.serialize();

      const expectedValue =
        kind === 'capacity' ? effectivePlayerCapacity(game) : effectivePlayerSpeed(game);

      const { panel, host, container } = harness();

      host.draft = {
        ...snapshot(),
        balance: definition.balance || null,
        balanceDefaults: buildBalanceDefaults(definition),
        balanceNativeCapacity: !custom,
      };

      const expectedLevels = structuredClone(
        balance.effectiveBalance(host.draft).player[kind].levels,
      );

      panel.render(host.draft, 'upgrades');

      let mode = nodes(container).find(
        /** 定位当前测试轨道的真实启停控件。 */ (node) => node.dataset.trackMode === kind,
      );

      mode.value = 'disabled';
      panel.handleChange(mode);
      assert.equal(host.draft.balance.player[kind].enabled, false);
      assert.deepEqual(host.draft.balance.player[kind].levels, expectedLevels);

      assert(
        nodes(container).some(
          /** 禁用后的可见说明明确已有能力不会丢失。 */ (node) =>
            node.textContent?.includes('保留已有升级效果'),
        ),
      );

      const disabled = new Game({
        levelDefinition: { ...definition, balance: host.draft.balance },
      });

      assert.equal(disabled.load(saved), true);
      assert.equal(disabled.state.upgrades[kind], 1);

      assert.equal(
        kind === 'capacity' ? effectivePlayerCapacity(disabled) : effectivePlayerSpeed(disabled),
        expectedValue,
      );

      assert.equal(
        disabled.upgrades.some(/** 禁用只隐藏该轨购买入口。 */ (option) => option.id === kind),
        false,
      );

      assert.equal(disabled.upgrade(kind), false);

      mode = nodes(container).find(
        /** 停购后仍保留可重新启用的同轨选择器。 */ (node) => node.dataset.trackMode === kind,
      );

      mode.value = 'custom';
      panel.handleChange(mode);
      assert.equal(host.draft.balance.player[kind].enabled, true);
      assert.deepEqual(host.draft.balance.player[kind].levels, expectedLevels);
      const enabled = new Game({ levelDefinition: { ...definition, balance: host.draft.balance } });

      assert.equal(enabled.load(saved), true);
      assert.equal(enabled.state.upgrades[kind], 1);

      assert.equal(
        kind === 'capacity' ? effectivePlayerCapacity(enabled) : effectivePlayerSpeed(enabled),
        expectedValue,
      );

      assert.equal(enabled.upgrade(kind), true);
      assert.equal(enabled.state.upgrades[kind], 2);
    }
  },
);
