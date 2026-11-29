'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ACTIONS = {
  unlock: '建设完成',
  hire: '招聘完成',
  pickup: '玩家采摘',
  stock: '玩家补货',
  queue: '顾客排队',
  checkout: '完成收银',
  input: '玩家投料',
  cash: '现金达到门槛',
  capacity: '玩家容量升级',
};

const KINDS = { pad: '地贴', facility: '设施', worker: '员工', player: '玩家', landmark: '地标' };

const TIMINGS = {
  delay: '延迟（秒）',
  duration: '展示（秒）',
  blend: '混合（秒）',
  lensScale: '景别倍率',
};

/** 编辑副本始终为纯数据，不让表单持有原版元数据或已应用快照的引用。 */
function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

/** 新建镜头使用原版常见时序，自动播放仍须作者明确启用。 */
function defaultCue(target = { kind: 'player', id: 'player' }) {
  return {
    delay: 0,
    duration: 2,
    blend: 0.75,
    lensScale: 25 / 35,
    ease: 'native-in',
    targets: [clone(target)],
  };
}

/** 沿受控字段路径读取纯对象，事件键含标点时也不按点号误拆。 */
function readPath(object, keys) {
  let current = object;

  for (const key of keys) current = current?.[key];

  return current;
}

/** 只向已有父对象写入表单字段，避免失效选中项创造未受控结构。 */
function writePath(object, keys, value) {
  const parent = readPath(object, keys.slice(0, -1));

  if (!parent || typeof parent !== 'object') throw new Error('选中项已变化，请重新选择后编辑。');

  parent[keys.at(-1)] = value;
}

/** 教程稳定标识不可重复；复制步骤时保留原步骤内容并分配新标识。 */
function uniqueTaskId(tasks, seed = 'task') {
  const ids = new Set(tasks.map(/** 收集当前方案的稳定标识。 */ (task) => task.id));
  let suffix = 1;

  while (ids.has(`${seed}-${suffix}`)) suffix += 1;

  return `${seed}-${suffix}`;
}

/** 移动教程只改变数组顺序，保留稳定标识、劳动条件和镜头配置。 */
function moveTask(plan, id, offset) {
  const next = clone(plan);
  const index = next.tasks.findIndex(/** 定位稳定教程标识。 */ (task) => task.id === id);
  const target = index + offset;

  if (index < 0 || target < 0 || target >= next.tasks.length) return next;

  const [task] = next.tasks.splice(index, 1);

  next.tasks.splice(target, 0, task);

  return next;
}

/** 收集场景可选择目标；输入框仍允许填写未在提示列表中的合法运行时标识。 */
function targetCandidates(snapshot) {
  const candidates = [{ kind: 'player', id: 'player', label: '玩家' }];

  for (const pad of snapshot.pads || []) {
    candidates.push({ kind: 'pad', id: pad.key, label: pad.label });

    if (pad.kind === 'hire')
      candidates.push({ kind: 'worker', id: pad.key.replace(/^job:/, ''), label: pad.label });
  }

  for (const facility of snapshot.metadata?.facilities || [])
    candidates.push({ kind: 'facility', id: facility.id, label: facility.id });

  for (const event of snapshot.metadata?.cameraEvents || []) {
    for (const target of event.targets || []) candidates.push({ ...target, label: target.id });
  }

  const unique = new Map();

  for (const target of candidates) unique.set(`${target.kind}:${target.id}`, target);

  return [...unique.values()];
}

/** 创建纯文本元素，场景名称与作者输入不会被当成 HTML 执行。 */
function element(document, tag, className, text) {
  const result = document.createElement(tag);

  if (className) result.className = className;

  if (text !== undefined) result.textContent = String(text);

  return result;
}

/** 教程与镜头共用场景草稿及应用事务，原版方案仅作为只读模板提供。 */
class ProgressionPanel {
  /** 记录宿主接口与当前选择，不在构造阶段复制或启用自定义方案。 */
  constructor(host) {
    this.host = host;
    this.document = host.document;
    this.container = null;
    this.snapshot = null;
    this.readOnly = true;
    this.section = 'tasks';
    this.selectedTask = null;
    this.selectedEvent = null;
    this.listeners = [];
  }

  /** 面板容器可重新挂载；自有事件只在当前容器注册一次。 */
  mount(container) {
    if (container === this.container) return;

    this.dispose();
    this.container = container;

    if (!container) return;

    const click = /** 本模块按钮与宿主地贴操作使用不同声明字段。 */ (event) =>
      this.handleClick(event.target, event);

    const change = /** 失焦后才提交输入，避免每个字符都重绘并丢失光标。 */ (event) =>
      this.handleChange(event.target);

    const focusout = /** 部分宿主填值只产生输入事件，离焦时仍须提交可见字段。 */ (event) =>
      this.handleChange(event.target);

    container.addEventListener('click', click);
    container.addEventListener('change', change);
    container.addEventListener('focusout', focusout);

    this.listeners = [
      { type: 'click', handler: click },
      { type: 'change', handler: change },
      { type: 'focusout', handler: focusout },
    ];
  }

  /** 关闭面板时移除监听，避免重开后重复执行一次编辑。 */
  dispose() {
    for (const listener of this.listeners || [])
      this.container?.removeEventListener(listener.type, listener.handler);

    this.listeners = [];
  }

  /** 自定义方案可编辑；原版需先明确复制，防止浏览时无意改变原模板。 */
  editable() {
    return !this.readOnly && this.host.canEdit() && Boolean(this.snapshot?.plan);
  }

  /** 统一展示失败输入，草稿保持原值且字段重新显示已保存内容。 */
  fail(error) {
    this.host.setNotice(error instanceof Error ? error.message : String(error), 'error', true);
    this.render(this.host.draft || this.snapshot, { readOnly: this.readOnly });
  }

  /** 通过宿主替换副本，让教程、镜头、解锁依赖一起进入同一差异与保存事务。 */
  commit(plan, message, preserveFields = false) {
    if (!this.host.canEdit() || this.readOnly) return;

    const draft = clone(this.host.draft || this.snapshot);

    draft.plan = plan;
    this.snapshot = draft;
    this.host.replaceDraft(draft, message, preserveFields);
  }

  /** 修改前先隔离方案，表单回调抛错时不留下半次变更。 */
  mutate(change, message, preserveFields = false) {
    if (!this.editable()) return;

    const plan = clone(this.snapshot.plan);

    change(plan);
    this.commit(plan, message, preserveFields);
  }

  /** 生成只由模块内部委派处理的按钮，并保留键盘焦点语义。 */
  button(text, action, options = {}) {
    const button = element(this.document, 'button', options.className || '', text);

    button.type = 'button';
    button.dataset.progAction = action;
    button.disabled = Boolean(options.disabled);

    for (const [key, value] of Object.entries(options)) {
      if (!['disabled', 'className'].includes(key)) button.dataset[key] = String(value);
    }

    return button;
  }

  /** 建立可读标签和标准输入，字段路径用 JSON 数组保留事件键原样。 */
  field(parent, title, keys, value, options = {}) {
    const label = element(this.document, 'label', 'progression-field');
    const caption = element(this.document, 'span', '', title);
    const input = element(this.document, options.choices ? 'select' : 'input');

    label.dataset.progLabel = JSON.stringify(keys);

    if (options.choices) {
      for (const [key, text] of Object.entries(options.choices)) {
        const option = element(this.document, 'option', '', text);

        option.value = key;
        input.append(option);
      }
    } else input.type = options.type || 'text';

    input.dataset.progField = JSON.stringify(keys);
    input.disabled = !this.editable();

    if (input.type === 'checkbox') input.checked = Boolean(value);
    else input.value = value ?? '';

    if (options.min !== undefined) {
      input.min = String(options.min);
      input.dataset.min = String(options.min);
    }

    if (input.type === 'number') input.step = 'any';

    if (options.integer) {
      input.step = '1';
      input.dataset.integer = 'true';
    }

    if (options.required) input.dataset.required = 'true';

    if (options.list) input.setAttribute('list', options.list);

    label.append(caption, input);
    parent.append(label);

    return input;
  }

  /** 渲染单个目标，可直接输入标识，也可使用场景目标提示列表。 */
  targetFields(parent, keys, target) {
    const group = element(this.document, 'div', 'progression-target');

    group.dataset.progTarget = JSON.stringify(keys);

    this.field(group, '目标类型', [...keys, 'kind'], target.kind, { choices: KINDS });

    this.field(group, '目标 ID', [...keys, 'id'], target.id, {
      required: true,
      list: 'progression-target-ids',
    });

    this.field(group, '允许已完成目标', [...keys, 'includeCompleted'], target.includeCompleted, {
      type: 'checkbox',
    });

    this.field(group, '交互锚点', [...keys, 'anchor'], target.anchor || '', {
      choices: { '': '默认位置', usePoint: '使用点', inputPoint: '投料点', outputPoint: '产出点' },
    });

    group.append(
      this.button(target.sourcePoint ? '移除原定位点' : '设置原定位点', 'toggle-point', {
        path: JSON.stringify(keys),
        disabled: !this.editable(),
      }),
    );

    if (target.sourcePoint) {
      for (const axis of ['x', 'y', 'z'])
        this.field(
          group,
          `原定位点 ${axis}`,
          [...keys, 'sourcePoint', axis],
          target.sourcePoint[axis],
          {
            type: 'number',
          },
        );
    }

    parent.append(group);
  }

  /** 展示镜头时序与目标列表，空镜头通过明确启用按钮创建而非隐式补齐。 */
  cueFields(parent, title, keys, cue, { timingOnly = false, allowDisable = true } = {}) {
    const group = element(this.document, 'section', 'progression-cue');
    const header = element(this.document, 'div', 'progression-row');

    header.append(element(this.document, 'strong', '', title));

    if (allowDisable)
      header.append(
        this.button(cue ? '禁用' : '启用', 'toggle-cue', {
          path: JSON.stringify(keys),
          timingOnly: String(timingOnly),
          disabled: !this.editable(),
        }),
      );

    group.append(header);

    if (!cue) {
      group.append(element(this.document, 'p', 'progression-muted', '不播放镜头'));
      parent.append(group);

      return;
    }

    const grid = element(this.document, 'div', 'progression-fields');

    for (const [key, label] of Object.entries(TIMINGS))
      this.field(grid, label, [...keys, key], cue[key], {
        type: 'number',
        min: key === 'delay' ? 0 : 0.001,
      });

    this.field(grid, '缓动', [...keys, 'ease'], cue.ease, {
      choices: { 'native-in': '原版进入', smooth: '平滑' },
    });

    group.append(grid);

    if (!timingOnly) {
      for (const [index, target] of (cue.targets || []).entries()) {
        const targetBox = element(this.document, 'div', 'progression-target-box');

        this.targetFields(targetBox, [...keys, 'targets', index], target);

        targetBox.append(
          this.button('移除目标', 'remove-target', {
            path: JSON.stringify(keys),
            index,
            disabled: !this.editable() || cue.targets.length <= 1,
          }),
        );

        group.append(targetBox);
      }

      group.append(
        this.button('增加镜头目标', 'add-target', {
          path: JSON.stringify(keys),
          disabled: !this.editable(),
        }),
      );
    }

    parent.append(group);
  }

  /** 每次渲染重新读取快照，切换原版与草稿后选择项会按稳定标识恢复。 */
  render(snapshot, { readOnly = false } = {}) {
    this.snapshot = snapshot;
    this.readOnly = readOnly;

    if (!this.container) return;

    this.container.replaceChildren();
    const style = element(this.document, 'style');

    style.textContent = fs.readFileSync(path.join(__dirname, 'progression.css'), 'utf8');
    this.container.append(style);

    if (!snapshot) {
      this.container.append(element(this.document, 'p', '', '请先读取场景。'));

      return;
    }

    const plan = snapshot.plan || snapshot.metadata?.originalPlan;
    const wrapper = element(this.document, 'div', 'progression-editor');
    const toolbar = element(this.document, 'div', 'progression-toolbar');

    toolbar.append(
      element(this.document, 'strong', '', snapshot.plan ? '自定义编排' : '原版方案 · 只读'),
      this.button(snapshot.plan ? '重新复制原版' : '复制原版开始编辑', 'copy-original', {
        disabled: readOnly || !snapshot.metadata?.originalPlan,
      }),
      this.button('使用原版方案', 'restore-original', { disabled: readOnly || !snapshot.plan }),
    );

    wrapper.append(toolbar);

    wrapper.append(
      element(
        this.document,
        'p',
        'progression-muted',
        '教程顺序、完成条件和镜头入口分别编辑；原版无自动镜头的步骤不会自动补镜头。' +
          '这里的改动与解锁依赖一起应用、保存和新档试玩。',
      ),
    );

    if (!plan) {
      wrapper.append(element(this.document, 'p', '', '当前场景未提供教程镜头原版模板。'));
      this.container.append(wrapper);

      return;
    }

    const choices = targetCandidates(snapshot);
    const list = element(this.document, 'datalist');

    list.id = 'progression-target-ids';

    for (const target of choices) {
      const option = element(
        this.document,
        'option',
        '',
        `${KINDS[target.kind]} · ${target.label}`,
      );

      option.value = target.id;
      list.append(option);
    }

    wrapper.append(list);

    if (snapshot.plan) this.field(wrapper, '方案名称', ['name'], plan.name, { required: true });

    const tabs = element(this.document, 'nav', 'progression-tabs');

    for (const [key, label] of Object.entries({
      tasks: '教程流程',
      events: '建设 / 招聘镜头',
      special: '升级 / 特例',
    }))
      tabs.append(
        this.button(label, 'section', {
          section: key,
          className: this.section === key ? 'active' : '',
        }),
      );

    wrapper.append(tabs);
    const body = element(this.document, 'div', 'progression-body');

    if (this.section === 'tasks') this.renderTasks(body, plan);
    else if (this.section === 'events') this.renderEvents(body, plan);
    else this.renderSpecial(body, plan);

    wrapper.append(body);
    this.container.append(wrapper);
  }

  /** 教程节点以有向顺序链展示，按钮可替代拖拽完成精确重排。 */
  renderTasks(body, plan) {
    if (!plan.tasks.some(/** 保留仍然存在的教程选择。 */ (task) => task.id === this.selectedTask))
      this.selectedTask = plan.tasks[0]?.id || null;

    const list = element(this.document, 'section', 'progression-flow');
    const toolbar = element(this.document, 'div', 'progression-row');

    toolbar.append(
      element(this.document, 'h3', '', `教程顺序 · ${plan.tasks.length} 步`),
      this.button('新增步骤', 'add-task', { disabled: !this.editable() }),
    );

    list.append(toolbar);

    for (const [index, task] of plan.tasks.entries()) {
      const node = element(
        this.document,
        'article',
        `progression-task-node${task.id === this.selectedTask ? ' selected' : ''}`,
      );

      const select = this.button(`${index + 1}. ${task.label || task.name}`, 'select-task', {
        id: task.id,
        className: 'progression-node-select',
      });

      node.append(select);

      node.append(
        element(
          this.document,
          'span',
          'progression-muted',
          `${ACTIONS[task.action]} → ${task.target.id}`,
        ),
      );

      const controls = element(this.document, 'div', 'progression-row');

      controls.append(
        this.button('上移', 'move-task', {
          id: task.id,
          offset: -1,
          disabled: !this.editable() || index === 0,
        }),
        this.button('下移', 'move-task', {
          id: task.id,
          offset: 1,
          disabled: !this.editable() || index === plan.tasks.length - 1,
        }),
      );

      node.append(controls);
      list.append(node);

      if (index < plan.tasks.length - 1)
        list.append(element(this.document, 'div', 'progression-arrow', '↓ 下一步'));
    }

    body.append(list);

    const index = plan.tasks.findIndex(
      /** 教程详情始终按稳定标识定位。 */ (task) => task.id === this.selectedTask,
    );

    const details = element(this.document, 'section', 'progression-details');

    if (index >= 0) this.renderTaskDetails(details, plan.tasks[index], index);
    else details.append(element(this.document, 'p', '', '添加步骤以编排教程。'));

    body.append(details);
  }

  /** 完成条件与三种镜头入口独立配置，避免把手动任务聚焦误当自动展示。 */
  renderTaskDetails(parent, task, index) {
    const keys = ['tasks', index];
    const header = element(this.document, 'div', 'progression-row');

    header.append(
      element(this.document, 'h3', '', '教程步骤属性'),
      this.button('复制步骤', 'duplicate-task', { id: task.id, disabled: !this.editable() }),
      this.button('删除步骤', 'remove-task', { id: task.id, disabled: !this.editable() }),
    );

    parent.append(header);
    const fields = element(this.document, 'div', 'progression-fields');

    this.field(fields, '稳定步骤 ID', [...keys, 'id'], task.id, { required: true });
    this.field(fields, '名称', [...keys, 'name'], task.name, { required: true });
    this.field(fields, '任务文案（可留空）', [...keys, 'label'], task.label);
    this.field(fields, '完成动作', [...keys, 'action'], task.action, { choices: ACTIONS });

    this.field(fields, '激活等待（秒）', [...keys, 'activationDelay'], task.activationDelay, {
      type: 'number',
      min: 0,
    });

    parent.append(fields);
    this.targetFields(parent, [...keys, 'target'], task.target);

    if (['pickup', 'stock', 'input'].includes(task.action))
      this.field(parent, '商品 ID', [...keys, 'product'], task.product, { required: true });

    if (task.action === 'cash')
      this.field(parent, '现金门槛', [...keys, 'cashThreshold'], task.cashThreshold ?? 15, {
        type: 'number',
        min: 0,
      });

    if (task.action === 'capacity') {
      this.field(parent, '容量等级', [...keys, 'capacityLevel'], task.capacityLevel ?? 1, {
        type: 'number',
        min: 1,
        integer: true,
      });

      this.field(parent, '升级 ID（可留空）', [...keys, 'upgradeId'], task.upgradeId || '');
    }

    this.renderRelatedPad(parent, task.target);
    this.cueFields(parent, '激活后自动展示', [...keys, 'auto'], task.auto);
    this.cueFields(parent, '点击任务按钮时聚焦', [...keys, 'manual'], task.manual);
    const reminderHeader = element(this.document, 'div', 'progression-row');

    reminderHeader.append(
      element(this.document, 'strong', '', '超时提醒'),
      this.button(task.reminder ? '禁用' : '启用', 'toggle-reminder', {
        index,
        disabled: !this.editable(),
      }),
    );

    parent.append(reminderHeader);

    if (task.reminder) {
      this.field(parent, '超时等待（秒）', [...keys, 'reminder', 'after'], task.reminder.after, {
        type: 'number',
        min: 0,
      });

      this.cueFields(parent, '提醒镜头', [...keys, 'reminder', 'cue'], task.reminder.cue, {
        allowDisable: false,
      });
    } else parent.append(element(this.document, 'p', 'progression-muted', '本步骤无超时提醒。'));
  }

  /** 从设施或地贴目标反查建设节点，让教程编辑与解锁图之间可以直接跳转。 */
  renderRelatedPad(parent, target) {
    const pad = (this.snapshot.pads || []).find(
      /** 同时匹配直接地贴和由该地贴建设的设施。 */
      (candidate) =>
        (target.kind === 'pad' && candidate.key === target.id) ||
        (target.kind === 'facility' && candidate.stationIds?.includes(target.id)) ||
        (target.kind === 'worker' && candidate.key === `job:${target.id}`),
    );

    if (pad)
      parent.append(this.button(`查看解锁地贴：${pad.label}`, 'locate-pad', { key: pad.key }));
  }

  /** 每个建设和招聘事件都有独立节点，禁用镜头仍清楚展示事件到无镜头的关系。 */
  renderEvents(body, plan) {
    const keys = [
      ...new Set([
        ...(this.snapshot.pads || []).map(
          /** 地贴键已包含招聘命名空间，不与同名建设事件混用。 */ (pad) => pad.key,
        ),
        ...Object.keys(plan.cameraEvents || {}),
      ]),
    ];

    if (!keys.includes(this.selectedEvent)) this.selectedEvent = keys[0] || null;

    const list = element(this.document, 'section', 'progression-flow');

    list.append(element(this.document, 'h3', '', '事件 → 镜头目标'));

    for (const key of keys) {
      const pad = this.snapshot.pads.find(
        /** 展示作者地贴名称，未知历史键仍保留可见。 */ (item) => item.key === key,
      );

      const cue = plan.cameraEvents[key];

      const card = this.button(
        `${pad?.label || key} → ${
          cue
            ? cue.targets
                .map(/** 多目标按同一次镜头展示，不解释成多次顺序播放。 */ (target) => target.id)
                .join(' + ')
            : '不播放'
        }`,
        'select-event',
        { key, className: `progression-event${key === this.selectedEvent ? ' selected' : ''}` },
      );

      list.append(card);
    }

    body.append(list);
    const details = element(this.document, 'section', 'progression-details');

    if (this.selectedEvent) {
      details.append(element(this.document, 'h3', '', `事件：${this.selectedEvent}`));
      details.append(this.button('查看对应解锁地贴', 'locate-pad', { key: this.selectedEvent }));

      this.cueFields(
        details,
        '事件完成后的镜头',
        ['cameraEvents', this.selectedEvent],
        plan.cameraEvents[this.selectedEvent] || null,
      );
    }

    body.append(details);
  }

  /** 升级聚焦和原版首货架特例单列，避免被教程重排悄悄改变。 */
  renderSpecial(body, plan) {
    const details = element(this.document, 'section', 'progression-details progression-wide');

    details.append(element(this.document, 'h3', '', '升级与首货架特例'));

    details.append(
      element(
        this.document,
        'p',
        'progression-muted',
        '升级目标沿玩家、设施或员工本身；镜头期间继续锁定控制。',
      ),
    );

    this.cueFields(details, '升级聚焦', ['upgradeCue'], plan.upgradeCue, { timingOnly: true });
    const header = element(this.document, 'div', 'progression-row');

    header.append(
      element(this.document, 'strong', '', '首货架教程展示特例'),
      this.button(plan.firstShelf ? '禁用特例' : '启用特例', 'toggle-first-shelf', {
        disabled: !this.editable(),
      }),
    );

    details.append(header);

    if (plan.firstShelf) {
      this.field(details, '触发建设事件', ['firstShelf', 'eventKey'], plan.firstShelf.eventKey, {
        required: true,
        list: 'progression-target-ids',
      });

      this.field(details, '仅当前步骤 ID', ['firstShelf', 'taskId'], plan.firstShelf.taskId, {
        required: true,
      });

      this.field(
        details,
        '此地贴已完成时不播',
        ['firstShelf', 'unlessCompletedKey'],
        plan.firstShelf.unlessCompletedKey,
        { required: true, list: 'progression-target-ids' },
      );

      this.cueFields(details, '特例镜头', ['firstShelf', 'cue'], plan.firstShelf.cue, {
        allowDisable: false,
      });
    } else
      details.append(element(this.document, 'p', 'progression-muted', '该方案未启用首货架特例。'));

    body.append(details);
  }

  /** 处理模块内按钮；所有数据修改都必须有可编辑自定义方案。 */
  handleClick(target, event) {
    const button = target?.closest?.('[data-prog-action]');

    if (!button || !this.container?.contains(button) || button.disabled) return false;

    event?.stopPropagation();

    try {
      this.performAction(button);
    } catch (error) {
      this.fail(error);
    }

    return true;
  }

  /** 按钮分支分别维护教程、事件或镜头值，选中动作不会产生场景脏标记。 */
  performAction(button) {
    const { progAction: action, id, key } = button.dataset;

    if (action === 'section') {
      this.section = button.dataset.section;
      this.render(this.snapshot, { readOnly: this.readOnly });

      return;
    }

    if (action === 'select-task' || action === 'select-event') {
      if (action === 'select-task') this.selectedTask = id;
      else this.selectedEvent = key;

      this.render(this.snapshot, { readOnly: this.readOnly });

      return;
    }

    if (action === 'locate-pad') {
      this.host.showView?.('graph');
      this.host.select?.(key);

      return;
    }

    if (action === 'copy-original') {
      const original = this.snapshot.metadata?.originalPlan;

      if (!original) throw new Error('当前场景没有可复制的原版方案。');

      const next = clone(original);

      next.id = 'custom-classic';
      next.name = '自定义小店编排';
      this.commit(next, '原版教程与镜头已复制为独立草稿。');

      return;
    }

    if (action === 'restore-original') {
      this.commit(null, '已切回原版教程与镜头方案。');

      return;
    }

    if (!this.editable()) return;

    if (action === 'move-task') {
      this.commit(
        moveTask(this.snapshot.plan, id, Number(button.dataset.offset)),
        '教程顺序已调整。',
      );

      return;
    }

    this.mutate(
      /** 每次按钮只修改一个隔离副本，失败不改变宿主草稿。 */
      (plan) => {
        if (action === 'add-task' || action === 'duplicate-task') {
          const source = plan.tasks.find(
            /** 复制时按稳定标识查找源步骤。 */ (task) => task.id === id,
          );

          const task = source
            ? clone(source)
            : {
                id: '',
                name: '新增步骤',
                label: '新增教程',
                action: 'unlock',
                target: { kind: 'pad', id: this.snapshot.pads[0]?.key || 'tomato1' },
                activationDelay: 1,
                auto: null,
                manual: null,
                reminder: null,
              };

          task.id = uniqueTaskId(plan.tasks, source ? `${source.id}-copy` : 'task');
          plan.tasks.push(task);
          this.selectedTask = task.id;
        } else if (action === 'remove-task') {
          plan.tasks = plan.tasks.filter(
            /** 删除选中教程且保留其余稳定标识。 */ (task) => task.id !== id,
          );

          if (plan.firstShelf?.taskId === id) plan.firstShelf = null;
        } else if (action === 'toggle-cue') {
          const keys = JSON.parse(button.dataset.path);
          const cue = readPath(plan, keys);
          const value = cue ? null : defaultCue(this.selectedTarget(plan));

          if (value && button.dataset.timingOnly === 'true') delete value.targets;

          writePath(plan, keys, value);
        } else if (action === 'toggle-point') {
          const target = readPath(plan, JSON.parse(button.dataset.path));

          if (target.sourcePoint) delete target.sourcePoint;
          else target.sourcePoint = { x: 0, y: 0, z: 0 };
        } else if (action === 'add-target' || action === 'remove-target') {
          const cue = readPath(plan, JSON.parse(button.dataset.path));

          if (!cue) throw new Error('请先启用镜头。');

          if (action === 'add-target') cue.targets.push(clone(this.selectedTarget(plan)));
          else if (cue.targets.length > 1) cue.targets.splice(Number(button.dataset.index), 1);
        } else if (action === 'toggle-reminder') {
          const task = plan.tasks[Number(button.dataset.index)];

          task.reminder = task.reminder ? null : { after: 10, cue: defaultCue(task.target) };
        } else if (action === 'toggle-first-shelf') {
          plan.firstShelf = plan.firstShelf
            ? null
            : clone(
                this.snapshot.metadata.originalPlan.firstShelf || {
                  eventKey: this.snapshot.pads[0]?.key || 'tomatoShelf',
                  taskId: plan.tasks[0]?.id || '',
                  unlessCompletedKey: this.snapshot.pads[0]?.key || 'tomato1',
                  cue: defaultCue(),
                },
              );
        }
      },
      '教程或镜头配置已写入草稿。',
    );
  }

  /** 新镜头优先使用当前教程目标，事件页则使用事件地贴而不猜测下一项。 */
  selectedTarget(plan) {
    if (this.section === 'events') return { kind: 'pad', id: this.selectedEvent };

    const task = plan.tasks.find(/** 保持当前教程选择。 */ (item) => item.id === this.selectedTask);

    return task?.target || { kind: 'player', id: 'player' };
  }

  /** 保留表单 DOM 时同步流程节点文案与稳定键，避免改名后按钮仍指向旧步骤。 */
  refreshTaskNodes(previousId, nextId) {
    const pending = [this.container];

    while (pending.length) {
      const node = pending.pop();

      if (!node) continue;

      if (previousId && node.dataset?.id === previousId) node.dataset.id = nextId;

      if (node.dataset?.progAction === 'select-task') {
        const index = this.snapshot.plan.tasks.findIndex(
          /** 流程节点编号与文案始终使用当前方案数据。 */
          (task) => task.id === node.dataset.id,
        );

        if (index >= 0) {
          const task = this.snapshot.plan.tasks[index];

          node.textContent = `${index + 1}. ${task.label || task.name}`;
        }
      }

      pending.push(...(node.children || []));
    }
  }

  /** 改换目标后只移除旧定位点控件，保留输入节点和接下来要点击的页面按钮。 */
  refreshTargetFields(keys) {
    const encoded = JSON.stringify(keys);
    const pointPrefix = JSON.stringify([...keys, 'sourcePoint']).slice(0, -1);
    const anchorPath = JSON.stringify([...keys, 'anchor']);
    const pending = [this.container];

    while (pending.length) {
      const group = pending.pop();

      if (!group) continue;

      if (group.dataset?.progTarget !== encoded) {
        pending.push(...(group.children || []));

        continue;
      }

      for (const child of [...group.children]) {
        if (child.dataset?.progLabel?.startsWith(`${pointPrefix},`)) {
          group.removeChild(child);

          continue;
        }

        if (child.dataset?.progAction === 'toggle-point') child.textContent = '设置原定位点';

        for (const input of child.children || []) {
          if (input.dataset?.progField === anchorPath)
            input.value = readPath(this.snapshot.plan, [...keys, 'anchor']) || '';
        }
      }
    }
  }

  /** 校验数值、稳定标识和非空文本后才替换字段，坏输入给出明确反馈。 */
  handleChange(input) {
    if (!input?.dataset?.progField || !this.container?.contains(input)) return false;

    try {
      if (!this.editable()) return true;

      const keys = JSON.parse(input.dataset.progField);
      let value = input.type === 'checkbox' ? input.checked : input.value.trim();
      const previous = readPath(this.snapshot.plan, keys);

      if (
        input.type !== 'number' &&
        (previous === value ||
          (previous === undefined &&
            (value === '' || (input.type === 'checkbox' && value === false))))
      )
        return true;

      if (input.type === 'number') {
        if (!value) throw new Error('数值不能为空，请填写有效数字。');

        value = Number(value);

        if (!Number.isFinite(value)) throw new Error('请输入有限数字。');

        if (input.dataset.min !== undefined && value < Number(input.dataset.min))
          throw new Error(`请输入不小于 ${input.dataset.min} 的有限数字。`);

        if (input.dataset.integer && !Number.isInteger(value))
          throw new Error('此字段必须为整数。');
      } else if (input.dataset.required && !value) throw new Error('此字段不能为空。');

      if (previous === value || (value === '' && previous === undefined)) return true;

      const parentKeys = keys.slice(0, -1);
      const parentValue = readPath(this.snapshot.plan, parentKeys);

      const changesTarget =
        ['kind', 'id'].includes(keys.at(-1)) &&
        typeof parentValue?.kind === 'string' &&
        Object.hasOwn(KINDS, parentValue.kind) &&
        typeof parentValue.id === 'string';

      this.mutate(
        /** 稳定标识重命名同步特例引用，防止留下指向旧步骤的条件。 */
        (plan) => {
          if (keys[0] === 'tasks' && keys[2] === 'id') {
            if (
              plan.tasks.some(
                /** 除当前教程外不允许重复稳定标识。 */
                (task, index) => index !== keys[1] && task.id === value,
              )
            )
              throw new Error('步骤 ID 已存在，请使用不同的稳定标识。');

            const previous = plan.tasks[keys[1]].id;

            if (plan.firstShelf?.taskId === previous) plan.firstShelf.taskId = value;

            this.selectedTask = value;
          }

          if (value === '' && ['anchor', 'upgradeId'].includes(keys.at(-1))) {
            const parent = readPath(plan, keys.slice(0, -1));

            delete parent[keys.at(-1)];
          } else writePath(plan, keys, value);

          if (changesTarget) {
            const target = readPath(plan, parentKeys);

            delete target.sourcePoint;

            if (keys.at(-1) === 'kind') delete target.anchor;
          }

          if (keys[0] === 'tasks' && keys[2] === 'action') {
            const task = plan.tasks[keys[1]];

            if (['pickup', 'stock', 'input'].includes(value) && !task.product)
              task.product = 'tomato';

            if (value === 'cash' && task.cashThreshold === undefined) task.cashThreshold = 15;

            if (value === 'capacity' && task.capacityLevel === undefined) task.capacityLevel = 1;
          }
        },
        '教程或镜头属性已更新。',
        true,
      );

      if (keys[0] === 'tasks') this.refreshTaskNodes(keys[2] === 'id' ? previous : null, value);

      if (changesTarget) this.refreshTargetFields(parentKeys);

      if (input.tagName.toLowerCase() === 'select')
        this.render(this.snapshot, { readOnly: this.readOnly });
    } catch (error) {
      this.fail(error);
    }

    return true;
  }

  /** 输入事件暂不提交，保留作者连续输入时的焦点与光标位置。 */
  handleInput(input) {
    return Boolean(input?.dataset?.progField && this.container?.contains(input));
  }
}

module.exports = { ProgressionPanel, defaultCue, moveTask, uniqueTaskId, targetCandidates };
