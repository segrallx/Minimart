import assert from 'node:assert/strict';
import test from 'node:test';
import model from '../cocos-first/extensions/minimart-unlock-editor/model.cjs';
import { Game, createDefaultLevelDefinition } from './Game.ts';
import metadataModule from './helpers/unlock-editor-metadata.cjs';

/** 创建只用于编辑器模型测试的地贴，身份字段模拟真实场景组件。 */
function pad(key, all = [], overrides = {}) {
  return {
    key,
    nodeUuid: `node:${key}`,
    componentUuid: `component:${key}`,
    componentIndex: 0,
    kind: key.startsWith('job:') ? 'hire' : 'build',
    label: key,
    cost: 1,
    all,
    any: [],
    stationIds: [],
    ...overrides,
  };
}

/** 包装纯快照，测试之间不共享可变数组，也不写实际 Creator 场景。 */
function snapshot(pads, overrides = {}) {
  return {
    version: 1,
    scene: { uuid: 'scene-classic', name: 'Store01_Classic' },
    authoringUuid: 'authoring',
    levelId: 'model-test',
    datasetRoot: 'mm',
    pads,
    initialUnlockedStages: [],
    sectionTiles: [],
    metadata: {},
    ...overrides,
  };
}

/** 取得一次推演中的指定地贴，让断言关注真实可见与付款语义。 */
function evaluated(graph, completed, key) {
  return model.evaluatePads(graph, completed).find(
    /** 同名招聘与建设通过完整键定位，不混用无前缀 ID。 */
    (candidate) => candidate.key === key,
  );
}

test(
  '模型保持 AND/OR 语义并接受具有可绕开入口的回边',
  /** 普通拓扑排序会误拒绝此图，只有 AND/OR 固定点能复现运行条件。 */
  () => {
    const graph = snapshot([
      pad('root'),
      pad('gate'),
      pad('choice', ['gate'], { any: ['root', 'cycle'] }),
      pad('cycle', ['choice']),
    ]);

    assert.deepEqual(model.validateGraph(graph).errors, []);
    assert.equal(evaluated(graph, ['root'], 'choice').available, false);
    assert.equal(evaluated(graph, ['gate'], 'choice').available, false);
    assert.equal(evaluated(graph, ['root', 'gate'], 'choice').available, true);

    assert.deepEqual(model.reachability(graph), {
      waves: [['root', 'gate'], ['choice'], ['cycle']],
      unreachable: [],
    });

    graph.pads[0].all = ['choice'];

    assert(
      model.validateGraph(graph).errors.some(
        /** 唯一 OR 起步入口被关闭后，必须报告实际不可达而非继续乐观传播。 */
        (issue) => issue.key === 'choice' && issue.message.includes('无法'),
      ),
    );
  },
);

test(
  '区域锁保留已显露地贴，按最大扩张序号及任一来源决定付款',
  /** 区域判定不计地块数量，首区首扩张与零值仍沿用原版直开特例。 */
  () => {
    const graph = snapshot(
      [
        pad('sourceA'),
        pad('sourceB'),
        pad('blocked', [], { sectionGate: { sectionId: 2, expansionId: 4 } }),
        pad('first', [], { sectionGate: { sectionId: 1, expansionId: 1 } }),
        pad('zero', [], { sectionGate: { sectionId: 0, expansionId: 9 } }),
      ],
      {
        sectionTiles: [
          {
            id: 'large-expansion',
            sectionId: 2,
            expansionId: 4,
            initiallyUnlocked: false,
            unlockedBy: ['sourceA', 'sourceB'],
          },
        ],
      },
    );

    const blocked = evaluated(graph, [], 'blocked');

    assert.equal(blocked.visible, true);
    assert.equal(blocked.available, false);
    assert.equal(blocked.lockedBySection, true);
    assert.equal(evaluated(graph, ['sourceB'], 'blocked').available, true);
    assert.equal(evaluated(graph, [], 'first').available, true);
    assert.equal(evaluated(graph, [], 'zero').available, true);

    assert.deepEqual(model.reachability(graph).waves, [
      ['sourceA', 'sourceB', 'first', 'zero'],
      ['blocked'],
    ]);

    graph.sectionTiles[0].expansionId = 3;
    assert.deepEqual(model.reachability(graph).unreachable, ['blocked']);
  },
);

test(
  '初始开放、新档推演与图布局相互独立且不修改源快照',
  /** 分波推演保留初始完成状态，但重置另一个推演不会继承测试点击结果。 */
  () => {
    const graph = snapshot([pad('A'), pad('B', ['A']), pad('job:B', ['B'])], {
      initialUnlockedStages: ['A'],
    });

    const before = model.fingerprint(graph);

    assert.equal(evaluated(graph, [], 'A').complete, true);
    assert.equal(evaluated(graph, [], 'B').available, true);
    assert.equal(evaluated(graph, ['B'], 'job:B').available, true);
    assert.equal(evaluated(graph, [], 'job:B').available, false);
    assert.deepEqual(model.reachability(graph).waves, [['A'], ['B'], ['job:B']]);
    const layout = model.layoutGraph(graph);

    assert.equal(
      new Set(
        layout.nodes.map(
          /** 每个建设或招聘节点必须恰好布局一次。 */
          (node) => node.key,
        ),
      ).size,
      3,
    );

    assert(layout.nodes[2].x > layout.nodes[0].x);
    assert.equal(model.fingerprint(graph), before);

    assert.throws(
      /** 未知完成键不能伪造依赖完成或区域激活来源。 */
      () => model.evaluatePads(graph, ['不存在']),
      /不存在/,
    );
  },
);

test(
  '草稿最小补丁拒绝身份设施门槛变化并检测 Inspector 并发修改',
  /** 费用和依赖可编辑，但场景身份与其它只读字段不能通过草稿覆盖。 */
  () => {
    const graph = snapshot([pad('A'), pad('B', ['A'])]);
    const draft = model.cloneSnapshot(graph);

    draft.pads[1].all = [];
    draft.pads[1].cost = 7;
    draft.pads[1].label = '新的 B';

    assert.deepEqual(model.diffDraft(graph, draft), [
      { key: 'B', field: 'all', before: ['A'], after: [] },
      { key: 'B', field: 'cost', before: 1, after: 7 },
      { key: 'B', field: 'label', before: 'B', after: '新的 B' },
    ]);

    assert.equal(graph.pads[1].cost, 1);
    assert.equal(model.assertUnchanged(graph, model.cloneSnapshot(graph)), true);

    assert.throws(
      /** Inspector 改了一项价格后，旧草稿也不能覆盖回去。 */
      () => model.assertUnchanged(graph, draft),
      /过期/,
    );

    for (const field of ['key', 'nodeUuid', 'componentUuid', 'stationIds', 'sectionGate']) {
      const illegal = model.cloneSnapshot(graph);

      illegal.pads[0][field] = field === 'stationIds' ? ['new-facility'] : '改动';

      assert.throws(
        /** 即使所有 editable 字段没变，也必须拒绝越界配置覆盖。 */
        () => model.diffDraft(graph, illegal),
        /只读/,
      );
    }

    const switched = model.cloneSnapshot(graph);

    switched.scene.uuid = 'other-scene';

    assert.throws(
      /** 另一场景同名地贴不能冒充原场景继续应用草稿。 */
      () => model.assertUnchanged(graph, switched),
      /过期/,
    );

    assert.equal(model.fingerprint({ b: 2, a: 1 }), model.fingerprint({ a: 1, b: 2 }));
  },
);

test(
  '快捷重排保留入口与尾端所有出口，遇分叉边界不自动跨支',
  /** 重排链只重接依赖，名称价格设施留在各自卡片上。 */
  () => {
    const graph = snapshot([
      pad('root'),
      pad('other', ['root']),
      pad('A', ['root']),
      pad('B', ['A'], { cost: 7 }),
      pad('C', ['B']),
      pad('exitAll', ['C']),
      pad('exitAny', [], { any: ['C', 'other'] }),
    ]);

    assert.deepEqual(model.serialChain(graph, 'B'), ['A', 'B', 'C']);
    const draft = model.reorderChain(graph, ['A', 'B', 'C'], ['C', 'A', 'B']);

    assert.deepEqual(draft.pads[4].all, ['root']);
    assert.deepEqual(draft.pads[2].all, ['C']);
    assert.deepEqual(draft.pads[3].all, ['A']);
    assert.deepEqual(draft.pads[5].all, ['B']);
    assert.deepEqual(draft.pads[6].any, ['B', 'other']);
    assert.equal(draft.pads[3].cost, 7);
    assert.deepEqual(graph.pads[5].all, ['C']);
    assert.deepEqual(model.validateGraph(draft).errors, []);

    assert.throws(
      /** 包含 root 的跨分支快捷操作会擅自改 other 的时机，必须拒绝。 */
      () => model.reorderChain(graph, ['root', 'A', 'B'], ['B', 'A', 'root']),
      /分支/,
    );

    assert.throws(
      /** 拖排不能悄悄删除或重复一张卡片。 */
      () => model.reorderChain(graph, ['A', 'B'], ['A', 'A']),
      /重复/,
    );

    graph.pads[3].sectionGate = { sectionId: 1, expansionId: 1 };
    assert.deepEqual(model.serialChain(graph, 'B'), []);
    graph.pads[3].sectionGate = undefined;
    graph.pads[3].any = ['root'];
    assert.deepEqual(model.serialChain(graph, 'B'), []);
  },
);

test(
  '结构校验报告缺失重复引用与无效数据，图布局保留不可达节点',
  /** 错误在应用前显式暴露，避免把负费用或失效前置写进场景。 */
  () => {
    const graph = snapshot([pad('A', ['B']), pad('B', ['A'])]);

    assert.equal(model.validateGraph(graph).errors.length, 2);
    assert.equal(model.layoutGraph(graph).nodes.length, 2);
    graph.pads[0].all = ['missing', 'missing'];
    graph.pads[0].cost = -2;
    graph.pads[1].label = '';
    const issues = model.validateGraph(graph).errors;

    assert(
      issues.some(
        /** 重复引用与未知 ID 分别可见，不等到运行时才失败。 */
        (issue) => issue.message.includes('重复引用'),
      ),
    );

    assert(
      issues.some(
        /** 费用错误保留具体节点以供面板定位。 */
        (issue) => issue.key === 'A' && issue.message.includes('费用'),
      ),
    );

    assert(
      issues.some(
        /** 空白名称需明确指出，避免卡片显示成不可辨识节点。 */
        (issue) => issue.key === 'B' && issue.message.includes('名称'),
      ),
    );

    assert(model.validateGraph(snapshot([null])).errors.length > 0);
    assert(model.validateGraph(snapshot([pad('bad', [], { key: 123 })])).errors.length > 0);
    assert(model.validateGraph(snapshot([], { sectionTiles: [null] })).errors.length > 0);
  },
);

test(
  '关联提示依据实际教程镜头客流与终点元数据且不会自动修改规则',
  /** 影响分析传播到下游，但不自动生成镜头或声称经济可玩。 */
  () => {
    const graph = snapshot(
      [pad('A'), pad('B', ['A'], { stationIds: ['facilityB'] }), pad('C', ['B'])],
      {
        metadata: {
          tutorials: [
            { id: 'taskB', name: '建设 B', target: { kind: 'facility', id: 'facilityB' } },
          ],
          cameraEvents: [{ key: 'A', targets: [{ kind: 'pad', id: 'B' }] }],
          customerSlots: [{ id: 'slotC', stage: 'C' }],
          completionStageId: 'C',
          upgradeRules: { factories: [{ stationId: 'facilityB', stageId: 'B' }], workers: [] },
          notes: ['首货架自动镜头属于教程专例，须单独复核。'],
        },
      },
    );

    const draft = model.cloneSnapshot(graph);

    draft.pads[0].cost = 8;
    const before = model.fingerprint(draft);

    const messages = model
      .analyzeImpacts(graph, draft)
      .map(
        /** 仅提取消息做语义断言，不让测试绑定提示条数或排版。 */
        (notice) => notice.message,
      )
      .join('\n');

    assert.match(messages, /教程/);
    assert.match(messages, /固定镜头/);
    assert.match(messages, /顾客槽/);
    assert.match(messages, /通关/);
    assert.match(messages, /升级/);
    assert.match(messages, /独立新档/);
    assert.match(messages, /教程专例/);
    assert.equal(model.fingerprint(draft), before);
    assert.deepEqual(model.analyzeImpacts(graph, graph), []);
  },
);

test(
  '真实空镜头元数据不把无建设镜头的地贴误报成有固定镜头',
  /** 原版番茄田无建设镜头，首货架教程专例只能保留独立说明而非补出建设镜头。 */
  () => {
    const metadata = JSON.parse(
      JSON.stringify(
        metadataModule.buildUnlockEditorMetadata(createDefaultLevelDefinition(), 'mm'),
      ),
    );

    for (const key of ['tomato1', 'tomatoShelf']) {
      assert.deepEqual(
        metadata.cameraEvents.find(
          /** 验证测试输入确实来自运行时真实空目标，避免用人为精简表掩盖回归。 */
          (event) => event.key === key,
        ).targets,
        [],
      );

      const graph = snapshot([pad(key)], { metadata });
      const draft = model.cloneSnapshot(graph);

      draft.pads[0].cost += 1;
      const notices = model.analyzeImpacts(graph, draft);

      assert.equal(
        notices.some(
          /** 空目标事件即使自身发生变化，也不能声称原版存在固定建设镜头。 */
          (notice) => notice.message.includes('此事件有关联的固定镜头'),
        ),
        false,
      );

      assert(
        notices.some(
          /** 首货架自动展示仍应由教程专例提示覆盖，不能因过滤空目标一并丢失。 */
          (notice) => notice.message.includes('首番茄货架的自动展示'),
        ),
      );
    }
  },
);

test(
  '重排后的地贴前置真正驱动 Game，原版默认与另一局保持不变',
  /** 将模型补丁映射为真实关卡定义，验证并非仅改变面板显示次序。 */
  () => {
    const definition = createDefaultLevelDefinition();

    const graph = snapshot(
      definition.stages
        .map(
          /** 真实默认建设阶段保留价格设施，只转成无引擎编辑快照。 */
          (stage) =>
            pad(stage.id, [...stage.requires], {
              label: stage.name,
              cost: stage.cost,
              stationIds: [...stage.stations],
            }),
        )
        .concat(
          definition.jobs.map(
            /** 招聘也纳入图校验，不能把 job 前置误当不存在的建造。 */
            (job) => pad(`job:${job.id}`, [...job.requires], { label: job.name, cost: job.cost }),
          ),
        ),
    );

    const draft = model.reorderChain(graph, ['tomato2', 'eggShelf'], ['eggShelf', 'tomato2']);

    const edits = new Map(
      draft.pads.map(
        /** 将快照键映射回运行定义，桥接器在实际项目中完成相同映射。 */
        (entry) => [entry.key, entry],
      ),
    );

    for (const stage of definition.stages) {
      const entry = edits.get(stage.id);

      stage.requires = [...entry.all];
      stage.requiresAny = [...entry.any];
    }

    const game = new Game({ levelDefinition: definition, config: { maxCustomers: 0 } });

    game.state.money = 100;
    assert.equal(game.unlock('cashierA'), true);
    assert.equal(game.unlock('tomatoShelf'), true);
    assert.equal(game.unlock('tomato1'), true);
    assert.equal(game.unlock('tomato2'), false);
    assert.equal(game.unlock('eggShelf'), true);
    assert.equal(game.unlock('tomato2'), true);
    assert.equal(game.unlock('chicken1'), true);
    const original = new Game({ config: { maxCustomers: 0 } });

    original.state.money = 100;
    original.unlock('cashierA');
    original.unlock('tomatoShelf');
    original.unlock('tomato1');
    assert.equal(original.unlock('eggShelf'), false);

    assert.deepEqual(
      createDefaultLevelDefinition().stages.find(
        /** 再次读取默认值必须仍然要求先完成番茄田二。 */
        (stage) => stage.id === 'eggShelf',
      ).requires,
      ['tomato2'],
    );
  },
);
