'use strict';

const model = require('../model.cjs');
const diagram = require('../diagram.cjs');
const { GraphInteraction } = require('./graph-interaction.cjs');
const { ProgressionPanel } = require('./progression.cjs');
const SVG_NS = 'http://www.w3.org/2000/svg';
const NODE_WIDTH = 204;
const NODE_HEIGHT = 104;
const MESSAGE_CHANNEL = 'minimart-unlock-editor';
const READ_GRAPH_TIMEOUT_MS = 10000;

const FIELD_NAMES = {
  label: '显示名称',
  cost: '价格',
  all: '全部前置',
  any: '任一前置',
  plan: '教程与镜头方案',
  layout: '图形位置',
};

/** 创建使用纯文本的元素，避免场景名称或作者输入进入 HTML 解析。 */
function element(document, tag, className, text) {
  const node = document.createElement(tag);

  if (className) node.className = className;

  if (text !== undefined) node.textContent = String(text);

  return node;
}

/** 为生成的按钮绑定声明式操作，事件统一交给面板根节点处理。 */
function actionButton(document, text, action, properties = {}) {
  const button = element(document, 'button', properties.className || '', text);

  button.type = 'button';
  button.dataset.action = action;

  for (const [key, value] of Object.entries(properties)) {
    if (key === 'className') continue;

    if (key === 'disabled') button.disabled = Boolean(value);
    else if (key === 'title') button.title = value;
    else button.dataset[key] = value;
  }

  return button;
}

/** 把模型校验异常统一转换为可展示文本，保留主进程的恢复建议。 */
function errorText(error) {
  return error instanceof Error ? error.message : String(error);
}

/** 管理当前场景快照、局部草稿和结构推演；所有实际写入均通过受限主进程接口。 */
class UnlockEditorPanel {
  /** 将面板根节点与 Editor 消息接口绑定，不在构造阶段修改场景。 */
  constructor(root, editor) {
    this.root = root;
    this.document = root.ownerDocument;
    this.editor = editor;
    this.base = null;
    this.draft = null;
    this.selectedKey = null;
    this.busy = false;
    this.mode = 'edit';
    this.view = 'graph';
    this.reviewTab = 'changes';
    this.zoom = 0.8;
    this.completed = [];
    this.query = '';
    this.filter = 'all';
    this.dragKey = null;
    this.disposed = false;
    this.listeners = [];
    this.layout = { nodes: [], width: 500, height: 300 };
    this.graph = new GraphInteraction(this);
    this.progression = new ProgressionPanel(this);
    this.progression.mount(this.find('#progression-panel'));
    this.bindEvents();
    this.render();
  }

  /** 只在本面板根节点内查询元素，适配 Creator 面板的 Shadow DOM。 */
  find(selector) {
    return this.root.querySelector(selector);
  }

  /** 记录注册的监听器，以便面板关闭后完全释放对 DOM 与草稿的引用。 */
  listen(target, type, handler, options) {
    target.addEventListener(type, handler, options);
    this.listeners.push({ target, type, handler, options });
  }

  /** 使用事件委托处理动态属性、前置列表和排序项，避免反复渲染时重复注册事件。 */
  bindEvents() {
    this.listen(
      this.root,
      'click',
      /** 按钮操作捕获异常后保留草稿，并给出面板内反馈。 */
      (event) => {
        if (event.target.closest('[data-role="progression"]')) return;

        const target = event.target.closest('[data-action]');

        if (!target || !this.root.contains(target) || target.disabled) return;

        if (this.graph.consumeClick(event, target)) return;

        this.handleAction(target).catch(
          /** 异步消息失败不清除用户尚未应用的编辑。 */
          (error) => this.setNotice(errorText(error), 'error', true),
        );
      },
    );

    this.listen(
      this.root,
      'change',
      /** 文本与费用在失焦或确认时提交到草稿，不在输入每个字符时打断编辑。 */
      (event) => {
        if (!event.target.closest('[data-role="progression"]')) this.handleChange(event.target);
      },
    );

    this.listen(
      this.find('#pad-search'),
      'input',
      /** 搜索仅改变列表过滤和图中强调，不修改解锁数据。 */
      (event) => {
        this.query = event.target.value.trim().toLowerCase();
        this.renderList();
        this.renderGraph();
      },
    );

    this.listen(
      this.root,
      'dragstart',
      /** 仅串行排序条目可拖拽，关系图卡片本身不承担排序语义。 */
      (event) => {
        const row = event.target.closest('[data-chain-key]');

        if (!row || !this.canEdit()) return;

        this.dragKey = row.dataset.chainKey;
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', this.dragKey);
      },
    );

    this.listen(
      this.root,
      'dragover',
      /** 只接受当前面板发起的串行拖排，拒绝外部文本或节点拖入。 */
      (event) => {
        const row = event.target.closest('[data-chain-key]');

        if (!row || !this.dragKey || !this.canEdit()) return;

        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        row.classList.add('drag-over');
      },
    );

    this.listen(
      this.root,
      'dragleave',
      /** 指针离开当前条目时清理插入位置提示，不改变顺序。 */
      (event) => event.target.closest('[data-chain-key]')?.classList.remove('drag-over'),
    );

    this.listen(
      this.root,
      'drop',
      /** 释放时通过真实前置重接算法移动条目，不交换名称、价格或设施内容。 */
      (event) => {
        const row = event.target.closest('[data-chain-key]');

        if (!row || !this.dragKey || !this.canEdit()) return;

        event.preventDefault();
        const source = this.dragKey;

        this.dragKey = null;

        try {
          this.moveInChain(source, row.dataset.chainKey);
        } catch (error) {
          this.setNotice(errorText(error), 'error', true);
        }
      },
    );

    this.listen(
      this.root,
      'dragend',
      /** 取消拖拽时移除全部临时样式，保持草稿不变。 */
      () => {
        this.dragKey = null;

        for (const row of this.root.querySelectorAll('.drag-over'))
          row.classList.remove('drag-over');
      },
    );
  }

  /** 已登记关卡按同一场景白名单编辑，推演与忙碌状态不开放写入。 */
  canEdit() {
    return Boolean(
      this.draft?.editable &&
      model.supportsEditing(this.draft) &&
      !this.busy &&
      this.mode === 'edit',
    );
  }

  /** 返回模型级差异，任何越界字段变化仍由主进程再次检查。 */
  changes() {
    return this.base && this.draft ? model.diffDraft(this.base, this.draft) : [];
  }

  /** 安全地收集检查结果；输入失效时仍保留面板编辑与重新读取入口。 */
  checks() {
    if (!this.draft) return { errors: [], warnings: [] };

    try {
      return model.validateGraph(this.draft);
    } catch (error) {
      return { errors: [{ message: errorText(error) }], warnings: [] };
    }
  }

  /** 显示完整反馈并可在失败时将键盘焦点移至可阅读的错误摘要。 */
  setNotice(message, kind = '', focus = false) {
    if (this.disposed) return;

    const notice = this.find('#notice');

    notice.textContent = message;
    notice.className = `notice ${kind}`;

    if (focus) notice.focus();
  }

  /** 对主进程消息统一管理忙碌状态，防止并发应用或关闭后继续操作 DOM。 */
  async request(message, payload, pendingText) {
    if (this.busy) throw new Error('当前操作尚未完成，请稍候。');

    this.busy = true;
    this.setNotice(pendingText);
    this.renderControls();
    this.renderInspector();
    let readTimer;

    try {
      const operation =
        payload === undefined
          ? this.editor.Message.request(MESSAGE_CHANNEL, message)
          : this.editor.Message.request(MESSAGE_CHANNEL, message, payload);

      if (message !== 'read-graph') return await operation;

      return await Promise.race([
        operation,
        new Promise(
          /** 只读请求可释放等待；超时不取消或重发任何场景写入事务。 */
          (_, reject) => {
            readTimer = setTimeout(
              /** 扩展停用或场景未就绪时恢复手动读取入口，保留原有草稿。 */
              () =>
                reject(
                  new Error(
                    '读取场景超过 10 秒，已停止等待。请确认解锁编排扩展已启用、脚本编译完成，再点击“读取当前场景”。现有草稿已保留。',
                  ),
                ),
              READ_GRAPH_TIMEOUT_MS,
            );
          },
        ),
      ]);
    } catch (error) {
      if (message === 'read-graph') this.setNotice(errorText(error), 'error', true);

      throw error;
    } finally {
      clearTimeout(readTimer);
      this.busy = false;

      if (!this.disposed) {
        this.renderControls();
        this.renderInspector();
      }
    }
  }

  /** 替换已确认应用的快照，同时重置结构推演，防止沿用上一份依赖的完成状态。 */
  acceptSnapshot(snapshot) {
    if (this.disposed) return;

    this.base = model.cloneSnapshot(snapshot);
    this.draft = model.cloneSnapshot(snapshot);
    this.completed = [...(snapshot.initialUnlockedStages || [])];
    this.graph.selectedEdge = null;
    this.graph.connectionSource = null;

    if (!snapshot.pads.some(/** 保留仍存在的选中地贴。 */ (pad) => pad.key === this.selectedKey))
      this.selectedKey = snapshot.pads[0]?.key || null;

    this.render();
  }

  /** 使用原生对话框保留返回路径；确认只作用于当前明确展示的批量操作。 */
  async confirm(title, description) {
    const dialog = this.find('#confirm-dialog');

    this.find('#confirm-title').textContent = title;
    this.find('#confirm-description').textContent = description;
    dialog.returnValue = 'cancel';

    return new Promise(
      /** 等待用户选择后移除一次性监听，避免后续对话框重复响应。 */
      (resolve) => {
        dialog.addEventListener(
          'close',
          /** 仅继续按钮视为确认，Escape 和返回按钮都保留当前草稿。 */
          () => resolve(dialog.returnValue === 'confirm'),
          { once: true },
        );

        dialog.showModal();
      },
    );
  }

  /** 读取当前内存场景并聚焦起点；已有草稿时先确认替换，避免初次打开空白区域。 */
  async load() {
    if (
      this.changes().length &&
      !(await this.confirm(
        '重新读取当前场景？',
        '此面板尚未应用的草稿将被替换，场景中的改动会保留。',
      ))
    )
      return;

    const snapshot = await this.request('read-graph', undefined, '正在读取 Creator 当前场景…');

    this.acceptSnapshot(snapshot);

    if (this.view === 'graph') this.focusSelected();

    this.setNotice(
      snapshot.editable
        ? '已读取场景。编辑先进入草稿，应用后才改变场景；切换场景或在 Inspector 修改后请重新读取。'
        : '当前场景仅供查看与推演；已开放普通小店、文兄关与一权关的地贴编排。',
      snapshot.editable ? 'success' : '',
    );
  }

  /** 明确展示影响后应用草稿，保存与试玩仍是独立的后续操作。 */
  async apply() {
    if (!this.canEdit() || !this.changes().length) return;

    const check = this.checks();

    if (check.errors.length) {
      this.reviewTab = 'checks';
      this.renderReview();
      this.setNotice('配置检查未通过，请先修复下方错误，再应用草稿。', 'error', true);

      return;
    }

    const impacts = model.analyzeImpacts(this.base, this.draft);
    const text = `将应用 ${this.changes().length} 项字段改动，可在 Creator 中一次撤销。`;
    const note = impacts.length ? `另有 ${impacts.length} 项教程、镜头或经营关联需要复核。` : '';

    if (!(await this.confirm('应用解锁编排草稿？', text + note + '本操作尚不保存场景文件。')))
      return;

    const snapshot = await this.request(
      'apply-draft',
      { base: this.base, draft: this.draft },
      '正在检查场景是否变化，并应用整批草稿…',
    );

    this.acceptSnapshot(snapshot);

    this.setNotice(
      '草稿已应用到场景，可在 Creator 中一次撤销。需要持久保存时点击“保存场景”。',
      'success',
    );
  }

  /** 保存前由主进程再验证快照，避免保存面板之外的新改动而未明确提示。 */
  async save() {
    if (!this.base || this.changes().length) return;

    const snapshot = await this.request('save-scene', { base: this.base }, '正在保存当前场景…');

    this.acceptSnapshot(snapshot);
    this.setNotice('场景已由 Creator 保存。', 'success');
  }

  /** 试玩显式保存已应用状态，并由运行时使用每次独立的新档。 */
  async preview() {
    if (!this.base || this.changes().length) return;

    const result = await this.request(
      'preview-plan',
      { base: this.base },
      '正在保存场景，并创建独立的新档试玩入口…',
    );

    this.setNotice(
      `已打开独立试玩，方案 ${result.planId}。本次试玩进度不会写入正式存档。`,
      'success',
    );
  }

  /** 只放弃面板草稿，不执行场景撤销或覆盖 Inspector 的独立修改。 */
  async discard() {
    if (!this.base || !this.changes().length) return;

    if (
      !(await this.confirm(
        '放弃尚未应用的草稿？',
        '返回读取或上次应用后的状态，不改动当前 Creator 场景。',
      ))
    )
      return;

    this.draft = model.cloneSnapshot(this.base);
    this.completed = [...(this.base.initialUnlockedStages || [])];
    this.render();
    this.setNotice('已放弃面板草稿，场景保持当前状态。');
  }

  /** 恢复原版前置和教程镜头并清理图位置，费用、名称与世界设施身份保持不变。 */
  restoreOriginal() {
    if (!this.canEdit()) return;

    const originals = new Map(
      (this.draft.metadata?.originalPads || []).map(
        /** 以稳定 key 匹配原版建设与招聘关系，不依赖层级数组顺序。 */
        (pad) => [pad.key, pad],
      ),
    );

    const draft = model.cloneSnapshot(this.draft);
    let matched = 0;

    for (const pad of draft.pads) {
      const original = originals.get(pad.key);

      if (!original || pad.kind === 'task') continue;

      pad.all = [...original.all];
      pad.any = [...original.any];
      matched += 1;
    }

    if (!matched) {
      this.setNotice('当前场景没有匹配的原版前置模板，请先读取小店场景。', 'error');

      return;
    }

    draft.plan = null;
    draft.layout = { positions: {} };

    this.replaceDraft(
      draft,
      `已恢复 ${matched} 个地贴的原版前置与教程镜头，清理图位置；名称和价格保留。`,
    );
  }

  /** 教程与镜头复用同一草稿和应用入口，切页不自动保存或丢弃改动。 */
  showView(view) {
    this.view = view === 'progression' ? 'progression' : 'graph';

    if (this.view === 'progression') this.mode = 'edit';

    this.render();

    if (this.view === 'graph') this.focusSelected();
  }

  /** 切换编排与推演视图，完成状态只保存在本面板，不支付金币或触发真实镜头。 */
  setMode(mode) {
    this.mode = mode;
    this.render();

    this.setNotice(
      mode === 'simulate'
        ? '结构推演：点击“可模拟完成”的地贴查看后续出现项；不模拟资金、生产、动画或教程时序。'
        : '编排模式：前置连线控制出现条件；串行重排会重接实际依赖。',
    );
  }

  /** 按声明式操作分发工具栏、关系图、属性和排序动作。 */
  async handleAction(target) {
    const action = target.dataset.action;

    if (this.graph.handleAction(target)) return;

    if (action === 'show-view') return this.showView(target.dataset.view);

    if (action === 'load') return this.load();

    if (action === 'apply') return this.apply();

    if (action === 'save') return this.save();

    if (action === 'preview') return this.preview();

    if (action === 'discard') return this.discard();

    if (action === 'original') return this.restoreOriginal();

    if (action === 'edit-mode') return this.setMode('edit');

    if (action === 'simulate-mode') return this.setMode('simulate');

    if (action === 'zoom-out') return this.setZoom(this.zoom - 0.15);

    if (action === 'zoom-in') return this.setZoom(this.zoom + 0.15);

    if (action === 'fit') return this.fitGraph();

    if (action === 'focus') return this.focusSelected();

    if (action === 'select-pad') return this.select(target.dataset.key);

    if (action === 'graph-pad') {
      if (this.mode === 'simulate') this.completePad(target.dataset.key);
      else this.select(target.dataset.key);

      return;
    }

    if (action === 'locate') {
      await this.request(
        'locate-pad',
        { base: this.base, key: this.selectedKey },
        '正在定位场景地贴…',
      );

      this.setNotice('已在 Creator 层级与视口中定位选中地贴。');

      return;
    }

    if (action === 'review-tab') {
      this.reviewTab = target.dataset.tab;
      this.renderReview();

      return;
    }

    if (action === 'reset-simulation') {
      this.completed = [...(this.draft?.initialUnlockedStages || [])];
      this.render();
      this.setNotice('结构推演已重置到开局状态。');

      return;
    }

    if (action === 'add-dependency') return this.addDependency(target.dataset.field);

    if (action === 'remove-dependency')
      return this.removeDependency(target.dataset.field, target.dataset.key);

    if (action === 'chain-up' || action === 'chain-down')
      return this.shiftChain(target.dataset.key, action === 'chain-up' ? -1 : 1);
  }

  /** 输入确认后校验费用与名称，非法输入保留原草稿值并提示恢复路径。 */
  handleChange(target) {
    if (target.id === 'pad-filter') {
      this.filter = target.value;
      this.renderList();
      this.renderGraph();

      return;
    }

    const field = target.dataset.field;

    if (!['cost', 'label'].includes(field) || !this.canEdit()) return;

    let value = target.value;

    if (field === 'cost') {
      value = Number(value);

      if (!Number.isFinite(value) || value < 0 || target.value.trim() === '') {
        this.setNotice('价格必须是非负有限数字。请重新输入有效价格。', 'error');
        this.renderInspector();

        return;
      }
    } else {
      value = value.trim();

      if (!value) {
        this.setNotice('显示名称不能为空；地贴 ID 始终保持不变。', 'error');
        this.renderInspector();

        return;
      }
    }

    const draft = model.cloneSnapshot(this.draft);

    const pad = draft.pads.find(
      /** 只修改当前选中项的可编辑字段。 */ (item) => item.key === this.selectedKey,
    );

    if (!pad || pad.kind === 'task') return;

    pad[field] = value;
    this.replaceDraft(draft, `${FIELD_NAMES[field]}已写入草稿。`, true);
  }

  /** 替换局部草稿；标量输入保留当前控件焦点，避免失焦重绘吞掉紧接着的按钮点击。 */
  replaceDraft(draft, message, preserveInspector = false) {
    this.draft = draft;
    this.completed = [...(draft.initialUnlockedStages || [])];

    if (preserveInspector) {
      this.renderControls();
      this.renderList();
      this.renderGraph();
      this.renderReview();
      const title = this.find('#inspector h2');

      const pad = draft.pads.find(
        /** 名称改变后同步属性标题，其余控件保留当前输入与原生焦点。 */ (item) =>
          item.key === this.selectedKey,
      );

      if (title && pad) title.textContent = pad.label;
    } else this.render();

    this.setNotice(message + ' 请检查下方改动，再应用到场景。');
  }

  /** 选择地贴后同时更新列表、图和属性，不改变解锁状态。 */
  select(key) {
    this.selectedKey = key;
    this.graph.selectedEdge = null;
    this.graph.connectionSource = null;
    this.renderControls();
    this.renderList();
    this.renderGraph();
    this.renderInspector();
    this.focusSelected();
  }

  /** 根据完整 key 解析显示名称，同名建造与招聘始终保留类型前缀。 */
  labelFor(key) {
    const pad = this.draft?.pads.find(
      /** 使用统一 key 区分同名设施和岗位。 */ (item) => item.key === key,
    );

    return pad
      ? `${pad.label}（${pad.kind === 'task' ? '提交任务' : pad.kind === 'hire' ? '招聘' : '建造'}）`
      : key;
  }

  /** 决定列表过滤及图中强调，搜索不会裁掉依赖边或改变图结构。 */
  matches(pad) {
    return (
      (this.filter === 'all' || pad.kind === this.filter) &&
      (!this.query || `${pad.label} ${pad.key}`.toLowerCase().includes(this.query))
    );
  }

  /** 添加明确选定的前置条件，不把全部关系与任一关系相互折叠。 */
  addDependency(field) {
    if (!this.canEdit()) return;

    const selected = this.find(`#add-${field}`)?.value;

    if (!selected) return;

    const draft = model.cloneSnapshot(this.draft);

    const pad = draft.pads.find(
      /** 找到当前修改前置条件的地贴。 */ (item) => item.key === this.selectedKey,
    );

    if (!pad || pad.kind === 'task' || pad[field].includes(selected)) return;

    pad[field].push(selected);
    this.replaceDraft(draft, `已添加${FIELD_NAMES[field]}。`);
  }

  /** 删除单条前置边，保留其他关系及该地贴的全部业务内容。 */
  removeDependency(field, key) {
    if (!this.canEdit()) return;

    const draft = model.cloneSnapshot(this.draft);

    const pad = draft.pads.find(
      /** 仅删除选中地贴上的指定条件。 */ (item) => item.key === this.selectedKey,
    );

    if (!pad || pad.kind === 'task' || !['all', 'any'].includes(field)) return;

    pad[field] = pad[field].filter(/** 保留同组其他前置。 */ (item) => item !== key);
    this.replaceDraft(draft, `已移除一条${FIELD_NAMES[field]}。`);
  }

  /** 通过按钮移动串行条目，与拖拽使用同一依赖重接算法。 */
  shiftChain(key, direction) {
    if (!this.canEdit()) return;

    const keys = model.serialChain(this.draft, this.selectedKey);
    const index = keys.indexOf(key);
    const target = index + direction;

    if (index < 0 || target < 0 || target >= keys.length) return;

    const reordered = [...keys];

    [reordered[index], reordered[target]] = [reordered[target], reordered[index]];

    this.replaceDraft(
      model.reorderChain(this.draft, keys, reordered),
      '串行顺序已调整，前置关系已重接。',
    );
  }

  /** 把拖起的条目放到目标条目前，真实重接入口、段内关系和出口。 */
  moveInChain(source, target) {
    if (!this.canEdit() || source === target) return;

    const keys = model.serialChain(this.draft, this.selectedKey);

    if (!keys.includes(source) || !keys.includes(target)) return;

    const reordered = keys.filter(/** 先移出源条目，再插入目标位置。 */ (key) => key !== source);

    reordered.splice(reordered.indexOf(target), 0, source);

    this.replaceDraft(
      model.reorderChain(this.draft, keys, reordered),
      '串行拖排已写入草稿，前置关系已重接。',
    );
  }

  /** 模拟完成必须满足真实结构条件；完成记录从不进入运行时存档。 */
  completePad(key) {
    if (!this.draft || this.busy) return;

    this.selectedKey = key;
    const states = model.evaluatePads(this.draft, this.completed);

    const pad = states.find(
      /** 查询当前推演状态，不能跳过前置直接完成。 */ (item) => item.key === key,
    );

    if (!pad || pad.complete || !pad.available) {
      this.render();
      this.setNotice('该地贴尚不可模拟完成：请先完成前置；区域门槛也会限制付款。');

      return;
    }

    const visibleBefore = new Set(
      states
        .filter(/** 记录本步之前已出现的地贴。 */ (item) => item.visible)
        .map(/** 使用稳定 key 比较新出现项。 */ (item) => item.key),
    );

    this.completed = [...new Set([...this.completed, key])];

    const appeared = model
      .evaluatePads(this.draft, this.completed)
      .filter(
        /** 只播报本步刚出现的地贴，不把已完成目标重复计入。 */ (item) =>
          item.visible && !visibleBefore.has(item.key),
      );

    this.render();
    const names = appeared.map(/** 显示本步新显露目标的名称。 */ (item) => item.label).join('、');

    this.setNotice(
      `已模拟完成 ${pad.label}。${names ? `新出现：${names}。` : '本步没有新出现的地贴。'}`,
    );
  }

  /** 调整图形缩放时保留当前可视中心，不改变卡片顺序或依赖。 */
  setZoom(value) {
    const viewport = this.find('#graph-viewport');
    const old = this.zoom;
    const centerX = (viewport.scrollLeft + viewport.clientWidth / 2) / old;
    const centerY = (viewport.scrollTop + viewport.clientHeight / 2) / old;

    this.zoom = Math.max(0.04, Math.min(1.6, value));
    this.updateGraphScale();
    viewport.scrollLeft = centerX * this.zoom - viewport.clientWidth / 2;
    viewport.scrollTop = centerY * this.zoom - viewport.clientHeight / 2;
  }

  /** 总览允许长链缩到概览比例，最小窗口也能看全流程，再定位选中查看细节。 */
  fitGraph() {
    const viewport = this.find('#graph-viewport');

    this.zoom = Math.min(
      1,
      Math.max(0.04, (viewport.clientWidth - 24) / this.layout.width),
      Math.max(0.04, (viewport.clientHeight - 24) / this.layout.height),
    );

    this.updateGraphScale();
    viewport.scrollLeft = 0;
    viewport.scrollTop = 0;
  }

  /** 将选中卡片置于可视中心，方便在长链和分支之间快速返回。 */
  focusSelected() {
    const position = this.layout.nodes.find(
      /** 只定位当前模型布局中的真实节点。 */ (item) => item.key === this.selectedKey,
    );

    if (!position) return;

    const viewport = this.find('#graph-viewport');

    viewport.scrollLeft = (position.x + NODE_WIDTH / 2) * this.zoom - viewport.clientWidth / 2;
    viewport.scrollTop = (position.y + NODE_HEIGHT / 2) * this.zoom - viewport.clientHeight / 2;
  }

  /** 同步缩放容器与实际可滚动尺寸，避免 CSS transform 造成画布末端不可达。 */
  updateGraphScale() {
    const canvas = this.find('#graph-canvas');
    const space = this.find('#graph-space');

    canvas.style.width = `${this.layout.width}px`;
    canvas.style.height = `${this.layout.height}px`;
    canvas.style.transform = `scale(${this.zoom})`;
    space.style.width = `${Math.ceil(this.layout.width * this.zoom)}px`;
    space.style.height = `${Math.ceil(this.layout.height * this.zoom)}px`;
    this.find('#zoom-label').textContent = `${Math.round(this.zoom * 100)}%`;
  }

  /** 重绘当前状态的各区域；过滤与选择可单独更新以避免打断输入。 */
  render() {
    if (this.disposed) return;

    this.renderControls();
    this.renderList();
    this.renderGraph();
    this.renderInspector();
    this.renderReview();
  }

  /** 清楚区分未读取、可编辑、只读与忙碌状态，并约束保存和试玩入口。 */
  renderControls() {
    const loaded = Boolean(this.draft);
    const dirty = loaded && this.changes().length > 0;

    const writable = Boolean(loaded && this.draft.editable && model.supportsEditing(this.draft));

    const checks = this.checks();

    this.find('#scene-label').textContent = loaded
      ? `${this.draft.scene.name} · ${this.draft.levelId} · ${this.draft.pads.length} 个地贴`
      : '读取当前场景中的地贴，调整出现条件并逐步推演。';

    this.find('#draft-state').textContent = this.busy
      ? '正在处理，请稍候…'
      : dirty
        ? `${this.changes().length} 项改动尚未应用`
        : loaded
          ? '与上次读取或应用的场景一致'
          : '草稿只在此面板中编辑';

    const badge = this.find('#mode-badge');

    badge.textContent = loaded ? (writable ? '本关可编辑' : '只读查看') : '尚未读取';
    badge.className = `badge ${loaded ? (writable ? 'editable' : 'readonly') : ''}`;
    this.find('#load-button').disabled = this.busy;
    this.find('#apply-button').disabled = !this.canEdit() || !dirty || checks.errors.length > 0;

    this.find('#save-button').disabled =
      !writable || this.busy || dirty || checks.errors.length > 0;

    this.find('#preview-button').disabled =
      !writable || this.busy || dirty || checks.errors.length > 0;

    this.find('#discard-button').disabled = this.busy || !dirty;

    const originalKeys = new Set(
      (this.draft?.metadata?.originalPads || []).map(
        /** 只在当前地贴集合确实有原版模板时开放恢复入口。 */ (pad) => pad.key,
      ),
    );

    this.find('#original-button').disabled =
      !this.canEdit() ||
      !this.draft.pads.some(
        /** 检查模板与当前地贴是否有匹配项。 */ (pad) => originalKeys.has(pad.key),
      );

    this.find('#edit-mode-button').disabled = this.busy || !loaded;
    this.find('#simulate-mode-button').disabled = this.busy || !loaded;
    this.find('#edit-mode-button').setAttribute('aria-pressed', String(this.mode === 'edit'));

    this.find('#simulate-mode-button').setAttribute(
      'aria-pressed',
      String(this.mode === 'simulate'),
    );

    this.find('#reset-simulation-button').hidden = this.mode !== 'simulate';
    this.find('#auto-layout-button').disabled = !this.canEdit();

    const edgeTarget = this.draft?.pads.find(
      /** 任务输入边只读，工具栏不能暗示可以断开这些条件。 */
      (pad) => pad.key === this.graph.selectedEdge?.to,
    );

    this.find('#disconnect-button').disabled =
      !this.canEdit() || !this.graph.selectedEdge || edgeTarget?.kind === 'task';

    this.find('#connection-kind').disabled = !this.canEdit();

    this.find('#connection-status').textContent = this.graph.connectionSource
      ? `待连接：${this.labelFor(this.graph.connectionSource)} → 点击目标输入端口`
      : this.graph.selectedEdge
        ? `${this.labelFor(this.graph.selectedEdge.from)} → ${this.labelFor(this.graph.selectedEdge.to)}`
        : '从输出端口拖到目标输入端口';

    this.find('#graph-view-tab').setAttribute('aria-selected', String(this.view === 'graph'));

    this.find('#progression-view-tab').setAttribute(
      'aria-selected',
      String(this.view === 'progression'),
    );

    this.find('#unlock-graph').hidden = this.view !== 'graph';
    this.find('#progression-panel').hidden = this.view !== 'progression';
    this.find('.workspace').classList.toggle('progression-active', this.view === 'progression');
  }

  /** 列表始终保留类型和 ID，避免同名建造地贴与招聘地贴混淆。 */
  renderList() {
    const list = this.find('#pad-list');

    list.replaceChildren();
    const pads = this.draft?.pads || [];
    const filtered = pads.filter(/** 搜索只影响列表显示。 */ (pad) => this.matches(pad));

    this.find('#pad-count').textContent = `${filtered.length}/${pads.length}`;

    for (const pad of filtered) {
      const button = actionButton(this.document, '', 'select-pad', {
        key: pad.key,
        className: `pad-list-item ${pad.key === this.selectedKey ? 'selected' : ''}`,
      });

      button.setAttribute('role', 'listitem');
      button.setAttribute('aria-pressed', String(pad.key === this.selectedKey));

      button.append(
        element(this.document, 'strong', '', pad.label),
        element(
          this.document,
          'small',
          '',
          `${pad.kind === 'task' ? '提交任务' : pad.kind === 'hire' ? '招聘' : '建造'} · ${pad.key}`,
        ),
      );

      list.append(button);
    }

    if (!filtered.length)
      list.append(element(this.document, 'p', 'inspector-help', '没有匹配的地贴。'));
  }

  /** 把真实解锁关系转为绘图库输入，世界 Transform 不进入可拖动图形位置。 */
  diagramInput() {
    const nodes = this.draft.pads.map(
      /** 统一节点尺寸，使正交布线可以计算实际卡片边界。 */ (pad) => ({
        key: pad.key,
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
      }),
    );

    const edges = [];

    for (const pad of this.draft.pads) {
      for (const kind of ['all', 'any']) {
        for (const from of pad[kind]) {
          edges.push({ id: JSON.stringify([from, pad.key, kind]), from, to: pad.key, kind });
        }
      }
    }

    return { nodes, edges };
  }

  /** 首次仅展示自动图；已有手动位置覆盖同一套布局，重新布线不改变它们。 */
  computeDiagram(automatic = false) {
    const input = this.diagramInput();
    const arranged = diagram.autoLayoutDiagram(input);
    const positions = this.draft.layout?.positions || {};

    if (automatic || !Object.keys(positions).length) return arranged;

    const nodes = arranged.nodes.map(
      /** 未拖动项沿用确定性自动位置，保存过的项保留精确图坐标。 */ (node) => ({
        ...node,
        ...(positions[node.key] || {}),
      }),
    );

    return diagram.routeDiagram({ nodes, edges: input.edges });
  }

  /** 渲染正交线路和卡片；坏配置仍以无顺序网格保留可操作入口。 */
  renderGraph() {
    const edges = this.find('#graph-edges');
    const nodes = this.find('#graph-nodes');

    edges.replaceChildren();
    nodes.replaceChildren();
    this.find('#graph-empty').hidden = Boolean(this.draft?.pads.length);

    if (!this.draft) return;

    let evaluated;
    let graphError = '';

    try {
      this.layout = this.computeDiagram();
      evaluated = model.evaluatePads(this.draft, this.completed);
    } catch (error) {
      graphError = errorText(error);

      this.layout = {
        nodes: this.draft.pads.map(
          /** 降级网格不暗示解锁顺序，只保留修复条件的卡片入口。 */
          (pad, index) => ({
            key: pad.key,
            x: 32 + (index % 3) * 280,
            y: 32 + Math.floor(index / 3) * 150,
            width: NODE_WIDTH,
            height: NODE_HEIGHT,
          }),
        ),
        edges: [],
        width: 900,
        height: Math.max(300, 64 + Math.ceil(this.draft.pads.length / 3) * 150),
        crossings: 0,
      };

      evaluated = this.draft.pads.map(
        /** 无法求值时不给任何卡片虚构可完成状态。 */
        (pad) => ({
          ...pad,
          complete: false,
          visible: false,
          available: false,
          lockedBySection: false,
        }),
      );
    }

    const positions = new Map(
      this.layout.nodes.map(/** 建立稳定地贴键到图位置的映射。 */ (node) => [node.key, node]),
    );

    const states = new Map(evaluated.map(/** 状态仅用于本面板展示。 */ (pad) => [pad.key, pad]));

    this.drawGraphEdges();

    for (const pad of this.draft.pads) {
      const position = positions.get(pad.key);

      if (position) nodes.append(this.graphCard(pad, position, states.get(pad.key)));
    }

    const completeCount = evaluated.filter(
      /** 包括原本开局已完成的节点。 */ (pad) => pad.complete,
    ).length;

    const unrouted = this.layout.edges.filter(
      /** 重叠布局可能没有可用通道。 */ (edge) => !edge.path,
    ).length;

    this.find('#crossing-count').textContent =
      `交叉 ${this.layout.crossings}${unrouted ? ` · ${unrouted} 条需移动节点后重排` : ''}`;

    this.find('#simulation-summary').textContent =
      this.mode === 'simulate'
        ? `已完成 ${completeCount}/${this.draft.pads.length} · 点击可用卡片继续`
        : '拖节点只改图位置；连线控制出现条件';

    this.find('#graph-footnote').textContent = graphError
      ? `图形已降级为无顺序网格：${graphError}。请查看配置检查。`
      : this.mode === 'simulate'
        ? '仅模拟条件，不模拟资金、生产或镜头；滚轮缩放、中键拖动画布，不改游戏进度。'
        : '滚轮缩放；按住中键拖动画布。左键拖节点存图位置，端口间连依赖；点线后按 Delete 断开。';

    this.updateGraphScale();
  }

  /** SVG 透明宽命中线便于选择，显示线与命中线复用同一条真实路由。 */
  drawGraphEdges() {
    const svg = this.find('#graph-edges');

    svg.setAttribute('width', this.layout.width);
    svg.setAttribute('height', this.layout.height);
    const definitions = this.document.createElementNS(SVG_NS, 'defs');
    const marker = this.document.createElementNS(SVG_NS, 'marker');

    marker.setAttribute('id', 'unlock-arrow');
    marker.setAttribute('viewBox', '0 0 10 10');
    marker.setAttribute('refX', '9');
    marker.setAttribute('refY', '5');
    marker.setAttribute('markerWidth', '6');
    marker.setAttribute('markerHeight', '6');
    marker.setAttribute('orient', 'auto');
    const arrow = this.document.createElementNS(SVG_NS, 'path');

    arrow.setAttribute('d', 'M 0 0 L 10 5 L 0 10 z');
    arrow.setAttribute('fill', '#a7b7cf');
    marker.append(arrow);
    definitions.append(marker);
    svg.append(definitions);

    for (const edge of this.layout.edges) {
      if (!edge.path) continue;

      const group = this.document.createElementNS(SVG_NS, 'g');
      const selected = this.graph.selectedEdge;

      const active =
        selected &&
        selected.from === edge.from &&
        selected.to === edge.to &&
        selected.kind === edge.kind;

      const related = edge.from === this.selectedKey || edge.to === this.selectedKey;

      group.dataset.edge = edge.id;
      group.dataset.from = edge.from;
      group.dataset.to = edge.to;
      group.dataset.kind = edge.kind;
      const path = this.document.createElementNS(SVG_NS, 'path');

      path.setAttribute('d', edge.path);

      path.setAttribute(
        'class',
        [
          'graph-edge',
          edge.kind === 'any' ? 'any' : '',
          related ? 'related' : '',
          active ? 'selected' : '',
        ].join(' '),
      );

      path.setAttribute('marker-end', 'url(#unlock-arrow)');
      const hit = this.document.createElementNS(SVG_NS, 'path');

      hit.setAttribute('d', edge.path);
      hit.setAttribute('class', 'graph-edge-hit');
      hit.dataset.action = 'select-edge';
      hit.dataset.from = edge.from;
      hit.dataset.to = edge.to;
      hit.dataset.kind = edge.kind;
      hit.setAttribute('tabindex', '0');
      hit.setAttribute('role', 'button');

      hit.setAttribute(
        'aria-label',
        `${this.labelFor(edge.from)}到${this.labelFor(edge.to)}的${edge.kind === 'any' ? '任一' : '全部'}前置`,
      );

      group.append(path, hit);
      svg.append(group);
    }
  }

  /** 拖线期间只显示虚线预览，松到真实输入端口后才增加依赖。 */
  drawConnectionPreview(key, point) {
    this.clearConnectionPreview();

    const from = this.layout.nodes.find(
      /** 从当前图中的输出端口开始。 */ (node) => node.key === key,
    );

    if (!from) return;

    const path = this.document.createElementNS(SVG_NS, 'path');
    const x = from.x + NODE_WIDTH;
    const y = from.y + NODE_HEIGHT / 2;
    const middle = (x + point.x) / 2;

    path.id = 'connection-preview';
    path.setAttribute('class', 'connection-preview');
    path.setAttribute('d', `M${x},${y} H${middle} V${point.y} H${point.x}`);
    this.find('#graph-edges').append(path);
  }

  /** 清理连接预览不影响任何已存在的线路或已保存位置。 */
  clearConnectionPreview() {
    this.find('#connection-preview')?.remove();
  }

  /** 拖动时即时移动卡片和相关连线；避障路由在松手后统一重算。 */
  drawNodeDragPreview(key, x, y) {
    const positions = new Map(
      this.layout.nodes.map(
        /** 不改原布局，只覆盖当前拖动项的视觉坐标。 */ (node) => [
          node.key,
          node.key === key ? { ...node, x, y } : node,
        ],
      ),
    );

    for (const card of this.find('#graph-nodes').querySelectorAll('[data-node-key]')) {
      if (card.dataset.nodeKey !== key) continue;

      card.style.left = `${x}px`;
      card.style.top = `${y}px`;
    }

    for (const group of this.find('#graph-edges').querySelectorAll('[data-edge]')) {
      if (group.dataset.from !== key && group.dataset.to !== key) continue;

      const from = positions.get(group.dataset.from);
      const to = positions.get(group.dataset.to);

      if (!from || !to) continue;

      const x1 = from.x + NODE_WIDTH;
      const y1 = from.y + NODE_HEIGHT / 2;
      const x2 = to.x;
      const y2 = to.y + NODE_HEIGHT / 2;
      const middle = (x1 + x2) / 2;

      for (const path of group.querySelectorAll('path'))
        path.setAttribute('d', `M${x1},${y1} H${middle} V${y2} H${x2}`);
    }
  }

  /** 卡片主体负责选择和拖动，独立输入输出端口提供可靠的鼠标及键盘连线入口。 */
  graphCard(pad, position, state) {
    const simulated = this.mode === 'simulate';

    const status = !simulated
      ? pad.all.length || pad.any.length
        ? '有前置条件'
        : '开局出现'
      : state.complete
        ? '已完成'
        : state.available
          ? '可模拟完成'
          : state.visible
            ? '已出现 · 区域锁定'
            : '尚未出现';

    const classes = ['graph-node', pad.kind];

    if (pad.key === this.selectedKey) classes.push('selected');

    if (!this.matches(pad)) classes.push('filtered');

    if (simulated)
      classes.push(state.complete ? 'done' : state.available ? 'available' : 'blocked');

    const card = element(this.document, 'div', classes.join(' '));

    card.dataset.nodeKey = pad.key;
    card.style.left = `${position.x}px`;
    card.style.top = `${position.y}px`;

    const button = actionButton(this.document, '', 'graph-pad', {
      key: pad.key,
      className: 'node-content',
      title: `${pad.label} · ${pad.key} · ${status}`,
    });

    button.setAttribute('aria-pressed', String(pad.key === this.selectedKey));
    const top = element(this.document, 'span', 'node-top');
    const bottom = element(this.document, 'span', 'node-bottom');

    top.append(
      element(
        this.document,
        'span',
        '',
        pad.kind === 'task' ? '提交任务' : pad.kind === 'hire' ? '招聘' : '建造',
      ),
      element(this.document, 'span', 'node-key', pad.key),
    );

    bottom.append(
      element(this.document, 'span', 'node-status', status),
      element(
        this.document,
        'span',
        'node-cost',
        pad.kind === 'task'
          ? `${pad.delivery.amount} × ${pad.delivery.product}`
          : `${pad.cost} 金币`,
      ),
    );

    button.append(top, element(this.document, 'strong', '', pad.label), bottom);
    card.append(button);

    for (const port of ['input', 'output']) {
      const label = `${pad.label}的${port === 'input' ? '输入' : '输出'}端口`;

      const connector = actionButton(
        this.document,
        '',
        port === 'input' ? 'finish-connection' : 'start-connection',
        {
          key: pad.key,
          port,
          className: `node-port ${port}`,
          title: label,
          disabled: !this.canEdit() || (port === 'input' && pad.kind === 'task'),
        },
      );

      connector.setAttribute('aria-label', label);
      card.append(connector);
    }

    return card;
  }

  /** 生成表单字段及其可见标签，费用与名称之外的身份信息始终只读。 */
  inspectorField(container, label, value, field, type = 'text') {
    const id = `inspector-${field}`;
    const caption = element(this.document, 'label', 'field-label', label);
    const input = element(this.document, 'input');

    caption.htmlFor = id;
    input.id = id;
    input.type = type;
    input.value = value;
    input.dataset.field = field;
    input.disabled = !this.canEdit();

    if (type === 'number') {
      input.min = '0';
      input.step = '1';
    }

    container.append(caption, input);
  }

  /** 展示选中项的身份、费用、前置与可安全重排段。 */
  renderInspector() {
    const container = this.find('#inspector');

    container.replaceChildren();

    if (this.draft) this.progression.render(this.draft, { readOnly: !this.canEdit() });

    const pad = this.draft?.pads.find(
      /** 读取选中项，未知 key 不误选其他地贴。 */ (item) => item.key === this.selectedKey,
    );

    if (!pad) {
      const empty = element(this.document, 'div', 'inspector-empty');

      empty.append(
        element(this.document, 'h2', '', '地贴属性'),
        element(this.document, 'p', '', '从左侧列表或关系图选择一个地贴。'),
      );

      container.append(empty);

      return;
    }

    const heading = element(this.document, 'div', 'inspector-title');

    heading.append(
      element(this.document, 'h2', '', pad.label),
      actionButton(this.document, '场景定位', 'locate', { disabled: this.busy }),
    );

    container.append(heading, element(this.document, 'p', 'inspector-key', pad.key));

    if (pad.kind === 'task') {
      container.append(
        element(
          this.document,
          'p',
          'inspector-help',
          `提交 ${pad.delivery.amount} 个 ${pad.delivery.product}。任务内容在原生 Inspector 编辑；此处可把任务完成连接为地贴前置。`,
        ),
        element(
          this.document,
          'p',
          'inspector-help',
          `完成前置：${
            pad.all
              .map(
                /** 任务只读展示真实前置，避免把任务误当作免费建设。 */
                (key) => this.labelFor(key),
              )
              .join('、') || '无'
          }`,
        ),
      );

      return;
    }

    this.inspectorField(container, '显示名称', pad.label, 'label');
    this.inspectorField(container, '解锁价格 · 金币', pad.cost, 'cost', 'number');
    const stations = pad.stationIds.length ? pad.stationIds.join('、') : '此项没有直接解锁的设施';

    container.append(element(this.document, 'p', 'inspector-help', `解锁设施：${stations}`));

    if (pad.sectionGate)
      container.append(
        element(
          this.document,
          'p',
          'chain-note',
          `区域门槛：Section ${pad.sectionGate.sectionId} / Expansion ${pad.sectionGate.expansionId}（只读）`,
        ),
      );

    this.renderDependencyGroup(container, pad, 'all', '全部前置', '这些地贴必须全部完成。');

    this.renderDependencyGroup(
      container,
      pad,
      'any',
      '任一前置',
      '此组任一项完成即可；仍须满足全部前置。',
    );

    this.renderChain(container, pad);
  }

  /** 为 AND 与 OR 分别提供添加、移除入口，不需要精确拖拽细线才能编辑。 */
  renderDependencyGroup(container, pad, field, title, help) {
    const section = element(this.document, 'section', 'inspector-section');
    const list = element(this.document, 'div', 'dependency-list');

    section.append(
      element(this.document, 'h2', '', title),
      element(this.document, 'p', 'inspector-help', help),
    );

    for (const key of pad[field]) {
      const row = element(this.document, 'div', 'dependency-row');

      row.append(
        element(this.document, 'span', 'dependency-name', this.labelFor(key)),
        actionButton(this.document, '移除', 'remove-dependency', {
          key,
          field,
          disabled: !this.canEdit(),
          title: `移除${this.labelFor(key)}这一前置条件`,
        }),
      );

      list.append(row);
    }

    if (!pad[field].length)
      list.append(
        element(
          this.document,
          'p',
          'inspector-help',
          field === 'all' ? '无全部前置' : '无任一前置限制',
        ),
      );

    section.append(list);
    const add = element(this.document, 'div', 'add-dependency');
    const select = element(this.document, 'select');

    select.id = `add-${field}`;
    select.setAttribute('aria-label', `选择要添加的${title}`);
    select.disabled = !this.canEdit();
    const placeholder = element(this.document, 'option', '', '选择前置地贴…');

    placeholder.value = '';
    select.append(placeholder);

    for (const candidate of this.draft.pads) {
      if (candidate.key === pad.key || pad[field].includes(candidate.key)) continue;

      const option = element(this.document, 'option', '', this.labelFor(candidate.key));

      option.value = candidate.key;
      select.append(option);
    }

    add.append(
      select,
      actionButton(this.document, '添加', 'add-dependency', { field, disabled: !this.canEdit() }),
    );

    section.append(add);
    container.append(section);
  }

  /** 串行段按模型的安全边界显示；无法安全重排的分支仍可通过前置编辑。 */
  renderChain(container) {
    const section = element(this.document, 'section', 'inspector-section');

    section.append(element(this.document, 'h2', '', '串行排序'));
    let keys = [];

    try {
      keys = model.serialChain(this.draft, this.selectedKey);
    } catch (error) {
      section.append(element(this.document, 'p', 'inspector-help', errorText(error)));
    }

    if (keys.length < 2) {
      section.append(
        element(
          this.document,
          'p',
          'inspector-help',
          '此处没有可安全重排的连续段，请使用上方前置条件编辑分支。',
        ),
      );

      container.append(section);

      return;
    }

    section.append(
      element(
        this.document,
        'p',
        'inspector-help',
        '拖动条目或点击上下移。操作会重接这段真实前置关系。',
      ),
    );

    const list = element(this.document, 'ol', 'chain-list');

    keys.forEach(
      /** 每个条目保留所属地贴 key，只改变其在安全串行段中的顺序。 */
      (key, index) => {
        const row = element(this.document, 'li', 'chain-row');

        row.dataset.chainKey = key;
        row.draggable = this.canEdit();
        const actions = element(this.document, 'span', 'chain-actions');

        actions.append(
          actionButton(this.document, '↑', 'chain-up', {
            key,
            disabled: !this.canEdit() || index === 0,
            title: `上移${this.labelFor(key)}`,
          }),
          actionButton(this.document, '↓', 'chain-down', {
            key,
            disabled: !this.canEdit() || index === keys.length - 1,
            title: `下移${this.labelFor(key)}`,
          }),
        );

        row.append(
          element(this.document, 'span', 'chain-index', index + 1),
          element(this.document, 'span', 'chain-name', this.labelFor(key)),
          actions,
        );

        list.append(row);
      },
    );

    section.append(list);
    container.append(section);
  }

  /** 将前置 key 变化转为可阅读名称，费用和标签按字面比较。 */
  displayValue(value, field) {
    if (field === 'plan') {
      if (!value) return '原版方案';

      const eventCount = Object.keys(value.cameraEvents || {}).length;

      return `自定义方案 · ${value.tasks?.length || 0} 个教程任务 · ${eventCount} 组事件`;
    }

    if (field === 'layout')
      return `已保存 ${Object.keys(value?.positions || {}).length} 个图节点位置`;

    if (Array.isArray(value))
      return value.length
        ? value.map(/** 展示每个前置的名称及类型。 */ (key) => this.labelFor(key)).join('、')
        : '无';

    return String(value);
  }

  /** 构造可定位的校验或联动条目，让错误有对应节点与恢复入口。 */
  reviewEntry(entry, kind) {
    const row = element(this.document, 'div', `review-entry ${kind}`);

    if (
      entry.key &&
      this.draft?.pads.some(
        /** 关联目标可能是玩家或设施，只有真实地贴才提供跳转按钮。 */ (pad) =>
          pad.key === entry.key,
      )
    )
      row.append(
        actionButton(this.document, this.labelFor(entry.key), 'select-pad', { key: entry.key }),
      );

    row.append(element(this.document, 'span', '', entry.message));

    return row;
  }

  /** 同时提供完整字段差异、结构错误和依赖原版元数据的联动复核。 */
  renderReview() {
    const container = this.find('#review-content');
    const changes = this.changes();
    const check = this.checks();
    const impacts = this.base && this.draft ? model.analyzeImpacts(this.base, this.draft) : [];

    container.replaceChildren();
    this.find('#changes-count').textContent = changes.length;
    this.find('#checks-count').textContent = check.errors.length + check.warnings.length;
    this.find('#impacts-count').textContent = impacts.length;

    for (const tab of this.root.querySelectorAll('[data-action="review-tab"]'))
      tab.setAttribute('aria-selected', String(tab.dataset.tab === this.reviewTab));

    if (this.reviewTab === 'changes') {
      for (const change of changes) {
        const row = element(this.document, 'div', 'review-entry');
        const detail = element(this.document, 'span');

        detail.append(
          element(this.document, 'span', '', `${FIELD_NAMES[change.field] || change.field}：`),
          element(this.document, 'span', 'before', this.displayValue(change.before, change.field)),
          this.document.createTextNode(' → '),
          element(this.document, 'span', 'after', this.displayValue(change.after, change.field)),
        );

        const select =
          change.key === '@level'
            ? actionButton(
                this.document,
                change.field === 'plan' ? '教程与镜头' : '画布位置',
                'show-view',
                { view: change.field === 'plan' ? 'progression' : 'graph' },
              )
            : actionButton(this.document, this.labelFor(change.key), 'select-pad', {
                key: change.key,
              });

        row.append(select, detail);

        if (change.key === '@level') {
          const expanded = element(this.document, 'details', 'review-json');

          expanded.append(
            element(this.document, 'summary', '', '查看完整配置差异'),
            element(
              this.document,
              'pre',
              '',
              `之前：\n${JSON.stringify(change.before, null, 2)}\n之后：\n${JSON.stringify(change.after, null, 2)}`,
            ),
          );

          detail.append(expanded);
        }

        container.append(row);
      }

      if (!changes.length)
        container.append(
          element(
            this.document,
            'p',
            '',
            '当前没有尚未应用的改动。前置与排序操作会在这里逐项显示。',
          ),
        );
    } else if (this.reviewTab === 'checks') {
      for (const entry of check.errors) container.append(this.reviewEntry(entry, 'error'));

      for (const entry of check.warnings) container.append(this.reviewEntry(entry, 'warning'));

      if (!check.errors.length && !check.warnings.length)
        container.append(
          element(
            this.document,
            'p',
            '',
            '结构检查通过。结构可达不代表资金与生产链一定可玩，仍需新档试玩。',
          ),
        );
    } else {
      for (const entry of impacts) container.append(this.reviewEntry(entry, 'warning'));

      if (!impacts.length)
        container.append(
          element(
            this.document,
            'p',
            '',
            '当前没有因草稿变化而新增的关联复核项；教程与镜头不会自动重排。',
          ),
        );
    }
  }

  /** 向 Editor 的面板查询返回只读摘要，便于验收而不开放任意脚本执行。 */
  inspect() {
    return {
      scene: this.draft?.scene || null,
      view: this.view,
      selectedEdge: this.graph.selectedEdge,
      layout: this.draft?.layout || null,
      selectedKey: this.selectedKey,
      mode: this.mode,
      busy: this.busy,
      dirty: this.changes().length > 0,
      changes: this.changes(),
      checks: this.checks(),
      completed: [...this.completed],
    };
  }

  /** 关闭前保留未应用草稿的明确返回路径。 */
  async beforeClose() {
    if (this.busy) return false;

    return (
      !this.changes().length ||
      this.confirm('关闭解锁编排？', '此面板尚未应用的草稿将丢失，已应用的场景改动保留。')
    );
  }

  /** 移除面板生命周期内的所有监听，不关闭 Creator、预览或其他开发服务。 */
  dispose() {
    this.disposed = true;

    for (const { target, type, handler, options } of this.listeners)
      target.removeEventListener(type, handler, options);

    this.progression?.dispose?.();

    this.listeners = [];
  }
}

module.exports = { UnlockEditorPanel };
