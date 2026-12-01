import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temporary = path.join(root, 'temp/wenxiong-plan');

/** 通过真实 Creator 场景接口生成作者节点，拒绝协议错误及业务失败。 */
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

  if (rpc.error) throw new Error(JSON.stringify(rpc.error));

  const result = JSON.parse(
    rpc.result.content.find(/** 只解析工具承载的文字结果。 */ (item) => item.type === 'text').text,
  );

  if (!result.success) throw new Error(JSON.stringify(result));

  return result.data;
}

/** 从当前编辑器层级按名称取节点，避免依赖上次运行的临时 UUID。 */
function findNode(tree, name) {
  if (tree.name === name) return tree;

  for (const child of tree.children || []) {
    const result = findNode(child, name);

    if (result) return result;
  }

  return null;
}

const scene = await call('cocos_scene', { action: 'get_info' });

if (scene.name !== 'Store01_Wenxiong') throw new Error('必须先在 Creator 打开文兄关1');

const tree = await call('cocos_scene', { action: 'hierarchy' });
const authorNode = findNode(tree, '关卡编辑 · Level');

if (!authorNode) throw new Error('缺少 LevelAuthoring 原生入口');

if (authorNode.children?.length && !process.argv.includes('--rebuild'))
  throw new Error('已存在作者布局；重新生成会覆盖作者编辑，必须显式提供 --rebuild');

const nodeInfo = await call('cocos_node', { action: 'info', node: authorNode.uuid });
const type = nodeInfo.components[0].type;

const authorInfo = await call('cocos_component', {
  action: 'info',
  node: authorNode.uuid,
  componentType: type,
});

const authorUuid = authorInfo.properties.uuid.value;
const facilities = JSON.parse(await fs.readFile(path.join(temporary, 'facility-map-input.json')));

const environment = JSON.parse(
  await fs.readFile(path.join(temporary, 'environment-map-input.json')),
);

const offset = facilities.nodes.length;

const map = {
  ...facilities,
  nodes: [
    ...facilities.nodes,
    ...environment.nodes.map(
      /** 环境模型复用自己的导入网格，源索引与独立关卡 scene.json 对齐。 */
      (node, index) => ({ ...node, sourceIndex: offset + index }),
    ),
  ],
  ground: null,
};

if (
  map.nodes.some(
    /** 缺少真实导入资源时禁止保存残缺场景。 */ (node) =>
      !node.meshUuid || !node.materialUuids?.length,
  )
)
  throw new Error('Creator 网格或材质尚未导入完成');

const result = await call('cocos_scene', {
  action: 'execute_method',
  uuid: authorUuid,
  name: 'buildDefaultLayout',
  args: [JSON.stringify(map)],
});

if (result.errors?.length) throw new Error(JSON.stringify(result.errors));

/** 按每个原设计对象的建设阶段显示标牌，禁止提前暴露尚未解锁的设施。 */
function labelStage(title, x, y) {
  if (title === '棉田' || title === '绷带') return y < 900 ? 'firstHarvest' : 'secondHarvest';

  if (title === '收银台') return x > 900 ? 'area2' : 'base';

  if (title === '门') return x > 900 ? 'area2' : 'base';

  const stages = {
    绷带架: 'tomatoShelf',
    枕头机: 'sauceMachine',
    枕头架: 'sauce',
    树脂: 'milkSource',
    树脂架: 'milk',
    香膏机: 'butterMachine',
    香膏架: 'butter',
    蜡烛机: 'mozzarellaMachine',
    蜡烛架: 'mozzarella',
    树脂祭祀区域: 'milk',
    香膏祭祀区域: 'butter',
    蜡烛祭祀区域: 'mozzarella',
  };

  return stages[title] || 'base';
}

const labelDefinitions = [
  ['金字塔', 316.19, 705.25, 'landmark'],
  ['尸体区域', 500.625, 650.5, 'landmark'],
  ['展示', 500.625, 713, 'landmark'],
  ['收银台', 612.875, 713, 'service'],
  ['棉田', 559.5, 875, 'production'],
  ['棉田', 559.5, 935, 'production'],
  ['绷带', 717.25, 875, 'production'],
  ['绷带', 717.25, 935, 'production'],
  ['绷带架', 825.5, 636.5, 'production'],
  ['枕头机', 772.9375, 482, 'production'],
  ['枕头架', 606.5, 544.5, 'production'],
  ['门', 492.875, 447.25, 'landmark'],
  ['门', 1016.125, 447.25, 'landmark'],
  ['树脂', 1335.5625, 905, 'production'],
  ['树脂架', 1445.0625, 631.5, 'production'],
  ['香膏机', 1038.875, 928.5, 'production'],
  ['香膏架', 1038.875, 631.5, 'production'],
  ['蜡烛机', 1385.6875, 482, 'production'],
  ['蜡烛架', 1151.125, 482, 'production'],
  ['收银台', 1222.0625, 713, 'service'],
  ['树脂祭祀区域', 1626.625, 522.75, 'offering'],
  ['香膏祭祀区域', 1626.625, 705.25, 'offering'],
  ['蜡烛祭祀区域', 1626.625, 887.75, 'offering'],
].map(
  /** 原图坐标仅用于首次排布，生成后位置和名称由 Creator 作者节点独立保存。 */
  ([title, x, y, category], index) => ({
    labelId: `region-${index + 1}`,
    title,
    subtitle: '',
    category,
    x: (x - 1000) * 0.12,
    z: (y - 700) * 0.12,
    anchorHeight: 5,
    priority: category === 'service' ? 2 : 0,
    requiresStage: labelStage(title, x, y),
  }),
);

const currentDefinition = JSON.parse(
  await fs.readFile(
    path.join(root, 'cocos-first/assets/resources/mm/wenxiong1/level-definition.json'),
    'utf8',
  ),
);

for (const label of labelDefinitions) {
  // 两个收银台名称相同且位置未动；其他设施、门和任务随扩房结果绑定，不能留在原墙位。
  if (label.title === '收银台') continue;

  const plantId = label.requiresStage === 'firstHarvest' ? 'Plant_Tomato' : 'Plant_Tomato2';

  const station = currentDefinition.stations.find(
    /** 唯一原设计名称与设施相同才自动绑定，不误把棉田标区吸到旁边番茄。 */
    (entry) => entry.name === label.title || (label.title === '绷带' && entry.id === plantId),
  );

  const task = currentDefinition.deliveryTasks.find(
    /** 三个提交区域随新房间纵深重排，标牌跟随真实任务触发点。 */
    (entry) => entry.name === label.title,
  );

  const environmentalPath =
    label.title === '棉田'
      ? label.requiresStage === 'firstHarvest'
        ? '/区域/棉田一地面'
        : '/区域/棉田二地面'
      : label.title === '门'
        ? label.x < 0
          ? '/入口/左入口/门楣'
          : '/入口/右入口/门楣'
        : null;

  const environmental = environmentalPath
    ? environment.nodes.find(
        /** 按作者源路径精确匹配门楣或棉田地面，坐标使用已经扩房的渲染空间。 */
        (entry) => entry.sourcePath.endsWith(environmentalPath),
      )
    : null;

  if (station || task) {
    const point = station || task;

    label.x = point.x;
    label.z = -point.z;
  } else if (environmental) {
    label.x = environmental.translation[0];
    label.z = environmental.translation[2];
  }
}

const group = await call('cocos_node', {
  action: 'create',
  name: '09 原设计区域标牌（编辑名称与位置）',
  parent: authorNode.uuid,
  nodeType: '3D',
  components: ['RegionLabelAuthoring'],
});

const groupInfo = await call('cocos_node', { action: 'info', node: group.uuid });

const labels = await call('cocos_component', {
  action: 'info',
  node: group.uuid,
  componentType: groupInfo.components[0].type,
});

const labelResult = await call('cocos_scene', {
  action: 'execute_method',
  uuid: labels.properties.uuid.value,
  name: 'buildLabels',
  args: [JSON.stringify(labelDefinitions)],
});

await call('cocos_scene', { action: 'save' });

const compiled = await call('cocos_scene', {
  action: 'execute_method',
  uuid: authorUuid,
  name: 'compile',
  args: [],
});

await fs.writeFile(
  path.join(temporary, 'editor-compiled-definition.json'),
  JSON.stringify(compiled, null, 2),
);

console.log(
  JSON.stringify({
    scene: scene.name,
    result,
    labels: labelResult,
    authorNode: authorNode.uuid,
    authorUuid,
  }),
);
