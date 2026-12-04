// 只向第二章指定工程追加作者节点，保留第一段已经保存的布局与交互。
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateChapter2Tomato } from './generate_egypt_chapter2_product.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const project = path.join(root, 'cocos-first');
const endpoint = process.env.MINIMART_IMPORT_MCP || 'http://127.0.0.1:3007/mcp';

/** 严格核对项目路径，端口错连时立即停止，不能修改另一章工作副本。 */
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

  const result = JSON.parse(
    rpc.result.content.find(
      /** 仅解析JSON业务结果，图片或日志不作为操作成功证据。 */
      (content) => content.type === 'text',
    ).text,
  );

  if (!result.success || result.project !== project) throw new Error(JSON.stringify(result));

  return result.data;
}

/** 层级按当前场景实时读取，不复用其它Editor会话的临时节点UUID。 */
function find(node, name) {
  if (node.name === name) return node;

  for (const child of node.children || []) {
    const found = find(child, name);

    if (found) return found;
  }

  return null;
}

/** 组件使用真实Creator序列化实例身份，不猜测压缩后的脚本类名。 */
async function component(node) {
  const info = await call('cocos_node', { action: 'info', node });

  const custom = info.components.find(
    /** 自定义作者组件排除原生 Transform 等内建组件。 */
    (item) => item.type !== 'cc.UITransform',
  );

  return call('cocos_component', { action: 'info', node, componentType: custom.type });
}

/** 读取可版本管理的纯JSON输入，绝不写场景或meta内容。 */
async function json(relative) {
  return JSON.parse(await fs.readFile(path.join(root, relative), 'utf8'));
}

await call('cocos_editor', { action: 'project_info' });
await generateChapter2Tomato();
await call('cocos_asset', { action: 'refresh', folder: 'db://assets/editor-models-unity1201' });
await call('cocos_asset', { action: 'refresh', folder: 'db://assets/scripts' });

await call('cocos_asset', {
  action: 'refresh',
  folder: 'db://assets/resources/mm/unity-egypt1201-video',
});

const scene = await call('cocos_scene', { action: 'get_info' });

if (scene.name !== 'Store1201_Video')
  throw new Error('请先打开Store1201_Video，脚本不替用户切换其它场景');

const tree = await call('cocos_scene', { action: 'hierarchy' });
const author = find(tree, '关卡编辑 · Level');

if (!author) throw new Error('找不到当前场景关卡作者入口');

const a = await component(author.uuid);
let chapter = find(tree, '12 第二章餐馆 · 番茄鸡窝与四桌');

if (!chapter)
  chapter = await call('cocos_node', {
    action: 'create',
    parent: author.uuid,
    name: '12 第二章餐馆 · 番茄鸡窝与四桌',
    nodeType: '3D',
    components: ['RestaurantAuthoring'],
  });

const c = await component(chapter.uuid);
const map = await json('cocos-first/assets/editor-models/mesh-map.json');
const egypt = await json('cocos-first/assets/editor-models-unity1201/mesh-map.json');
const palette = {};

for (const color of ['gold', 'white', 'blue', 'green', 'red', 'sand', 'stone', 'dark', 'wood'])
  palette[color] = (
    await call('cocos_asset', {
      action: 'query_uuid',
      url: `db://assets/editor-models-unity1201/Video-${color}.mtl`,
    })
  ).uuid;

const config = {
  materials: palette,
  nest: map.nodes.find(
    /** 仅使用原第一店的鸡窝主模型。 */ (node) =>
      node.sourcePath === '/PROGRESS MANAGER/Animal_Chicken/chicken_Nest',
  ),
  chicken: map.nodes.find(
    /** 使用有独立网格的鸡，不把空容器当成美术。 */ (node) =>
      node.sourcePath === '/PROGRESS MANAGER/Animal_Chicken/chicken/chicken',
  ),
  tomato: map.nodes.find(
    /** 复用原生番茄植株，挥割能力由独立田块定义决定。 */ (node) =>
      node.sourcePath === '/PROGRESS MANAGER/Plant_Tomato/plant_Tomato/plant_Tomato',
  ),
  trashMeshes: map.nodes.filter(
    /** 原MiniMart主垃圾桶及桶口部件完整复用，不去下载新的替代资源。 */
    (node) => node.sourcePath.startsWith('/PROGRESS MANAGER/TrashBin/'),
  ),
  table: egypt.nodes.find(
    /** 门前加工桌复用埃及低长木桌部件。 */ (node) =>
      node.sourcePath.includes('items_mm_altarTable_egyptPro'),
  ),
};

const built = await call('cocos_scene', {
  action: 'execute_method',
  uuid: c.properties.uuid.value,
  name: 'buildChapter',
  args: [JSON.stringify(config)],
});

const trashBin = await call('cocos_scene', {
  action: 'execute_method',
  uuid: c.properties.uuid.value,
  name: 'ensureTrashBin',
  args: [JSON.stringify(config)],
});

const costs = await call('cocos_scene', {
  action: 'execute_method',
  uuid: c.properties.uuid.value,
  name: 'syncRestaurantCosts',
  args: [],
});

// 已有地编的手工美术调整优先；仅初建或明确刷新初稿规格时重新校正尺寸与位置。
const refreshVisuals = !built.preserved || process.argv.includes('--refresh-visuals');

const feedCovers = refreshVisuals
  ? await call('cocos_scene', {
      action: 'execute_method',
      uuid: c.properties.uuid.value,
      name: 'ensureFeedCovers',
      args: [],
    })
  : { preserved: true };

const tomatoMeta = await json('cocos-first/assets/editor-models-unity1201/Chapter2Tomato.glb.meta');
const tomatoAssets = Object.values(tomatoMeta.subMetas);

const tomatoMesh = tomatoAssets.find(
  /** 网格标识只读取Creator实际导入结果，不猜测或构造新子资源UUID。 */
  (asset) => asset.importer === 'gltf-mesh',
);

const tomatoMaterial = tomatoAssets.find(
  /** 产品调色板由GLB持久导入，成熟红果与原商品保持相同贴图。 */
  (asset) => asset.importer === 'gltf-material',
);

if (!tomatoMesh || !tomatoMaterial) throw new Error('番茄持久模型尚未完成Creator导入');

const visualPolish = refreshVisuals
  ? await call('cocos_scene', {
      action: 'execute_method',
      uuid: c.properties.uuid.value,
      name: 'polishChapterVisuals',
      args: [JSON.stringify({ meshUuid: tomatoMesh.uuid, materialUuid: tomatoMaterial.uuid })],
    })
  : { preserved: true };

const upgradeLayout = !built.preserved || process.argv.includes('--upgrade-layout');

const layoutUpgrade = upgradeLayout
  ? await call('cocos_scene', {
      action: 'execute_method',
      uuid: c.properties.uuid.value,
      name: 'upgradeRestaurantLayout',
      args: [JSON.stringify(config)],
    })
  : { preserved: true };

if (process.argv.includes('--restore-first-chapter-guides')) {
  const preservation = await json('temp/egypt-restaurant/chapter1-preservation.json');

  await call('cocos_scene', {
    action: 'execute_method',
    uuid: c.properties.uuid.value,
    name: 'restoreGuideMaterials',
    args: [
      JSON.stringify({
        nodeIds: preservation.changes.map(
          /** 只恢复基线审计列出的原节点，不按全场蓝色材质批量替换。 */
          (entry) => entry.id,
        ),
        materialUuid: '922b4d77-4ab1-42f2-b0c7-ca7cc0c5aa2d',
      }),
    ],
  });
}

await call('cocos_scene', { action: 'save' });
const interactionPalette = {};

for (const hex of ['00d8ff', 'ffd23f', 'd27aff', '42ef86', '4e9aff', '00e6b0', 'ff824a'])
  interactionPalette['#' + hex] = (
    await call('cocos_asset', {
      action: 'query_uuid',
      url: `db://assets/editor-models/interaction-${hex}.mtl`,
    })
  ).uuid;

const interactions = await call('cocos_scene', {
  action: 'execute_method',
  uuid: a.properties.uuid.value,
  name: 'buildRestaurantInteractionLayout',
  args: [JSON.stringify(interactionPalette)],
});

const interactionCues =
  upgradeLayout || !trashBin.preserved
    ? await call('cocos_scene', {
        action: 'execute_method',
        uuid: c.properties.uuid.value,
        name: 'ensureRestaurantInteractionCues',
        args: [JSON.stringify(config)],
      })
    : { preserved: true };

await call('cocos_scene', { action: 'save' });

// 定义包含医馆时先补齐第三章原生作者，再编译整场，保证全场初建不会缺失必需作者组件。
const currentDefinition = await json(
  'cocos-first/assets/resources/mm/unity-egypt1201-video/level-definition.json',
);

if (currentDefinition.clinic) await import('./build_egypt_chapter3_editor.mjs');

// 供给扩容在医馆作者补齐后执行；初建或显式要求才同步，不覆盖后续人工维护。
if (!built.preserved || process.argv.includes('--upgrade-supply')) {
  await call('cocos_scene', {
    action: 'execute_method',
    uuid: c.properties.uuid.value,
    name: 'upgradeEggSupplyAndIngredientSlots',
    args: [],
  });
}

const compiled = await call('cocos_scene', {
  action: 'execute_method',
  uuid: a.properties.uuid.value,
  name: 'compile',
  args: [],
});

const audit = await call('cocos_scene', {
  action: 'execute_method',
  uuid: c.properties.uuid.value,
  name: 'getAuthoringAudit',
  args: [],
});

const dirty = await call('cocos_scene', { action: 'is_dirty' });

if (audit.references !== audit.validReferences || audit.missingMeshes || dirty.isDirty)
  throw new Error('第二章作者保存核验失败：' + JSON.stringify({ audit, dirty }));

const slotPath = path.join(
  project,
  'assets/resources/mm/unity-egypt1201-video/interaction-slots.json',
);

const stockSlots = JSON.parse(await fs.readFile(slotPath, 'utf8'));

for (const station of compiled.stations) {
  if (!station.id.startsWith('video-')) continue;

  stockSlots[station.id] = {
    inputSlots: station.inputSlots || [],
    outputSlots: station.outputSlots || [],
    inputGroups: Object.entries(station.restaurantInputSlots || {}).map(
      /** 原料组采用作者保存的真实槽位，普通第一段原槽组完整保留。 */
      ([productId, slots]) => ({ productId, slots }),
    ),
  };
}

await fs.writeFile(slotPath, JSON.stringify(stockSlots, null, 2) + '\n');
await fs.mkdir(path.join(root, 'fidelity-audit/egypt-restaurant'), { recursive: true });

await fs.writeFile(
  path.join(root, 'fidelity-audit/egypt-restaurant/editor-authoring.json'),
  JSON.stringify(
    {
      project,
      scene: 'Store1201_Video',
      audit,
      feedCovers,
      visualPolish,
      layoutUpgrade,
      trashBin,
      costs,
      interactionCues,
      dirty,
    },
    null,
    2,
  ) + '\n',
);

await fs.mkdir(path.join(root, 'temp/egypt-chapter2'), { recursive: true });

await fs.writeFile(
  path.join(root, 'temp/egypt-chapter2/compiled.json'),
  JSON.stringify(compiled, null, 2) + '\n',
);

await fs.writeFile(
  path.join(root, 'temp/egypt-chapter2/editor.json'),
  JSON.stringify(
    {
      built,
      interactions,
      feedCovers,
      visualPolish,
      layoutUpgrade,
      trashBin,
      costs,
      interactionCues,
      audit,
      dirty,
    },
    null,
    2,
  ) + '\n',
);

console.log(
  JSON.stringify({
    built,
    interactions,
    audit,
    dirty,
    compiled: 'temp/egypt-chapter2/compiled.json',
  }),
);
