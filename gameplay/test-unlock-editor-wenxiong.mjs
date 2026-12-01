import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const model = require('../cocos-first/extensions/minimart-unlock-editor/model.cjs');
const diagram = require('../cocos-first/extensions/minimart-unlock-editor/diagram.cjs');
const transaction = require('../cocos-first/extensions/minimart-unlock-editor/transaction.cjs');

const {
  UnlockEditorPanel,
} = require('../cocos-first/extensions/minimart-unlock-editor/panel/renderer.cjs');

const {
  GraphInteraction,
} = require('../cocos-first/extensions/minimart-unlock-editor/panel/graph-interaction.cjs');

const { buildUnlockEditorMetadata } = require('./helpers/unlock-editor-metadata.cjs');

/** 从仓库实际作者资产读取 JSON，不用旧截图或人工复制的任务关系代替生产场景。 */
function json(relative) {
  return JSON.parse(readFileSync(new URL(relative, import.meta.url), 'utf8'));
}

/** 将脚本资源 UUID 编成 Creator 场景中的组件类型，保证只识别对应作者组件。 */
function scriptType(name) {
  const hex = json(`../cocos-first/assets/scripts/authoring/${name}.ts.meta`).uuid.replaceAll(
    '-',
    '',
  );

  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let result = hex.slice(0, 5);

  for (let index = 5; index < hex.length; index += 3) {
    const value = Number.parseInt(hex.slice(index, index + 3), 16);

    result += alphabet[value >> 6] + alphabet[value & 63];
  }

  return result;
}

/** 独立检查正交线段与卡片真实内部相交，快速布线也不能穿过任务或地贴文字。 */
function crossesCard(a, b, node) {
  const epsilon = 0.000001;

  if (Math.abs(a.x - b.x) < epsilon)
    return (
      a.x > node.x + epsilon &&
      a.x < node.x + node.width - epsilon &&
      Math.max(a.y, b.y) > node.y + epsilon &&
      Math.min(a.y, b.y) < node.y + node.height - epsilon
    );

  return (
    a.y > node.y + epsilon &&
    a.y < node.y + node.height - epsilon &&
    Math.max(a.x, b.x) > node.x + epsilon &&
    Math.min(a.x, b.x) < node.x + node.width - epsilon
  );
}

/** 仅模拟引擎查询边界；快照解析、引用映射与图验证均运行真实扩展代码。 */
function savedGraph({ taskPrerequisites = false } = {}) {
  const records = json('../cocos-first/assets/scenes/Store01_Wenxiong.scene');
  const definition = json('../cocos-first/assets/resources/mm/wenxiong1/level-definition.json');
  const names = ['LevelAuthoring', 'UnlockPadAuthoring', 'DeliveryTaskAuthoring'];

  const types = new Map(
    names.map(
      /** 只载入当前回归需要的作者组件，渲染组件不会影响依赖关系。 */
      (name) => [scriptType(name), name],
    ),
  );

  const nodes = new Map();

  const components = new Map(
    names.map(
      /** 每种作者组件使用独立列表，避免任务查询返回地贴而掩盖缺失类型。 */
      (name) => [name, []],
    ),
  );

  for (const [index, record] of records.entries()) {
    if (record.__type__ === 'cc.Node')
      nodes.set(index, {
        uuid: record._id,
        worldPosition: record._lpos,
        components: [],
        /** 组件序号来自真实序列化顺序，不能固定猜测为第一个。 */
        getComponents() {
          return this.components;
        },
      });
  }

  for (const record of records) {
    const name = types.get(record.__type__);

    if (!name) continue;

    const component = { ...record, uuid: record._id, node: nodes.get(record.node.__id__) };

    component.node.components.push(component);
    components.get(name).push(component);

    if (name === 'UnlockPadAuthoring') {
      component.key = component.kind === 1 ? `job:${component.unlockId}` : component.unlockId;

      for (const field of ['prerequisites', 'prerequisitesAny'])
        component[field] = component[field].map(
          /** 将原生 Node[] 的对象索引还原成同一批节点身份。 */
          (reference) => nodes.get(reference.__id__),
        );
    } else if (name === 'DeliveryTaskAuthoring') component.key = `task:${component.taskId}`;
  }

  const author = components.get('LevelAuthoring')[0];

  if (taskPrerequisites) {
    // 旧故障夹具把招聘放在任务之后；先在内存中恢复其可选支线，不能与新串行招聘主线构成真闭环。
    const historicalBuildLinks = {
      sauceMachine: 'secondHarvest',
      area2: 'sauce',
      butterMachine: 'milkSource',
      mozzarellaMachine: 'butter',
    };

    for (const [id, prerequisite] of Object.entries(historicalBuildLinks)) {
      const pads = components.get('UnlockPadAuthoring');

      const target = pads.find(
        /** 只修改本故障夹具的建设边，生产作者资产保持不变。 */ (p) => p.key === id,
      );

      const source = pads.find(
        /** 使用真实原生节点，保留三任务引用解析的测试目标。 */ (p) => p.key === prerequisite,
      );

      target.prerequisites = [source.node];

      definition.stages.find(
        /** 默认数据与内存作者关系同时表达旧可选招聘方案。 */ (stage) => stage.id === id,
      ).requires = [prerequisite];
    }

    const hire = components.get('UnlockPadAuthoring').find(
      /** 在内存夹具中重现旧故障的真实 Node[] 引用，不改当前场景经营路线。 */
      (pad) => pad.key === 'job:cashier',
    );

    hire.prerequisites.push(
      ...components.get('DeliveryTaskAuthoring').map(
        /** 模拟作者显式以三个任务完成作为招聘门槛。 */
        (task) => task.node,
      ),
    );
  }

  author.node.getComponentsInChildren =
    /** 仅通过类型返回本作者树内真实组件，不按名称或顺序猜任务。 */
    (name) => components.get(name) || [];

  author.getDefaultDefinition =
    /** 默认配置保持独立副本，读取扩展不得改变原始关卡。 */
    () => structuredClone(definition);

  author.getProgressionPlan =
    /** 本关尚未启用自定义教程，真实配置为空。 */
    () => (author.progressionPlanJson ? JSON.parse(author.progressionPlanJson) : null);

  author.getEditorLayout =
    /** 图形排布与场景 Transform 分开保存。 */
    () => (author.editorLayoutJson ? JSON.parse(author.editorLayoutJson) : { positions: {} });

  author.getUnlockEditorMetadata =
    /** 使用运行规则唯一元数据生成器，任务模板同生产源同步。 */
    () => buildUnlockEditorMetadata(definition, author.datasetRoot);

  const exports = {};

  vm.runInNewContext(
    readFileSync(
      new URL('../cocos-first/extensions/minimart-unlock-editor/scene.cjs', import.meta.url),
      'utf8',
    ),
    {
      exports,
      /** 场景脚本保持真实读取和事务入口，只隔离 Creator 的组件检索。 */
      require(name) {
        if (name === './transaction.cjs') return transaction;

        if (name === 'cc')
          return {
            Component: Object,
            director: {
              /** 当前测试只打开实际文兄场景，未注入其他店铺作者节点。 */
              getScene() {
                return {
                  name: 'Store01_Wenxiong',
                  uuid: 'wenxiong-scene',
                  /** 与当前引擎行为一致返回场景作者入口。 */
                  getComponentsInChildren() {
                    return [author];
                  },
                };
              },
            },
            js: {
              /** 用稳定名称模拟引擎已注册的三种作者类型。 */
              getClassByName(name) {
                return names.includes(name) ? name : null;
              },
            },
          };

        throw new Error(name);
      },
    },
  );

  return { snapshot: structuredClone(exports.methods.readGraph()), definition };
}

test(
  '文兄关真实任务进入解锁图，三条招聘任务前置不再误报缺失',
  /** 对真实作者场景运行读取、校验和绘图，覆盖此前图形降级的完整触发链。 */
  () => {
    const { snapshot, definition } = savedGraph({ taskPrerequisites: true });

    const tasks = snapshot.pads.filter(
      /** 提交任务应有独立类型，不能伪装成零元建设。 */
      (pad) => pad.kind === 'task',
    );

    assert.equal(snapshot.editable, true);
    assert.equal(tasks.length, 3);

    const expectedCount =
      definition.stages.length + definition.jobs.length + definition.deliveryTasks.length;

    assert.equal(snapshot.pads.length, expectedCount);
    assert.deepEqual(model.validateGraph(snapshot).errors, []);
    transaction.assertEditable(snapshot);

    assert.equal(
      UnlockEditorPanel.prototype.canEdit.call({ draft: snapshot, mode: 'edit', busy: false }),
      true,
    );

    const hire = snapshot.pads.find(
      /** 左收银员是原失效端点的真实目标，必须保留全部任务等待条件。 */
      (pad) => pad.key === 'job:cashier',
    );

    for (const task of definition.deliveryTasks) assert(hire.all.includes(`task:${task.id}`));

    const edges = snapshot.pads.flatMap(
      /** 图形必须绘出每一条前置，不能通过裁掉任务边消除缺失报错。 */
      (pad) =>
        pad.all.map(
          /** 真实任务键作为连线源，招聘键作为目标。 */
          (from) => ({ from, to: pad.key, kind: 'all' }),
        ),
    );

    const started = performance.now();

    const layout = diagram.autoLayoutDiagram({
      nodes: snapshot.pads.map(
        /** 所有作者依赖端点都必须有图卡。 */
        (pad) => ({ key: pad.key }),
      ),
      edges,
    });

    assert.equal(layout.nodes.length, expectedCount);
    assert.equal(layout.edges.length, edges.length);
    assert(performance.now() - started < 5000, '文兄关完整累积前置图不能阻塞面板读取');

    assert(
      layout.edges.every(
        /** 快速布线仍必须保留真实可见路径，不能只返回空边蒙混通过。 */
        (edge) => edge.path && edge.points.length >= 2,
      ),
    );

    for (const edge of layout.edges)
      for (let index = 1; index < edge.points.length; index++)
        for (const node of layout.nodes)
          assert.equal(
            crossesCard(edge.points[index - 1], edge.points[index], node),
            false,
            `${edge.from} → ${edge.to} 不得穿过 ${node.key}`,
          );

    assert.deepEqual(model.reachability(snapshot).unreachable, []);
    assert.deepEqual(model.diffDraft(snapshot, structuredClone(snapshot)), []);
  },
);

test(
  '文兄关地贴可编辑且保留任务引用，任务字段和任务输入边只读',
  /** 地贴与任务在同一依赖图中，白名单不能因此允许改写提交任务的运行规则。 */
  () => {
    const { snapshot } = savedGraph();
    const draft = structuredClone(snapshot);

    const hire = draft.pads.find(
      /** 选择真实岗位验证任务前置不会被普通费用编辑擦除。 */
      (pad) => pad.key === 'job:cashier',
    );

    hire.cost += 1;

    assert.deepEqual(
      model.diffDraft(snapshot, draft).map(
        /** 费用修改只产生一项标量补丁，不重写任务引用数组。 */
        (change) => `${change.key}:${change.field}`,
      ),
      ['job:cashier:cost'],
    );

    const task = draft.pads.find(
      /** 任意真实任务都必须保留全部只读字段。 */
      (pad) => pad.kind === 'task',
    );

    task.label += '错误改写';

    assert.throws(
      /** 身份之外的任务名称同样禁止经地贴事务修改。 */
      () => model.diffDraft(snapshot, draft),
      /只读/,
    );

    const host = {
      draft: structuredClone(snapshot),
      /** 模拟文兄关正常可编辑，不用全局只读掩盖任务输入保护。 */
      canEdit() {
        return true;
      },
    };

    const graph = Object.create(GraphInteraction.prototype);

    graph.host = host;

    assert.equal(graph.addEdge('base', task.key, 'all'), false);
    graph.selectedEdge = { from: task.all[0], to: task.key, kind: 'all' };
    assert.equal(graph.disconnect(), false);
    assert.deepEqual(model.serialChain(snapshot, task.key), []);

    const chain = structuredClone(snapshot);

    chain.pads = chain.pads.slice(0, 2);
    chain.pads[0].all = [];
    chain.pads[1].all = [chain.pads[0].key];
    chain.pads.push({ ...structuredClone(task), all: [chain.pads[1].key] });

    assert.throws(
      /** 快捷重排不能通过重新接尾边绕过任务输入边只读保护。 */
      () =>
        model.reorderChain(
          chain,
          chain.pads.slice(0, 2).map(
            /** 原顺序使用两项真实地贴身份。 */
            (pad) => pad.key,
          ),
          chain.pads
            .slice(0, 2)
            .reverse()
            .map(
              /** 反转顺序会要求重接任务前置，因此必须被拒绝。 */
              (pad) => pad.key,
            ),
        ),
      /只读提交任务/,
    );

    assert.throws(
      /** 错配场景与数据根不获得文兄关写入权限。 */
      () => transaction.assertEditable({ ...snapshot, datasetRoot: 'mm/big-store1' }),
      /只读/,
    );
  },
);
