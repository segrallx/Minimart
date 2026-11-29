'use strict';

const { applyTransaction } = require('./transaction.cjs');

/** 复制场景脚本返回值，避免把引擎对象及共享资源引用传到主进程。 */
function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

/** 只读取真实作者组件；节点引用按当前关卡身份解析，不依靠名称猜测或重建场景。 */
function readGraph() {
  const { director, js, Component } = require('cc');
  const scene = director.getScene();
  const authoringClass = js.getClassByName('LevelAuthoring');
  const padClass = js.getClassByName('UnlockPadAuthoring');

  if (!scene || !authoringClass || !padClass)
    throw new Error('关卡脚本尚未编译完成，请等待 Creator 编译结束后重新读取。');

  const authors = scene.getComponentsInChildren(authoringClass);

  if (authors.length !== 1)
    throw new Error('当前场景必须恰好包含一个关卡编辑入口，请先打开完整的小店场景。');

  const authoring = authors[0];

  if (typeof authoring.getUnlockEditorMetadata !== 'function')
    throw new Error('解锁编排元数据尚未编译完成，请等待 Creator 编译结束后重新读取。');

  const pads = authoring.node.getComponentsInChildren(padClass);
  const byNode = new Map();

  for (const pad of pads) byNode.set(pad.node.uuid, pad);

  /** 跨关卡或失效引用保留为错误标识，交由面板校验显示，不悄悄删除原前置。 */
  function references(nodes) {
    return (nodes || []).map(
      /** 仅认可当前作者入口下的实际节点，避免同名 ID 掩盖失效引用。 */
      (node) => byNode.get(node?.uuid)?.key || `__missing:${node?.uuid || 'null'}`,
    );
  }

  const defaults = authoring.getDefaultDefinition();

  return plain({
    version: 1,
    scene: { uuid: scene.uuid, name: scene.name },
    authoringUuid: authoring.uuid,
    authoringNodeUuid: authoring.node.uuid,
    authoringComponentIndex: authoring.node.getComponents(Component).indexOf(authoring),
    levelId: authoring.levelId,
    datasetRoot: authoring.datasetRoot,
    editable: scene.name === 'Store01_Classic' && authoring.datasetRoot === 'mm',
    plan: authoring.getProgressionPlan(),
    layout: authoring.getEditorLayout(),
    pads: pads.map(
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
        position: {
          x: pad.node.worldPosition.x,
          y: pad.node.worldPosition.y,
          z: pad.node.worldPosition.z,
        },
      }),
    ),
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
async function applyGraph({ base, draft } = {}) {
  return applyTransaction({ base, draft, readGraph, request: localRequest });
}

exports.methods = { readGraph, inspect: readGraph, applyGraph };
