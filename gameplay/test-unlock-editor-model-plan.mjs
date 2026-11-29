import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import model from '../cocos-first/extensions/minimart-unlock-editor/model.cjs';
import planModel from '../cocos-first/extensions/minimart-unlock-editor/progression-model.cjs';
import { createDefaultLevelDefinition } from './Game.ts';

const scripts = fileURLToPath(new URL('../cocos-first/assets/scripts', import.meta.url));
const loadedModules = new Map();

/** 转译实际运行方案源码以做契约对照，测试不维护第二份原版任务及镜头数据。 */
function runtimeModule(filename) {
  const absolute = path.resolve(filename);

  if (loadedModules.has(absolute)) return loadedModules.get(absolute).exports;

  const compiled = ts.transpileModule(fs.readFileSync(absolute, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });

  const module = { exports: {} };

  loadedModules.set(absolute, module);

  vm.runInNewContext(compiled.outputText, {
    module,
    exports: module.exports,
    /** 仅解析游戏纯逻辑的相对模块，避免测试依赖 Creator 原生环境。 */
    require: (specifier) => {
      const dependency = path.resolve(path.dirname(absolute), specifier);

      if (!dependency.startsWith(scripts + path.sep)) throw new Error('测试模块越过游戏源码范围。');

      return runtimeModule(dependency.endsWith('.ts') ? dependency : `${dependency}.ts`);
    },
  });

  return module.exports;
}

const runtime = runtimeModule(path.join(scripts, 'runtime/ProgressionPlan.ts'));

/** 根据真实原版关卡构建编辑快照，让元数据、目标和商品验证均对应同一运行定义。 */
function snapshot() {
  const definition = createDefaultLevelDefinition();

  const pads = [
    ...definition.stages.map(
      /** 建设卡片保留真实依赖和设施身份。 */
      (stage) => ({
        key: stage.id,
        kind: 'build',
        label: stage.name,
        cost: stage.cost,
        all: [...stage.requires],
        any: [...(stage.requiresAny || [])],
        stationIds: [...stage.stations],
      }),
    ),
    ...definition.jobs.map(
      /** 招聘卡片保留独立命名空间。 */
      (job) => ({
        key: `job:${job.id}`,
        kind: 'hire',
        label: job.name,
        cost: job.cost,
        all: [...job.requires],
        any: [...(job.requiresAny || [])],
        stationIds: [],
      }),
    ),
  ];

  for (const pad of pads) {
    pad.nodeUuid = `node:${pad.key}`;
    pad.componentUuid = `component:${pad.key}`;
    pad.componentIndex = 0;
    pad.position = { x: 1, y: 0, z: 2 };
  }

  return {
    version: 1,
    scene: { uuid: 'classic-scene', name: 'Store01_Classic' },
    authoringUuid: 'author-component',
    authoringNodeUuid: 'author-node',
    authoringComponentIndex: 0,
    datasetRoot: 'mm',
    pads,
    initialUnlockedStages: [...definition.initialUnlockedStages],
    sectionTiles: [],
    plan: null,
    layout: { positions: {} },
    metadata: {
      originalPlan: model.cloneSnapshot(runtime.createOriginalProgressionPlan(definition)),
      productIds: Object.keys(definition.productCatalog || {}),
      facilities: model.cloneSnapshot(definition.stations),
      landmarks: ['nextMart', ...Object.keys(definition.cameraLandmarks || {})],
      completionStageId: definition.completionStageId,
    },
  };
}

/** 合并模型错误文本以验证作者能在写入前看到具体字段和问题。 */
function messages(snapshot) {
  return model
    .validateGraph(snapshot)
    .errors.map(
      /** 保留所有错误，不依赖第一条错误顺序掩盖其他无效字段。 */
      (issue) => issue.message,
    )
    .join('\n');
}

test(
  '整关方案和图卡布局产生独立白名单补丁，旧快照缺字段兼容默认值',
  /** 布局不会写进世界位置，作者身份和元数据仍受不可变校验保护。 */
  () => {
    const base = snapshot();
    const draft = model.cloneSnapshot(base);

    draft.plan = model.cloneSnapshot(base.metadata.originalPlan);
    draft.layout.positions.tomato1 = { x: 800, y: 120 };

    assert.deepEqual(
      model.diffDraft(base, draft).map(
        /** 整关修改只输出作者入口补丁，不伪造一张可支付地贴。 */
        (change) => [change.key, change.field],
      ),
      [
        ['@level', 'plan'],
        ['@level', 'layout'],
      ],
    );

    assert.deepEqual(model.validateGraph(draft).errors, []);
    assert.deepEqual(draft.pads[0].position, base.pads[0].position);

    const legacy = model.cloneSnapshot(base);

    delete legacy.plan;
    delete legacy.layout;
    assert.deepEqual(model.diffDraft(legacy, base), []);

    for (const field of ['authoringNodeUuid', 'authoringComponentIndex']) {
      const illegal = model.cloneSnapshot(base);

      illegal[field] = '替换身份';

      assert.throws(
        /** 作者组件身份不能随方案更新而被伪造。 */
        () => model.diffDraft(base, illegal),
        /只读/,
      );
    }

    draft.pads[0].position.x = 9;

    assert.throws(
      /** 调整图卡位置不能授权修改真实地贴的位置。 */
      () => model.diffDraft(base, draft),
      /只读/,
    );
  },
);

test(
  '布局只接受真实地贴键及非负有限二维坐标，布局改动不误报经营变化',
  /** 布局持久化和经营依赖相互独立，非法值在事务准备之前就应明确报错。 */
  () => {
    const base = snapshot();
    const draft = model.cloneSnapshot(base);

    draft.layout.positions.tomato1 = { x: 900, y: 0 };
    assert.deepEqual(model.validateGraph(draft).errors, []);
    assert.deepEqual(model.analyzeImpacts(base, draft), []);

    const node = model.layoutGraph(draft).nodes.find(
      /** 确认布局读取保存后的卡片坐标而非世界坐标。 */
      (item) => item.key === 'tomato1',
    );

    assert.equal(node.x, 900);
    assert.equal(node.y, 0);

    for (const position of [
      { x: -1, y: 0 },
      { x: 0, y: Infinity },
      { x: 0, y: 0, z: 3 },
      { x: '4', y: 0 },
    ]) {
      draft.layout.positions.tomato1 = position;
      assert.match(messages(draft), /布局|坐标|JSON|有限/);
    }

    draft.layout.positions = { missing: { x: 0, y: 0 } };
    assert.match(messages(draft), /不存在的地贴/);
    draft.layout = { positions: {}, position: { x: 1, y: 1 } };
    assert.match(messages(draft), /positions/);
  },
);

test(
  '原版方案和结构错误与运行校验保持同一契约',
  /** 对照真实运行校验，避免编辑器通过的数据进入游戏后才报目标或时序错误。 */
  () => {
    const graph = snapshot();

    graph.plan = model.cloneSnapshot(graph.metadata.originalPlan);
    const definition = planModel.validationDefinition(graph);

    const mutations = [
      /** 原模板必须原样可通过。 */
      () => {},
      /** 任务 ID 不允许重复。 */
      (plan) => {
        plan.tasks[1].id = plan.tasks[0].id;
      },
      /** 商品必须存在于本关商品目录或设施配方中。 */
      (plan) => {
        plan.tasks[1].product = '不存在的商品';
      },
      /** 镜头展示时长必须为正数。 */
      (plan) => {
        plan.tasks[0].manual.duration = 0;
      },
      /** 任务动作只能采用运行支持的枚举。 */
      (plan) => {
        plan.tasks[0].action = 'teleport';
      },
      /** 建造行为不能用同名设施目标冒充真实地贴。 */
      (plan) => {
        plan.tasks[0].target.kind = 'facility';
      },
      /** 招聘行为只允许明确的招聘地贴或员工身份。 */
      (plan) => {
        plan.tasks[0].action = 'hire';
        plan.tasks[0].target = { kind: 'facility', id: 'cashierA' };
      },
      /** 真实招聘地贴可以直接作为稳定任务目标。 */
      (plan) => {
        plan.tasks[0].action = 'hire';
        plan.tasks[0].target = { kind: 'pad', id: 'job:cashierA' };
      },
      /** 真实员工目标不需要地贴命名空间。 */
      (plan) => {
        plan.tasks[0].action = 'hire';
        plan.tasks[0].target = { kind: 'worker', id: 'cashierA' };
      },
      /** 缺失的招聘目标字段应报告结构错误，不能使面板崩溃。 */
      (plan) => {
        plan.tasks[0].action = 'hire';
        plan.tasks[0].target = {};
      },
      /** 升级动作不能指向地贴或地标。 */
      (plan) => {
        plan.tasks[10].target = { kind: 'pad', id: 'tomato1' };
      },
      /** 事件键必须对应真实建设或招聘地贴。 */
      (plan) => {
        plan.cameraEvents.missing = null;
      },
      /** 首货架特例必须引用有效任务和抑制条件。 */
      (plan) => {
        plan.firstShelf.taskId = '不存在的任务';
      },
      /** 排队任务必须指向实际收银设施。 */
      (plan) => {
        plan.tasks[3].target = { kind: 'facility', id: 'tomato1' };
      },
      /** 新任务的等待时间不可为负。 */
      (plan) => {
        plan.tasks[0].activationDelay = -1;
      },
      /** 关闭展示必须使用 null，不能用空目标伪装成有效镜头。 */
      (plan) => {
        plan.cameraEvents.tomato1 = { ...plan.tasks[0].manual, targets: [] };
      },
    ];

    for (const mutate of mutations) {
      const plan = model.cloneSnapshot(graph.plan);

      mutate(plan);
      const expected = Array.from(runtime.validateProgressionPlan(plan, definition));
      const actual = planModel.validateProgressionPlan(plan, definition);

      assert.deepEqual(actual, expected);
      graph.plan = plan;
      assert.equal(model.validateGraph(graph).errors.length === 0, expected.length === 0);
      graph.plan = model.cloneSnapshot(graph.metadata.originalPlan);
    }
  },
);

test(
  '方案拒绝会被 JSON 丢失的数据、循环及畸形任务而不抛无关异常',
  /** 校验入口必须返回面板可理解的错误，不能依赖 JSON 克隆悄悄删除非法值。 */
  () => {
    const graph = snapshot();

    for (const value of [
      undefined,
      Infinity,
      Symbol('invalid'),
      new Date(),
      /** 函数不是可序列化方案字段。 */
      () => {},
    ]) {
      graph.plan = model.cloneSnapshot(graph.metadata.originalPlan);
      graph.plan.bad = value;
      assert.match(messages(graph), /JSON|有限/);
    }

    graph.plan = model.cloneSnapshot(graph.metadata.originalPlan);
    graph.plan.cycle = graph.plan;
    assert.match(messages(graph), /循环/);
    graph.plan = model.cloneSnapshot(graph.metadata.originalPlan);
    graph.plan.tasks = [null, {}, 7];
    assert.match(messages(graph), /任务|教程/);
  },
);

test(
  '影响分析优先采用草稿任务和显式空镜头，不用原版表误报自定义方案',
  /** 作者关闭镜头或替换任务后，下游影响必须反映草稿实际将执行的规则。 */
  () => {
    const base = snapshot();

    base.plan = model.cloneSnapshot(base.metadata.originalPlan);
    base.plan.tasks = [];
    base.plan.firstShelf = null;
    base.plan.cameraEvents = { chicken1: null };
    const draft = model.cloneSnapshot(base);

    draft.pads.find(
      /** 鸡舍原版有建设镜头，自定义 null 必须覆盖它。 */
      (pad) => pad.key === 'chicken1',
    ).cost += 1;

    const notices = model
      .analyzeImpacts(base, draft)
      .map(
        /** 只断言关联语义，不绑定展示条数。 */
        (notice) => notice.message,
      )
      .join('\n');

    assert.doesNotMatch(notices, /教程“|固定镜头/);
    const onlyPlan = model.cloneSnapshot(base);

    onlyPlan.plan.name = '新方案';

    assert.match(
      model
        .analyzeImpacts(base, onlyPlan)
        .map(
          /** 整关方案修改也必须有独立进度验证说明。 */
          (notice) => notice.message,
        )
        .join('\n'),
      /方案已调整|独立新档/,
    );
  },
);
