'use strict';

const EDITABLE_FIELDS = ['all', 'any', 'cost', 'label'];
const { validatePlan, validateLayout } = require('./progression-model.cjs');
const { supportsBalanceEditing, validateBalance } = require('./balance-model.cjs');

/** 只开放已验证的场景与数据根组合，不能通过伪造 editable 跨关卡写入。 */
function supportsEditing(snapshot) {
  return (
    (snapshot?.scene?.name === 'Store01_Classic' && snapshot.datasetRoot === 'mm') ||
    (snapshot?.scene?.name === 'Store01_Wenxiong' && snapshot.datasetRoot === 'mm/wenxiong1') ||
    (snapshot?.scene?.name === 'Store01_Yiquan' && snapshot.datasetRoot === 'mm/yiquan1')
  );
}

/** 克隆纯数据快照，让面板草稿与场景读取结果相互独立。 */
function cloneSnapshot(snapshot) {
  if (snapshot === undefined) return undefined;

  return JSON.parse(JSON.stringify(snapshot));
}

/** 固定对象属性顺序，保留数组顺序以识别真实场景引用与配置变化。 */
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);

  if (!value || typeof value !== 'object') return value;

  const result = {};

  for (const key of Object.keys(value).sort()) result[key] = canonical(value[key]);

  return result;
}

/** 返回完整规范快照而非短哈希，避免碰撞或遗漏字段造成陈旧草稿覆盖。 */
function fingerprint(snapshot) {
  return JSON.stringify(canonical(snapshot));
}

/** 应用前重新读取内存场景，任何 Inspector、撤销或场景切换都要求重新加载草稿。 */
function assertUnchanged(base, current) {
  if (fingerprint(base) !== fingerprint(current)) {
    const fields = [...new Set([...Object.keys(base || {}), ...Object.keys(current || {})])].filter(
      /** 显示冲突所在分组，不把整份作者数据或内部对象转储到错误提示。 */
      (key) => fingerprint(base?.[key]) !== fingerprint(current?.[key]),
    );

    throw new Error(
      `场景已变化，读取内容已过期，请重新读取后保存。（变化分组：${fields.join('、')}）`,
    );
  }

  return true;
}

/** 将岗位命名空间与场景内建造键统一为完整地贴集合。 */
function padMap(snapshot) {
  return new Map(
    snapshot.pads.map(
      /** 地贴键包含招聘前缀，同名收银台与员工不能互相覆盖。 */
      (pad) => [pad.key, pad],
    ),
  );
}

/** 重现原区域门槛，只看对应分区已激活地块的最大扩张序号。 */
function sectionOpen(snapshot, gate, completed) {
  if (!gate || !gate.sectionId || !gate.expansionId) return true;

  if (gate.sectionId === 1 && gate.expansionId === 1) return true;

  let maximum = -1;

  for (const tile of snapshot.sectionTiles || []) {
    if (tile.sectionId !== gate.sectionId) continue;

    if (
      tile.initiallyUnlocked ||
      tile.unlockedBy.some(
        /** 原地块接受任一激活来源，而不是要求所有来源完成。 */
        (key) => completed.has(key),
      )
    )
      maximum = Math.max(maximum, tile.expansionId);
  }

  return maximum >= gate.expansionId;
}

/** 计算某次推演的实际显露与收款状态，不自动支付或完成任何节点。 */
function evaluatePads(snapshot, completedKeys = []) {
  const byKey = padMap(snapshot);
  const completed = new Set([...(snapshot.initialUnlockedStages || []), ...completedKeys]);

  for (const key of completed) {
    if (!byKey.has(key)) throw new Error(`推演完成记录引用了不存在的地贴：${key}`);
  }

  return snapshot.pads.map(
    /** AND 门槛与 OR 来源独立判断，分区锁仅阻止收款而不隐藏地贴。 */
    (pad) => {
      const visible =
        pad.all.every(
          /** 附加前置必须全部完成。 */
          (key) => completed.has(key),
        ) &&
        (!pad.any.length ||
          pad.any.some(
            /** 非空来源组只需任意一个完成。 */
            (key) => completed.has(key),
          ));

      const open = sectionOpen(snapshot, pad.sectionGate, completed);

      return {
        ...cloneSnapshot(pad),
        complete: completed.has(pad.key),
        visible,
        available: visible && open,
        lockedBySection: visible && !open,
      };
    },
  );
}

/** 用同步可付款波次传播可达性，保留合法 OR 回边并纳入区域锁。 */
function reachability(snapshot) {
  const completed = new Set(snapshot.initialUnlockedStages || []);
  const waves = completed.size ? [[...completed]] : [];

  while (true) {
    const next = evaluatePads(snapshot, [...completed])
      .filter(
        /** 同一波先统一检查，再批量完成，结果不会依赖数组遍历顺序。 */
        (pad) => !pad.complete && pad.available,
      )
      .map(
        /** 波次只记录稳定地贴键，不把动态状态写回草稿。 */
        (pad) => pad.key,
      );

    if (!next.length) break;

    waves.push(next);

    for (const key of next) completed.add(key);
  }

  return {
    waves,
    unreachable: snapshot.pads
      .filter(
        /** 剩余节点可能被 AND/OR 闭环或区域门槛阻塞，需要明确展示。 */
        (pad) => !completed.has(pad.key),
      )
      .map(
        /** 错误列表保持场景稳定顺序。 */
        (pad) => pad.key,
      ),
  };
}

/** 判断区域标识是否为有效整数，允许原版的零值直开特例。 */
function validGate(gate) {
  return gate && Number.isInteger(gate.sectionId) && Number.isInteger(gate.expansionId);
}

/** 检查草稿结构与真实可达性；合法 OR 回边不按普通有向无环图误判。 */
function validateGraph(snapshot) {
  const errors = [];
  const warnings = [];

  if (!snapshot || !Array.isArray(snapshot.pads)) {
    return { errors: [{ message: '关卡快照缺少地贴列表。' }], warnings };
  }

  const keys = new Set();
  const nodeIds = new Set();
  const componentIds = new Set();

  if (!Array.isArray(snapshot.initialUnlockedStages) || !Array.isArray(snapshot.sectionTiles)) {
    return { errors: [{ message: '初始开放地贴和区域地块必须为列表。' }], warnings };
  }

  for (const pad of snapshot.pads) {
    if (!pad || typeof pad !== 'object') {
      errors.push({ message: '地贴列表中存在无效配置。' });

      continue;
    }

    const key = pad?.key;

    if (!key || typeof key !== 'string' || keys.has(key)) {
      errors.push({ key, message: `地贴 ID 为空或重复：${key || '未设置'}` });
    }

    keys.add(key);

    if (
      !['build', 'hire', 'task'].includes(pad.kind) ||
      (pad.kind === 'hire') !== (typeof key === 'string' && key.startsWith('job:')) ||
      (pad.kind === 'task') !== (typeof key === 'string' && key.startsWith('task:'))
    ) {
      errors.push({ key, message: '地贴类型与建造／招聘 ID 不一致。' });
    }

    if (
      pad.kind === 'task' &&
      (!pad.delivery?.product || !Number.isInteger(pad.delivery.amount) || pad.delivery.amount < 1)
    )
      errors.push({ key, message: '提交任务必须保留有效商品与正整数数量。' });

    if (!Number.isFinite(pad.cost) || pad.cost < 0) {
      errors.push({ key, message: '地贴费用必须为非负有限数值。' });
    }

    if (typeof pad.label !== 'string' || !pad.label.trim()) {
      errors.push({ key, message: '地贴显示名称不能为空。' });
    }

    if (pad.sectionGate && !validGate(pad.sectionGate)) {
      errors.push({ key, message: '区域前置的 Section ID 和 Expansion ID 必须为整数。' });
    }

    for (const [value, seen, name] of [
      [pad.nodeUuid, nodeIds, '节点'],
      [pad.componentUuid, componentIds, '组件'],
    ]) {
      if (!value || seen.has(value)) errors.push({ key, message: `${name} UUID 为空或重复。` });

      seen.add(value);
    }

    for (const field of ['all', 'any']) {
      if (!Array.isArray(pad[field])) {
        errors.push({ key, message: `${field === 'all' ? '全部' : '任一'}前置必须为列表。` });
      }
    }
  }

  for (const pad of snapshot.pads) {
    if (!pad || typeof pad !== 'object') continue;

    for (const field of ['all', 'any']) {
      const references = pad[field];

      if (!Array.isArray(references)) continue;

      if (new Set(references).size !== references.length) {
        errors.push({ key: pad.key, message: '同一前置列表中存在重复引用。' });
      }

      for (const key of references) {
        if (!keys.has(key)) errors.push({ key: pad.key, message: `前置地贴不存在：${key}` });
      }
    }
  }

  for (const key of snapshot.initialUnlockedStages || []) {
    const pad = snapshot.pads.find(
      /** 原运行时初始开放列表只接受建造阶段。 */
      (candidate) => candidate?.key === key && candidate.kind === 'build',
    );

    if (!pad) errors.push({ key, message: `初始开放地贴不存在或不是建造地贴：${key}` });
  }

  for (const tile of snapshot.sectionTiles || []) {
    if (!validGate(tile) || !Array.isArray(tile.unlockedBy)) {
      errors.push({ message: `区域地块配置无效：${tile?.id || '未命名'}` });

      continue;
    }

    for (const key of tile.unlockedBy) {
      if (!keys.has(key)) errors.push({ key, message: `区域地块激活来源不存在：${key}` });
    }
  }

  if (snapshot.padFocus != null) {
    if (typeof snapshot.padFocus !== 'object' || Array.isArray(snapshot.padFocus)) {
      errors.push({ message: '节点镜头聚焦必须是配置对象。' });
    } else {
      for (const [key, value] of Object.entries(snapshot.padFocus)) {
        const pad = snapshot.pads.find(
          /** 聚焦只支持建设与招聘节点，不替代提交任务逻辑。 */ (entry) =>
            entry.key === key && entry.kind !== 'task',
        );

        if (
          !pad ||
          !value ||
          typeof value !== 'object' ||
          Array.isArray(value) ||
          typeof value.appear !== 'boolean' ||
          typeof value.unlock !== 'boolean' ||
          Object.keys(value).some(
            /** 不保存无法被原生组件读取的聚焦字段。 */ (field) =>
              !['appear', 'unlock'].includes(field),
          )
        )
          errors.push({ key, message: '节点镜头聚焦引用或开关无效。' });
      }
    }
  }

  errors.push(...validatePlan(snapshot), ...validateLayout(snapshot), ...validateBalance(snapshot));

  if (!errors.length) {
    for (const key of reachability(snapshot).unreachable) {
      errors.push({ key, message: '无法从开局到达：请检查前置闭环和区域门槛。' });
    }
  }

  return { errors, warnings };
}

/** 按可执行波次分列排布，无法到达节点放末列，允许 OR 回边独立绘制。 */
function layoutGraph(snapshot) {
  const result = reachability(snapshot);
  const columns = [...result.waves];

  if (result.unreachable.length) columns.push(result.unreachable);

  const nodes = [];
  let maximumRows = 0;

  columns.forEach(
    /** 每列保持场景顺序，卡片布局不改变地贴依赖或世界坐标。 */
    (keys, column) => {
      maximumRows = Math.max(maximumRows, keys.length);

      keys.forEach(
        /** 固定卡片间距为连线和多行标题预留空间。 */
        (key, row) => nodes.push({ key, x: 32 + column * 250, y: 32 + row * 118 }),
      );
    },
  );

  const saved = snapshot.layout?.positions || {};

  for (const node of nodes) {
    if (
      saved[node.key] &&
      Number.isFinite(saved[node.key].x) &&
      Number.isFinite(saved[node.key].y)
    ) {
      node.x = saved[node.key].x;
      node.y = saved[node.key].y;
    }
  }

  return {
    nodes,
    width: Math.max(
      500,
      columns.length * 250 + 32,
      ...nodes.map(
        /** 作者拖动后的图卡需要完整显示，但不会改变地贴世界坐标。 */
        (node) => node.x + 250,
      ),
    ),
    height: Math.max(
      300,
      maximumRows * 118 + 32,
      ...nodes.map(
        /** 为末行卡片和连线保留边缘空间。 */
        (node) => node.y + 118,
      ),
    ),
  };
}

/** 构建所有前置出边，快捷重排必须同时考虑 AND 与 OR 外部引用。 */
function outgoing(snapshot) {
  const edges = new Map(
    snapshot.pads.map(
      /** 每个节点都保留空出边列表，末端也能参与安全判定。 */
      (pad) => [pad.key, []],
    ),
  );

  for (const pad of snapshot.pads) {
    for (const key of new Set([...pad.all, ...pad.any])) edges.get(key)?.push(pad.key);
  }

  return edges;
}

/** 仅允许单一 AND 入口且无区域／初始开放特殊状态的节点参与快捷拖排。 */
function chainEligible(snapshot, pad) {
  return (
    !!pad &&
    pad.kind !== 'task' &&
    !pad.any.length &&
    pad.all.length <= 1 &&
    !pad.sectionGate &&
    !(snapshot.initialUnlockedStages || []).includes(pad.key)
  );
}

/** 返回选中节点所在的最大安全串行段，在分叉处截断并保留尾端全部外部出口。 */
function serialChain(snapshot, key) {
  const pads = padMap(snapshot);
  const edges = outgoing(snapshot);
  const selected = pads.get(key);

  if (!chainEligible(snapshot, selected)) return [];

  const chain = [key];
  const visited = new Set(chain);
  let current = selected;

  while (current.all.length === 1) {
    const parent = pads.get(current.all[0]);

    if (
      !chainEligible(snapshot, parent) ||
      visited.has(parent.key) ||
      edges.get(parent.key).length !== 1
    )
      break;

    chain.unshift(parent.key);
    visited.add(parent.key);
    current = parent;
  }

  current = selected;

  while (edges.get(current.key).length === 1) {
    const child = pads.get(edges.get(current.key)[0]);

    if (!chainEligible(snapshot, child) || visited.has(child.key) || child.all[0] !== current.key)
      break;

    chain.push(child.key);
    visited.add(child.key);
    current = child;
  }

  return chain;
}

/** 校验选中段确为串行链，重接外部入口和尾端出口，不修改设施及其他身份字段。 */
function reorderChain(snapshot, keys, orderedKeys) {
  const selected = new Set(keys);

  if (
    keys.length < 2 ||
    selected.size !== keys.length ||
    orderedKeys.length !== keys.length ||
    new Set(orderedKeys).size !== keys.length ||
    orderedKeys.some(
      /** 新顺序必须恰好包含原选中段，不允许添加、删除或重复节点。 */
      (key) => !selected.has(key),
    )
  )
    throw new Error('重排必须包含同一组至少两个地贴，且不能重复。');

  const pads = padMap(snapshot);
  const edges = outgoing(snapshot);

  for (const pad of snapshot.pads) {
    if (
      pad.kind === 'task' &&
      [...pad.all, ...pad.any].some(
        /** 快捷重排不能隐式改变只读任务的先后条件。 */
        (parent) => selected.has(parent),
      )
    )
      throw new Error('串行段关联只读提交任务，不能自动重接任务前置。');
  }

  keys.forEach(
    /** 入口只允许在首项，内部不得分支，尾项可以保留段外出口。 */
    (key, index) => {
      const pad = pads.get(key);

      if (!chainEligible(snapshot, pad)) {
        throw new Error('此段含任一前置、区域门槛或初始开放节点，请使用关系图编辑。');
      }

      if (index && (pad.all.length !== 1 || pad.all[0] !== keys[index - 1])) {
        throw new Error('选中地贴不是连续的串行链，请使用关系图编辑。');
      }

      if (
        !index &&
        pad.all.some(
          /** 首项入口不能来自选中段内部，否则重排会切断闭环而掩盖原错误。 */
          (parent) => selected.has(parent),
        )
      )
        throw new Error('选中段入口存在内部回边，不能快捷重排。');

      if (
        index < keys.length - 1 &&
        (edges.get(key).length !== 1 || edges.get(key)[0] !== keys[index + 1])
      ) {
        throw new Error('选中段内部存在外接分支，不能自动重排；请使用关系图编辑。');
      }

      if (
        index === keys.length - 1 &&
        edges.get(key).some(
          /** 尾端只能连接段外后续，不能保留指向内部的回边。 */
          (child) => selected.has(child),
        )
      )
        throw new Error('选中段尾部存在回边，不能快捷重排。');
    },
  );

  const draft = cloneSnapshot(snapshot);
  const nextPads = padMap(draft);
  const entry = [...pads.get(keys[0]).all];
  const oldTail = keys[keys.length - 1];
  const newTail = orderedKeys[orderedKeys.length - 1];

  orderedKeys.forEach(
    /** 卡片保留价格和设施，只有第一项继承原入口，其余依次串联。 */
    (key, index) => {
      nextPads.get(key).all = index ? [orderedKeys[index - 1]] : entry;
    },
  );

  for (const pad of draft.pads) {
    if (selected.has(pad.key)) continue;

    for (const field of ['all', 'any']) {
      pad[field] = pad[field].map(
        /** 所有段外后续等待新尾项，保留原 AND／OR 分组语义。 */
        (key) => (key === oldTail ? newTail : key),
      );
    }
  }

  const validation = validateGraph(draft);

  if (validation.errors.length) throw new Error(validation.errors[0].message);

  return draft;
}

/** 提取白名单外的完整数据，用于拒绝修改身份、设施、门槛或场景元数据。 */
function immutableSnapshot(snapshot) {
  const result = cloneSnapshot(snapshot);

  for (const pad of result.pads) {
    if (pad.kind === 'task') continue;

    for (const field of EDITABLE_FIELDS) delete pad[field];
  }

  delete result.plan;
  delete result.layout;
  delete result.balance;
  delete result.padFocus;

  return result;
}

/** 只输出允许编辑的最小补丁；身份或其它未授权字段变化必须明确拒绝。 */
function diffDraft(base, draft) {
  if (fingerprint(immutableSnapshot(base)) !== fingerprint(immutableSnapshot(draft))) {
    throw new Error('草稿修改了身份、设施、区域门槛或其他只读配置，请重新读取场景。');
  }

  if (base.datasetRoot !== 'mm' && fingerprint(base.plan) !== fingerprint(draft.plan))
    throw new Error('本关尚未接入自定义教程镜头，不能修改教程方案。');

  const changes = [];

  base.pads.forEach(
    /** 保持场景节点顺序和固定字段顺序，便于预览以及原子事务撤销。 */
    (pad, index) => {
      for (const field of EDITABLE_FIELDS) {
        const before = pad[field];
        const after = draft.pads[index][field];

        if (fingerprint(before) === fingerprint(after)) continue;

        changes.push({
          key: pad.key,
          field,
          before: cloneSnapshot(before),
          after: cloneSnapshot(after),
        });
      }
    },
  );

  for (const field of ['plan', 'layout', 'padFocus']) {
    const fallback = field === 'layout' ? { positions: {} } : null;
    const before = base[field] === undefined ? fallback : base[field];
    const after = draft[field] === undefined ? fallback : draft[field];

    if (fingerprint(before) === fingerprint(after)) continue;

    changes.push({
      key: '@level',
      field,
      before: cloneSnapshot(before),
      after: cloneSnapshot(after),
    });
  }

  const balanceBefore = base.balance ?? null;
  const balanceAfter = draft.balance ?? null;

  if (fingerprint(balanceBefore) !== fingerprint(balanceAfter)) {
    if (!supportsBalanceEditing(base))
      throw new Error('当前关卡尚未准备数值作者组件，不能编辑经营数值。');

    changes.push({
      key: '@balance',
      field: 'rules',
      before: cloneSnapshot(balanceBefore),
      after: cloneSnapshot(balanceAfter),
    });
  }

  if (
    changes.some(
      /** 节点聚焦与数值共用独立作者权限，地贴关系继续只读限制。 */
      (change) =>
        change.key !== '@balance' &&
        !(change.key === '@level' && change.field === 'padFocus' && supportsBalanceEditing(base)),
    ) &&
    (base.editable === false || !supportsEditing(base))
  ) {
    throw new Error('当前关卡的地贴与教程配置只读。');
  }

  return changes;
}

/** 员工目标使用岗位原 ID，影响图中的招聘键必须补上命名空间再判断。 */
function targetAffected(target, affected, facilities) {
  if (!target) return false;

  const key =
    target.kind === 'worker' && !target.id.startsWith('job:') ? `job:${target.id}` : target.id;

  return affected.has(key) || (target.kind === 'facility' && facilities.has(target.id));
}

/** 依据真实元数据列出修改的关联影响，不自动重排教程或臆断经济可玩性。 */
function analyzeImpacts(base, draft) {
  const changes = diffDraft(base, draft);

  const changed = new Set(
    changes
      .filter(
        /** 图卡坐标和整关方案不作为地贴依赖传播来源。 */
        (change) => !['@level', '@balance'].includes(change.key),
      )
      .map(
        /** 费用和标签同样纳入关联复核，避免遗漏任务文案变化。 */
        (change) => change.key,
      ),
  );

  const focusChanged = changes.some(
    /** 节点镜头修改需要实际验证出现与完成时机。 */ (change) =>
      change.key === '@level' && change.field === 'padFocus',
  );

  const planChanged = changes.some(
    /** 教程镜头整表变化需要单独说明，纯布局变化不产生经营提示。 */
    (change) => change.key === '@level' && change.field === 'plan',
  );

  const balanceChanged = changes.some(
    /** 数值变化独立于地贴传播。 */ (change) => change.key === '@balance',
  );

  if (!changed.size && !planChanged && !balanceChanged && !focusChanged) return [];

  const affected = new Set(changed);
  let advanced = true;

  while (advanced) {
    advanced = false;

    for (const pad of [...base.pads, ...draft.pads]) {
      if (
        !affected.has(pad.key) &&
        [...pad.all, ...pad.any].some(
          /** 下游出现时机可能随任意入边变化，需要继续传播复核范围。 */
          (key) => affected.has(key),
        )
      ) {
        affected.add(pad.key);
        advanced = true;
      }
    }
  }

  const metadata = base.metadata || {};
  const facilities = new Set();
  const notices = [];

  if (focusChanged)
    notices.push({
      message: '节点镜头聚焦已修改；请在真实解锁过程中核对地贴出现与物品解锁两个时机。',
    });

  if (balanceChanged)
    notices.push({
      key: '@balance',
      message:
        '经营或升级数值已修改；请重新预览验证客流、售价、升级条件及教程。开局本金不追溯修改已有进度。',
    });

  const plan = draft.plan || metadata.originalPlan;
  const tasks = plan?.tasks || metadata.tutorials || [];

  const events = plan
    ? Object.entries(plan.cameraEvents || {}).map(
        /** 自定义空镜头明确表示静默，不回退到原版事件表。 */
        ([key, cue]) => ({ key, targets: cue?.targets || [] }),
      )
    : metadata.cameraEvents || [];

  if (planChanged) {
    notices.push({
      key: '@level',
      message: '教程镜头方案已调整；任务顺序、动作、展示入口和检查点需预览验证。',
    });
  }

  for (const pad of base.pads) {
    if (affected.has(pad.key)) {
      for (const id of pad.stationIds || []) facilities.add(id);
    }
  }

  for (const task of tasks) {
    if (targetAffected(task.target, affected, facilities)) {
      notices.push({
        key: task.target.id,
        message: `教程“${task.name || task.id}”的目标开放时机可能变化；任务顺序不会自动调整。`,
      });
    }
  }

  for (const event of events) {
    if (!event.targets?.length) continue;

    if (
      affected.has(event.key) ||
      event.targets.some(
        /** 固定镜头可能由变化事件触发，也可能拍向变化后的下游地贴或设施。 */
        (target) => targetAffected(target, affected, facilities),
      )
    ) {
      notices.push({
        key: event.key,
        message: '此事件有关联的固定镜头，请复核目标出现时机；不会自动改镜头。',
      });
    }
  }

  for (const slot of metadata.customerSlots || []) {
    if (affected.has(slot.stage)) {
      notices.push({ key: slot.stage, message: `顾客槽 ${slot.id} 的激活时机可能变化。` });
    }
  }

  if ((changed.size && metadata.completionAllPads) || affected.has(metadata.completionStageId)) {
    notices.push({
      key: metadata.completionStageId,
      message: '通关相关地贴时机或费用已变化，请从独立新档验证终点。',
    });
  }

  const upgrades = metadata.upgradeRules;

  for (const owner of upgrades?.factories || []) {
    if (affected.has(owner.stageId)) {
      notices.push({
        key: owner.stageId,
        message: `设施 ${owner.stationId} 的升级入口时机需复核。`,
      });
    }
  }

  for (const job of upgrades?.workers || []) {
    if (affected.has(`job:${job}`)) {
      notices.push({ key: `job:${job}`, message: '员工招聘及其升级入口时机需复核。' });
    }
  }

  if (
    plan?.firstShelf &&
    (affected.has(plan.firstShelf.eventKey) ||
      affected.has(plan.firstShelf.unlessCompletedKey) ||
      plan.firstShelf.cue.targets.some(
        /** 特例独立于建设镜头，只有其真实依赖变化才提示复核。 */
        (target) => targetAffected(target, affected, facilities),
      ))
  ) {
    notices.push({
      key: plan.firstShelf.eventKey,
      message: '首货架自动展示特例的触发或目标时机可能变化。',
    });
  }

  if (!draft.plan) {
    for (const note of metadata.notes || []) notices.push({ message: note });
  }

  notices.push({
    message: '本推演仅验证前置与区域可达性；资金、生产链及教程行为仍须预览验证。',
  });

  return notices;
}

module.exports = {
  supportsEditing,
  supportsBalanceEditing,
  cloneSnapshot,
  fingerprint,
  assertUnchanged,
  validateGraph,
  evaluatePads,
  reachability,
  layoutGraph,
  serialChain,
  reorderChain,
  diffDraft,
  analyzeImpacts,
};
