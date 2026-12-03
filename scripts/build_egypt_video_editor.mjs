// 通过当前worktree的Creator构建独立视频地编，所有场景与引用均由Editor创建保存。
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sceneUrl = 'db://assets/scenes/Store1201_Video.scene';

/** 校验真实工程路径和业务结果，拒绝把新院落写入其它会话。 */
async function call(name, args) {
  const response = await fetch(process.env.MINIMART_IMPORT_MCP || 'http://127.0.0.1:3005/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: Date.now(),
      method: 'tools/call',
      params: { name, arguments: args },
    }),
    signal: AbortSignal.timeout(120000),
  });

  const rpc = await response.json();

  if (rpc.error) throw new Error(JSON.stringify(rpc.error));

  const result = JSON.parse(
    rpc.result.content.find(/** 只解析工具返回的业务文本。 */ (item) => item.type === 'text').text,
  );

  if (!result.success || result.project !== path.join(root, 'cocos-first'))
    throw new Error(JSON.stringify(result));

  return result.data;
}

/** 只在当前场景按完整具名层级查找，不沿用旧会话临时UUID。 */
function find(node, name) {
  if (node.name === name) return node;

  for (const child of node.children || []) {
    const result = find(child, name);

    if (result) return result;
  }

  return null;
}

/** 自定义组件使用Creator实际类标识和实例UUID执行Editor方法。 */
async function component(node) {
  const info = await call('cocos_node', { action: 'info', node });

  return call('cocos_component', { action: 'info', node, componentType: info.components[0].type });
}

/** 把普通JSON读成原生作者方法的输入，不写场景序列化和资源meta。 */
async function json(relative) {
  return JSON.parse(await fs.readFile(path.join(root, relative), 'utf8'));
}

await call('cocos_editor', { action: 'project_info' });
await call('cocos_scene', { action: 'open', scenePath: sceneUrl });
const tree = await call('cocos_scene', { action: 'hierarchy' });
const author = find(tree, '关卡编辑 · Level');

if (!author) throw new Error('请先通过Creator复制1201场景');

if (author.children.length && !process.argv.includes('--rebuild'))
  throw new Error('场景已存在；重建须显式传--rebuild，日常编辑直接在Creator保存');

// 显式重建先从已提交生成器恢复完整输入，不能依赖忽略目录里上一次留下的临时地图。
await import('./generate_egypt_video_level.mjs');

await call('cocos_asset', {
  action: 'refresh',
  folder: 'db://assets/resources/mm/unity-egypt1201-video',
});

const a = await component(author.uuid);

const asset = await call('cocos_asset', {
  action: 'query_uuid',
  url: 'db://assets/resources/mm/unity-egypt1201-video/level-definition.json',
});

for (const [property, propertyType, value] of [
  ['baseDefinition', 'asset', asset.uuid],
  ['datasetRoot', 'string', 'mm/unity-egypt1201-video'],
  ['progressionPlanJson', 'string', ''],
])
  await call('cocos_component', {
    action: 'set_property',
    node: author.uuid,
    componentType: a.componentType,
    property,
    propertyType,
    value,
  });

const map = await json('temp/egypt-video/native-map.json');

await call('cocos_scene', {
  action: 'execute_method',
  uuid: a.properties.uuid.value,
  name: 'buildDefaultLayout',
  args: [JSON.stringify(map)],
});

const palette = {};

for (const color of ['gold', 'white', 'blue', 'green', 'red', 'sand', 'stone', 'dark', 'wood'])
  palette[color] = (
    await call('cocos_asset', {
      action: 'query_uuid',
      url: `db://assets/editor-models-unity1201/Video-${color}.mtl`,
    })
  ).uuid;

const definition = await json(
  'cocos-first/assets/resources/mm/unity-egypt1201-video/level-definition.json',
);

const ritualNode = await call('cocos_node', {
  action: 'create',
  parent: author.uuid,
  name: '09 祭台加工与东侧运棺（作者节点）',
  nodeType: '3D',
  components: ['RitualAuthoring'],
});

const ritual = await component(ritualNode.uuid);

const ritualConfig = JSON.stringify({
  ...definition.ritual,
  fieldPoint: definition.stations.find(
    /** 草地区与首棉田使用同一作者中心。 */ (station) => station.id === 'u142',
  ),
  supplyPoint: {
    ...definition.stations.find(
      /** 缺布标记跟随供应台真实工作点，整组后退扩走廊时不留在旧位置。 */
      (station) => station.id === 'u11',
    ).inputPoint,
    y:
      (definition.stations.find(
        /** 缺料标记相对新地面工作点抬高，台阶下放布时不沿用平台高度。 */
        (station) => station.id === 'u11',
      ).inputPoint.y || 0) + 4,
  },
  materials: Object.fromEntries(
    ['gold', 'white', 'blue', 'green', 'red', 'stone'].map(
      /** 只传祭台需要的颜色，额外院落材质不混入其调色接口。 */ (key) => [key, palette[key]],
    ),
  ),
});

const ritualResult = await call('cocos_scene', {
  action: 'execute_method',
  uuid: ritual.properties.uuid.value,
  name: 'buildLayout',
  args: [ritualConfig],
});

const courtyardNode = await call('cocos_node', {
  action: 'create',
  parent: author.uuid,
  name: '10 广告露天院落与标志建筑占位',
  nodeType: '3D',
  components: ['VideoCourtyardAuthoring'],
});

const courtyard = await component(courtyardNode.uuid);

const pyramidMeta = await json(
  'cocos-first/assets/editor-models-unity1201/VideoCourtyardPyramid.glb.meta',
);

const pyramidMesh = Object.values(pyramidMeta.subMetas).find(
  /** 持久尖塔网格必须来自Creator导入结果，不能临时捏造资源标识。 */ (asset) =>
    asset.importer === 'gltf-mesh',
);

if (!pyramidMesh?.uuid) throw new Error('四面金字塔网格尚未导入Creator');

const courtyardConfig = JSON.stringify({
  materials: palette,
  resources: await json('cocos-first/assets/editor-models-unity1201/mesh-map.json'),
  pyramidMeshUuid: pyramidMesh.uuid,
});

const courtyardResult = await call('cocos_scene', {
  action: 'execute_method',
  uuid: courtyard.properties.uuid.value,
  name: 'buildLayout',
  args: [courtyardConfig],
});

// 日常补建和显式重建走同一套幂等收尾，保留高台、设施绑定和完整标志建筑。
const postprocess = {};

for (const [target, name, args] of [
  [ritual, 'raiseServicePlatform', [ritualConfig]],
  [ritual, 'attachFacilityGroups', []],
  [ritual, 'ensureBodyDeliveryLayout', []],
  [courtyard, 'appendWeavingFrames', [courtyardConfig]],
  [courtyard, 'migrateRegionVisibility', []],
  [courtyard, 'appendGatehouses', [courtyardConfig]],
  [courtyard, 'upgradeLandmarkVolumes', [courtyardConfig]],
])
  postprocess[name] = await call('cocos_scene', {
    action: 'execute_method',
    uuid: target.properties.uuid.value,
    name,
    args,
  });

// 首田的厚城墙和方塔补在迁移完成的原partition内，显式重建也保留这套作者结构。
const fieldBoundaryNode = await call('cocos_node', {
  action: 'create',
  parent: author.uuid,
  name: '11 首棉田城墙、方塔与垛口（作者节点）',
  nodeType: '3D',
  components: ['VideoFieldBoundaryAuthoring'],
});

const fieldBoundary = await component(fieldBoundaryNode.uuid);

postprocess.fieldBoundary = await call('cocos_scene', {
  action: 'execute_method',
  uuid: fieldBoundary.properties.uuid.value,
  name: 'buildLayout',
  args: ['{}'],
});

const interactions = {};

for (const color of ['00d8ff', 'ffd23f', 'd27aff', '42ef86', '4e9aff', '00e6b0', 'ff824a'])
  interactions['#' + color] = (
    await call('cocos_asset', {
      action: 'query_uuid',
      url: `db://assets/editor-models/interaction-${color}.mtl`,
    })
  ).uuid;

await call('cocos_scene', {
  action: 'execute_method',
  uuid: a.properties.uuid.value,
  name: 'buildInteractionLayout',
  args: [JSON.stringify(interactions)],
});

postprocess.ensureGroundCashArea = await call('cocos_scene', {
  action: 'execute_method',
  uuid: ritual.properties.uuid.value,
  name: 'ensureGroundCashArea',
  args: [],
});

postprocess.ensureGroundSupplyArea = await call('cocos_scene', {
  action: 'execute_method',
  uuid: ritual.properties.uuid.value,
  name: 'ensureGroundSupplyArea',
  args: [],
});

postprocess.appendInteractionCues = await call('cocos_scene', {
  action: 'execute_method',
  uuid: courtyard.properties.uuid.value,
  name: 'appendInteractionCues',
  args: [courtyardConfig],
});

// 初建广告院落时同时保存统一员工规则与小偷真实门口锚点。
await import('./build_gameplay_hazards_editor.mjs');

await call('cocos_scene', { action: 'save' });

// 显式全场初建后接上第二章追加器；共享同一端口核对，禁止跨工作副本补建。
if (definition.restaurant) {
  process.env.MINIMART_IMPORT_MCP ||= 'http://127.0.0.1:3005/mcp';
  await import('./build_egypt_chapter2_editor.mjs');
}

const compiled = await call('cocos_scene', {
  action: 'execute_method',
  uuid: a.properties.uuid.value,
  name: 'compile',
  args: [],
});

await call('cocos_scene', { action: 'save' });
const validation = await call('cocos_scene', { action: 'validate_scene' });

await fs.mkdir(path.join(root, 'temp/egypt-video'), { recursive: true });

await fs.writeFile(
  path.join(root, 'temp/egypt-video/compiled.json'),
  JSON.stringify(compiled, null, 2),
);

await fs.writeFile(
  path.join(root, 'temp/egypt-video/authoring-report.json'),
  JSON.stringify({ ritualResult, courtyardResult, postprocess, validation }, null, 2),
);

console.log(JSON.stringify({ ritualResult, courtyardResult, postprocess, validation }));
