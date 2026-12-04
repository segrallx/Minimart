// 仅向当前第三章独立工作区追加六间疗愈房和双门，所有场景内容通过真实Creator API保存。
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const project = path.join(root, 'cocos-first');
const endpoint = process.env.MINIMART_IMPORT_MCP || 'http://127.0.0.1:3011/mcp';

/** 每次调用都核对真实项目路径，端口错接时拒绝操作其它会话。 */
async function call(name, args) {
  const response = await fetch(endpoint, {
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

  const text = rpc.result?.content?.find(
    /** 只解析文本中的结构化业务结果，不用日志或图片代替成功回执。 */
    (entry) => entry.type === 'text',
  )?.text;

  if (!text) throw new Error('Creator没有返回结构化结果：' + name);

  const result = JSON.parse(text);

  if (!result.success || result.project !== project) throw new Error(JSON.stringify(result));

  return result.data;
}

/** 只根据当前Editor层级查找节点，不复用另一场景或另一会话的临时UUID。 */
function find(node, name) {
  if (node.name === name) return node;

  for (const child of node.children || []) {
    const result = find(child, name);

    if (result) return result;
  }

  return null;
}

/** 原生组件身份从Creator查询，不能手工拼接压缩脚本类名。 */
async function component(node) {
  const info = await call('cocos_node', { action: 'info', node });

  const entry = info.components.find(
    /** 本工具创建的分组仅有一个自定义作者组件。 */ (item) => !item.type.startsWith('cc.'),
  );

  if (!entry) throw new Error('目标节点缺少作者组件');

  return call('cocos_component', { action: 'info', node, componentType: entry.type });
}

await call('cocos_editor', { action: 'project_info' });
await call('cocos_asset', { action: 'refresh', folder: 'db://assets/scripts' });

await call('cocos_asset', {
  action: 'refresh',
  folder: 'db://assets/resources/mm/unity-egypt1201-video',
});

const scene = await call('cocos_scene', { action: 'get_info' });

if (scene.name !== 'Store1201_Video') throw new Error('请先在本工作区打开Store1201_Video');

const tree = await call('cocos_scene', { action: 'hierarchy' });
const levelNode = find(tree, '关卡编辑 · Level');

if (!levelNode) throw new Error('当前场景缺少关卡作者入口');

const level = await component(levelNode.uuid);
let chapter = find(tree, '13 第三章疗愈房 · 双门与六房');

if (!chapter)
  chapter = await call('cocos_node', {
    action: 'create',
    parent: levelNode.uuid,
    name: '13 第三章疗愈房 · 双门与六房',
    nodeType: '3D',
    components: ['ClinicAuthoring'],
  });

const clinic = await component(chapter.uuid);
const materials = {};

for (const color of ['gold', 'white', 'blue', 'green', 'red', 'sand', 'stone', 'dark', 'wood'])
  materials[color] = (
    await call('cocos_asset', {
      action: 'query_uuid',
      url: `db://assets/editor-models-unity1201/Video-${color}.mtl`,
    })
  ).uuid;

const built = await call('cocos_scene', {
  action: 'execute_method',
  uuid: clinic.properties.uuid.value,
  name: 'buildChapter',
  args: [JSON.stringify({ materials })],
});

const paymentQueue = await call('cocos_scene', {
  action: 'execute_method',
  uuid: clinic.properties.uuid.value,
  name: 'ensurePaymentQueue',
  args: [],
});

// 区域四只补终点付款地贴，重复执行保留已有作者位置，不创建空经营区域。
await call('cocos_scene', {
  action: 'execute_method',
  uuid: clinic.properties.uuid.value,
  name: 'ensureFinalAreaPad',
  args: [],
});

const paymentAccess =
  !built.preserved || process.argv.includes('--refine-payment')
    ? await call('cocos_scene', {
        action: 'execute_method',
        uuid: clinic.properties.uuid.value,
        name: 'refinePaymentAccess',
        args: [],
      })
    : { preserved: true };

if (process.argv.includes('--reposition-entry'))
  await call('cocos_scene', {
    action: 'execute_method',
    uuid: clinic.properties.uuid.value,
    name: 'repositionClinicEntryPad',
    args: [],
  });

// 仅在明确修正遮挡时调整条的位置与静态房牌，普通补建保留作者手工调整。
if (process.argv.includes('--ui-clearance'))
  for (const name of ['repositionProgressBars', 'hideStaticRoomLabels'])
    await call('cocos_scene', {
      action: 'execute_method',
      uuid: clinic.properties.uuid.value,
      name,
      args: [],
    });

if (process.argv.includes('--reception-layout'))
  await call('cocos_scene', {
    action: 'execute_method',
    uuid: clinic.properties.uuid.value,
    name: 'reconfigureReceptionLayout',
    args: [],
  });

if (process.argv.includes('--cleaning-progress'))
  await call('cocos_scene', {
    action: 'execute_method',
    uuid: clinic.properties.uuid.value,
    name: 'ensureCleaningProgressBars',
    args: [],
  });

await call('cocos_scene', { action: 'save' });

const compiled = await call('cocos_scene', {
  action: 'execute_method',
  uuid: level.properties.uuid.value,
  name: 'compile',
  args: [],
});

const audit = await call('cocos_scene', {
  action: 'execute_method',
  uuid: clinic.properties.uuid.value,
  name: 'getAuthoringAudit',
  args: [],
});

const dirty = await call('cocos_scene', { action: 'is_dirty' });

if (
  audit.rooms !== 6 ||
  audit.gates !== 2 ||
  audit.progressBars !== 6 ||
  audit.cleaningProgressBars !== 6 ||
  audit.cleaningProgressFills !== 6 ||
  audit.paymentQueueSlots !== 6 ||
  audit.references !== audit.validReferences ||
  audit.missingMeshes ||
  audit.missingMaterials ||
  dirty.isDirty
)
  throw new Error('第三章作者保存核验失败：' + JSON.stringify({ audit, dirty }));

await fs.mkdir(path.join(root, 'temp/egypt-chapter3'), { recursive: true });
await fs.mkdir(path.join(root, 'fidelity-audit/egypt-chapter3'), { recursive: true });

await fs.writeFile(
  path.join(root, 'temp/egypt-chapter3/compiled.json'),
  JSON.stringify(compiled, null, 2) + '\n',
);

await fs.writeFile(
  path.join(root, 'fidelity-audit/egypt-chapter3/editor-authoring.json'),
  JSON.stringify(
    { project, scene: 'Store1201_Video', built, paymentQueue, paymentAccess, audit, dirty },
    null,
    2,
  ) + '\n',
);

console.log(JSON.stringify({ built, audit, dirty, compiled: 'temp/egypt-chapter3/compiled.json' }));
