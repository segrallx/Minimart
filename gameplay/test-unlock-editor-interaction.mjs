import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const {
  GraphInteraction,
} = require('../cocos-first/extensions/minimart-unlock-editor/panel/graph-interaction.cjs');

const {
  UnlockEditorPanel,
} = require('../cocos-first/extensions/minimart-unlock-editor/panel/renderer.cjs');

const model = require('../cocos-first/extensions/minimart-unlock-editor/model.cjs');

/** 真实业务字段与图位置分开设置，以验证手势不会改写世界坐标。 */
function fixture() {
  const pads = ['a', 'b', 'c'].map(
    /** 各地贴具有稳定节点和设施身份，不通过交换卡片内容实现图操作。 */
    (key, index) => ({
      key,
      nodeUuid: `node-${key}`,
      componentUuid: `component-${key}`,
      componentIndex: 0,
      kind: 'build',
      label: key,
      cost: 3 + index,
      all: index ? ['a'] : [],
      any: [],
      stationIds: [key],
      position: { x: 90 + index, y: 0, z: -12 },
    }),
  );

  return {
    version: 1,
    scene: { uuid: 'scene', name: 'Store01_Classic' },
    authoringUuid: 'level',
    levelId: 'classic',
    datasetRoot: 'mm',
    editable: true,
    pads,
    initialUnlockedStages: [],
    sectionTiles: [],
    plan: null,
    layout: { positions: {} },
    metadata: {
      originalPads: pads.map(
        /** 恢复模板只包含前置关系，不携带作者修改的费用和名称。 */
        (pad) => ({ key: pad.key, all: [...pad.all], any: [] }),
      ),
    },
  };
}

/** 构造图事件宿主，真实交互和模型照常运行，只替换浏览器原生 DOM 表面。 */
function hostFixture() {
  const snapshot = fixture();

  const state = {
    writes: 0,
    previews: [],
    captured: null,
    hit: null,
    redraws: 0,
    classes: new Set(),
    listeners: [],
  };

  const viewport = {
    scrollLeft: 120,
    scrollTop: 80,
    clientWidth: 600,
    clientHeight: 400,
    classList: {
      /** 平移状态只改变临时光标样式。 */
      add(name) {
        state.classes.add(name);
      },
      /** 松手或取消必须清理平移样式。 */
      remove(name) {
        state.classes.delete(name);
      },
    },
    /** 模拟窗口内部视口偏移，避免缩放实现误以屏幕原点为锚。 */
    getBoundingClientRect() {
      return { left: 40, top: 70 };
    },
    /** 捕获由视口持有，拖动到卡片之外也能收到完整手势。 */
    setPointerCapture(id) {
      state.captured = id;
    },
    /** 释放前检查真实捕获身份。 */
    hasPointerCapture(id) {
      return state.captured === id;
    },
    /** 结束或取消手势后不遗留捕获。 */
    releasePointerCapture() {
      state.captured = null;
    },
    /** 焦点调用不改变任何模型状态。 */
    focus() {
      state.focused = true;
    },
  };

  const kind = { value: 'all' };

  const host = {
    root: {
      /** ShadowRoot 提供真实命中点，事件 target 仍是捕获中的视口。 */
      getRootNode() {
        return { elementFromPoint: /** 返回测试指定的实际落点。 */ () => state.hit };
      },
    },
    document: {},
    base: model.cloneSnapshot(snapshot),
    draft: model.cloneSnapshot(snapshot),
    zoom: 0.5,
    view: 'graph',
    mode: 'edit',
    readOnly: false,
    layout: {
      nodes: snapshot.pads.map(
        /** 显式图位置与世界位置不同，便于确认拖动采用正确坐标系。 */
        (pad, index) => ({ key: pad.key, x: 100 + 300 * index, y: 200, width: 204, height: 104 }),
      ),
    },
    /** 仅返回图交互实际需要的固定控件。 */
    find(selector) {
      return selector === '#graph-viewport' ? viewport : kind;
    },
    /** 测试直接调用同一事件方法，不重写任何手势逻辑。 */
    listen(targetNode, type, handler) {
      state.listeners.push({ target: targetNode, type, handler });
    },
    /** 每次操作都读取当前模式，防止切成只读后旧手势仍写入。 */
    canEdit() {
      return !this.readOnly && this.mode === 'edit';
    },
    /** 图缩放只更新表面尺寸，不回写快照。 */
    updateGraphScale() {},
    /** 收集拖动预览，以确认松手前未产生实际草稿改动。 */
    drawNodeDragPreview(...values) {
      state.previews.push(values);
    },
    /** 待连线只是视觉提示。 */
    drawConnectionPreview() {},
    /** 清理视觉提示不改变依赖。 */
    clearConnectionPreview() {},
    /** 接受真正交互算法产生的局部草稿，不执行 Editor 写入。 */
    replaceDraft(draft) {
      state.writes += 1;
      this.draft = draft;
    },
    /** 取消手势后恢复表面。 */
    renderGraph() {
      state.redraws += 1;
    },
    /** 编辑短点击显式选择，避免捕获后的合成点击被重定向到视口。 */
    select(key) {
      this.selectedKey = key;
    },
    /** 按钮状态只读。 */
    renderControls() {},
    /** 提示不影响断言目标。 */
    setNotice() {},
    /** 自动排列复用实际绘图库入口。 */
    computeDiagram() {
      return UnlockEditorPanel.prototype.computeDiagram.call(this, true);
    },
    /** 为真实绘图库提供当前草稿关系。 */
    diagramInput() {
      return UnlockEditorPanel.prototype.diagramInput.call(this);
    },
    /** 总览不改变草稿。 */
    fitGraph() {},
  };

  const interaction = new GraphInteraction(host);

  return { host, interaction, state, viewport, kind };
}

/** 创建可由真实 closest 查询区分的端口、节点或普通文本表面。 */
function target(data = {}) {
  return {
    dataset: data,
    /** 用有限命中契约模拟图卡片与端口，不用测试重写连接逻辑。 */
    closest(selector) {
      if (selector === '[data-node-key]' && data.nodeKey) return this;

      if (selector === '[data-port="output"]' && data.port === 'output') return this;

      if (selector === '[data-port="input"]' && data.port === 'input') return this;

      return null;
    },
  };
}

/** 提供原生指针事件必需字段，并记录默认行为是否被阻止。 */
function pointer(targetNode, clientX, clientY, pointerId = 1) {
  return {
    target: targetNode,
    button: 0,
    pointerId,
    clientX,
    clientY,
    prevented: false,
    /** 标记阻止默认行为，确保测试覆盖滚动与合成点击隔离。 */
    preventDefault() {
      this.prevented = true;
    },
    /** 滚轮不能继续冒泡到面板页面。 */
    stopPropagation() {
      this.stopped = true;
    },
  };
}

test(
  '滚轮围绕真实鼠标位置缩放且不改草稿，兼容只读图查看',
  /** 视口非零偏移、滚动和非一倍缩放共同覆盖锚点计算。 */
  () => {
    const { host, interaction } = hostFixture();
    const before = model.cloneSnapshot(host.draft);
    const anchor = interaction.graphPoint(240, 200);
    const event = { ...pointer(target(), 240, 200), deltaY: -120, deltaMode: 0 };

    host.readOnly = true;
    interaction.wheel(event);
    const after = interaction.graphPoint(240, 200);

    assert(event.prevented && event.stopped);
    assert(host.zoom > 0.5);
    assert(Math.abs(anchor.x - after.x) < 1e-9);
    assert(Math.abs(anchor.y - after.y) < 1e-9);
    assert.deepEqual(host.draft, before);
  },
);

test(
  '拖动超过阈值后只在松手时保存图位置，世界坐标和依赖不变',
  /** 真实 pointerDown/move/up 不通过人工调用草稿赋值来伪造通过。 */
  () => {
    const { host, interaction, state } = hostFixture();
    const before = model.cloneSnapshot(host.draft);
    const card = target({ nodeKey: 'a' });

    interaction.pointerDown(pointer(card, 100, 120));
    interaction.pointerMove(pointer(card, 102, 121));
    assert.equal(state.previews.length, 0);
    interaction.pointerMove(pointer(card, 120, 150));
    assert.equal(state.writes, 0);
    assert.deepEqual(host.draft, before);
    interaction.pointerUp(pointer(card, 120, 150));
    assert.equal(state.writes, 1);
    assert.deepEqual(host.draft.layout.positions.a, { x: 140, y: 260 });
    assert.deepEqual(host.draft.pads, before.pads);

    assert.deepEqual(
      model.diffDraft(before, host.draft).map(
        /** 唯一变化必须是关卡图形位置，不能混入地贴费用或世界位置。 */
        (entry) => [entry.key, entry.field],
      ),
      [['@level', 'layout']],
    );

    assert.equal(state.captured, null);
  },
);

test(
  '短点击、取消拖动、只读和推演均不能偷偷保存图坐标',
  /** 这些路径最容易把选择或推演误判成布局写入。 */
  () => {
    const { host, interaction, state } = hostFixture();
    const card = target({ nodeKey: 'a' });

    interaction.pointerDown(pointer(card, 50, 50));
    interaction.pointerMove(pointer(card, 52, 51));
    interaction.pointerUp(pointer(card, 52, 51));
    assert.equal(state.writes, 0);
    assert.equal(host.selectedKey, 'a');
    interaction.pointerDown(pointer(card, 50, 50));
    interaction.pointerMove(pointer(card, 100, 100));
    interaction.cancelPointer();
    assert.equal(state.writes, 0);
    host.readOnly = true;
    interaction.pointerDown(pointer(card, 50, 50));
    assert.equal(interaction.pointer, null);
    host.readOnly = false;
    host.mode = 'simulate';
    interaction.pointerDown(pointer(card, 50, 50));
    assert.equal(interaction.pointer, null);
  },
);

test(
  '拖输出到输入通过真实命中点添加OR边，并抑制松手合成点击',
  /** 捕获期间 event.target 为视口，真正目标只能通过 ShadowRoot 命中得到。 */
  () => {
    const { host, interaction, state, kind } = hostFixture();
    const output = target({ port: 'output', key: 'b' });
    const input = target({ port: 'input', key: 'c' });

    kind.value = 'any';
    interaction.pointerDown(pointer(output, 100, 100));
    interaction.pointerMove(pointer(target(), 150, 150));
    state.hit = input;
    interaction.pointerUp(pointer(target(), 150, 150));
    assert.deepEqual(host.draft.pads[2].any, ['b']);
    assert.deepEqual(host.draft.pads[2].all, ['a']);
    const click = pointer(target(), 150, 150);

    assert(interaction.consumeClick(click, { dataset: { action: 'graph-pad' } }));
    assert(click.prevented);
  },
);

test(
  '点击端口添加AND或OR，选线删除只断开对应分组且保留其他边',
  /** 键盘与单次点击替代拖线，同时检验删除不会误删同一对节点另一种关系。 */
  () => {
    const { host, interaction, kind, state } = hostFixture();

    interaction.handleAction({ dataset: { action: 'start-connection', key: 'a' } });
    kind.value = 'any';
    interaction.handleAction({ dataset: { action: 'finish-connection', key: 'b' } });
    assert.deepEqual(host.draft.pads[1].any, ['a']);
    interaction.selectEdge({ from: 'a', to: 'b', kind: 'any' });
    assert.equal(state.focused, true, 'redraw must retain keyboard focus for Delete');

    const deletion = {
      target: target(),
      key: 'Delete',
      preventDefault: /** 删除确实处理了键盘事件。 */ () => {},
    };

    interaction.keyDown(deletion);
    assert.deepEqual(host.draft.pads[1].all, ['a']);
    assert.deepEqual(host.draft.pads[1].any, []);
    assert.equal(interaction.addEdge('a', 'a', 'all'), false);
    assert.equal(interaction.addEdge('a', 'b', 'all'), false);
  },
);

test(
  '自动排列保存全部图位置但不改业务，恢复原版清理布局与方案并保留费用名称',
  /** 覆盖可持久化图编辑与完整恢复入口，而不是仅比对布局算法本身。 */
  () => {
    const { host, interaction } = hostFixture();
    const beforePads = model.cloneSnapshot(host.draft.pads);

    interaction.autoArrange();
    assert.equal(Object.keys(host.draft.layout.positions).length, 3);
    assert.deepEqual(host.draft.pads, beforePads);
    host.draft.pads[1].cost = 25;
    host.draft.pads[1].label = '作者名称';
    host.draft.pads[1].all = [];
    host.draft.plan = { version: 1, id: 'test', tasks: [], cameraEvents: {} };
    UnlockEditorPanel.prototype.restoreOriginal.call(host);
    assert.deepEqual(host.draft.layout, { positions: {} });
    assert.equal(host.draft.plan, null);
    assert.deepEqual(host.draft.pads[1].all, ['a']);
    assert.equal(host.draft.pads[1].cost, 25);
    assert.equal(host.draft.pads[1].label, '作者名称');
  },
);

test(
  '中键在节点或端口上优先平移，编排推演只读均不产生任何配置改动',
  /** 真正调用按下移动抬起，验证平移按屏幕像素而不是图缩放倍率计算。 */
  () => {
    const cases = [
      { mode: 'edit', readOnly: false, zoom: 0.25, surface: { nodeKey: 'a' } },
      { mode: 'simulate', readOnly: false, zoom: 1.6, surface: { port: 'input', key: 'c' } },
      { mode: 'edit', readOnly: true, zoom: 0.8, surface: { port: 'output', key: 'b' } },
    ];

    for (const sample of cases) {
      const { host, interaction, state, viewport } = hostFixture();

      host.mode = sample.mode;
      host.readOnly = sample.readOnly;
      host.zoom = sample.zoom;
      interaction.connectionSource = 'a';
      interaction.selectedEdge = { from: 'a', to: 'b', kind: 'all' };
      const before = model.cloneSnapshot(host.draft);
      const surface = target(sample.surface);
      const down = { ...pointer(surface, 200, 200), button: 1 };

      interaction.pointerDown(down);
      assert.equal(interaction.pointer.kind, 'pan');
      assert(down.prevented && down.stopped);
      assert(state.classes.has('panning'));
      const move = { ...pointer(surface, 150, 160), button: -1 };

      interaction.pointerMove(move);
      assert.equal(viewport.scrollLeft, 170);
      assert.equal(viewport.scrollTop, 120);
      assert(move.prevented && move.stopped);
      const up = { ...pointer(surface, 150, 160), button: 1 };

      interaction.pointerUp(up);
      assert.equal(interaction.pointer, null);
      assert.equal(state.captured, null);
      assert(!state.classes.has('panning'));
      assert(up.prevented && up.stopped);
      assert.equal(state.writes, 0);
      assert.equal(state.previews.length, 0);
      assert.equal(host.selectedKey, undefined);
      assert.equal(interaction.connectionSource, 'a');
      assert.deepEqual(interaction.selectedEdge, { from: 'a', to: 'b', kind: 'all' });
      assert.deepEqual(host.draft, before);
    }
  },
);

test(
  '中键取消清理捕获和光标，拦截中键默认行为但保留左键与后续滚轮锚定',
  /** 自动滚动或辅助点击不能被误当作图编辑；取消后查看位置保留而配置不变。 */
  () => {
    const { host, interaction, state, viewport } = hostFixture();
    const before = model.cloneSnapshot(host.draft);
    const down = { ...pointer(target({ port: 'output', key: 'a' }), 200, 200), button: 1 };

    interaction.pointerDown(down);
    interaction.pointerMove({ ...pointer(target(), 180, 190), button: -1 });
    interaction.cancelPointer();
    assert.equal(interaction.pointer, null);
    assert.equal(state.captured, null);
    assert(!state.classes.has('panning'));
    assert.equal(viewport.scrollLeft, 140);
    assert.equal(viewport.scrollTop, 90);
    assert.equal(state.writes, 0);
    assert.equal(state.redraws, 0);

    for (const type of ['mousedown', 'auxclick']) {
      const listener = state.listeners.find(
        /** 检查真实注册的默认行为拦截器，而不是在测试中模拟它。 */
        (entry) => entry.target === viewport && entry.type === type,
      );

      const middle = { ...pointer(target(), 200, 200), button: 1 };
      const left = pointer(target(), 200, 200);

      listener.handler(middle);
      listener.handler(left);
      assert(middle.prevented && middle.stopped);
      assert.equal(left.prevented, false);
    }

    const anchor = interaction.graphPoint(300, 240);

    interaction.wheel({ ...pointer(target(), 300, 240), deltaY: 80, deltaMode: 0 });
    const after = interaction.graphPoint(300, 240);

    assert(Math.abs(anchor.x - after.x) < 1e-9);
    assert(Math.abs(anchor.y - after.y) < 1e-9);
    assert.deepEqual(host.draft, before);
  },
);

test(
  '按住中键时滚轮缩放保留新锚点，继续拖动不会跳回旧视图',
  /** 连续执行同一次平移中的滚轮与移动，检验视口连续性而非只检查最终缩放值。 */
  () => {
    const { host, interaction, viewport, state } = hostFixture();
    const before = model.cloneSnapshot(host.draft);

    interaction.pointerDown({ ...pointer(target(), 200, 200), button: 1 });
    interaction.pointerMove({ ...pointer(target(), 180, 190), button: -1 });
    interaction.wheel({ ...pointer(target(), 180, 190), deltaY: -120, deltaMode: 0 });
    const zoomed = { left: viewport.scrollLeft, top: viewport.scrollTop };

    interaction.pointerMove({ ...pointer(target(), 160, 175), button: -1 });
    assert.equal(viewport.scrollLeft, zoomed.left + 20);
    assert.equal(viewport.scrollTop, zoomed.top + 15);
    assert.equal(interaction.pointer.kind, 'pan');
    assert.equal(state.writes, 0);
    assert.deepEqual(host.draft, before);
    interaction.pointerUp({ ...pointer(target(), 160, 175), button: 1 });
    assert.equal(interaction.pointer, null);
  },
);
