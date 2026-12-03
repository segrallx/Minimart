// 仅在当前worktree的Creator视频关保存危险机制参数与门口锚点，不重建其他地编内容。
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(root, 'temp/gameplay-hazards');
const projectPath = path.join(root, 'cocos-first');
const nodeName = '12 员工工资、背负衰减与门口小偷';

/** 每次Editor调用都核对实际工程路径，拒绝写入其他worktree或同名场景。 */
async function call(name, args) {
  const response = await fetch(process.env.MINIMART_IMPORT_MCP || 'http://127.0.0.1:3008/mcp', {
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
      /** 只解析业务文本，不能把截图等内容误当响应。 */ (entry) => entry.type === 'text',
    ).text,
  );

  if (!result.success || result.project !== projectPath) throw new Error(JSON.stringify(result));

  return result.data;
}

/** 按稳定具名层级查找，不依赖其他Creator会话的临时UUID。 */
function find(node, name) {
  if (node.name === name) return node;

  for (const child of node.children || []) {
    const match = find(child, name);

    if (match) return match;
  }

  return null;
}

const project = await call('cocos_editor', { action: 'project_info' });

if (project.path !== projectPath) throw new Error('当前Editor工程不是本任务worktree');

const scene = await call('cocos_scene', { action: 'get_info' });

if (scene.name !== 'Store1201_Video') throw new Error('请先打开本任务Store1201_Video原生场景');

await call('cocos_asset', { action: 'refresh', folder: 'db://assets/scripts/authoring' });
const tree = await call('cocos_scene', { action: 'hierarchy' });
const author = find(tree, '关卡编辑 · Level');

if (!author) throw new Error('场景缺少LevelAuthoring根，拒绝创建独立运行时地图');

const node =
  find(author, nodeName) ||
  (await call('cocos_node', {
    action: 'create',
    name: nodeName,
    parent: author.uuid,
    nodeType: '3D',
    components: ['GameplayHazardsAuthoring'],
  }));

const info = await call('cocos_node', { action: 'info', node: node.uuid });

const component = await call('cocos_component', {
  action: 'info',
  node: node.uuid,
  componentType: info.components[0].type,
});

const result = await call('cocos_scene', {
  action: 'execute_method',
  uuid: component.properties.uuid.value,
  name: 'buildLayout',
  args: [process.env.MINIMART_HAZARDS_CONFIG || '{}'],
});

await call('cocos_scene', { action: 'save' });
const validation = await call('cocos_scene', { action: 'validate_scene' });

await fs.mkdir(output, { recursive: true });

await fs.writeFile(
  path.join(output, 'authoring-created.json'),
  JSON.stringify({ project, scene, node: node.uuid, result, validation }, null, 2),
);

console.log(JSON.stringify({ node: node.uuid, result, validation }));
