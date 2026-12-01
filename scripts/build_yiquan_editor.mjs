// 通过真实 Creator 接口初建一权关原生作者场景，后续手工调整不会在运行时被覆盖。
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temporary = path.join(root, 'temp/yiquan-plan');
const sceneName = 'Store01_Yiquan';
const datasetRoot = 'mm/yiquan1';

/** 校验协议、业务状态与实际工程，防止把一权关节点写入另一个 Creator 会话。 */
async function call(name, args) {
  const response = await fetch('http://127.0.0.1:3000/mcp', {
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
    rpc.result.content.find(
      /** 仅提取承载工具业务结果的文本，不将图像等内容当作 JSON。 */
      (item) => item.type === 'text',
    ).text,
  );

  if (result.success === false) throw new Error(JSON.stringify(result));

  if (result.project && result.project !== path.join(root, 'cocos-first'))
    throw new Error('Creator 正在显示其他工程，拒绝修改');

  return result.data;
}

/** 从当前场景递归查找原生节点，不依赖旧会话的临时节点 UUID。 */
function findNode(node, name) {
  if (node.name === name) return node;

  for (const child of node.children || []) {
    const match = findNode(child, name);

    if (match) return match;
  }

  return null;
}

/** Creator 对自定义组件使用导入后的类标识，按实际挂载结果取得属性与组件 UUID。 */
async function componentInfo(node) {
  const info = await call('cocos_node', { action: 'info', node });

  return call('cocos_component', {
    action: 'info',
    node,
    componentType: info.components[0].type,
  });
}

const project = await call('cocos_editor', { action: 'project_info' });

if (project.path !== path.join(root, 'cocos-first')) throw new Error('工程路径不匹配');

const scene = await call('cocos_scene', { action: 'get_info' });

if (scene.name !== sceneName) throw new Error(`请先打开 ${sceneName}`);

let tree = await call('cocos_scene', { action: 'hierarchy' });
let entry = findNode(tree, 'MiniMartEntry');

if (!entry)
  entry = await call('cocos_node', {
    action: 'create',
    name: 'MiniMartEntry',
    nodeType: '3D',
    components: ['MiniMart'],
  });

let author = findNode(tree, '关卡编辑 · Level');

if (!author)
  author = await call('cocos_node', {
    action: 'create',
    name: '关卡编辑 · Level',
    parent: entry.uuid,
    nodeType: '3D',
    components: ['LevelAuthoring'],
  });

tree = await call('cocos_scene', { action: 'hierarchy' });
author = findNode(tree, '关卡编辑 · Level');

if (author.children?.length && !process.argv.includes('--rebuild'))
  throw new Error('作者布局已经存在；不得默认重建覆盖手工调整');

const component = await componentInfo(author.uuid);

const definition = JSON.parse(
  await fs.readFile(
    path.join(root, 'cocos-first/assets/resources', datasetRoot, 'level-definition.json'),
    'utf8',
  ),
);

const asset = await call('cocos_asset', {
  action: 'query_uuid',
  url: `db://assets/resources/${datasetRoot}/level-definition.json`,
});

for (const [property, propertyType, value] of [
  ['datasetRoot', 'string', datasetRoot],
  ['levelId', 'string', definition.id],
  ['baseDefinition', 'asset', asset.uuid],
])
  await call('cocos_component', {
    action: 'set_property',
    node: author.uuid,
    componentType: component.componentType,
    property,
    propertyType,
    value,
  });

const facilities = JSON.parse(
  await fs.readFile(path.join(temporary, 'facility-map-input.json'), 'utf8'),
);

const environment = JSON.parse(
  await fs.readFile(path.join(temporary, 'environment-map-input.json'), 'utf8'),
);

const offset = facilities.nodes.length;

const map = {
  ...facilities,
  nodes: [
    ...facilities.nodes,
    ...environment.nodes.map(
      /** 环境在 scene.json 中位于设施之后，作者源索引必须与运行数据完全一致。 */
      (node, index) => ({ ...node, sourceIndex: offset + index }),
    ),
  ],
  ground: null,
};

if (
  map.nodes.some(
    /** 真实资源尚未导入时中止，不能保存粉色材质或缺失网格的场景。 */
    (node) =>
      !node.meshUuid ||
      !node.materialUuids?.length ||
      node.materialUuids.some(
        /** 每个材质槽必须引用 Creator 已生成的 UUID。 */
        (uuid) => !uuid,
      ),
  )
)
  throw new Error('场景资源尚未完成 Creator 导入');

const result = await call('cocos_scene', {
  action: 'execute_method',
  uuid: component.properties.uuid.value,
  name: 'buildDefaultLayout',
  args: [JSON.stringify(map)],
});

if (result.errors?.length) throw new Error(JSON.stringify(result.errors));

const labels = [];

const cotton = definition.stations.filter(
  /** 同一棉田的多个采集点只使用一个策划标牌。 */
  (station) => station.product === 'wheat' && station.kind !== 'shelf',
);

for (const station of definition.stations) {
  if (cotton.includes(station) && cotton[0] !== station) continue;

  const stage = definition.stages.find(
    /** 标牌只跟随实际建设阶段，不能提前暴露尚未开放的设施名称。 */
    (item) => item.stations.includes(station.id),
  );

  labels.push({
    labelId: `facility-${station.id}`,
    title: cotton.includes(station) ? '棉花田' : station.name,
    category: station.kind === 'cashier' ? 'service' : 'production',
    x: station.x,
    z: -station.z,
    anchorHeight: 5,
    requiresStage: stage?.id || '',
  });
}

labels.push({
  labelId: 'morgue-plan',
  title: '停尸区',
  category: 'landmark',
  x: 7.5,
  z: 44,
  anchorHeight: 1.5,
});

const labelNode = await call('cocos_node', {
  action: 'create',
  name: '09 原设计区域标牌（编辑名称与位置）',
  parent: author.uuid,
  nodeType: '3D',
  components: ['RegionLabelAuthoring'],
});

const labelComponent = await componentInfo(labelNode.uuid);

await call('cocos_scene', {
  action: 'execute_method',
  uuid: labelComponent.properties.uuid.value,
  name: 'buildLabels',
  args: [JSON.stringify(labels)],
});

await call('cocos_scene', { action: 'save' });

const compiled = await call('cocos_scene', {
  action: 'execute_method',
  uuid: component.properties.uuid.value,
  name: 'compile',
  args: [],
});

await fs.writeFile(
  path.join(temporary, 'editor-compiled-definition.json'),
  JSON.stringify(compiled, null, 2) + '\n',
);

console.log(JSON.stringify({ scene: sceneName, ...result, labels: labels.length }));
