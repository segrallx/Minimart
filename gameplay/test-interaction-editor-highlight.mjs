import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

/** 最小节点替身仅提供作者归属与 Renderer 查询，执行的高亮代码使用真实扩展源码。 */
class Node {
  children = [];
  components = [];
  isValid = true;

  /** 每个节点保留独立 UUID，避免测试把同名网格误认成业务节点。 */
  constructor(uuid, parent = null) {
    this.uuid = uuid;
    this.parent = parent;

    if (parent) parent.children.push(this);
  }

  /** 返回节点自己的组件，供真实扩展沿父级查找设施归属。 */
  getComponent(Type) {
    return this.components.find(
      /** 按类型身份匹配，不能用字段名冒充设施。 */
      (component) => component instanceof Type,
    );
  }

  /** 保持 Creator 的子树查询语义，让测试覆盖区域顶点下的可视子网格。 */
  getComponentsInChildren(Type) {
    return [
      ...this.components.filter(
        /** 只收集查询指定类型，设施真实网格与辅助网格分别控制。 */
        (component) => component instanceof Type,
      ),
      ...this.children.flatMap(
        /** 递归收集整个子树，测试可视标记有多层子节点的情形。 */
        (child) => child.getComponentsInChildren(Type),
      ),
    ];
  }
}

/** 设施类型用于真实高亮扩展的身份查询。 */
class Facility {}

/** 点位类型只提供真实扩展所需的作者引用。 */
class Point {}

/** 区域类型保留独立顶点，验证区域整移与顶点拖动不会选错对象。 */
class Area {}

/** 可见状态初始关闭，设施模型另外设为开启以检查高亮不干扰真实外观。 */
class MeshRenderer {
  enabled = false;
}

/** 给指定原生节点挂组件，返回组件以便测试核对运行后的实际状态。 */
function component(node, Type, fields = {}) {
  const value = Object.assign(new Type(), fields, { node });

  node.components.push(value);

  return value;
}

/** 恢复有两个设施、可点击标记与独立区域顶点的作者层级。 */
function fixture(mode = 'general', editor = undefined) {
  const scene = new Node('scene');

  scene.name = 'Store01_Wenxiong';
  const shelf = new Node('shelf', scene);
  const cashier = new Node('cashier', scene);

  component(shelf, Facility, { stationId: 'Shelf02_Tomato' });
  component(cashier, Facility, { stationId: 'CashierDesk2' });
  const shelfModel = component(new Node('shelf-model', shelf), MeshRenderer, { enabled: true });

  const point = new Node('pickup-point', shelf);
  const pointVisual = new Node('pickup-display', point);
  const pointRenderer = component(new Node('pickup-sphere', pointVisual), MeshRenderer);

  component(point, Point, { visual: pointVisual });
  const queue = new Node('queue-point', cashier);
  const queueVisual = new Node('queue-display', queue);
  const queueRenderer = component(queueVisual, MeshRenderer);

  component(queue, Point, { visual: queueVisual });
  const area = new Node('input-area', shelf);
  const areaVisual = new Node('input-area-display', area);
  const borderRenderer = component(new Node('input-border', areaVisual), MeshRenderer);
  const vertex = new Node('input-corner', area);
  const vertexRenderer = component(new Node('corner-sphere', vertex), MeshRenderer);
  const capsuleStart = new Node('capsule-start', area);
  const capsuleRenderer = component(new Node('capsule-sphere', capsuleStart), MeshRenderer);

  component(area, Area, { visual: areaVisual, vertices: [vertex], capsuleStart });
  const exported = {};
  let refreshes = 0;
  let selection = [];

  vm.runInNewContext(
    readFileSync(
      new URL('../cocos-first/extensions/minimart-interaction-editor/scene.cjs', import.meta.url),
      'utf8',
    ),
    {
      exports: exported,
      Editor: editor,
      /** 只隔离 Cocos 注册与视口刷新，选择逻辑及可见切换执行真实扩展。 */
      require() {
        return {
          director: {
            /** 当前场景固定为本次夹具，避免测试读取 Creator 历史状态。 */
            getScene() {
              return scene;
            },
          },
          js: {
            /** 返回唯一注册类型，匹配真实脚本名称。 */
            getClassByName(name) {
              return {
                FacilityAuthoring: Facility,
                InteractionPointAuthoring: Point,
                InteractionAreaAuthoring: Area,
              }[name];
            },
          },
          MeshRenderer,
        };
      },
      cce: {
        Selection: {
          /** 场景选择与主进程选择分开维护，检查调试入口确实发起了原生选择请求。 */
          clear() {
            selection = [];
          },
          /** 仅更新场景局部选择，不能以此冒充层级面板已选中设施。 */
          select(uuid) {
            selection.push(uuid);
          },
          /** 提供当前场景选择给真实 inspect 方法读取。 */
          query() {
            return [...selection];
          },
        },
        SceneFacadeManager: {
          /** 编辑器内试玩必须隐藏辅助网格，不能沿用上一次作者选择。 */
          queryMode() {
            return mode;
          },
        },
        Camera: {
          /** 记录必要刷新次数，普通读取不能持续打断原生视口。 */
          refresh() {
            refreshes++;
          },
        },
      },
    },
  );

  return {
    methods: exported.methods,
    shelfModel,
    pointRenderer,
    queueRenderer,
    borderRenderer,
    vertexRenderer,
    capsuleRenderer,
    /** 对比视口刷新次数时读取实时计数。 */
    refreshes() {
      return refreshes;
    },
  };
}

test(
  'facility selection requests native editor selection without awaiting a scene reentry',
  /** 调试入口即时显示设施并异步通知主进程，避免只改场景局部选择后被常驻刷新覆盖。 */
  () => {
    const messages = [];

    const state = fixture('general', {
      Message: {
        /** 只记录异步发送，真实主进程负责通过官方 Editor.Selection 改选。 */
        send(...args) {
          messages.push(args);
        },
      },
    });

    const result = state.methods.selectFacility('Shelf02_Tomato');

    assert.equal(result.nativeSelectionRequested, true);
    assert.equal(result.editorMessagingAvailable, true);

    assert.deepEqual(messages, [
      ['minimart-interaction-editor', 'select-facility', 'Shelf02_Tomato'],
    ]);

    assert.equal(state.pointRenderer.enabled, true);
  },
);

test(
  'selecting a facility highlights only its own points and trigger boundary',
  /** 选中货架显示取货球、区域边线与顶点，切到收银台后仅显示其队列，真实模型始终可见。 */
  () => {
    const state = fixture();

    state.methods.syncSelection(['shelf']);
    assert.equal(state.pointRenderer.enabled, true);
    assert.equal(state.borderRenderer.enabled, true);
    assert.equal(state.vertexRenderer.enabled, true);
    assert.equal(state.capsuleRenderer.enabled, true);
    assert.equal(state.queueRenderer.enabled, false);
    assert.equal(state.shelfModel.enabled, true);
    state.methods.syncSelection(['cashier']);
    assert.equal(state.pointRenderer.enabled, false);
    assert.equal(state.borderRenderer.enabled, false);
    assert.equal(state.vertexRenderer.enabled, false);
    assert.equal(state.capsuleRenderer.enabled, false);
    assert.equal(state.queueRenderer.enabled, true);
    assert.equal(state.shelfModel.enabled, true);
    state.methods.hideAll();
    assert.equal(state.queueRenderer.enabled, false);
    assert.equal(state.shelfModel.enabled, true);
  },
);

test(
  'editor preview hides marker renderers even when a facility remains selected',
  /** 独立浏览器不加载扩展；Creator 内嵌试玩也不能被后台选择刷新重新点亮辅助网格。 */
  () => {
    const state = fixture('preview');

    state.pointRenderer.enabled = true;
    state.borderRenderer.enabled = true;
    state.vertexRenderer.enabled = true;
    const result = state.methods.syncSelection(['pickup-sphere']);

    assert.equal(state.pointRenderer.enabled, false);
    assert.equal(state.borderRenderer.enabled, false);
    assert.equal(state.vertexRenderer.enabled, false);
    assert.equal(state.shelfModel.enabled, true);
    assert.equal(JSON.stringify(result.selection), JSON.stringify(['pickup-sphere']));
  },
);

test(
  'an old asynchronous marker promotion cannot overwrite a newer multi-selection',
  /** 用户在场景 IPC 返回前换选时，旧显示子网格的选择提升必须失效，保留新多选与拖动。 */
  async () => {
    const exported = {};
    let selection = ['pickup-display'];
    let resolveScene;
    let clears = 0;

    vm.runInNewContext(
      readFileSync(
        new URL('../cocos-first/extensions/minimart-interaction-editor/main.cjs', import.meta.url),
        'utf8',
      ),
      {
        exports: exported,
        Editor: {
          Message: {
            /** 场景返回人为延后，覆盖真实编辑器进程通信中的换选窗口。 */
            request() {
              return new Promise(
                /** 保留本轮响应完成器，先让测试模拟用户换成多选。 */
                (resolve) => {
                  resolveScene = resolve;
                },
              );
            },
          },
          Selection: {
            /** 返回当前原生选择，刷新开始与结束时允许其不同。 */
            getSelected() {
              return [...selection];
            },
            /** 任何旧响应清除选择都会被计为失败。 */
            clear() {
              clears++;
              selection = [];
            },
            /** 保留选择动作，以便断言用户新的多选没有被重写。 */
            select(type, uuid) {
              selection.push(uuid);
            },
          },
        },
      },
    );

    const pending = exported.methods.refresh();

    selection = ['shelf', 'cashier'];
    resolveScene({ selection: ['pickup-point'] });
    await pending;
    assert.equal(clears, 0);
    assert.deepEqual(selection, ['shelf', 'cashier']);
  },
);

test(
  'clicking a marker selects the editable business node before using Creator move tools',
  /** 显示子网格提升到业务点或区域；拖动区域顶点时保留该顶点，而不是错误整移设施。 */
  () => {
    const state = fixture();

    for (const [clicked, edited] of [
      ['pickup-sphere', 'pickup-point'],
      ['input-border', 'input-area'],
      ['corner-sphere', 'input-corner'],
      ['capsule-sphere', 'capsule-start'],
      ['shelf-model', 'shelf-model'],
    ]) {
      const result = state.methods.syncSelection([clicked]);

      assert.equal(JSON.stringify(result.selection), JSON.stringify([edited]));
      assert.equal(state.pointRenderer.enabled, true);
      assert.equal(state.borderRenderer.enabled, true);
      assert.equal(state.vertexRenderer.enabled, true);
      assert.equal(state.queueRenderer.enabled, false);
    }
  },
);

test(
  'multi-selection preserves each facility while repeated refreshes leave the view idle',
  /** 支持多设施对照编辑，重复同步不重绘也不修改选择，清空选择隐藏辅助点。 */
  () => {
    const state = fixture();

    state.methods.syncSelection(['pickup-point', 'queue-point']);
    assert.equal(state.pointRenderer.enabled, true);
    assert.equal(state.queueRenderer.enabled, true);
    const count = state.refreshes();
    const again = state.methods.syncSelection(['pickup-point', 'queue-point']);

    assert.equal(state.refreshes(), count);
    assert.equal(JSON.stringify(again.selection), JSON.stringify(['pickup-point', 'queue-point']));
    state.methods.syncSelection([]);
    assert.equal(state.pointRenderer.enabled, false);
    assert.equal(state.queueRenderer.enabled, false);
  },
);
