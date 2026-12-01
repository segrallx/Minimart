// 在独立作者场景暂改三个真实编辑点，保存后供浏览器核验，再恢复原值。
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const snapshot = path.join(root, 'temp/yiquan-plan/authored-edit-fixture.json');
const mode = process.argv[2];

if (!['apply', 'restore'].includes(mode)) throw new Error('请使用 apply 或 restore');

/** 只操作一权工程；拒绝协议与业务错误，以免将未保存的修改当成验证结果。 */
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
    signal: AbortSignal.timeout(60000),
  });

  const rpc = await response.json();

  const result = JSON.parse(
    rpc.result.content.find(
      /** 工具结果只从业务文本解析，避免误读图像等其他内容。 */
      (item) => item.type === 'text',
    ).text,
  );

  if (!result.success || result.project !== path.join(root, 'cocos-first'))
    throw new Error(JSON.stringify(result));

  return result.data;
}

/** 按本关作者节点前缀定位，重开场景后不依赖旧会话中重建的 UUID。 */
function find(node, prefix) {
  if (node.name.startsWith(prefix)) return node;

  for (const child of node.children || []) {
    const result = find(child, prefix);

    if (result) return result;
  }

  return null;
}

const scene = await call('cocos_scene', { action: 'get_info' });

if (scene.name !== 'Store01_Yiquan') throw new Error('当前不是一权关');

const tree = await call('cocos_scene', { action: 'hierarchy' });
const author = find(tree, '关卡编辑 · Level');
const authorNode = await call('cocos_node', { action: 'info', node: author.uuid });

const component = await call('cocos_component', {
  action: 'info',
  node: author.uuid,
  componentType: authorNode.components[0].type,
});

let record;

if (mode === 'apply') {
  try {
    const previous = JSON.parse(await fs.readFile(snapshot, 'utf8'));

    if (!previous.restored) throw new Error('上次作者验证尚未恢复');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const shelf = find(tree, 'GauzeShelf ·');
  const cashier = find(tree, 'AltarCashier ·');
  const area = find(shelf, '补货或投料区域 01');

  const targets = [
    find(shelf, '顾客取货点 01'),
    find(cashier, '收银排队点 01'),
    find(area, '边界顶点 01'),
  ];

  const nodes = [];

  for (const target of targets) {
    const info = await call('cocos_node', { action: 'info', node: target.uuid });

    nodes.push({ node: target.uuid, position: info.position });
  }

  record = { capturedAt: new Date().toISOString(), restored: false, nodes };
  await fs.writeFile(snapshot, JSON.stringify(record, null, 2) + '\n');

  await call('cocos_node', {
    action: 'batch_modify',
    nodes: nodes.map(
      /** 取货、队列和边界各作小幅临时平移，保持原玩法范围与布局。 */
      (node) => ({ ...node, position: { ...node.position, x: node.position.x + 0.25 } }),
    ),
  });
} else {
  record = JSON.parse(await fs.readFile(snapshot, 'utf8'));

  if (record.restored) throw new Error('作者点位已恢复，不重复覆盖当前场景');

  await call('cocos_node', { action: 'batch_modify', nodes: record.nodes });
}

await call('cocos_scene', { action: 'save' });

const compiled = await call('cocos_scene', {
  action: 'execute_method',
  uuid: component.properties.uuid.value,
  name: 'compile',
  args: [],
});

const fields = {
  customerSlots: compiled.stations.find(
    /** 只取本次移动的货架，其他作者设施不进入对比。 */
    (station) => station.id === 'GauzeShelf',
  ).customerSlots,
  queueSlots: compiled.stations.find(
    /** 只取本次移动的初始区收银队列。 */
    (station) => station.id === 'AltarCashier',
  ).queueSlots,
  inputCorners: compiled.interactionAreas.GauzeShelf.input[0].corners,
};

if (mode === 'restore') record.restored = true;

record[mode === 'apply' ? 'modifiedFields' : 'restoredFields'] = fields;
await fs.writeFile(snapshot, JSON.stringify(record, null, 2) + '\n');

await fs.writeFile(
  path.join(root, 'temp/yiquan-plan/authored-edit-expected.json'),
  JSON.stringify({ fields, mode }, null, 2) + '\n',
);

console.log(JSON.stringify({ mode, fields }));
