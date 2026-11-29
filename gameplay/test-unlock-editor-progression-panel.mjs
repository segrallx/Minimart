import assert from 'node:assert/strict';
import test from 'node:test';
import module from '../cocos-first/extensions/minimart-unlock-editor/panel/progression.cjs';

const { ProgressionPanel, defaultCue, moveTask, uniqueTaskId, targetCandidates } = module;

/** 用最小 DOM 实现运行真实表单和按钮逻辑，不加载 Creator 或复制面板实现。 */
class FakeElement {
  /** 保存标准控件所需属性，监听器仅用于挂载数量与释放校验。 */
  constructor(tag, document) {
    this.tagName = tag;
    this.ownerDocument = document;
    this.children = [];
    this.dataset = {};
    this.listeners = new Map();
    this.value = '';
    this.type = '';
    this.disabled = false;
    this.parentNode = null;
  }

  /** 建立父子关系，使按钮事件能走真实 contains 和 closest 判断。 */
  append(...children) {
    for (const child of children) {
      child.parentNode = this;
      this.children.push(child);
    }
  }

  /** 重绘时清除旧树，模拟标准 replaceChildren 对旧节点的移除。 */
  replaceChildren(...children) {
    for (const child of this.children) child.parentNode = null;

    this.children = [];
    this.append(...children);
  }

  /** 局部移除定位点表单后，陈旧控件必须脱离模块容器。 */
  removeChild(child) {
    const index = this.children.indexOf(child);

    if (index >= 0) this.children.splice(index, 1);

    child.parentNode = null;

    return child;
  }

  /** 标准属性写入足以覆盖 datalist 目标提示。 */
  setAttribute(key, value) {
    this[key] = value;
  }

  /** 记录事件回调，以检测重复挂载和关闭泄漏。 */
  addEventListener(type, listener) {
    this.listeners.set(type, listener);
  }

  /** 仅移除匹配回调，不吞掉后来注册的监听器。 */
  removeEventListener(type, listener) {
    if (this.listeners.get(type) === listener) this.listeners.delete(type);
  }

  /** 使用父链确认节点是否属于当前模块。 */
  contains(target) {
    let current = target;

    while (current) {
      if (current === this) return true;

      current = current.parentNode;
    }

    return false;
  }

  /** 测试只查询模块声明按钮，避免引入浏览器选择器实现。 */
  closest(selector) {
    let current = this;

    while (current) {
      if (selector === '[data-prog-action]' && current.dataset.progAction) return current;

      current = current.parentNode;
    }

    return null;
  }
}

/** 创建保留原版数据与游戏地贴坐标的小场景。 */
function snapshot() {
  const tasks = ['A', 'B'].map(
    /** 不同教程目标用于验证重排仍保留镜头与完成条件。 */
    (id) => ({
      id,
      name: id,
      label: `任务${id}`,
      action: 'unlock',
      target: { kind: 'pad', id },
      activationDelay: 1,
      auto: null,
      manual: defaultCue({ kind: 'pad', id }),
      reminder: null,
    }),
  );

  return {
    editable: true,
    plan: null,
    pads: [
      {
        key: 'A',
        label: '田地',
        kind: 'build',
        stationIds: ['farm'],
        position: { x: 3, y: 0, z: 2 },
      },
      { key: 'B', label: '货架', kind: 'build', stationIds: ['shelf'] },
      { key: 'job:clerk', label: '店员', kind: 'hire', stationIds: [] },
    ],
    metadata: {
      facilities: [{ id: 'farm' }, { id: 'shelf' }],
      originalPlan: {
        version: 1,
        id: 'native-classic-v1',
        name: '原版',
        tasks,
        firstShelf: { eventKey: 'B', taskId: 'A', unlessCompletedKey: 'A', cue: defaultCue() },
        cameraEvents: { A: null, B: defaultCue({ kind: 'pad', id: 'A' }), 'job:clerk': null },
        upgradeCue: { delay: 0, duration: 2, blend: 0.5, lensScale: 25 / 35, ease: 'smooth' },
      },
    },
  };
}

/** 遍历当前真实渲染树，避免通过内部状态伪造按钮存在。 */
function all(root) {
  const result = [root];

  for (const child of root.children) result.push(...all(child));

  return result;
}

/** 搭建实际模块与宿主替换草稿回路，原版与场景数据仍使用独立副本。 */
function harness() {
  const document = {
    /** 让模块创建标准测试元素。 */
    createElement: (tag) => new FakeElement(tag, document),
  };

  const container = new FakeElement('div', document);

  const host = {
    document,
    draft: snapshot(),
    notices: [],
    changes: 0,
    readOnly: false,
    /** 测试模拟宿主只读开关。 */
    canEdit() {
      return !this.readOnly;
    },
    /** 与真实宿主一致：标量修改保留表单，其余动作重绘模块。 */
    replaceDraft(next, message, preserveFields = false) {
      this.draft = next;
      this.changes += 1;

      if (!preserveFields) panel.render(next, { readOnly: this.readOnly });
    },
    /** 保存错误反馈供断言，不使用异常吞掉坏输入。 */
    setNotice(message, kind) {
      this.notices.push({ message, kind });
    },
    /** 记录关联地贴跳转使用正确视图。 */
    showView(view) {
      this.view = view;
    },
    /** 记录真实键，招聘前缀不得丢失。 */
    select(key) {
      this.selected = key;
    },
  };

  const panel = new ProgressionPanel(host);

  panel.mount(container);
  panel.render(host.draft);

  return {
    host,
    panel,
    container,
    /** 每次从新树定位按钮，避免使用重绘前的陈旧 DOM。 */
    click(action, match = {}) {
      const button = all(container).find(
        /** 数据属性同时匹配动作和所需标识。 */
        (item) =>
          item.dataset.progAction === action &&
          Object.entries(match).every(
            /** 路径数组已在 DOM 中被编码为字符串。 */
            ([key, value]) => item.dataset[key] === String(value),
          ),
      );

      assert(button, `找不到按钮 ${action}`);
      panel.handleClick(button);
    },
    /** 使用实际渲染输入触发 change，覆盖路径和校验逻辑。 */
    change(keys, value) {
      const input = all(container).find(
        /** 字段路径必须完整匹配，事件键包含冒号也不能误拆。 */
        (item) => item.dataset.progField === JSON.stringify(keys),
      );

      assert(input, `找不到输入 ${keys.join('/')}`);
      input.value = value;
      panel.handleChange(input);
    },
  };
}

test(
  '原版模板复制、教程重排与恢复保持模板及游戏坐标不变',
  /** 运行真实按钮回路。 */ () => {
    const ui = harness();
    const original = JSON.stringify(ui.host.draft.metadata.originalPlan);
    const position = JSON.stringify(ui.host.draft.pads[0].position);

    assert.equal(ui.host.draft.plan, null);
    ui.click('copy-original');
    assert.equal(ui.host.draft.plan.id, 'custom-classic');
    ui.click('move-task', { id: 'A', offset: 1 });

    assert.deepEqual(
      ui.host.draft.plan.tasks.map(/** 验证顺序。 */ (task) => task.id),
      ['B', 'A'],
    );

    assert.equal(ui.host.draft.plan.tasks[1].manual.targets[0].id, 'A');
    assert.equal(JSON.stringify(ui.host.draft.metadata.originalPlan), original);
    assert.equal(JSON.stringify(ui.host.draft.pads[0].position), position);
    ui.click('restore-original');
    assert.equal(ui.host.draft.plan, null);
    assert.equal(JSON.stringify(ui.host.draft.metadata.originalPlan), original);
  },
);

test(
  '教程动作、三种镜头入口与稳定标识可独立编辑且坏数值不落草稿',
  /** 覆盖字段和镜头按钮。 */ () => {
    const ui = harness();

    ui.click('copy-original');
    ui.change(['tasks', 0, 'action'], 'cash');
    ui.change(['tasks', 0, 'cashThreshold'], '42');
    ui.change(['tasks', 0, 'id'], 'money');
    assert.equal(ui.host.draft.plan.firstShelf.taskId, 'money');
    assert.equal(ui.host.draft.plan.tasks[0].cashThreshold, 42);
    ui.click('toggle-cue', { path: JSON.stringify(['tasks', 0, 'auto']) });
    ui.click('toggle-reminder', { index: 0 });
    assert(ui.host.draft.plan.tasks[0].auto);
    assert(ui.host.draft.plan.tasks[0].manual);
    assert(ui.host.draft.plan.tasks[0].reminder);
    ui.change(['tasks', 0, 'activationDelay'], '-1');
    assert.equal(ui.host.draft.plan.tasks[0].activationDelay, 1);
    assert.equal(ui.host.notices.at(-1).kind, 'error');
    ui.change(['tasks', 0, 'id'], 'B');
    assert.equal(ui.host.draft.plan.tasks[0].id, 'money');
    assert(ui.host.notices.at(-1).message.includes('已存在'));
  },
);

test(
  '只有focusout的填值仍保存，保留紧接着的事件页点击且不会重复提交',
  /** 模拟真实浏览器fill后Tab没有change事件的情况。 */
  () => {
    const ui = harness();

    ui.click('copy-original');

    const input = all(ui.container).find(
      /** 从真实字段节点取值，测试必须经过挂载的监听器。 */
      (node) => node.dataset.progField === JSON.stringify(['tasks', 0, 'name']),
    );

    const eventButton = all(ui.container).find(
      /** 先保存即将被点击的节点，确认提交没有替换其DOM。 */
      (node) => node.dataset.progAction === 'section' && node.dataset.section === 'events',
    );

    input.value = '可视化测试步骤';
    ui.container.listeners.get('focusout')({ target: input });
    assert.equal(ui.host.draft.plan.tasks[0].name, '可视化测试步骤');
    assert(ui.container.contains(eventButton));
    const changes = ui.host.changes;

    ui.container.listeners.get('change')({ target: input });
    assert.equal(ui.host.changes, changes);

    const label = all(ui.container).find(
      /** 原版步骤允许空文案，直接离焦不能阻断后续页面切换。 */
      (node) => node.dataset.progField === JSON.stringify(['tasks', 0, 'label']),
    );

    ui.host.draft.plan.tasks[0].label = '';
    ui.panel.snapshot.plan.tasks[0].label = '';
    label.value = '';
    ui.container.listeners.get('focusout')({ target: label });
    assert.equal(ui.host.changes, changes);
    assert.equal(ui.host.notices.length, 0);
    ui.panel.handleClick(eventButton);
    assert.equal(ui.panel.section, 'events');
    assert.equal(ui.host.draft.plan.tasks[0].name, '可视化测试步骤');
  },
);

test(
  '原定位点保持三轴坐标且允许负值，可选锚点清空后删除字段',
  /** 对照运行时目标schema，不能把原定位点当成布尔开关写入。 */
  () => {
    const ui = harness();

    ui.click('copy-original');
    ui.click('toggle-point', { path: JSON.stringify(['tasks', 0, 'target']) });
    ui.change(['tasks', 0, 'target', 'sourcePoint', 'x'], '-12.5');
    assert.deepEqual(ui.host.draft.plan.tasks[0].target.sourcePoint, { x: -12.5, y: 0, z: 0 });
    ui.change(['tasks', 0, 'target', 'anchor'], 'outputPoint');
    ui.change(['tasks', 0, 'target', 'anchor'], '');
    assert.equal(Object.hasOwn(ui.host.draft.plan.tasks[0].target, 'anchor'), false);
    ui.click('toggle-point', { path: JSON.stringify(['tasks', 0, 'target']) });
    assert.equal(Object.hasOwn(ui.host.draft.plan.tasks[0].target, 'sourcePoint'), false);
  },
);

test(
  '更换设施目标清掉旧原定位点，步骤改名不清目标且失焦切页稳定',
  /** 实际解析优先原定位点，换对象后必须解除旧坐标耦合。 */
  () => {
    const ui = harness();

    const originalTarget = {
      kind: 'facility',
      id: 'farm',
      sourcePoint: { x: 12, y: 2, z: -8 },
      anchor: 'outputPoint',
      includeCompleted: true,
    };

    ui.host.draft.metadata.originalPlan.tasks[0].target = structuredClone(originalTarget);

    ui.host.draft.metadata.originalPlan.tasks[0].manual.targets[0] =
      structuredClone(originalTarget);

    ui.panel.render(ui.host.draft);
    ui.click('copy-original');
    ui.change(['tasks', 0, 'id'], 'renamed');
    assert.deepEqual(ui.host.draft.plan.tasks[0].target, originalTarget);

    const oldPointInput = all(ui.container).find(
      /** 记录即将删除的坐标输入，验证迟到的focusout不会写回旧坐标。 */
      (node) =>
        node.dataset.progField === JSON.stringify(['tasks', 0, 'target', 'sourcePoint', 'x']),
    );

    const eventButton = all(ui.container).find(
      /** 模拟目标ID离焦之后紧接着点击事件页。 */
      (node) => node.dataset.progAction === 'section' && node.dataset.section === 'events',
    );

    const targetInput = all(ui.container).find(
      /** 直接通过已挂载监听器触发目标ID失焦。 */
      (node) => node.dataset.progField === JSON.stringify(['tasks', 0, 'target', 'id']),
    );

    targetInput.value = 'shelf';
    ui.container.listeners.get('focusout')({ target: targetInput });
    const target = ui.host.draft.plan.tasks[0].target;

    assert.equal(target.id, 'shelf');
    assert.equal(Object.hasOwn(target, 'sourcePoint'), false);
    assert.equal(target.anchor, 'outputPoint');
    assert.equal(target.includeCompleted, true);
    assert.equal(ui.container.contains(oldPointInput), false);
    assert(ui.container.contains(eventButton));
    oldPointInput.value = '999';
    ui.container.listeners.get('focusout')({ target: oldPointInput });
    assert.equal(Object.hasOwn(ui.host.draft.plan.tasks[0].target, 'sourcePoint'), false);
    ui.panel.handleClick(eventButton);
    assert.equal(ui.panel.section, 'events');
    assert.equal(ui.host.draft.plan.tasks[0].target.id, 'shelf');
    assert.deepEqual(ui.host.draft.metadata.originalPlan.tasks[0].target, originalTarget);
    ui.click('section', { section: 'tasks' });
    ui.change(['tasks', 0, 'manual', 'targets', 0, 'kind'], 'player');
    const cameraTarget = ui.host.draft.plan.tasks[0].manual.targets[0];

    assert.equal(Object.hasOwn(cameraTarget, 'sourcePoint'), false);
    assert.equal(Object.hasOwn(cameraTarget, 'anchor'), false);
    assert.equal(cameraTarget.includeCompleted, true);

    assert.deepEqual(
      ui.host.draft.metadata.originalPlan.tasks[0].manual.targets[0],
      originalTarget,
    );
  },
);

test(
  '事件镜头支持多目标与招聘键，禁用不会隐式回退原版镜头',
  /** 与教程共用方案草稿。 */ () => {
    const ui = harness();

    ui.click('copy-original');
    ui.click('section', { section: 'events' });
    ui.click('select-event', { key: 'job:clerk' });
    ui.click('toggle-cue', { path: JSON.stringify(['cameraEvents', 'job:clerk']) });
    ui.click('add-target', { path: JSON.stringify(['cameraEvents', 'job:clerk']) });
    ui.change(['cameraEvents', 'job:clerk', 'targets', 1, 'kind'], 'worker');
    ui.change(['cameraEvents', 'job:clerk', 'targets', 1, 'id'], 'clerk');
    assert.equal(ui.host.draft.plan.cameraEvents['job:clerk'].targets[1].id, 'clerk');
    ui.click('locate-pad', { key: 'job:clerk' });
    assert.equal(ui.host.view, 'graph');
    assert.equal(ui.host.selected, 'job:clerk');
    ui.click('toggle-cue', { path: JSON.stringify(['cameraEvents', 'job:clerk']) });
    assert.equal(ui.host.draft.plan.cameraEvents['job:clerk'], null);
  },
);

test(
  '增删步骤维护唯一标识，升级与特例可独立禁用',
  /** 原方案保持可恢复。 */ () => {
    const ui = harness();

    ui.click('copy-original');
    ui.click('duplicate-task', { id: 'A' });
    const duplicated = ui.host.draft.plan.tasks.at(-1).id;

    assert.notEqual(duplicated, 'A');
    ui.click('remove-task', { id: duplicated });
    assert.equal(ui.host.draft.plan.tasks.length, 2);
    ui.click('add-task');
    assert.equal(ui.host.draft.plan.tasks.length, 3);
    ui.click('section', { section: 'special' });
    ui.click('toggle-cue', { path: JSON.stringify(['upgradeCue']) });
    assert.equal(ui.host.draft.plan.upgradeCue, null);
    ui.click('toggle-first-shelf');
    assert.equal(ui.host.draft.plan.firstShelf, null);
  },
);

test(
  '只读查看和重复挂载不写草稿，销毁释放监听',
  /** 覆盖大店及推演状态的保护。 */ () => {
    const ui = harness();

    ui.host.readOnly = true;
    ui.panel.render(ui.host.draft, { readOnly: true });
    ui.click('copy-original');
    assert.equal(ui.host.changes, 0);
    ui.panel.mount(ui.container);
    assert.equal(ui.container.listeners.size, 3);
    ui.panel.dispose();
    assert.equal(ui.container.listeners.size, 0);
  },
);

test(
  '纯编辑工具保留原数据并汇总不同种类目标',
  /** 验证无需 Creator 的数据契约。 */ () => {
    const source = snapshot();
    const plan = source.metadata.originalPlan;
    const moved = moveTask(plan, 'A', 1);

    assert.equal(plan.tasks[0].id, 'A');
    assert.equal(moved.tasks[0].id, 'B');
    assert.equal(uniqueTaskId([{ id: 'task-1' }]), 'task-2');

    assert(
      targetCandidates(source).some(
        /** 招聘键转为员工运行时标识。 */ (target) =>
          target.kind === 'worker' && target.id === 'clerk',
      ),
    );

    const cue = defaultCue(plan.tasks[0].target);

    cue.targets[0].id = 'changed';
    assert.equal(plan.tasks[0].target.id, 'A');
  },
);
