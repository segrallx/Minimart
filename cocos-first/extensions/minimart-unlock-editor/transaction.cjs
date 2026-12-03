'use strict';

const model = require('./model.cjs');
const { prepareBalanceChanges } = require('./balance-transaction.cjs');

const FIELD_NAMES = Object.freeze({
  all: 'prerequisites',
  any: 'prerequisitesAny',
  cost: 'cost',
  label: 'label',
});

const LEVEL_FIELDS = Object.freeze({
  plan: 'progressionPlanJson',
  layout: 'editorLayoutJson',
});

/** 原生 dump 含数组元素类型等信息，整份复制才能保持 Inspector 的序列化契约。 */
function copy(value) {
  return JSON.parse(JSON.stringify(value));
}

/** 已登记关卡使用各自数据根写入，其他场景即便伪造 editable 也不能越过身份限制。 */
function assertEditable(snapshot) {
  if (
    !(snapshot?.editable && model.supportsEditing(snapshot)) &&
    !model.supportsBalanceEditing(snapshot)
  )
    throw new Error('当前关卡只读，或尚未准备数值作者组件。');
}

/** 将模型校验中的明确错误合并展示，警告仍留给作者判断经营和教程影响。 */
function assertValid(snapshot) {
  const result = model.validateGraph(snapshot);

  if (result.errors.length)
    throw new Error(
      result.errors.map(/** 保留每条错误的定位说明。 */ (issue) => issue.message).join('\n'),
    );
}

/** 提取实际查询结果中的组件 UUID，兼容原生 UUID 字段自身也是属性 dump 的形式。 */
function componentUuid(component) {
  const value = component?.value?.uuid;

  return typeof value === 'string' ? value : value?.value;
}

/** 只比较实际属性值；Node[] 元素的 Inspector 提示与显示元数据不参与冲突判断。 */
function effectiveValue(dump) {
  if (dump.isArray && Array.isArray(dump.value))
    return dump.value.map(/** 逐项提取节点引用或标量值，不保留元素编辑器元数据。 */ effectiveValue);

  if (dump.type === 'cc.Node') return dump.value?.uuid;

  if (dump.value && typeof dump.value === 'object')
    return Object.fromEntries(
      Object.entries(dump.value).map(
        /** 结构化数值对象只比较各子属性的实际值，忽略 Inspector 提示和类型元数据。 */
        ([key, entry]) => [
          key,
          entry && typeof entry === 'object' && Object.hasOwn(entry, 'value')
            ? effectiveValue(entry)
            : entry,
        ],
      ),
    );

  return dump.value;
}

/** 使用模型的规范对象排序比较有效值，避免属性顺序或无关 dump 元数据造成误判。 */
function sameValue(left, right) {
  return model.fingerprint(effectiveValue(left)) === model.fingerprint(effectiveValue(right));
}

/** 每次操作都核对组件身份与字段存在性，不向已替换组件或陈旧索引写入原值。 */
function fieldFromNode(node, change) {
  const component = node?.__comps__?.[change.componentIndex];

  if (componentUuid(component) !== change.componentUuid)
    throw new Error(`地贴组件已被外部修改：${change.label}，请重新读取。`);

  const dump = component.value[change.field];

  if (!dump || !Object.hasOwn(dump, 'value'))
    throw new Error(`无法读取地贴字段：${change.label} / ${change.field}`);

  return dump;
}

/** 写入和恢复之前都重新读取当前字段，防止跨消息等待时吞掉 Inspector 的外部修改。 */
async function currentDump(request, change) {
  return fieldFromNode(await request('scene', 'query-node', change.uuid), change);
}

/** 用真实 Node[] dump 的元素类型构建引用，空数组只在存在明确 cc.Node 类型时才能扩充。 */
function referenceDump(original, keys, pads) {
  if (!original.isArray || !Array.isArray(original.value))
    throw new Error('Creator 返回的前置字段不是节点数组，请重新读取关卡。');

  const template = original.value[0] || original.elementTypeData;
  const type = template?.type || original.type;

  if (type !== 'cc.Node') throw new Error('无法确认前置数组的节点类型，已取消应用。');

  const result = copy(original);

  result.value = keys.map(
    /** 每条边写入真实节点 UUID，招聘命名空间只用于模型键，不进入 Node 引用。 */
    (key) => {
      const target = pads.get(key);

      if (!target) throw new Error(`前置地贴不存在：${key}`);

      const element = template ? copy(template) : { type };

      element.value = { uuid: target.nodeUuid };

      return element;
    },
  );

  return result;
}

/** 写入前收齐全部原值并核对组件身份，避免读到一半才发现引用已被外部替换。 */
async function prepareChanges(base, changes, request) {
  const byKey = new Map(
    base.pads.map(/** 建立稳定键到真实作者节点的索引。 */ (pad) => [pad.key, pad]),
  );

  const dumps = new Map();
  const prepared = [];

  for (const change of changes) {
    if (change.key === '@level' && change.field === 'padFocus') {
      const keys = new Set([
        ...Object.keys(change.before || {}),
        ...Object.keys(change.after || {}),
      ]);

      for (const key of keys) {
        const pad = byKey.get(key);
        const rule = change.after?.[key];

        if (!pad || pad.kind === 'task') throw new Error(`节点镜头引用不存在的建设或招聘：${key}`);

        if (!dumps.has(pad.nodeUuid))
          dumps.set(pad.nodeUuid, await request('scene', 'query-node', pad.nodeUuid));

        const values = {
          focusOverride: !!rule,
          ...(rule ? { focusOnAppear: rule.appear, focusOnUnlock: rule.unlock } : {}),
        };

        for (const [field, value] of Object.entries(values)) {
          const identity = {
            componentIndex: pad.componentIndex,
            componentUuid: pad.componentUuid,
            label: pad.label,
            field,
          };

          const original = fieldFromNode(dumps.get(pad.nodeUuid), identity);
          const after = { ...copy(original), value };

          if (sameValue(original, after)) continue;

          prepared.push({
            ...identity,
            uuid: pad.nodeUuid,
            path: `__comps__.${pad.componentIndex}.${field}`,
            before: copy(original),
            after,
          });
        }
      }

      continue;
    }

    if (change.key === '@balance' && change.field === 'rules') {
      prepared.push(
        ...(await prepareBalanceChanges(base, change.after, request, fieldFromNode, sameValue)),
      );

      continue;
    }

    const level = change.key === '@level';

    const pad = level
      ? {
          nodeUuid: base.authoringNodeUuid,
          componentUuid: base.authoringUuid,
          componentIndex: base.authoringComponentIndex,
          label: '教程镜头与图布局',
        }
      : byKey.get(change.key);

    const field = (level ? LEVEL_FIELDS : FIELD_NAMES)[change.field];

    if (!pad || !field || !pad.nodeUuid)
      throw new Error('草稿含有不允许修改的字段，或缺少作者组件身份。');

    if (!dumps.has(pad.nodeUuid))
      dumps.set(pad.nodeUuid, await request('scene', 'query-node', pad.nodeUuid));

    const identity = {
      componentIndex: pad.componentIndex,
      componentUuid: pad.componentUuid,
      label: pad.label,
      field,
    };

    const original = fieldFromNode(dumps.get(pad.nodeUuid), identity);

    const after =
      change.field === 'all' || change.field === 'any'
        ? referenceDump(original, change.after, byKey)
        : {
            ...copy(original),
            value: level
              ? change.field === 'plan' && change.after === null
                ? ''
                : JSON.stringify(change.after)
              : change.after,
          };

    prepared.push({
      ...identity,
      uuid: pad.nodeUuid,
      path: `__comps__.${pad.componentIndex}.${field}`,
      before: copy(original),
      after,
    });
  }

  return prepared;
}

/** 只通过 Editor 属性消息写入，关闭逐字段自动记录，由显式多节点录制合并一次撤销。 */
async function setDump(request, change, dump) {
  const result = await request('scene', 'set-property', {
    uuid: change.uuid,
    path: change.path,
    dump,
    record: false,
  });

  if (result === false) throw new Error(`Creator 拒绝写入字段：${change.path}`);
}

/** 失败后主动恢复所有已尝试的字段；取消撤销记录本身不等于回滚场景。 */
async function restoreChanges({ attempted, request, readGraph, base, undoId, cause }) {
  const failures = [];

  for (const change of [...attempted].reverse()) {
    try {
      const current = await currentDump(request, change);

      if (sameValue(current, change.before)) continue;

      if (!sameValue(current, change.after)) {
        failures.push(`恢复冲突，已保留外部修改：${change.label} / ${change.field}`);

        continue;
      }

      await setDump(request, change, change.before);
    } catch (error) {
      failures.push(error.message);
    }
  }

  try {
    model.assertUnchanged(base, await readGraph());
  } catch (error) {
    failures.push(error.message);
  }

  try {
    if ((await request('scene', 'cancel-recording', undoId)) === false)
      failures.push('Creator 未能取消本次撤销记录');
  } catch (error) {
    failures.push(error.message);
  }

  if (failures.length)
    throw new Error(
      `应用失败：${cause.message}\n恢复未完全确认，请勿保存场景：\n${failures.join('\n')}`,
    );

  throw new Error(`应用失败，已恢复应用前的场景：${cause.message}`);
}

/** 在完整快照未变更的前提下批量应用草稿，读回不符或中途失败都显式恢复原值。 */
async function applyTransaction({ base, draft, readGraph, request }) {
  assertEditable(base);
  assertEditable(draft);
  assertValid(draft);
  const changes = model.diffDraft(base, draft);
  const fresh = await readGraph();

  model.assertUnchanged(base, fresh);

  if (!changes.length) return fresh;

  const prepared = await prepareChanges(base, changes, request);

  // 读取属性 dump 可能跨越多个事件循环，录制前再次确认整张关卡没有被 Inspector 修改。
  model.assertUnchanged(base, await readGraph());
  const uuids = [...new Set(prepared.map(/** 合并同节点的多个属性修改。 */ (item) => item.uuid))];

  const undoId = await request('scene', 'begin-recording', uuids, {
    auto: false,
    tag: '调整关卡配置',
  });

  if (typeof undoId !== 'string' || !undoId)
    throw new Error('Creator 未能建立撤销记录，场景尚未修改。');

  const attempted = [];

  try {
    for (const change of prepared) {
      const current = await currentDump(request, change);

      if (!sameValue(current, change.before))
        throw new Error(`地贴字段已被外部修改，本次未写入：${change.label} / ${change.field}`);

      // 消息可能在修改后抛错，因此发送前即纳入恢复范围。
      attempted.push(change);
      await setDump(request, change, change.after);
    }

    const applied = await readGraph();

    model.assertUnchanged(draft, applied);

    // Creator 的消息包装可能不透传底层布尔值；异常或显式 false 才表示提交失败。
    if ((await request('scene', 'end-recording', undoId)) === false)
      throw new Error('Creator 未能提交本次撤销记录');

    return applied;
  } catch (cause) {
    return restoreChanges({ attempted, request, readGraph, base, undoId, cause });
  }
}

module.exports = { applyTransaction, assertEditable, assertValid, referenceDump };
