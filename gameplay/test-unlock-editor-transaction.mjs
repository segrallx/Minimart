import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const require = createRequire(import.meta.url);

const {
  applyTransaction,
  referenceDump,
} = require('../cocos-first/extensions/minimart-unlock-editor/transaction.cjs');

/** 测试夹具复制生产快照和 dump，保证恢复比较不被共享引用掩盖。 */
function copy(value) {
  return JSON.parse(JSON.stringify(value));
}

/** 提供三个真实身份独立的地贴，覆盖空数组、非空前置和跨节点批量修改。 */
function fixture() {
  return {
    version: 1,
    scene: { uuid: 'scene-uuid', name: 'Store01_Classic' },
    authoringUuid: 'author-uuid',
    authoringNodeUuid: 'author-node',
    authoringComponentIndex: 0,
    plan: null,
    layout: { positions: {} },
    levelId: 'test-classic',
    datasetRoot: 'mm',
    editable: true,
    pads: ['a', 'b', 'c'].map(
      /** 每个节点都带组件 UUID，防止事务仅凭名称或数组索引误写。 */
      (key, index) => ({
        key,
        nodeUuid: `node-${key}`,
        componentUuid: `component-${key}`,
        componentIndex: 0,
        kind: 'build',
        label: key,
        cost: index + 1,
        all: index ? [index === 1 ? 'a' : 'b'] : [],
        any: [],
        stationIds: [key],
      }),
    ),
    initialUnlockedStages: [],
    sectionTiles: [],
    metadata: {},
  };
}

/** 构造与 Creator 3.8.6 现场查询相同结构的节点数组，保留 Inspector 类型元数据。 */
function nodeArray(keys, snapshot) {
  return {
    type: 'cc.Node',
    isArray: true,
    tooltip: '测试中仍须保留此元数据',
    elementTypeData: { type: 'cc.Node', value: { uuid: '' }, visible: true },
    value: keys.map(
      /** 前置引用使用实际 nodeUuid，模型 key 不进入引擎对象引用。 */
      (key) => ({
        type: 'cc.Node',
        value: {
          uuid: snapshot.pads.find(/** 查询夹具中的目标身份。 */ (pad) => pad.key === key).nodeUuid,
        },
        visible: true,
      }),
    ),
  };
}

/** 用原生消息边界模拟 Editor，允许在写入后故障以检验完整恢复而非仅取消记录。 */
function harness(options = {}) {
  const current = options.snapshot ? copy(options.snapshot) : fixture();
  const calls = [];
  let writeCount = 0;
  let failed = false;
  let reads = 0;
  let nodeQueries = 0;

  /** 模拟独立 Inspector 操作，只在指定消息边界修改一项实际属性。 */
  function externalEdit(edit) {
    if (!edit) return;

    const pad = current.pads.find(/** 定位模拟外部操作的地贴。 */ (item) => item.key === edit.key);

    pad[edit.field] = copy(edit.value);
  }

  /** 读取时可注入外部 Inspector 修改，覆盖异步预检期间的竞态。 */
  async function readGraph() {
    reads++;

    if (options.staleAtRead === reads) current.pads[2].label = '外部修改';

    return copy(current);
  }

  /** 只模拟事务使用的官方消息；错误发生前可以先改变状态，防止漏恢复最后一条。 */
  async function request(channel, message, ...args) {
    assert.equal(channel, 'scene');
    calls.push({ message, args: copy(args) });

    if (message === 'query-node') {
      if (args[0] === current.authoringNodeUuid)
        return {
          __comps__: [
            {
              value: {
                uuid: { type: 'String', value: current.authoringUuid },
                progressionPlanJson: {
                  type: 'String',
                  value: current.plan ? JSON.stringify(current.plan) : '',
                },
                editorLayoutJson: { type: 'String', value: JSON.stringify(current.layout) },
              },
            },
          ],
        };

      const pad = current.pads.find(/** 匹配当前查询节点。 */ (item) => item.nodeUuid === args[0]);

      const dump = {
        __comps__: [
          {
            value: {
              uuid: {
                type: 'String',
                value: options.badComponent ? 'replaced' : pad.componentUuid,
              },
              prerequisites: nodeArray(pad.all, current),
              prerequisitesAny: nodeArray(pad.any, current),
              cost: { type: 'Number', value: pad.cost, min: 0 },
              label: { type: 'String', value: pad.label },
            },
          },
        ],
      };

      nodeQueries++;

      if (options.varyMetadata) {
        const property = dump.__comps__[0].value.prerequisitesAny;

        property.tooltip = `动态字段提示 ${nodeQueries}`;

        for (const element of property.value) element.tooltip = `动态元素提示 ${nodeQueries}`;
      }

      return dump;
    }

    if (message === 'begin-recording') {
      externalEdit(options.beforeFirstWrite);

      return 'undo-id';
    }

    if (message === 'end-recording')
      return options.undefinedCommit ? undefined : !options.failCommit;

    if (message === 'cancel-recording') return true;

    assert.equal(message, 'set-property');
    const change = args[0];

    const pad = current.pads.find(
      /** 查找属性消息真正指向的节点。 */ (item) => item.nodeUuid === change.uuid,
    );

    const name = change.path.split('.').at(-1);

    assert.equal(change.record, false);

    if (name === 'progressionPlanJson' || name === 'editorLayoutJson')
      current[name === 'progressionPlanJson' ? 'plan' : 'layout'] = change.dump.value
        ? JSON.parse(change.dump.value)
        : null;
    else if (name === 'prerequisites' || name === 'prerequisitesAny')
      pad[name === 'prerequisites' ? 'all' : 'any'] = change.dump.value.map(
        /** 把引擎引用还原为模型键，供生产模型完整指纹校验。 */
        (value) =>
          current.pads.find(/** 定位节点引用。 */ (item) => item.nodeUuid === value.value.uuid).key,
      );
    else pad[name] = change.dump.value;

    writeCount++;

    if (writeCount === 1) externalEdit(options.afterFirstWrite);

    if (!failed && options.failWrite === writeCount) {
      failed = true;

      throw new Error('模拟修改后连接失败');
    }

    return true;
  }

  return { current, calls, readGraph, request };
}

/** 为真实场景脚本提供引擎对象与原生接口，禁止出现 Editor IPC，从而验证本地事务路由。 */
function sceneAdapter(editor) {
  const nativeCalls = [];
  const current = editor.current;

  /** 每次读取都从模拟 Editor 的当前值构造组件，保持真实事务读写反馈。 */
  function authoringPads() {
    const pads = current.pads.map(
      /** 节点身份稳定，组件值随原生属性写入更新，位置字段由真实场景读取器补出。 */
      (pad) => {
        const component = {
          key: pad.key,
          uuid: pad.componentUuid,
          kind: pad.kind === 'hire' ? 1 : 0,
          label: pad.label,
          cost: pad.cost,
          stationIds: pad.stationIds,
          hasSectionGate: false,
          node: {
            uuid: pad.nodeUuid,
            worldPosition: { x: 0, y: 0, z: 0 },
            /** 场景读取器应从实际组件数组推导序号，而不是猜测固定组件索引。 */
            getComponents() {
              return [component];
            },
          },
        };

        return component;
      },
    );

    for (let index = 0; index < pads.length; index++) {
      const pad = current.pads[index];

      /** 把纯数据依赖恢复成真实节点引用，供生产 readGraph 再解析。 */
      function references(keys) {
        return keys.map(
          /** 地贴依赖查找稳定键，保持招聘和建造命名空间。 */
          (key) => pads.find(/** 按依赖键定位组件。 */ (item) => item.key === key).node,
        );
      }

      pads[index].prerequisites = references(pad.all);
      pads[index].prerequisitesAny = references(pad.any);
    }

    return pads;
  }

  const authoring = {
    uuid: current.authoringUuid,
    levelId: current.levelId,
    datasetRoot: current.datasetRoot,
    initialUnlockedStages: current.initialUnlockedStages,
    node: {
      uuid: current.authoringNodeUuid,
      /** 作者组件也从实际数组定位索引，不能把地贴组件序号套给作者入口。 */
      getComponents() {
        return [authoring];
      },
      /** 返回当前作者地贴，避免测试复制真实 readGraph 的序列化实现。 */
      getComponentsInChildren: authoringPads,
    },
    /** 只提供场景读取器所需的分区数据。 */
    getDefaultDefinition() {
      return { sectionTiles: current.sectionTiles };
    },
    /** 元数据由作者入口提供，场景脚本不能复制教程与镜头常量。 */
    getUnlockEditorMetadata() {
      return current.metadata;
    },
    /** 方案和布局按当前事务写入值回读，检验完整快照一致性。 */
    getProgressionPlan() {
      return current.plan;
    },
    /** 面板位置不能替代游戏世界坐标。 */
    getEditorLayout() {
      return current.layout;
    },
  };

  const scene = {
    ...current.scene,
    /** 模拟恰好一个作者入口，使用生产场景脚本的完整检查过程。 */
    getComponentsInChildren() {
      return [authoring];
    },
  };

  const cce = {
    Node: {
      /** 原生同步查询接口由夹具提供值，事务自身仍保留异步消息适配契约。 */
      queryDump(uuid) {
        nativeCalls.push({ method: 'queryDump', args: [uuid] });

        return editor.request('scene', 'query-node', uuid);
      },
      /** 直接转发原生属性调用参数，检查 record:false 未被包装丢弃。 */
      setProperty(uuid, path, dump, record) {
        nativeCalls.push({ method: 'setProperty', args: [uuid, path, copy(dump), record] });

        return editor.request('scene', 'set-property', { uuid, path, dump, record });
      },
    },
    SceneFacadeManager: {
      /** 原生录制接口必须收到明确 auto:false，而不是依赖 IPC 包装支持第二个参数。 */
      beginRecording(uuids, options) {
        nativeCalls.push({ method: 'beginRecording', args: [copy(uuids), copy(options)] });

        return editor.request('scene', 'begin-recording', uuids, options);
      },
      /** 提交仍返回原生结果，显式 false 应进入生产恢复路径。 */
      endRecording(id) {
        nativeCalls.push({ method: 'endRecording', args: [id] });

        return editor.request('scene', 'end-recording', id);
      },
      /** 恢复后取消本次记录，不代替生产逻辑的逐字段恢复。 */
      cancelRecording(id) {
        nativeCalls.push({ method: 'cancelRecording', args: [id] });

        return editor.request('scene', 'cancel-recording', id);
      },
    },
  };

  const exports = {};

  vm.runInNewContext(
    readFileSync(
      new URL('../cocos-first/extensions/minimart-unlock-editor/scene.cjs', import.meta.url),
      'utf8',
    ),
    {
      exports,
      cce,
      /** 加载真实事务模块，仅替换场景脚本需要的引擎查询，任何额外依赖立即报错。 */
      require(name) {
        if (name === './transaction.cjs') return { applyTransaction };

        if (name === 'cc')
          return {
            director: {
              /** 生产脚本通过 director 获取实际编辑场景。 */
              getScene() {
                return scene;
              },
            },
            js: {
              /** 测试只需非空类型身份，组件查找由上述真实对象接口提供。 */
              getClassByName(name) {
                return name;
              },
            },
            Component: Object,
          };

        throw new Error(`场景适配测试不允许此依赖：${name}`);
      },
    },
  );

  return { methods: exports.methods, nativeCalls };
}

test(
  '主进程应用草稿只发起一次受限场景脚本调用，不再逐条跨进程写字段',
  /** 加载真实 main 入口检查消息路由，禁止旧版 begin-recording IPC 重新进入主进程。 */
  async () => {
    const calls = [];
    const exports = {};
    const base = fixture();
    const draft = copy(base);

    draft.pads[1].cost = 9;

    vm.runInNewContext(
      readFileSync(
        new URL('../cocos-first/extensions/minimart-unlock-editor/main.cjs', import.meta.url),
        'utf8',
      ),
      {
        exports,
        /** 相对模块保持生产实现，其余内置依赖由 Node 正常加载。 */
        require(name) {
          if (name === './model.cjs' || name === './transaction.cjs')
            return require(`../cocos-first/extensions/minimart-unlock-editor/${name.slice(2)}`);

          return require(name);
        },
        Editor: {
          Message: {
            /** 记录主进程唯一的场景事务调用，不执行任何 Editor 修改。 */
            async request(...args) {
              calls.push(copy(args));

              return draft;
            },
          },
        },
      },
    );

    assert.deepEqual(await exports.methods.applyDraft({ base, draft }), draft);

    assert.deepEqual(calls, [
      [
        'scene',
        'execute-scene-script',
        { name: 'minimart-unlock-editor', method: 'applyGraph', args: [{ base, draft }] },
      ],
    ]);
  },
);

test(
  '真实场景脚本在本地原生接口完成事务，手动录制选项和属性参数完整透传',
  /** 不提供 Editor 全局，证明生产 applyGraph 不再使用 begin-recording IPC 消息。 */
  async () => {
    const adapter = sceneAdapter(harness());
    const base = copy(adapter.methods.readGraph());
    const draft = copy(base);

    draft.pads[1].any = ['a'];
    draft.pads[2].cost = 10;
    const result = copy(await adapter.methods.applyGraph({ base, draft }));

    assert.deepEqual(result, draft);

    const begins = adapter.nativeCalls.filter(
      /** 记录必须直接进入原生管理器且只开始一次。 */
      (call) => call.method === 'beginRecording',
    );

    assert.equal(begins.length, 1);
    assert.deepEqual(begins[0].args, [['node-b', 'node-c'], { auto: false, tag: '调整解锁编排' }]);
    assert.equal(adapter.nativeCalls.at(-1).method, 'endRecording');

    for (const call of adapter.nativeCalls)
      if (call.method === 'setProperty') assert.equal(call.args[3], false);
  },
);

test(
  '真实场景脚本原生提交失败时同样使用本地接口恢复并取消记录',
  /** 原生桥接不能绕过已有失败保护，错误后实际作者数据必须与基线一致。 */
  async () => {
    const adapter = sceneAdapter(harness({ failCommit: true }));
    const base = copy(adapter.methods.readGraph());
    const draft = copy(base);

    draft.pads[1].cost = 10;
    await assert.rejects(adapter.methods.applyGraph({ base, draft }), /已恢复应用前的场景/);
    assert.deepEqual(copy(adapter.methods.readGraph()), base);
    assert.equal(adapter.nativeCalls.at(-1).method, 'cancelRecording');
  },
);

test(
  '前置和价格跨节点修改合并一次手动撤销，且保留原生数组元数据',
  /** 直接校验消息边界、实际状态和记录选项，覆盖运行时保存之前的应用过程。 */
  async () => {
    const editor = harness();
    const base = fixture();
    const draft = copy(base);

    draft.pads[1].any = ['a'];
    draft.pads[1].cost = 7;
    draft.pads[1].label = '同节点多字段';
    draft.pads[2].cost = 9;
    const result = await applyTransaction({ base, draft, ...editor });

    assert.deepEqual(result, draft);

    const begin = editor.calls.filter(
      /** 只统计录制开始。 */ (call) => call.message === 'begin-recording',
    );

    assert.equal(begin.length, 1);
    assert.deepEqual(begin[0].args, [['node-b', 'node-c'], { auto: false, tag: '调整解锁编排' }]);
    assert.equal(editor.calls.at(-1).message, 'end-recording');

    const arrayWrite = editor.calls.find(
      /** 找到由空数组扩充为 Node 引用的消息。 */
      (call) => call.message === 'set-property' && call.args[0].path.endsWith('prerequisitesAny'),
    );

    assert.equal(arrayWrite.args[0].dump.tooltip, '测试中仍须保留此元数据');
    assert.deepEqual(arrayWrite.args[0].dump.value[0].value, { uuid: 'node-a' });
  },
);

test(
  '第二条消息先修改再抛错时，全部已尝试字段都恢复并取消撤销记录',
  /** 最后一条失败消息也可能已经修改场景，因此不能只恢复成功返回的消息。 */
  async () => {
    const editor = harness({ failWrite: 2 });
    const base = fixture();
    const draft = copy(base);

    draft.pads[1].label = '新名称';
    draft.pads[2].cost = 9;
    await assert.rejects(applyTransaction({ base, draft, ...editor }), /已恢复应用前的场景/);
    assert.deepEqual(editor.current, base);
    assert.equal(editor.calls.at(-1).message, 'cancel-recording');

    assert.equal(
      editor.calls.filter(/** 失败时不能提交记录。 */ (call) => call.message === 'end-recording')
        .length,
      0,
    );
  },
);

test(
  '提交消息不透传返回值时仍返回已核验快照，不错误触发恢复',
  /** Creator 消息完成且无异常时允许 undefined，真实撤销效果另由现场验收确认。 */
  async () => {
    const editor = harness({ undefinedCommit: true });
    const base = fixture();
    const draft = copy(base);

    draft.pads[1].cost = 8;
    const result = await applyTransaction({ base, draft, ...editor });

    assert.deepEqual(result, draft);
    assert.deepEqual(editor.current, draft);
    assert.equal(editor.calls.at(-1).message, 'end-recording');

    assert.equal(
      editor.calls.some(
        /** 成功消息不应额外取消记录。 */ (call) => call.message === 'cancel-recording',
      ),
      false,
    );
  },
);

test(
  '提交记录失败也恢复原值，不留下未声明的半应用状态',
  /** 原生记录返回 false 时视为失败，不能向面板返回成功快照。 */
  async () => {
    const editor = harness({ failCommit: true });
    const base = fixture();
    const draft = copy(base);

    draft.pads[1].cost = 8;
    await assert.rejects(applyTransaction({ base, draft, ...editor }), /已恢复应用前的场景/);
    assert.deepEqual(editor.current, base);
  },
);

test(
  '预检途中外部修改或组件替换时，在建立录制之前拒绝应用',
  /** 两类竞态都必须保持零写入，避免使用陈旧组件索引或陈旧全图基线。 */
  async () => {
    for (const options of [{ staleAtRead: 2 }, { badComponent: true }]) {
      const editor = harness(options);
      const base = fixture();
      const draft = copy(base);

      draft.pads[1].cost = 8;
      await assert.rejects(applyTransaction({ base, draft, ...editor }));

      assert.equal(
        editor.calls.some(/** 不得开始写事务。 */ (call) => call.message === 'begin-recording'),
        false,
      );

      assert.equal(
        editor.calls.some(/** 不得写任何字段。 */ (call) => call.message === 'set-property'),
        false,
      );
    }
  },
);

test(
  '录制之后首条写入之前的同字段外部修改会被保留，且事务零写入',
  /** 模拟 begin-recording 跨 IPC 时用户修改 Inspector，必须在首条 set 之前发现。 */
  async () => {
    const editor = harness({
      beforeFirstWrite: { key: 'b', field: 'label', value: '外部名称' },
    });

    const base = fixture();
    const draft = copy(base);

    draft.pads[1].label = '本事务名称';
    await assert.rejects(applyTransaction({ base, draft, ...editor }), /字段已被外部修改/);
    assert.equal(editor.current.pads[1].label, '外部名称');

    assert.equal(
      editor.calls.filter(/** 首条属性消息也不得发送。 */ (call) => call.message === 'set-property')
        .length,
      0,
    );

    assert.equal(editor.calls.at(-1).message, 'cancel-recording');
  },
);

test(
  '写入后的外部同字段修改不会被失败恢复覆盖，其他事务字段仍恢复',
  /** 模拟首字段已被外部改成第三个值，恢复时跳过该字段并明确报告冲突。 */
  async () => {
    const editor = harness({
      afterFirstWrite: { key: 'b', field: 'label', value: '写入后的外部名称' },
    });

    const base = fixture();
    const draft = copy(base);

    draft.pads[1].label = '本事务名称';
    draft.pads[2].cost = 9;

    await assert.rejects(
      applyTransaction({ base, draft, ...editor }),
      /** 错误必须说明保留了外部值，不能宣称已经完整恢复。 */
      (error) => {
        assert.match(error.message, /恢复冲突，已保留外部修改/);
        assert.doesNotMatch(error.message, /已恢复应用前的场景/);

        return true;
      },
    );

    assert.equal(editor.current.pads[1].label, '写入后的外部名称');
    assert.equal(editor.current.pads[2].cost, base.pads[2].cost);

    assert.equal(
      editor.calls.filter(
        /** 冲突字段只允许本事务首次写入，不允许恢复覆盖。 */
        (call) => call.message === 'set-property' && call.args[0].uuid === 'node-b',
      ).length,
      1,
    );
  },
);

test(
  '外部已恢复原值时不重复写回，Node 数组比较忽略动态 Inspector 元数据',
  /** 同时覆盖已为 before 的跳过分支，以及 Node[] 元素提示变化不影响有效值恢复。 */
  async () => {
    const base = fixture();
    const draft = copy(base);

    const editor = harness({
      failCommit: true,
      varyMetadata: true,
      afterFirstWrite: { key: 'b', field: 'label', value: base.pads[1].label },
    });

    draft.pads[1].label = '本事务名称';
    draft.pads[2].any = ['a'];
    await assert.rejects(applyTransaction({ base, draft, ...editor }), /已恢复应用前的场景/);
    assert.deepEqual(editor.current, base);

    assert.equal(
      editor.calls.filter(
        /** 原值已经由外部恢复时，不再重放该字段。 */
        (call) => call.message === 'set-property' && call.args[0].uuid === 'node-b',
      ).length,
      1,
    );
  },
);

test(
  '大店伪造可写标记仍被拒绝，且不查询或修改 Editor',
  /** 场景名称和资源根必须与第一版范围同时一致，不能只信客户端布尔字段。 */
  async () => {
    const editor = harness();
    const base = fixture();

    base.scene.name = 'Store01_Big';
    base.datasetRoot = 'mm/big-store1';
    await assert.rejects(applyTransaction({ base, draft: copy(base), ...editor }), /只读/);
    assert.equal(editor.calls.length, 0);
  },
);

test(
  '一权关事务写入真实地贴字段，重读保留直接前置和独立场景身份',
  /** 使用同一生产事务与原生属性夹具验证新场景获准后可应用并重读，身份切换仍被拒绝。 */
  async () => {
    const base = fixture();

    base.scene = { uuid: 'yiquan-scene', name: 'Store01_Yiquan' };
    base.levelId = 'yiquan1';
    base.datasetRoot = 'mm/yiquan1';

    const editor = harness({ snapshot: base });
    const draft = copy(base);

    draft.pads[2].all = ['a'];
    draft.pads[2].cost = 8;

    const applied = await applyTransaction({ base, draft, ...editor });
    const reread = await editor.readGraph();

    assert.deepEqual(applied, draft);
    assert.deepEqual(reread, draft);
    assert.equal(reread.scene.name, 'Store01_Yiquan');
    assert.equal(reread.datasetRoot, 'mm/yiquan1');
    assert.deepEqual(reread.pads[2].all, ['a']);

    const foreign = copy(draft);

    foreign.datasetRoot = 'mm/wenxiong1';

    const before = editor.calls.length;

    await assert.rejects(
      applyTransaction({ base: foreign, draft: copy(foreign), ...editor }),
      /只读/,
    );

    assert.equal(editor.calls.length, before);
    assert.deepEqual(editor.current, draft);
  },
);

test(
  '未知数组元素类型不使用猜测序列化',
  /** 拒绝非 Node 数组，避免将错误引用写进可保存的 Creator 场景。 */
  () => {
    assert.throws(
      /** 用错误的元素元数据模拟不兼容的 Inspector dump。 */
      () => referenceDump({ type: 'String', isArray: true, value: [] }, ['a'], new Map()),
      /节点类型/,
    );
  },
);

test(
  '教程镜头方案与图坐标和解锁关系合并一次原生事务，JSON 字段完整回读',
  /** 同一草稿跨作者和地贴组件写入，所有字段共同受快照保护和单次撤销约束。 */
  async () => {
    const editor = harness();
    const adapter = sceneAdapter(editor);
    const base = copy(adapter.methods.readGraph());
    const draft = copy(base);

    draft.plan = {
      version: 1,
      id: 'custom',
      name: '新方案',
      tasks: [],
      firstShelf: null,
      cameraEvents: {},
      upgradeCue: null,
    };

    draft.layout.positions.b = { x: 450, y: 190 };
    draft.pads[2].any = ['a'];
    assert.deepEqual(copy(await adapter.methods.applyGraph({ base, draft })), draft);

    const begins = adapter.nativeCalls.filter(
      /** 跨组件字段也只能产生一次撤销操作。 */
      (call) => call.method === 'beginRecording',
    );

    assert.equal(begins.length, 1);
    assert.deepEqual(new Set(begins[0].args[0]), new Set(['node-c', 'author-node']));
    assert.deepEqual(editor.current.plan, draft.plan);
    assert.deepEqual(editor.current.layout, draft.layout);
    assert.deepEqual(base.pads[1].position, draft.pads[1].position);
  },
);

test(
  '作者方案 JSON 写入后失败仍完整恢复布局、方案和地贴，不能只取消记录',
  /** 真实组件字符串序列化应与 Node 数组一样参与失败恢复。 */
  async () => {
    const editor = harness({ failCommit: true });
    const base = fixture();
    const draft = copy(base);

    draft.layout.positions.a = { x: 100, y: 200 };
    draft.pads[1].cost = 50;
    await assert.rejects(applyTransaction({ base, draft, ...editor }), /已恢复应用前的场景/);
    assert.deepEqual(editor.current, base);
  },
);

test(
  '文兄关费用和任务前置合并一次原生事务，任务节点引用完整保留',
  /** 对真实事务执行 Node[] 写入及读回，确保任务不被当作未知地贴过滤掉。 */
  async () => {
    const snapshot = fixture();

    snapshot.scene.name = 'Store01_Wenxiong';
    snapshot.datasetRoot = 'mm/wenxiong1';

    snapshot.pads.push({
      key: 'task:delivery',
      nodeUuid: 'node-delivery',
      componentUuid: 'component-delivery',
      componentIndex: 0,
      kind: 'task',
      label: '提交商品',
      cost: 0,
      all: ['a'],
      any: [],
      stationIds: [],
      delivery: { product: 'milk', amount: 5 },
    });

    const editor = harness({ snapshot });
    const base = copy(editor.current);
    const draft = copy(base);

    draft.pads[2].all = ['b', 'task:delivery'];
    draft.pads[2].cost = 18;

    assert.deepEqual(
      await applyTransaction({ base, draft, readGraph: editor.readGraph, request: editor.request }),
      draft,
    );

    assert.deepEqual(editor.current.pads[2].all, ['b', 'task:delivery']);
    assert.deepEqual(editor.current.pads[3], base.pads[3]);

    const changes = editor.calls.filter(
      /** 同一补丁不能顺带写入任务组件字段。 */
      (call) => call.message === 'set-property',
    );

    assert.equal(changes.length, 2);

    assert(
      changes.every(
        /** 两项写入都属于实际修改的目标地贴。 */
        (call) => call.args[0].uuid === 'node-c',
      ),
    );

    const references = changes.find(
      /** 检查真正发送到 Creator 的节点数组，而非仅看模型键。 */
      (call) => call.args[0].path.endsWith('.prerequisites'),
    ).args[0].dump.value;

    assert.deepEqual(
      references.map(
        /** 任务的原生 UUID 作为 Node 引用进入场景。 */
        (entry) => entry.value.uuid,
      ),
      ['node-b', 'node-delivery'],
    );
  },
);
