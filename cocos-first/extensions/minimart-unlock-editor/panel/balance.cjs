'use strict';

const rules = require('../balance-model.cjs');

/** 控件只写文本，商品与关卡名称不会作为 HTML 解析。 */
function element(document, tag, className, text) {
  const node = document.createElement(tag);

  if (className) node.className = className;

  if (text !== undefined) node.textContent = String(text);

  return node;
}

/** 中文解释空值和结构，继承来源与最终结果保持可阅读。 */
function valueLabel(value) {
  if (value === null) return '不限制';

  if (value === undefined) return '未配置';

  if (typeof value === 'object') return value.enabled ? `${value.levels?.length || 0} 级` : '禁用';

  return String(value);
}

/** 经营与升级复用宿主草稿，原生组件是唯一持久化来源。 */
class BalancePanel {
  /** 不在构造阶段生成覆盖，查看数值不会改变默认配置。 */
  constructor(host) {
    this.host = host;
    this.document = host.document;
    this.container = null;
    this.snapshot = null;
    this.section = 'economy';
    this.listeners = [];
    this.fields = [];
    this.preserving = false;
  }

  /** 只在数值容器内委派事件，避免与解锁图和教程表单互相响应。 */
  mount(container) {
    this.dispose();
    this.container = container;

    if (!container) return;

    for (const type of ['click', 'change']) {
      const handler = /** 事件异常保留草稿并在宿主显示明确失败原因。 */ (event) => {
        try {
          if (type === 'click') this.handleClick(event.target);
          else this.handleChange(event.target);
        } catch (error) {
          this.host.setNotice(error.message || String(error), 'error', true);
          this.render(this.host.draft, this.section);
        }
      };

      container.addEventListener(type, handler);
      this.listeners.push({ type, handler });
    }
  }

  /** 面板关闭时释放自有监听，重新挂载不重复响应。 */
  dispose() {
    for (const { type, handler } of this.listeners)
      this.container?.removeEventListener(type, handler);

    this.listeners = [];
  }

  /** 数值权限与地贴白名单分开，忙碌和推演时均不能编辑。 */
  editable() {
    return this.host.canEditBalance();
  }

  /** 创建带文本名称的按钮，键盘可访问且保留禁用状态。 */
  button(text, action, data = {}, enabled = this.editable()) {
    const button = element(this.document, 'button', '', text);

    button.type = 'button';
    button.dataset.balanceAction = action;
    button.disabled = !enabled;
    Object.assign(button.dataset, data);

    return button;
  }

  /** 对草稿副本修改后立即验证，非法输入不进入待应用状态。 */
  commit(balance, message, preserveFields = false) {
    if (!this.editable()) return;

    const draft = JSON.parse(JSON.stringify(this.host.draft));

    draft.balance = rules.normalizeBalance(balance);
    const errors = rules.validateBalance(draft);

    if (errors.length) throw new Error(errors[0].message);

    this.preserving = preserveFields;

    try {
      this.host.replaceDraft(draft, message, preserveFields);
    } finally {
      this.preserving = false;
    }
  }

  /** 一次覆盖仅保留目标路径，其它继承字段不会被默认值展开。 */
  set(path, value, preserveFields = false) {
    if (path[0] === 'customerArrival') {
      if (value === undefined) {
        this.commit(
          rules.setOverride(this.snapshot.balance, ['customerArrival'], undefined),
          '到店规则已整组恢复继承。',
        );

        return;
      }

      const arrival = {
        ...rules.effectiveBalance(this.snapshot).customerArrival,
        [path[1]]: value,
      };

      if (arrival.mode === 'timed' && arrival.interval <= 0) arrival.interval = 1;

      this.commit(
        rules.setOverride(this.snapshot.balance, ['customerArrival'], arrival),
        '到店规则已整组写入草稿。',
        preserveFields,
      );

      return;
    }

    this.commit(
      rules.setOverride(this.snapshot.balance, path, value),
      '经营数值已写入草稿。',
      preserveFields,
    );
  }

  /** 为表单添加章节及解释，控制字段密度并保持含义可查。 */
  card(title, help) {
    const card = element(this.document, 'section', 'balance-card');

    card.append(element(this.document, 'h2', '', title));

    if (help) card.append(element(this.document, 'p', 'inspector-help', help));

    this.container.append(card);

    return card;
  }

  /** 生成字段表头，分别呈现原始基线、当前覆盖和实际生效值。 */
  table(card) {
    const table = element(this.document, 'div', 'balance-table');
    const head = element(this.document, 'div', 'balance-row balance-table-head');

    for (const label of ['参数', '本关默认', '当前覆盖', '最终生效', '操作'])
      head.append(element(this.document, 'span', '', label));

    table.append(head);
    card.append(table);

    return table;
  }

  /** 数值覆盖留空即继承；空值上限使用明确的“不限制”模式，不把空输入当零。 */
  field(table, label, path, spec = {}) {
    const baseline = rules.readPath(this.snapshot.balanceDefaults, path);
    const override = rules.readPath(this.snapshot.balance, path);
    const effective = rules.readPath(rules.effectiveBalance(this.snapshot), path);
    const row = element(this.document, 'div', 'balance-row');
    const control = element(this.document, 'label', 'balance-input');
    const input = element(this.document, 'input');

    input.type = 'number';
    input.min = spec.min ?? 0;
    input.step = spec.integer ? 1 : 'any';
    input.value = override == null ? '' : String(override);
    input.placeholder = override === null ? '不限制' : '继承默认';
    input.disabled = !this.editable() || override === null;
    input.dataset.balancePath = JSON.stringify(path);
    input.setAttribute('aria-label', `${label}覆盖值`);
    control.append(input);

    if (spec.nullable)
      control.append(
        this.button(
          override === null ? '恢复继承' : '不限制',
          override === null ? 'reset' : 'unlimited',
          { path: JSON.stringify(path) },
        ),
      );

    const finalValue = element(this.document, 'strong', '', valueLabel(effective));

    const reset = this.button(
      path[0] === 'customerArrival' ? '整组继承' : '继承',
      'reset',
      { path: JSON.stringify(path) },
      this.editable() && override !== undefined,
    );

    this.fields.push({ input, finalValue, reset, path });

    row.append(
      element(this.document, 'span', '', `${label}${spec.unit ? `（${spec.unit}）` : ''}`),
      element(this.document, 'span', 'muted', valueLabel(baseline)),
      control,
      finalValue,
      reset,
    );

    table.append(row);
  }

  /** 枚举只提供明确业务选项，并允许移除覆盖恢复本关默认。 */
  selectField(card, label, path, choices) {
    const wrapper = element(this.document, 'label', 'balance-select');
    const select = element(this.document, 'select');
    const override = rules.readPath(this.snapshot.balance, path);
    const inherited = rules.readPath(this.snapshot.balanceDefaults, path);

    select.dataset.balancePath = JSON.stringify(path);
    select.dataset.valueType = 'string';
    select.disabled = !this.editable();

    const inherit = element(
      this.document,
      'option',
      '',
      `继承本关默认（${choices[inherited] || inherited}）`,
    );

    inherit.value = '';
    select.append(inherit);

    for (const [value, text] of Object.entries(choices)) {
      const option = element(this.document, 'option', '', text);

      option.value = value;
      select.append(option);
    }

    select.value = override ?? '';
    wrapper.append(element(this.document, 'span', '', label), select);
    card.append(wrapper);
  }

  /** 按钱包、商品、玩家、客流分组，频率与人物行走速度保持独立。 */
  renderEconomy() {
    let card = this.card(
      '开局与玩家',
      '本金用于重新开始。基础能力是升级前的值；升级效果在“升级配置”页调整。',
    );

    let table = this.table(card);

    this.field(table, '开局钱包本金', ['startingMoney'], { integer: true, unit: '钱' });
    this.field(table, '玩家基础速度', ['player', 'baseSpeed'], { min: 0.001, unit: '单位/秒' });

    this.field(table, '玩家基础手持容量', ['player', 'baseCapacity'], {
      min: 1,
      integer: true,
      unit: '件',
    });

    card = this.card('商品售价', '每件商品售出获得的钱；修改售价不追溯已经结算的金额。');
    table = this.table(card);

    const names = new Map(
      (this.snapshot.metadata?.products || []).map(
        /** 目录只做显示，不构造第二份定价数据。 */ (item) => [item.id, item.name],
      ),
    );

    for (const id of Object.keys(this.snapshot.balanceDefaults?.productPrices || {}))
      this.field(table, names.get(id) || id, ['productPrices', id], {
        integer: true,
        unit: '钱/件',
      });

    card = this.card(
      '顾客到店',
      '人口补员按已激活的人口槽维持客流；定时到店仍受人口槽与全店上限限制。首个可营业人口槽启用且上限大于零后，开始首次到店计时。到店规则整组覆盖或继承。',
    );

    this.selectField(card, '到店模式', ['customerArrival', 'mode'], {
      population: '人口补员',
      timed: '定时到店',
    });

    table = this.table(card);

    this.field(table, '定时到店间隔', ['customerArrival', 'interval'], {
      min: rules.effectiveBalance(this.snapshot).customerArrival.mode === 'timed' ? 0.001 : 0,
      unit: '秒/人',
    });

    this.field(table, '离店后补员延迟', ['customerArrival', 'replacementDelay'], { unit: '秒' });
    this.field(table, '首次到店延迟', ['customerArrival', 'firstDelay'], { unit: '秒' });
    const mode = rules.effectiveBalance(this.snapshot).customerArrival.mode;

    card.append(
      element(
        this.document,
        'p',
        'inspector-help',
        mode === 'population'
          ? '当前使用人口补员；定时间隔在定时到店模式生效。'
          : '当前使用定时到店；实际数量仍受已激活人口和上限约束。',
      ),
    );

    card = this.card(
      '顾客行为',
      '取货间隔、缺货等待与耐心共同影响周转；建议保存后重新预览查看实际经营。',
    );

    table = this.table(card);

    for (const [key, spec] of Object.entries(rules.SIMULATION_FIELDS))
      this.field(table, spec.label, ['simulation', key], spec);

    card = this.card(
      '人口槽与激活阶段',
      '人口槽决定何时增加可用顾客。此处查看关联；激活条件仍在出生标记的 Inspector 编辑。',
    );

    for (const slot of this.snapshot.metadata?.customerSlots || []) {
      const row = element(this.document, 'div', 'balance-slot');

      const pad = this.snapshot.pads.find(
        /** 用完整地贴键解释人口激活来源。 */ (entry) => entry.key === slot.stage,
      );

      row.append(
        element(
          this.document,
          'span',
          '',
          `${slot.id} · ${pad?.label || slot.stage || '开局'}` +
            (slot.customerGroupId ? ` · 分区 ${slot.customerGroupId}` : ''),
        ),
      );

      if (pad)
        row.append(this.button('查看激活地贴', 'locate-stage', { key: pad.key }, !this.host.busy));

      card.append(row);
    }
  }

  /** 完整曲线只在明确选择自定义后生成，普通浏览保持继承与禁用的区别。 */
  renderTrack(kind, label) {
    const path = ['player', kind];
    const override = this.snapshot.balance?.player?.[kind];
    const effective = rules.effectiveBalance(this.snapshot).player[kind];

    const card = this.card(
      label,
      '每级自动要求前一级已购买。全部前置与任一前置叠加生效；空前置表示只需资金。',
    );

    const state = element(this.document, 'label', 'balance-select');
    const select = element(this.document, 'select');

    select.dataset.trackMode = kind;
    select.disabled = !this.editable();

    for (const [value, title] of [
      ['inherit', '继承本关默认'],
      ['custom', '自定义启用'],
      ['disabled', '禁用购买（保留能力）'],
    ]) {
      const option = element(this.document, 'option', '', title);

      option.value = value;
      select.append(option);
    }

    select.value = override == null ? 'inherit' : override.enabled ? 'custom' : 'disabled';
    state.append(element(this.document, 'span', '', '升级规则'), select);

    card.append(
      state,
      element(
        this.document,
        'p',
        'inspector-help',
        `本关默认：${valueLabel(this.snapshot.balanceDefaults?.player?.[kind])}；` +
          `当前覆盖：${override == null ? '继承' : valueLabel(override)}；最终：${valueLabel(effective)}`,
      ),
    );

    const custom = override?.enabled === true;
    const track = effective || { enabled: false, levels: [] };

    if (!track.enabled) {
      card.append(
        element(
          this.document,
          'p',
          'inspector-help',
          track.levels.length
            ? '当前已停止购买；保留已有升级效果和下方曲线。重新启用后继续使用这些等级。'
            : '当前没有可购买等级；选择“自定义启用”后配置效果、价格和开放条件。',
        ),
      );

      if (!track.levels.length) return;
    }

    for (const [index, level] of (track.levels || []).entries()) {
      const section = element(this.document, 'section', 'balance-level');
      const heading = element(this.document, 'div', 'balance-level-heading');

      heading.append(
        element(
          this.document,
          'h3',
          '',
          `第 ${index + 1} 级${index ? ` · 需先购买第 ${index} 级` : ''}`,
        ),
        this.button(
          '删除此级',
          'remove-level',
          { kind, index: String(index) },
          this.editable() && custom,
        ),
      );

      section.append(heading);

      for (const [field, title] of [
        ['value', kind === 'capacity' ? '升级后容量（件）' : '升级后速度（单位/秒）'],
        ['cost', '购买价格（钱）'],
      ]) {
        const wrapper = element(this.document, 'label', 'balance-select');
        const input = element(this.document, 'input');

        input.type = 'number';
        input.min = field === 'cost' ? 0 : 0.001;
        input.step = field === 'cost' || kind === 'capacity' ? 1 : 'any';
        input.value = level[field];
        input.dataset.trackKind = kind;
        input.dataset.trackIndex = index;
        input.dataset.trackField = field;
        input.disabled = !this.editable() || !custom;
        wrapper.append(element(this.document, 'span', '', title), input);
        section.append(wrapper);
      }

      for (const [field, title] of [
        ['requires', '全部前置'],
        ['requiresAny', '任一前置'],
      ]) {
        const wrapper = element(this.document, 'label', 'balance-conditions');
        const choices = element(this.document, 'select');

        choices.multiple = true;
        choices.size = Math.min(5, Math.max(3, this.snapshot.pads.length));
        choices.dataset.trackKind = kind;
        choices.dataset.trackIndex = index;
        choices.dataset.trackField = field;
        choices.disabled = !this.editable() || !custom;
        choices.setAttribute('aria-label', `${label}第${index + 1}级${title}`);

        for (const pad of this.snapshot.pads) {
          const option = element(
            this.document,
            'option',
            '',
            `${pad.kind === 'task' ? '提交' : pad.kind === 'hire' ? '招聘' : '建设'} · ${pad.label} · ${pad.key}`,
          );

          option.value = pad.key;
          option.selected = (level[field] || []).includes(pad.key);
          choices.append(option);
        }

        wrapper.append(element(this.document, 'span', '', title), choices);
        section.append(wrapper);
      }

      if (level.minRank)
        section.append(
          element(
            this.document,
            'p',
            'inspector-help',
            `此级保留已有等级门槛 ${level.minRank}；本期不提供经验等级编辑。`,
          ),
        );

      card.append(section);
    }

    card.append(
      element(this.document, 'p', 'inspector-help', '前置可多选：按住 Command/Ctrl 选择或取消。'),
      this.button('增加一级', 'add-level', { kind }, this.editable() && custom),
    );
  }

  /** 两个工作页共享同一草稿，不在切换页时应用或保存。 */
  render(snapshot, section = 'economy') {
    if (!this.container) return;

    this.snapshot = snapshot;
    this.section = section;

    if (this.preserving) {
      const effective = rules.effectiveBalance(snapshot);

      for (const field of this.fields) {
        const value = rules.readPath(snapshot.balance, field.path);

        field.input.value = value == null ? '' : String(value);
        field.finalValue.textContent = valueLabel(rules.readPath(effective, field.path));
        field.reset.disabled = !this.editable() || value === undefined;
      }

      return;
    }

    this.fields = [];
    this.container.replaceChildren();

    if (!snapshot) {
      this.container.append(
        element(this.document, 'p', 'inspector-help', '请先读取当前 Creator 关卡。'),
      );

      return;
    }

    if (!rules.supportsBalanceEditing(snapshot))
      this.container.append(
        element(
          this.document,
          'p',
          'notice warning',
          '此场景尚未准备可编辑的数值作者组件。当前仅查看默认；请由工程维护者安装组件后重新读取。',
        ),
      );

    this.container.append(
      element(
        this.document,
        'p',
        'balance-intro',
        '默认值来自当前关卡；只保存明确修改的覆盖。点击“保存”写入当前场景；重新预览可查看改后的效果。',
      ),
    );

    if (section === 'upgrades') {
      this.renderTrack('capacity', '玩家手持容量');
      this.renderTrack('speed', '玩家移动速度');
    } else this.renderEconomy();
  }

  /** 更改单级规则时保留其余等级与隐藏兼容字段。 */
  mutateTrack(kind, change) {
    const track = JSON.parse(
      JSON.stringify(
        rules.effectiveBalance(this.snapshot).player[kind] || { enabled: true, levels: [] },
      ),
    );

    change(track);
    this.set(['player', kind], track);
  }

  /** 数值输入失焦后提交；继承使用空输入而非复制默认值。 */
  handleChange(target) {
    if (!this.editable() || !this.container.contains(target)) return;

    if (target.dataset.balancePath) {
      const raw = target.value;

      const value =
        raw === '' ? undefined : target.dataset.valueType === 'string' ? raw : Number(raw);

      return this.set(
        JSON.parse(target.dataset.balancePath),
        value,
        target.dataset.valueType !== 'string',
      );
    }

    const kind = target.dataset.trackMode;

    if (kind) {
      if (target.value === 'inherit') return this.set(['player', kind], undefined);

      if (target.value === 'disabled')
        return this.mutateTrack(
          kind,
          /** 停止新购买时保留已保存等级，避免读档归一化清除已购效果。 */ (track) => {
            track.enabled = false;
          },
        );

      return this.mutateTrack(
        kind,
        /** 开启禁用轨时提供一档可继续编辑的合法起点。 */ (track) => {
          track.enabled = true;

          if (!track.levels.length) {
            const base = rules.effectiveBalance(this.snapshot).player[
              kind === 'capacity' ? 'baseCapacity' : 'baseSpeed'
            ];

            track.levels.push({
              value: base + (kind === 'capacity' ? 1 : 2),
              cost: 100,
              requires: [],
            });
          }
        },
      );
    }

    if (target.dataset.trackField) {
      const { trackKind, trackIndex, trackField } = target.dataset;

      if (target.type === 'number' && target.value.trim() === '')
        throw new Error('升级效果和价格不能为空。');

      return this.mutateTrack(
        trackKind,
        /** 只写当前真实等级，条件选择保存稳定节点键。 */ (track) => {
          const level = track.levels[Number(trackIndex)];

          if (!level) throw new Error('等级已变化，请重新选择。');

          level[trackField] = ['requires', 'requiresAny'].includes(trackField)
            ? Array.from(target.selectedOptions).map(
                /** 列表只包含当前场景真实地贴。 */ (option) => option.value,
              )
            : Number(target.value);
        },
      );
    }
  }

  /** 所有曲线增删先改副本，非法曲线保留原草稿。 */
  handleClick(target) {
    const button = target.closest('[data-balance-action]');

    if (!button || !this.container.contains(button) || button.disabled) return;

    const { balanceAction: action, kind, index, path, key } = button.dataset;

    if (action === 'locate-stage') {
      this.host.showView('graph');
      this.host.select(key);

      return;
    }

    if (!this.editable()) return;

    if (action === 'reset') return this.set(JSON.parse(path), undefined);

    if (action === 'unlimited') return this.set(JSON.parse(path), null);

    if (action === 'add-level')
      return this.mutateTrack(
        kind,
        /** 新级沿用前级效果递增，前级购买约束由运行时保证。 */ (track) => {
          const last = track.levels.at(-1);

          const baseline = rules.effectiveBalance(this.snapshot).player[
            kind === 'capacity' ? 'baseCapacity' : 'baseSpeed'
          ];

          track.levels.push({
            value: (last?.value ?? baseline) + (kind === 'capacity' ? 1 : 2),
            cost: last?.cost || 100,
            requires: [],
          });
        },
      );

    if (action === 'remove-level')
      return this.mutateTrack(
        kind,
        /** 最后一级删除后关闭本轨，避免保留空的启用曲线。 */ (track) => {
          track.levels.splice(Number(index), 1);

          if (!track.levels.length) track.enabled = false;
        },
      );
  }
}

module.exports = { BalancePanel, valueLabel };
