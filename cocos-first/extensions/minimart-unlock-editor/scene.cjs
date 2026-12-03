'use strict';

const { applyTransaction } = require('./transaction.cjs');

/** 复制场景脚本返回值，避免把引擎对象及共享资源引用传到主进程。 */
function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

/** 世界矩阵重算可产生末位浮点抖动；只规范只读坐标，费用和经营参数仍逐字比较。 */
function positionOf(node) {
  return Object.fromEntries(
    ['x', 'y', 'z'].map(
      /** 百万分之一单位远小于编辑精度，消除场景消息往返造成的伪冲突。 */
      (axis) => [axis, Number(node.worldPosition[axis].toFixed(6))],
    ),
  );
}

/** 只读取真实作者组件；节点引用按当前关卡身份解析，不依靠名称猜测或重建场景。 */
function readGraph() {
  const { director, js, Component } = require('cc');
  const scene = director.getScene();
  const authoringClass = js.getClassByName('LevelAuthoring');
  const padClass = js.getClassByName('UnlockPadAuthoring');
  const taskClass = js.getClassByName('DeliveryTaskAuthoring');

  if (!scene || !authoringClass || !padClass)
    throw new Error('关卡脚本尚未编译完成，请等待 Creator 编译结束后重新读取。');

  const authors = scene.getComponentsInChildren(authoringClass);

  if (authors.length !== 1)
    throw new Error('当前场景必须恰好包含一个关卡编辑入口，请先打开完整的关卡场景。');

  const authoring = authors[0];

  if (typeof authoring.getUnlockEditorMetadata !== 'function')
    throw new Error('解锁编排元数据尚未编译完成，请等待 Creator 编译结束后重新读取。');

  const pads = authoring.node.getComponentsInChildren(padClass);

  const tasks = taskClass
    ? authoring.node.getComponentsInChildren(taskClass).filter(
        /** 只接收真实提交任务，旧场景及未完成编译的组件不会伪装成任务。 */
        (task) => Boolean(task.taskId),
      )
    : [];

  const byNode = new Map();

  for (const entry of [...pads, ...tasks]) byNode.set(entry.node.uuid, entry);

  /** 跨关卡或失效引用保留为错误标识，交由面板校验显示，不悄悄删除原前置。 */
  function references(nodes) {
    return (nodes || []).map(
      /** 仅认可当前作者入口下的实际节点，避免同名 ID 掩盖失效引用。 */
      (node) => byNode.get(node?.uuid)?.key || `__missing:${node?.uuid || 'null'}`,
    );
  }

  const defaults = authoring.getDefaultDefinition();

  const balanceData =
    typeof authoring.getBalanceEditorData === 'function' ? authoring.getBalanceEditorData() : null;

  const balanceScenes = {
    Store01_Classic: 'mm',
    Store01_Big: 'mm/big-store1',
    Store03_Portrait: 'mm/store03',
    Store13_Cross: 'mm/store13',
    Store01_Wenxiong: 'mm/wenxiong1',
    Store01_Yiquan: 'mm/yiquan1',
  };

  return plain({
    version: 1,
    scene: { uuid: scene.uuid, name: scene.name },
    authoringUuid: authoring.uuid,
    authoringNodeUuid: authoring.node.uuid,
    authoringComponentIndex: authoring.node.getComponents(Component).indexOf(authoring),
    levelId: authoring.levelId,
    datasetRoot: authoring.datasetRoot,
    ...(typeof authoring.getPadFocusEditorData === 'function'
      ? authoring.getPadFocusEditorData()
      : {}),
    ...(balanceData
      ? {
          ...balanceData,
          balanceEditable:
            !!balanceData.balanceAuthoring && balanceScenes[scene.name] === authoring.datasetRoot,
          balanceNativeCapacity: defaults.balance?.player?.capacity == null,
        }
      : {}),
    editable:
      (scene.name === 'Store01_Classic' && authoring.datasetRoot === 'mm') ||
      (scene.name === 'Store01_Wenxiong' && authoring.datasetRoot === 'mm/wenxiong1') ||
      (scene.name === 'Store01_Yiquan' && authoring.datasetRoot === 'mm/yiquan1'),
    plan: authoring.getProgressionPlan(),
    layout: authoring.getEditorLayout(),
    pads: [
      ...pads.map(
        /** 保留真实节点及组件身份，应用时可检测外部替换、删改和跨场景操作。 */
        (pad) => ({
          key: pad.key,
          nodeUuid: pad.node.uuid,
          componentUuid: pad.uuid,
          componentIndex: pad.node.getComponents(Component).indexOf(pad),
          kind: pad.kind === 1 ? 'hire' : 'build',
          label: pad.label,
          cost: pad.cost,
          all: references(pad.prerequisites),
          any: references(pad.prerequisitesAny),
          stationIds: [...pad.stationIds],
          ...(pad.hasSectionGate
            ? {
                sectionGate: {
                  sectionId: pad.sectionGateSectionId,
                  expansionId: pad.sectionGateExpansionId,
                },
              }
            : {}),
          position: positionOf(pad.node),
        }),
      ),
      ...tasks.map(
        /** 任务参与依赖图并保留真实身份，任务自身规则仍在原生组件中编辑。 */
        (task) => ({
          key: task.key,
          nodeUuid: task.node.uuid,
          componentUuid: task.uuid,
          componentIndex: task.node.getComponents(Component).indexOf(task),
          kind: 'task',
          label: task.label,
          cost: 0,
          all: [...task.requires],
          any: [],
          stationIds: [],
          delivery: { product: task.product, amount: task.amount },
          position: positionOf(task.node),
        }),
      ),
    ],
    initialUnlockedStages: [...authoring.initialUnlockedStages],
    sectionTiles: defaults.sectionTiles || [],
    metadata: authoring.getUnlockEditorMetadata(),
  });
}

/** 固定映射事务需要的原生接口，确保手动录制选项不被跨进程消息包装丢弃。 */
function localRequest(channel, message, ...args) {
  if (channel !== 'scene') throw new Error('解锁编排事务不允许访问其他消息通道。');

  switch (message) {
    case 'query-node':
      return cce.Node.queryDump(args[0]);

    case 'set-property': {
      const { uuid, path, dump, record } = args[0];

      return cce.Node.setProperty(uuid, path, dump, record);
    }

    case 'begin-recording':
      return cce.SceneFacadeManager.beginRecording(args[0], args[1]);

    case 'end-recording':
      return cce.SceneFacadeManager.endRecording(args[0]);

    case 'cancel-recording':
      return cce.SceneFacadeManager.cancelRecording(args[0]);

    default:
      throw new Error(`解锁编排事务不允许执行此消息：${message}`);
  }
}

/** 同一次场景脚本执行中完成固定字段事务，复用快照防陈旧、冲突保护及恢复逻辑。 */
async function applyGraph(input = {}) {
  const { base, draft } = typeof input === 'string' ? JSON.parse(input) : input;

  return applyTransaction({ base, draft, readGraph, request: localRequest });
}

exports.methods = { readGraph, inspect: readGraph, applyGraph };
