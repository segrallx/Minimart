'use strict';

/** 校验 JSON 记录而不接受数组或空值，后续读取字段不会因畸形输入抛无关异常。 */
function record(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** 在检查字段前拒绝非 JSON 值与循环，避免签名、复制或序列化隐式丢失配置。 */
function pureJson(value, ancestors = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;

  if (typeof value === 'number') return Number.isFinite(value);

  if (!value || typeof value !== 'object' || ancestors.has(value)) return false;

  if (!Array.isArray(value) && Object.prototype.toString.call(value) !== '[object Object]')
    return false;

  ancestors.add(value);

  const valid = Object.values(value).every(
    /** 只沿当前祖先路径判断循环，共享但无环的普通 JSON 对象可以重复序列化。 */
    (child) => pureJson(child, ancestors),
  );

  ancestors.delete(value);

  return valid;
}

/** 检查编辑器方案的目标、商品、动作和时序，未配置方案明确沿用原版。 */
function validateProgressionPlan(plan, definition) {
  if (plan === undefined || plan === null) return [];

  const errors = [];

  if (!record(plan)) return ['教程镜头方案必须为 JSON 对象或空值。'];

  if (!pureJson(plan))
    return ['教程镜头方案必须为纯 JSON 数据，不能含无效数值、空缺值或循环引用。'];

  if (plan.version !== 1) errors.push('教程镜头方案版本必须为 1。');

  if (typeof plan.id !== 'string' || !plan.id.trim()) errors.push('方案 ID 不能为空。');

  if (typeof plan.name !== 'string' || !plan.name.trim()) errors.push('方案名称不能为空。');

  const stages = new Set(definition.stages.map(/** 建设事件使用阶段原 ID。 */ (stage) => stage.id));
  const jobs = new Set(definition.jobs.map(/** 岗位目标使用原招聘 ID。 */ (job) => job.id));

  const pads = new Set([
    ...stages,
    ...Array.from(jobs, /** 招聘事件独立命名。 */ (id) => `job:${id}`),
  ]);

  const facilities = new Map(
    definition.stations.map(
      /** 验证目标必须存在于当前店铺设施表。 */ (station) => [station.id, station],
    ),
  );

  const products = new Set(Object.keys(definition.productCatalog || {}));

  for (const station of definition.stations) {
    if (station.product) products.add(station.product);

    for (const product of Object.keys(station.recipe || {})) products.add(product);
  }

  /** 目标类型和唯一 ID 必须相符，坐标与交互锚点只能使用有限的原生表示。 */
  function target(value, label) {
    if (!record(value) || typeof value.id !== 'string' || !value.id) {
      errors.push(`${label}缺少有效目标。`);

      return;
    }

    const exists =
      value.kind === 'pad'
        ? pads.has(value.id)
        : value.kind === 'facility'
          ? facilities.has(value.id)
          : value.kind === 'worker'
            ? jobs.has(value.id)
            : value.kind === 'player'
              ? value.id === 'player'
              : value.kind === 'landmark'
                ? value.id === (definition.completionStageId || 'nextMart') ||
                  !!definition.cameraLandmarks?.[value.id]
                : false;

    if (!exists) errors.push(`${label}引用了不存在或类型不符的目标：${value.id}。`);

    if (
      value.anchor !== undefined &&
      !['usePoint', 'inputPoint', 'outputPoint'].includes(value.anchor)
    )
      errors.push(`${label}的交互锚点无效。`);

    if (value.includeCompleted !== undefined && typeof value.includeCompleted !== 'boolean')
      errors.push(`${label}的完成后聚焦开关必须为布尔值。`);

    if (
      value.sourcePoint !== undefined &&
      (!record(value.sourcePoint) ||
        !['x', 'y', 'z'].every(
          /** 原定位点必须完整包含三轴有限坐标。 */ (axis) =>
            Number.isFinite(value.sourcePoint[axis]),
        ))
    )
      errors.push(`${label}的原定位点必须包含有限的 x、y、z。`);
  }

  /** 时间和景别必须可执行；零延迟允许立即展示，混合与展示时长必须大于零。 */
  function timing(value, label) {
    if (!record(value)) {
      errors.push(`${label}缺少展示参数。`);

      return;
    }

    for (const key of ['delay', 'duration', 'blend', 'lensScale']) {
      if (!Number.isFinite(value[key]) || (key === 'delay' ? value[key] < 0 : value[key] <= 0))
        errors.push(`${label}的 ${key} 必须为${key === 'delay' ? '非负' : '正'}有限数值。`);
    }

    if (!['native-in', 'smooth'].includes(value.ease)) errors.push(`${label}的缓动方式无效。`);
  }

  /** 展示对象必须显式给出目标，空值才表示禁用，空目标不能伪装成有效镜头。 */
  function cue(value, label, nullable = true) {
    if (value === null && nullable) return;

    timing(value, label);

    if (!record(value) || !Array.isArray(value.targets) || !value.targets.length) {
      errors.push(`${label}至少需要一个镜头目标。`);

      return;
    }

    value.targets.forEach(
      /** 多目标按作者列表依次检查并保留播放顺序。 */ (item, index) =>
        target(item, `${label}目标 ${index + 1}`),
    );
  }

  const taskIds = new Set();

  const actions = [
    'unlock',
    'hire',
    'pickup',
    'stock',
    'queue',
    'checkout',
    'input',
    'cash',
    'capacity',
  ];

  if (!Array.isArray(plan.tasks)) errors.push('教程任务必须为列表。');
  else
    plan.tasks.forEach(
      /** 每个任务使用稳定 ID；顺序、动作、三种镜头入口分别验证。 */
      (task, index) => {
        const label = `教程第 ${index + 1} 项`;

        if (!record(task)) {
          errors.push(`${label}必须为对象。`);

          return;
        }

        if (typeof task.id !== 'string' || !task.id.trim() || taskIds.has(task.id))
          errors.push(`${label}的任务 ID 为空或重复。`);

        taskIds.add(task.id);

        if (typeof task.name !== 'string' || !task.name.trim() || typeof task.label !== 'string')
          errors.push(`${label}的名称与显示文案无效。`);

        if (!actions.includes(task.action)) errors.push(`${label}的任务动作无效。`);

        target(task.target, `${label}行为`);

        if (!Number.isFinite(task.activationDelay) || task.activationDelay < 0)
          errors.push(`${label}的切步延迟必须为非负有限数值。`);

        if (['pickup', 'stock', 'input'].includes(task.action) && !products.has(task.product))
          errors.push(`${label}引用了不存在的商品。`);

        if (
          task.action === 'cash' &&
          (!Number.isFinite(task.cashThreshold) || task.cashThreshold < 0)
        )
          errors.push(`${label}的现金门槛必须为非负有限数值。`);

        if (
          task.action === 'capacity' &&
          (!Number.isInteger(task.capacityLevel) || task.capacityLevel < 1)
        )
          errors.push(`${label}的升级目标等级必须为正整数。`);

        if (
          task.action === 'capacity' &&
          task.upgradeId !== undefined &&
          (typeof task.upgradeId !== 'string' || !task.upgradeId)
        )
          errors.push(`${label}的升级项目 ID 无效。`);

        if (record(task.target) && typeof task.target.id === 'string') {
          if (
            task.action === 'unlock' &&
            (task.target.kind !== 'pad' || !stages.has(task.target.id))
          )
            errors.push(`${label}建造动作必须指向建设地贴。`);

          if (
            task.action === 'hire' &&
            !(
              (task.target.kind === 'pad' &&
                task.target.id.startsWith('job:') &&
                jobs.has(task.target.id.slice(4))) ||
              (task.target.kind === 'worker' && jobs.has(task.target.id))
            )
          )
            errors.push(`${label}招聘动作必须指向招聘地贴或员工。`);

          if (['pickup', 'stock', 'input'].includes(task.action) && task.target.kind !== 'facility')
            errors.push(`${label}劳动动作必须指向设施。`);

          if (
            ['queue', 'checkout'].includes(task.action) &&
            (task.target.kind !== 'facility' || facilities.get(task.target.id)?.kind !== 'cashier')
          )
            errors.push(`${label}排队或收银动作必须指向收银台。`);

          if (task.action === 'cash' && task.target.kind !== 'player')
            errors.push(`${label}现金动作必须指向玩家。`);

          if (
            task.action === 'capacity' &&
            !['player', 'worker', 'facility'].includes(task.target.kind)
          )
            errors.push(`${label}升级动作必须指向玩家、员工或设施拥有者。`);
        }

        cue(task.auto, `${label}自动展示`);
        cue(task.manual, `${label}手动聚焦`);

        if (task.reminder !== null) {
          if (
            !record(task.reminder) ||
            !Number.isFinite(task.reminder.after) ||
            task.reminder.after < 0
          )
            errors.push(`${label}的超时提醒等待时间无效。`);

          cue(task.reminder?.cue, `${label}超时提醒`, false);
        }
      },
    );

  if (plan.firstShelf !== null) {
    const rule = plan.firstShelf;

    if (
      !record(rule) ||
      !pads.has(rule.eventKey) ||
      !taskIds.has(rule.taskId) ||
      !pads.has(rule.unlessCompletedKey)
    )
      errors.push('首货架特例必须引用本关事件、有效任务 ID 和完成抑制地贴。');

    cue(rule?.cue, '首货架特例', false);
  }

  if (!record(plan.cameraEvents)) errors.push('建设与招聘镜头必须为事件映射。');
  else
    for (const key of Object.keys(plan.cameraEvents)) {
      if (!pads.has(key)) errors.push(`镜头事件不存在：${key}。`);

      cue(plan.cameraEvents[key], `事件 ${key} 展示`);
    }

  if (plan.upgradeCue !== null) timing(plan.upgradeCue, '升级展示');

  return errors;
}

/** 检查纯 JSON 值，拒绝循环、非有限数字、访问器和会在序列化时悄悄丢失的数据。 */
function jsonIssue(value, path = '方案', ancestors = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return null;

  if (typeof value === 'number') return Number.isFinite(value) ? null : `${path}包含非有限数值。`;

  if (typeof value !== 'object') return `${path}必须为纯 JSON 数据。`;

  if (ancestors.has(value)) return `${path}包含循环引用。`;

  const prototype = Object.getPrototypeOf(value);

  if (!Array.isArray(value) && prototype && prototype.constructor?.name !== 'Object')
    return `${path}必须为纯 JSON 对象。`;

  if (Object.getOwnPropertySymbols(value).length) return `${path}不能包含符号属性。`;

  ancestors.add(value);

  for (const key of Object.keys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);

    if (!descriptor || !Object.hasOwn(descriptor, 'value')) return `${path}不能包含访问器属性。`;

    const error = jsonIssue(descriptor.value, `${path}.${key}`, ancestors);

    if (error) return error;
  }

  ancestors.delete(value);

  return null;
}

/** 将场景已验证的只读元数据适配为运行校验结构，不维护第二份原版教程或镜头表。 */
function validationDefinition(snapshot) {
  const metadata = snapshot.metadata || {};

  return {
    stages: snapshot.pads
      .filter(
        /** 建设与招聘使用独立命名空间，不能互相冒充行为目标。 */
        (pad) => pad?.kind === 'build',
      )
      .map(
        /** 校验只需要真实阶段身份，不复制费用或世界坐标。 */
        (pad) => ({ id: pad.key }),
      ),
    jobs: snapshot.pads
      .filter(
        /** 招聘键转换回运行层员工 ID。 */
        (pad) => pad?.kind === 'hire' && typeof pad.key === 'string',
      )
      .map(
        /** 前缀属于地贴命名空间，员工目标自身保留原 ID。 */
        (pad) => ({ id: pad.key.replace(/^job:/, '') }),
      ),
    stations: metadata.facilities || [],
    productCatalog: Object.fromEntries(
      (metadata.productIds || []).map(
        /** 商品目录只用于存在性校验，价格和产速仍由运行时唯一配置提供。 */
        (id) => [id, {}],
      ),
    ),
    completionStageId: metadata.completionStageId,
    cameraLandmarks: Object.fromEntries(
      (metadata.landmarks || []).map(
        /** 真实 landmark 键由关卡只读元数据给出，作者不能新增伪目标。 */
        (id) => [id, {}],
      ),
    ),
  };
}

/** 与运行层使用同一方案字段和验证语义，在事务写入前把错误显示到面板。 */
function validatePlan(snapshot) {
  if (snapshot.plan === undefined || snapshot.plan === null) return [];

  const invalidJson = jsonIssue(snapshot.plan);

  const errors = invalidJson
    ? [invalidJson]
    : validateProgressionPlan(snapshot.plan, validationDefinition(snapshot));

  return errors.map(
    /** 整关规则统一定位到作者组件，地贴卡片错误仍由主模型定位。 */
    (message) => ({ key: '@level', message }),
  );
}

/** 图卡位置只接受本关稳定键和非负有限坐标，不能借布局编辑改动实际地贴位置。 */
function validateLayout(snapshot) {
  if (snapshot.layout === undefined) return [];

  const layout = snapshot.layout;
  const errors = [];
  const invalidJson = jsonIssue(layout, '图卡布局');

  if (invalidJson) return [{ key: '@level', message: invalidJson }];

  if (
    !record(layout) ||
    Object.keys(layout).some(
      /** 布局容器只保存图卡坐标，不允许混入场景、节点或其它运行参数。 */
      (key) => key !== 'positions',
    ) ||
    !record(layout.positions)
  ) {
    return [{ key: '@level', message: '图卡布局必须为仅包含 positions 对象的配置。' }];
  }

  const keys = new Set(
    snapshot.pads.map(
      /** 只有真实建设和招聘卡片可以保存位置。 */
      (pad) => pad?.key,
    ),
  );

  for (const [key, point] of Object.entries(layout.positions)) {
    if (!keys.has(key)) errors.push({ key, message: `图卡布局引用了不存在的地贴：${key}。` });

    if (
      !record(point) ||
      Object.keys(point).length !== 2 ||
      !['x', 'y'].every(
        /** 保留二维编辑器坐标，零值有效且不接受字符串或实际世界 Z。 */
        (axis) => Number.isFinite(point[axis]) && point[axis] >= 0,
      )
    ) {
      errors.push({ key, message: '图卡位置必须只包含非负有限的 x、y 坐标。' });
    }
  }

  return errors;
}

module.exports = { validatePlan, validateLayout, validateProgressionPlan, validationDefinition };
