// 通过真实 Creator 接口初建Unity 1201原生作者场景，后续手工调整不会在运行时被覆盖。
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sceneName = process.env.MINIMART_IMPORT_SCENE || 'Store1201_Egypt';
const datasetRoot = process.env.MINIMART_IMPORT_DATASET || 'mm/unity-egypt1201';
const staticOnly = process.env.MINIMART_IMPORT_STATIC === '1';

/** 校验协议、业务状态与实际工程，防止把Unity 1201节点写入另一个 Creator 会话。 */
async function call(name, args) {
  const response = await fetch(process.env.MINIMART_IMPORT_MCP || 'http://127.0.0.1:3003/mcp', {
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

if (process.env.MINIMART_IMPORT_OPEN === '1') {
  let existing;

  try {
    existing = await call('cocos_asset', {
      action: 'query_uuid',
      url: `db://assets/scenes/${sceneName}.scene`,
    });
  } catch {
    /* 新场景不存在时由 Creator 正式创建，不手写序列化文件。 */
  }

  await call(
    'cocos_scene',
    existing?.uuid
      ? { action: 'open', scenePath: `db://assets/scenes/${sceneName}.scene` }
      : { action: 'create', sceneName, savePath: 'db://assets/scenes/' },
  );
}

const scene = await call('cocos_scene', { action: 'get_info' });

if (scene.name !== sceneName) throw new Error(`请先打开 ${sceneName}`);

let tree = await call('cocos_scene', { action: 'hierarchy' });
let entry = findNode(tree, 'MiniMartEntry');

if (!entry)
  entry = await call('cocos_node', {
    action: 'create',
    name: 'MiniMartEntry',
    nodeType: '3D',
    components: staticOnly ? [] : ['MiniMart'],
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

const map = JSON.parse(
  await fs.readFile(
    process.env.MINIMART_IMPORT_MODELS ||
      path.join(root, 'cocos-first/assets/editor-models-unity1201/mesh-map.json'),
    'utf8',
  ),
);

if (map.pendingImports?.length)
  throw new Error('Creator 资源尚未完成导入：' + JSON.stringify(map.pendingImports));

const result = await call('cocos_scene', {
  action: 'execute_method',
  uuid: component.properties.uuid.value,
  name: 'buildDefaultLayout',
  args: [JSON.stringify(map)],
});

if (result.errors?.length) throw new Error(JSON.stringify(result.errors));

const palette = {};

for (const color of ['00d8ff', 'ffd23f', 'd27aff', '42ef86', '4e9aff', '00e6b0', 'ff824a']) {
  const asset = await call('cocos_asset', {
    action: 'query_uuid',
    url: `db://assets/editor-models/interaction-${color}.mtl`,
  });

  palette[`#${color}`] = asset.uuid;
}

const interactions = await call('cocos_scene', {
  action: 'execute_method',
  uuid: component.properties.uuid.value,
  name: 'buildInteractionLayout',
  args: [JSON.stringify(palette)],
});

result.interactions = interactions;
await call('cocos_scene', { action: 'save' });
const validation = await call('cocos_scene', { action: 'validate_scene' });

await fs.mkdir(path.join(root, 'temp/unity1201'), { recursive: true });

await fs.writeFile(
  process.env.MINIMART_IMPORT_REPORT || path.join(root, 'temp/unity1201/authoring-created.json'),
  JSON.stringify({ project, result, validation }, null, 2),
);

console.log(JSON.stringify({ result, validation }));
