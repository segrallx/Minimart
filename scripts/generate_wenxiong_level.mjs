import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { NATIVE_INTERACTION_AREAS } from '../cocos-first/assets/scripts/simulation/InteractionTriggerData.ts';
import { NATIVE_HARVEST_AREAS } from '../cocos-first/assets/scripts/simulation/HarvestTriggerData.ts';
import { Game } from '../cocos-first/assets/scripts/Game.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const resourceRoot = path.join(root, 'cocos-first/assets/resources');
const sourceRoot = 'mm/big-store1';
const targetRoot = 'mm/wenxiong1';
const source = path.join(resourceRoot, sourceRoot);
const destination = path.join(resourceRoot, targetRoot);
const work = path.join(root, 'temp/wenxiong-plan');

// 环境源由单独脚本维护；本入口每次重建轻量几何，防止漏合并或沿用陈旧碰撞。
const python = fs.existsSync(path.join(root, '.venv/bin/python3'))
  ? path.join(root, '.venv/bin/python3')
  : 'python3';

execFileSync(python, [path.join(root, 'scripts/generate_wenxiong_environment.py')], {
  cwd: root,
  stdio: 'pipe',
});

const environment = JSON.parse(
  fs.readFileSync(path.join(work, 'environment-geometry.json'), 'utf8'),
);

const roomLayout = environment.layout;

if (!roomLayout?.roomBounds || !roomLayout.taskCenterZ)
  throw new Error('扩房环境必须提供统一的roomBounds与taskCenterZ。');

const wallExtension = roomLayout.wallExtension;

/** 读取唯一资源源稿，生成时不修改已有店铺的配置。 */
function read(name) {
  return JSON.parse(fs.readFileSync(path.join(source, name), 'utf8'));
}

/** 输出纯数据文件；场景及资源 UUID 由 Creator 导入与保存。 */
function write(name, value) {
  fs.writeFileSync(path.join(destination, name), JSON.stringify(value, null, 2) + '\n');
}

/** 将白板中心坐标换算为逻辑平面，保持原左右、上下相对关系。 */
function boardPoint(cx, cy) {
  return { x: (cx - 1000) * 0.12, z: (700 - cy) * 0.12 };
}

/** 门口、顾客与员工跟随北墙整体移动，不把扩房前的室外出生点留在室内。 */
function entrancePoint(cx, cy) {
  const point = boardPoint(cx, cy);

  point.z += wallExtension;

  return point;
}

/** 顾客从门口左侧进店，与右侧离店动线保持四单位横向净距。 */
function customerEntrancePoint(cx, cy) {
  const point = entrancePoint(cx, cy);

  point.x -= 2;

  return point;
}

/** 同门离店使用右侧通道，不与补员在门外共用一个终点。 */
function customerExitPoint(cx, cy) {
  const point = entrancePoint(cx, cy);

  point.x += 2;

  return point;
}

/** 平移逻辑点及嵌套槽位；原网格坐标和向量不经过此函数。 */
function translate(value, delta, key = '') {
  if (Array.isArray(value)) {
    if ((key === 'position' || key === 'translation') && value.length === 3)
      return [value[0] + delta.x, value[1], value[2] - delta.z];

    if (key === 'matrix' && value.length === 16) {
      const matrix = [...value];

      matrix[3] += delta.x;
      matrix[11] -= delta.z;

      return matrix;
    }

    return value.map(
      /** 槽位数组中每个点独立平移，避免多个设施共享对象。 */
      (item) => translate(item, delta),
    );
  }

  if (!value || typeof value !== 'object') return value;

  const result = {};

  for (const [childKey, child] of Object.entries(value)) {
    result[childKey] = ['cashStackStep', 'customerSlotOffsets'].includes(childKey)
      ? structuredClone(child)
      : translate(child, delta, childKey);
  }

  if (typeof value.x === 'number' && typeof value.z === 'number') {
    result.x += delta.x;
    result.z += delta.z;
  }

  if (typeof value.x1 === 'number' && typeof value.z1 === 'number') {
    result.x1 += delta.x;
    result.x2 += delta.x;
    result.z1 += delta.z;
    result.z2 += delta.z;
  }

  return result;
}

/** 围绕设施中心完整旋转半周；世界点绕中心，方向向量与四元数只应用旋转。 */
function rotateHalfTurn(value, center, key = '') {
  if (Array.isArray(value)) {
    if ((key === 'position' || key === 'translation') && value.length === 3)
      return [2 * center.x - value[0], value[1], -2 * center.z - value[2]];

    if (key === 'rotation' && value.length === 4) return [value[2], value[3], -value[0], -value[1]];

    if (key === 'matrix' && value.length === 16) {
      const matrix = [...value];

      for (let column = 0; column < 4; column++) {
        matrix[column] *= -1;
        matrix[8 + column] *= -1;
      }

      matrix[3] += 2 * center.x;
      matrix[11] -= 2 * center.z;

      return matrix;
    }

    return value.map(
      /** 槽位和碰撞角点各自保留原顺序，只改变平面姿态。 */
      (entry) => rotateHalfTurn(entry, center),
    );
  }

  if (!value || typeof value !== 'object') return value;

  const result = {};

  for (const [childKey, child] of Object.entries(value)) {
    const vector = ['cashStackStep', 'customerSlotOffsets'].includes(childKey);

    result[childKey] = rotateHalfTurn(child, vector ? { x: 0, z: 0 } : center, childKey);
  }

  if (typeof value.x === 'number' && typeof value.z === 'number') {
    result.x = 2 * center.x - value.x;
    result.z = 2 * center.z - value.z;
  }

  if (typeof value.x1 === 'number' && typeof value.z1 === 'number') {
    result.x1 = 2 * center.x - value.x2;
    result.x2 = 2 * center.x - value.x1;
    result.z1 = 2 * center.z - value.z2;
    result.z2 = 2 * center.z - value.z1;
  }

  if (typeof value.yaw === 'number') result.yaw = ((value.yaw + 360) % 360) - 180;

  return result;
}

/** 读取源节点真实实体四缘，忽略地垫，供行列对齐与建设地贴占地中心使用。 */
function sourceEdges(sceneData, station) {
  let north = -Infinity;
  let south = Infinity;
  let east = -Infinity;
  let west = Infinity;

  for (const node of sceneData.nodes) {
    const sourcePath = node.extras?.source_path || node.name;

    if (!sourcePath.startsWith(station.sourcePath + '/')) continue;

    const [qx, qy, qz, qw] = node.rotation || [0, 0, 0, 1];
    const scale = node.scale || [1, 1, 1];
    const translation = node.translation || [0, 0, 0];
    let maxY = -Infinity;
    let maxZ = -Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let minX = Infinity;

    for (const part of sceneData.meshes[node.mesh]) {
      for (let index = 0; index < part.positions.length; index += 3) {
        const x = part.positions[index] * scale[0];
        const y = part.positions[index + 1] * scale[1];
        const z = part.positions[index + 2] * scale[2];
        const ix = qw * x + qy * z - qz * y;
        const iy = qw * y + qz * x - qx * z;
        const iz = qw * z + qx * y - qy * x;
        const iw = -qx * x - qy * y - qz * z;

        maxY = Math.max(maxY, iy * qw - iw * qy - iz * qx + ix * qz + translation[1]);
        const logicalZ = -(iz * qw - iw * qz - ix * qy + iy * qx + translation[2]);
        const worldX = ix * qw - iw * qx - iy * qz + iz * qy + translation[0];

        maxZ = Math.max(maxZ, logicalZ);
        minZ = Math.min(minZ, logicalZ);
        maxX = Math.max(maxX, worldX);
        minX = Math.min(minX, worldX);
      }
    }

    if (maxY > 0.38) {
      north = Math.max(north, maxZ);
      south = Math.min(south, minZ);
      east = Math.max(east, maxX);
      west = Math.min(west, minX);
    }
  }

  if (!Number.isFinite(north)) throw new Error(`缺少设施可测北缘：${station.id}`);

  return { north, south, east, west };
}

/** 将可见色Mat的真实顶点变到本关逻辑平面，不从工作点推测交互范围。 */
function matPoint(node, x, y, z) {
  const [qx, qy, qz, qw] = node.rotation || [0, 0, 0, 1];
  const scale = node.scale || [1, 1, 1];
  const translation = node.translation || [0, 0, 0];

  x *= scale[0];
  y *= scale[1];
  z *= scale[2];

  const ix = qw * x + qy * z - qz * y;
  const iy = qw * y + qz * x - qx * z;
  const iz = qw * z + qx * y - qy * x;
  const iw = -qx * x - qy * y - qz * z;

  return {
    x: ix * qw - iw * qx - iy * qz + iz * qy + translation[0],
    z: -(iz * qw - iw * qz - ix * qy + iy * qx + translation[2]),
  };
}

/** 计算有序凸轮廓的转向，保留圆角色块外缘而不是扩大为统一半径。 */
function cross(a, b, c) {
  return (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
}

/** 从实际色Mat的全部顶点提取有序外轮廓，去掉中心点和重复三角顶点。 */
function visibleMatPolygon(node) {
  const unique = new Map();

  for (const part of originalScene.meshes[node.mesh]) {
    for (let index = 0; index < part.positions.length; index += 3) {
      const point = matPoint(
        node,
        part.positions[index],
        part.positions[index + 1],
        part.positions[index + 2],
      );

      unique.set(`${point.x.toFixed(7)}:${point.z.toFixed(7)}`, point);
    }
  }

  const points = [...unique.values()].sort(
    /** 单调链需要按横轴与纵轴稳定排序，输出不会自交的真实轮廓。 */
    (a, b) => a.x - b.x || a.z - b.z,
  );

  const lower = [];
  const upper = [];

  for (const point of points) {
    while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), point) <= 1e-7) lower.pop();

    lower.push(point);
  }

  for (let index = points.length - 1; index >= 0; index--) {
    const point = points[index];

    while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), point) <= 1e-7) upper.pop();

    upper.push(point);
  }

  const polygon = lower.slice(0, -1).concat(upper.slice(0, -1));

  if (polygon.length < 3) throw new Error(`可见色Mat轮廓无效：${node.name}`);

  return polygon;
}

/** 收银色块只保留柜台玩家工作半侧，不能把门口顾客排队面也当成收银服务区。 */
function clipWorkSide(polygon, station) {
  const direction = { x: station.usePoint.x - station.x, z: station.usePoint.z - station.z };
  const result = [];

  /** 有符号工作面距离以真实玩家点决定，不从左右台名称猜朝向。 */
  function distance(point) {
    return (point.x - station.x) * direction.x + (point.z - station.z) * direction.z;
  }

  for (let index = 0; index < polygon.length; index++) {
    const a = polygon[index];
    const b = polygon[(index + 1) % polygon.length];
    const da = distance(a);
    const db = distance(b);

    if (da >= -1e-7) result.push(a);

    if (da >= 0 !== db >= 0) {
      const t = da / (da - db);

      result.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
    }
  }

  return result;
}

/** 工作停留点必须在真实色块内；角色碰撞胶囊仍由现有交互系统按原半径判定。 */
function insidePolygon(point, polygon) {
  let positive = false;
  let negative = false;

  for (let index = 0; index < polygon.length; index++) {
    const turn = cross(polygon[index], polygon[(index + 1) % polygon.length], point);

    if (turn > 1e-7) positive = true;

    if (turn < -1e-7) negative = true;
  }

  return !(positive && negative);
}

/** 提供原工作点及色块内沿边候选，避免把导航目标投到架体或墙外。 */
function matCandidates(preferred, polygon) {
  const center = { x: 0, z: 0 };
  const candidates = [preferred];

  for (const point of polygon) {
    center.x += point.x / polygon.length;
    center.z += point.z / polygon.length;
  }

  for (let index = 0; index < polygon.length; index++) {
    const a = polygon[index];
    const b = polygon[(index + 1) % polygon.length];
    const dx = b.x - a.x;
    const dz = b.z - a.z;

    const t = Math.max(
      0,
      Math.min(1, ((preferred.x - a.x) * dx + (preferred.z - a.z) * dz) / (dx * dx + dz * dz)),
    );

    for (const point of [
      a,
      { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 },
      { x: a.x + dx * t, z: a.z + dz * t },
    ]) {
      const length = Math.hypot(center.x - point.x, center.z - point.z) || 1;

      candidates.push({
        x: point.x + ((center.x - point.x) * 0.35) / length,
        z: point.z + ((center.z - point.z) * 0.35) / length,
      });
    }
  }

  candidates.push(center);

  return candidates;
}

/** 同步作者站位、渲染位置、朝向四元数和矩阵，避免只有逻辑点改到展示面。 */
function authoredPose(template, point, lookAt) {
  const yaw = -Math.atan2(lookAt.x - point.x, lookAt.z - point.z);
  const cosine = Math.cos(yaw);
  const sine = Math.sin(yaw);
  const y = point.y || 0;

  return {
    ...structuredClone(template),
    ...point,
    position: [point.x, y, -point.z],
    rotation: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)],
    scale: [1, 1, 1],
    matrix: [cosine, 0, sine, point.x, 0, 1, 0, y, -sine, 0, cosine, -point.z, 0, 0, 0, 1],
    lookAt: { ...lookAt },
  };
}

/** 生成独立注视目标的完整平移记录，顾客朝真实展品或前一位队友转身。 */
function authoredLookAt(id, name, point) {
  const pose = authoredPose({ id, name }, point, { ...point, z: point.z + 1 });

  delete pose.lookAt;

  return pose;
}

const original = read('level-definition.json');
const originalScene = read('scene.json');
const originalSlots = read('interaction-slots.json');
const originalWorldUi = read('world-ui-anchors.json');
const originalCheckout = read('checkout-anchors.json');
const originalPadVisuals = read('pad-visuals.json');

const originalEditorMap = JSON.parse(
  fs.readFileSync(
    path.join(root, 'cocos-first/assets/editor-models-big-store1/mesh-map.json'),
    'utf8',
  ),
);

const facilities = [
  ['Plant_Tomato', '番茄采集点一', 717.25, 875, 'firstHarvest', 'o1:5'],
  ['Plant_Tomato2', '番茄采集点二', 717.25, 935, 'secondHarvest', 'o2:10'],
  ['Shelf02_Tomato', '绷带架', 825.5, 636.5, 'tomatoShelf', 'o1:3'],
  ['Machine_Blender', '枕头机', 772.9375, 482, 'sauceMachine', 'o2:9'],
  ['Shelf01_TomatoSauce', '枕头架', 606.5, 544.5, 'sauce', 'o2:11'],
  ['Animal_Cow', '树脂', 1335.5625, 905, 'milkSource', 'o1:7'],
  ['Shelf05_Fridge', '树脂架', 1445.0625, 631.5, 'milk', 'o1:4'],
  ['Machine_ButterChurner', '香膏机', 1038.875, 928.5, 'butterMachine', 'o2:15'],
  ['Fridge02_Butter', '香膏架', 1038.875, 631.5, 'butter', 'o2:14'],
  ['Machine_Mozzarella', '蜡烛机', 1385.6875, 482, 'mozzarellaMachine', 'o2:16'],
  ['Shelf03_Mozzarella', '蜡烛架', 1151.125, 482, 'mozzarella', 'o1:6'],
  ['CashierDesk2', '左区收银台', 612.875, 713, 'base', 'o1:1'],
  ['CashierDesk', '收银台', 1222.0625, 713, 'area2', 'o2:12'],
];

const rightStageIds = new Set([
  'area2',
  'milkSource',
  'milk',
  'butterMachine',
  'butter',
  'mozzarellaMachine',
  'mozzarella',
]);

const placements = [];

const northernStations = new Set([
  'Machine_Blender',
  'Shelf01_TomatoSauce',
  'Shelf03_Mozzarella',
  'Machine_Mozzarella',
]);

// 北墙恢复原尺寸，南侧仅增加四单位空地；设施保持原版主体行距，把新增空地留给清晰地贴。
const northernModelEdge = roomLayout.roomBounds.maxZ - roomLayout.innerWallThickness / 2 - 1.5;

const southernModelEdge =
  roomLayout.roomBounds.minZ + roomLayout.innerWallThickness / 2 + 1.5 + roomLayout.southExtension;

const stations = [];
const sceneNodes = [];
const slots = {};
const interactionAreas = {};
const visibleMatBindings = [];

const worldUi = {
  sourceVersion: '文兄关1 · MiniMart 1.89.5 资源复用',
  coordinateSystem: originalWorldUi.coordinateSystem,
  inputs: {},
  maxSlots: originalWorldUi.maxSlots,
  jobs: {},
};

const checkout = { sourceVersion: originalCheckout.sourceVersion, cashiers: {} };

for (const [id, name, cx, cy, stageId, sourceNodeId] of facilities) {
  const sourceStation = original.stations.find(
    /** 复用明确选择的生产或展示设施，禁止混入未批准商品。 */
    (station) => station.id === id,
  );

  const referenceTarget = boardPoint(cx, cy);
  const target = { ...referenceTarget };

  // 香膏机半周转向后输入输出朝店内，实体南缘与底墙保持一米半。
  if (id === 'Machine_ButterChurner')
    target.z =
      southernModelEdge + sourceEdges(originalScene, sourceStation).north - sourceStation.z;

  // 自动产奶的树脂源保留原朝向，仅按实体南缘靠底，未使用的喂料点不再作为交互入口。
  if (id === 'Animal_Cow')
    target.z =
      southernModelEdge - (sourceEdges(originalScene, sourceStation).south - sourceStation.z);

  // 上排四件按实际北缘靠齐内墙，玩家停靠点随后独立放在入口方向的室内可达侧。
  if (northernStations.has(id))
    target.z =
      northernModelEdge - (sourceEdges(originalScene, sourceStation).north - sourceStation.z);

  const delta = { x: target.x - sourceStation.x, z: target.z - sourceStation.z };
  const cashierHalfTurn = sourceStation.kind === 'cashier';
  const halfTurn = cashierHalfTurn || id === 'Machine_ButterChurner';

  /** 同一设施的模型、槽位、包装和触发统一经过同一完整空间变换。 */
  function relocate(value, key = '') {
    const translated = translate(value, delta, key);

    return halfTurn ? rotateHalfTurn(translated, target, key) : translated;
  }

  const station = relocate(sourceStation);

  // 半周旋转后的左台队尾会伸出西墙；两台都保留原顺序中墙内可达的前三槽。
  if (cashierHalfTurn) {
    station.queueSlots = station.queueSlots
      .filter(
        /** 为队列留出三单位西侧空间，避免尾端投影到商店外侧孤岛。 */
        (slot) => slot.x >= -64.17 && slot.x <= 78.42 && slot.z >= -28.8 && slot.z <= 27.54,
      )
      .slice(0, 3);
  }

  Object.assign(station, { name, active: false, unlocked: false, stock: 0 });
  delete station.sectionId;

  // 本关树脂源采用自动产奶，避免额外添加原图没有的小麦供料链。
  if (id === 'Animal_Cow') {
    station.recipe = {};
    station.inputs = {};
    station.inputSlots = [];
    delete station.inputPoint;
  }

  stations.push(station);
  const footprint = sourceEdges(originalScene, sourceStation);

  const constructionCenter = relocate({
    x: (footprint.west + footprint.east) / 2,
    z: (footprint.north + footprint.south) / 2,
  });

  const halfDepth = (footprint.north - footprint.south) / 2;
  const cotton = ['firstHarvest', 'secondHarvest'].includes(stageId);
  const frontDirection = ['Animal_Cow', 'Machine_ButterChurner'].includes(id) ? 1 : -1;

  const constructionPad = cotton
    ? {
        x: roomLayout.cottonCenterX,
        z: roomLayout.cottonCenterZ[stageId] + (stageId === 'secondHarvest' ? 0.9 : 0),
      }
    : {
        x: constructionCenter.x,
        z: constructionCenter.z + frontDirection * (halfDepth + 3.5),
      };

  placements.push({
    stationId: id,
    sourceStationId: id,
    name,
    stageId,
    sourceNodeId,
    sourcePath: sourceStation.sourcePath,
    source: { x: sourceStation.x, y: sourceStation.y || 0, z: sourceStation.z },
    target: { ...target, y: sourceStation.y || 0 },
    delta,
    rotationDegreesY: halfTurn ? 180 : 0,
    constructionCenter,
    constructionPad,
    constructionTarget: cotton ? 'cotton-region' : 'facility-front',
    constructionFrontDirection: frontDirection,
    entranceReferenceUsePoint:
      sourceStation.kind === 'shelf'
        ? translate(sourceStation.usePoint, {
            x: referenceTarget.x - sourceStation.x,
            z: referenceTarget.z - sourceStation.z,
          })
        : undefined,
    northernModelEdge: northernStations.has(id) ? northernModelEdge : undefined,
    southernModelEdge: ['Machine_ButterChurner', 'Animal_Cow'].includes(id)
      ? southernModelEdge
      : undefined,
  });

  slots[id] = relocate(originalSlots[id]);

  if (cashierHalfTurn) slots[id].queueSlots = structuredClone(station.queueSlots);

  if (id === 'Animal_Cow') slots[id].inputSlots = [];

  const native = NATIVE_INTERACTION_AREAS[id];
  const harvest = NATIVE_HARVEST_AREAS[id];

  if (native || harvest) {
    const area = native
      ? relocate(native)
      : {
          root: { ...target },
          input: [],
          output: [
            {
              contactId: `${targetRoot}:${id}:harvest`,
              product: station.product,
              corners: relocate(harvest.corners),
            },
          ],
        };

    area.dataset = targetRoot;

    if (id === 'Animal_Cow') area.input = [];

    interactionAreas[id] = area;
  }

  if (originalWorldUi.inputs[id] && id !== 'Animal_Cow')
    worldUi.inputs[id] = relocate(originalWorldUi.inputs[id]);

  if (originalCheckout.cashiers[id])
    checkout.cashiers[id] = relocate(originalCheckout.cashiers[id]);

  for (const originalNode of originalScene.nodes) {
    const sourcePath = originalNode.extras?.source_path || originalNode.name;

    if (!sourcePath.startsWith(sourceStation.sourcePath + '/')) continue;

    const node = structuredClone(originalNode);

    node.translation = relocate(node.translation || [0, 0, 0], 'translation');

    if (halfTurn) node.rotation = relocate(node.rotation || [0, 0, 0, 1], 'rotation');

    node.extras = {
      ...node.extras,
      facilityId: id,
      sourceRoot: sourceStation.sourcePath,
      originalTranslation: originalNode.translation || [0, 0, 0],
      originalRotation: originalNode.rotation || [0, 0, 0, 1],
      activationStageIds: [rightStageIds.has(stageId) ? 'area2' : stageId],
      initiallyActive: stageId === 'base',
    };

    sceneNodes.push(node);
  }
}

const leftCashier = stations.find(
  /** 左台顾客改从右侧向东排队，模型与玩家南侧工作位保持不变。 */
  (station) => station.id === 'CashierDesk2',
);

for (let index = 0; index < leftCashier.queueSlots.length; index++) {
  const originalSlot = leftCashier.queueSlots[index];

  const point = {
    x: index === 0 ? originalSlot.x : 2 * leftCashier.x - originalSlot.x,
    y: originalSlot.y || 0,
    z: originalSlot.z,
  };

  const previous = index === 0 ? leftCashier : leftCashier.queueSlots[index - 1];
  const lookAt = { x: previous.x, y: (previous.y || 0) + 2, z: previous.z };

  leftCashier.queueSlots[index] = authoredPose(originalSlot, point, lookAt);
}

leftCashier.lookAtPoints = leftCashier.queueSlots.map(
  /** 首位朝柜台，其后各朝前一位，不能继续沿用原来朝西排队的注视点。 */
  (slot, index) =>
    authoredLookAt(
      slot.lookAtTransformId || `left-queue-look-${index}`,
      '右侧排队注视点',
      slot.lookAt,
    ),
);

leftCashier.customerPoint = structuredClone(leftCashier.queueSlots[0]);
const leftQueueTail = leftCashier.queueSlots.at(-1);

// 从商品展示面前往右侧队尾入口，再向柜台推进，避免只改站位却仍从左侧横插。
leftCashier.queueEntryPoint = { x: leftQueueTail.x + 4, z: leftQueueTail.z + 3 };
slots.CashierDesk2.queueSlots = structuredClone(leftCashier.queueSlots);
slots.CashierDesk2.lookAtPoints = structuredClone(leftCashier.lookAtPoints);

for (const station of stations) {
  const mats = sceneNodes.filter(
    /** 只使用本设施实际可见的色Mat源节点，不用整个房间地坪冒充物件触发区。 */
    (node) =>
      node.extras.facilityId === station.id &&
      /_mat(?:\.\d+)?$/i.test(node.name.split('/').at(-1)) &&
      node.extras.runtimeVisible !== false,
  );

  if (!mats.length) continue;

  const area = {
    dataset: targetRoot,
    root: { x: station.x, y: station.y || 0, z: station.z },
    input: [],
    output: [],
    service: [],
    cash: [],
  };

  for (const node of mats) {
    const polygon = visibleMatPolygon(node);

    const binding = {
      stationId: station.id,
      sourcePath: node.name,
      meshIndex: node.mesh,
      polygon,
      actionSource: 'custom-visible-color-mat',
    };

    if (station.kind === 'shelf') {
      area.input.push({
        contactId: `custom-visible-mat:${station.id}:input:${node.mesh}`,
        product: station.product,
        corners: polygon,
      });
    } else if (station.kind === 'machine' || station.kind === 'animal') {
      for (const product of Object.keys(station.recipe || {}))
        area.input.push({
          contactId: `custom-visible-mat:${station.id}:input:${product}:${node.mesh}`,
          product,
          corners: polygon,
        });

      area.output.push({
        contactId: `custom-visible-mat:${station.id}:output:${node.mesh}`,
        product: station.product,
        corners: polygon,
      });
    } else if (station.kind === 'cashier') {
      const service = clipWorkSide(polygon, station);

      area.service.push({
        contactId: `custom-visible-mat:${station.id}:service:${node.mesh}`,
        product: '',
        corners: service,
      });

      binding.servicePolygon = service;
    }

    visibleMatBindings.push(binding);
  }

  if (station.kind === 'cashier' && station.cashPickupArea?.length)
    area.cash.push({
      contactId: `retained-native-cash:${station.id}`,
      product: 'cash',
      corners: station.cashPickupArea,
    });

  interactionAreas[station.id] = area;
}

/** 按已批准解锁链聚合设施，同阶段的机器与货架共同开放。 */
function stage(id, name, cost, requires, cx, cy) {
  return {
    id,
    name,
    cost,
    ...boardPoint(cx, cy),
    y: 0.2,
    stations: placements
      .filter(/** 将设施绑定到当前建设阶段。 */ (entry) => entry.stageId === id)
      .map(/** 仅输出稳定设施标识供运行时激活。 */ (entry) => entry.stationId),
    requires,
    nodeName: `Wenxiong_${id}`,
  };
}

/** 设施分拆地贴采用空地世界坐标，避免覆盖原版操作点或相邻建设地贴。 */
function stageAt(id, name, cost, requires, x, z) {
  return stage(id, name, cost, requires, 1000 + x / 0.12, 700 - z / 0.12);
}

/** 设施地贴放室内工作面前方，棉田使用本标区空地，保证模型出现后玩家仍在实体之外。 */
function facilityStage(id, name, cost, requires) {
  const placement = placements.find(
    /** 每个付费设施阶段只绑定自己的目标，不能沿用相邻地贴的空地坐标。 */
    (entry) => entry.stageId === id,
  );

  if (!placement) throw new Error(`建设地贴缺少实体占地：${id}`);

  return stageAt(
    id,
    name,
    cost,
    requires,
    placement.constructionPad.x,
    placement.constructionPad.z,
  );
}

const stages = [
  stage('base', '开局营业区', 0, [], 717.25, 805),
  facilityStage('firstHarvest', '棉田一', 10, ['base']),
  facilityStage('tomatoShelf', '绷带架', 10, ['firstHarvest']),
  facilityStage('secondHarvest', '棉田二', 10, ['tomatoShelf']),
  facilityStage('sauceMachine', '枕头机', 20, ['job:cashier']),
  facilityStage('sauce', '枕头架', 20, ['sauceMachine']),
  stageAt('area2', '区域2', 20, ['job:shelver'], 0.94, -4.554),
  facilityStage('milk', '树脂架', 10, ['area2']),
  facilityStage('milkSource', '树脂', 20, ['milk']),
  facilityStage('butterMachine', '香膏机', 20, ['job:cashierRight']),
  facilityStage('butter', '香膏架', 10, ['butterMachine']),
  facilityStage('mozzarellaMachine', '蜡烛机', 20, ['job:shelverRight']),
  facilityStage('mozzarella', '蜡烛架', 20, ['mozzarellaMachine']),
];

// 两区各有一位收银和补货，四次招聘穿插在建设里程碑中，不能连着显示多个招聘目标。
const jobs = [
  {
    id: 'cashier',
    name: '左区收银员',
    role: 'cashier',
    visualRole: 'worker2',
    cost: 20,
    requires: ['secondHarvest'],
    x: -59.3,
    y: 0.2,
    z: 10,
    spawnPoint: entrancePoint(492.875, 405),
    cashierStationId: 'CashierDesk2',
    stations: ['CashierDesk2'],
  },
  {
    id: 'shelver',
    name: '左区补货员',
    role: 'shelf',
    visualRole: 'worker1',
    cost: 20,
    requires: ['sauce', 'job:cashier'],
    x: -59.3,
    y: 0.2,
    z: -13,
    spawnPoint: entrancePoint(492.875, 405),
    products: ['tomato', 'sauce'],
    sourceStations: ['Plant_Tomato', 'Plant_Tomato2', 'Machine_Blender'],
    targetStations: ['Shelf02_Tomato', 'Shelf01_TomatoSauce'],
  },
  {
    id: 'cashierRight',
    name: '右区收银员',
    role: 'cashier',
    visualRole: 'worker2',
    cost: 20,
    requires: ['milkSource', 'job:shelver'],
    x: 62,
    y: 0.2,
    z: -14,
    spawnPoint: entrancePoint(1016.125, 405),
    cashierStationId: 'CashierDesk',
    stations: ['CashierDesk'],
  },
  {
    id: 'shelverRight',
    name: '右区补货员',
    role: 'shelf',
    visualRole: 'worker1',
    cost: 20,
    requires: ['butter', 'job:cashierRight'],
    x: 62,
    y: 0.2,
    z: 20,
    spawnPoint: entrancePoint(1016.125, 405),
    products: ['milk', 'butter', 'mozzarella'],
    sourceStations: ['Animal_Cow', 'Machine_ButterChurner', 'Machine_Mozzarella'],
    targetStations: ['Shelf05_Fridge', 'Fridge02_Butter', 'Shelf03_Mozzarella'],
  },
];

const deliveryTasks = [
  {
    id: 'milkOffering',
    name: '树脂祭祀区域',
    product: 'milk',
    amount: 5,
    ...boardPoint(1626.625, 522.75),
    z: roomLayout.taskCenterZ.milkOffering,
    radius: 4,
    requires: ['milkSource'],
    reward: 20,
    requiredForCompletion: true,
  },
  {
    id: 'butterOffering',
    name: '香膏祭祀区域',
    product: 'butter',
    amount: 5,
    ...boardPoint(1626.625, 705.25),
    z: roomLayout.taskCenterZ.butterOffering,
    radius: 4,
    requires: ['butter'],
    reward: 20,
    requiredForCompletion: true,
  },
  {
    id: 'mozzarellaOffering',
    name: '蜡烛祭祀区域',
    product: 'mozzarella',
    amount: 5,
    ...boardPoint(1626.625, 887.75),
    z: roomLayout.taskCenterZ.mozzarellaOffering,
    radius: 4,
    requires: ['mozzarella'],
    reward: 20,
    requiredForCompletion: true,
  },
];

// 每单约覆盖一块早期地贴的收入，建设仍须正常采集、补货、收银与驻留付款。
const plannerPrices = { tomato: 5, sauce: 8, milk: 8, butter: 12, mozzarella: 15 };

const definition = {
  id: 'minimart-wenxiong1-v1',
  datasetRoot: targetRoot,
  startingMoney: 20,
  productCatalog: Object.fromEntries(
    ['tomato', 'sauce', 'milk', 'butter', 'mozzarella'].map(
      /** 仅保留已批准的五种商品，阻止顾客生成无法完成的其他订单。 */
      (id) => [id, { ...original.productCatalog[id], price: plannerPrices[id] }],
    ),
  ),
  customerDemand: {
    mode: 'procedural',
    orders: [{ id: 'fallback-tomato', types: [1], required: [1] }],
    openingOrders: Array.from(
      { length: 10 },
      /** 前十位实际分配订单的顾客固定需求两个番茄，之后恢复本区随机订单。 */
      (_, index) => ({ id: `opening-${index}`, types: [1], required: [2] }),
    ),
    productTypes: { 1: 'tomato', 3: 'sauce', 12: 'milk', 75: 'butter', 135: 'mozzarella' },
    basicDemandUpToIndex: 0,
    startProceduralFromIndex: 0,
    startCodeProceduralFromIndex: 0,
    maxUnachievablePressure: 0,
  },
  customerGroups: [
    {
      id: 'left',
      products: ['tomato', 'sauce'],
      cashierStationId: 'CashierDesk2',
      requires: ['tomatoShelf'],
      mixedAfter: 'butter',
      mixedProducts: ['milk', 'butter', 'mozzarella'],
      mixedChance: 0.25,
      spawnPoint: customerEntrancePoint(492.875, 400),
      exitPoint: customerExitPoint(492.875, 390),
    },
    {
      id: 'right',
      products: ['milk', 'butter', 'mozzarella'],
      cashierStationId: 'CashierDesk',
      requires: ['milkSource'],
      mixedAfter: 'butter',
      mixedProducts: ['tomato', 'sauce'],
      mixedChance: 0.25,
      spawnPoint: customerEntrancePoint(1016.125, 400),
      exitPoint: customerExitPoint(1016.125, 390),
    },
  ],
  playerSpawn: { x: -37, z: -9 },
  initialCash: [],
  stages,
  jobs,
  stations,
  customerSpawns: [customerEntrancePoint(492.875, 400), customerEntrancePoint(1016.125, 400)],
  customerExits: [customerExitPoint(492.875, 390), customerExitPoint(1016.125, 390)],
  customerActivationSlots: [
    {
      id: 'guest1',
      stage: 'tomatoShelf',
      customerGroupId: 'left',
      initialPosition: customerEntrancePoint(492.875, 420),
    },
    {
      id: 'guest2',
      stage: 'secondHarvest',
      customerGroupId: 'left',
      initialPosition: customerEntrancePoint(492.875, 410),
    },
    {
      id: 'guest3',
      stage: 'milkSource',
      customerGroupId: 'right',
      initialPosition: customerEntrancePoint(1016.125, 410),
    },
    // 新名额与旧名额共用首次入口，净距释放后才入场，避免同帧叠生两个人。
    {
      id: 'guest4',
      stage: 'tomatoShelf',
      customerGroupId: 'left',
      initialPosition: customerEntrancePoint(492.875, 420),
    },
    {
      id: 'guest5',
      stage: 'tomatoShelf',
      customerGroupId: 'left',
      initialPosition: customerEntrancePoint(492.875, 410),
    },
    {
      id: 'guest6',
      stage: 'milkSource',
      customerGroupId: 'right',
      initialPosition: customerEntrancePoint(1016.125, 410),
    },
  ],
  // 旧独立右台阶段通过 retiredStageIds 兼容读档，不再作为零元地贴留在编辑层级或统计里。
  initialUnlockedStages: ['base'],
  retiredStageIds: ['rightCashier'],
  retiredJobIds: [],
  facilityTransforms: {},
  interactionAreas,
  deliveryTasks,
  navigation: {
    bounds: { minX: -104, maxX: 87, minZ: -39 - wallExtension, maxZ: 42 + wallExtension },
    obstacles: [],
  },
  camera: {
    offset: { x: 77.379997, y: 253.929993, z: 310.619995 },
    projection: 0,
    fov: 45,
    fovAxis: 0,
    orthoHeight: 35,
    near: 0.1,
    far: 1000,
  },
  cameraHighlights: {},
  cameraLandmarks: {},
  upgradeRules: { factories: [], workers: [] },
  simulation: {
    maxCustomers: 6,
    goal: 1000000,
    capacity: 3,
    customerSlotJitter: 0,
    customerSpawnMinDistance: 4.2,
    customerMinDistance: 4.2,
    customerExitRadius: 4.2,
  },
};

const extraMeshes = environment.meshes.map(
  /** 环境材质索引从大店材质表末尾追加，不覆盖任何原资源引用。 */
  (parts) =>
    parts.map(
      /** 保留几何及顶点数据，仅修正材质表索引。 */
      (part) => ({ ...part, material: part.material + originalScene.materials.length }),
    ),
);

const environmentNodes = environment.nodes.map(
  /** 环境网格索引使用独立追加段，设施原网格索引保持原值。 */
  (node) => ({
    ...node,
    mesh: node.mesh + originalScene.meshes.length,
    extras: {
      ...node.extras,
      ...(node.name.includes('/任务/树脂祭祀区/')
        ? { activationStageIds: ['milkSource'], initiallyActive: false }
        : node.name.includes('/任务/香膏祭祀区/')
          ? { activationStageIds: ['butter'], initiallyActive: false }
          : node.name.includes('/任务/蜡烛祭祀区/')
            ? { activationStageIds: ['mozzarella'], initiallyActive: false }
            : node.name.endsWith('/地形/右区绿色地坪') || node.name.includes('/入口/右入口/')
              ? { activationStageIds: ['area2'], initiallyActive: false }
              : {}),
    },
  }),
);

const editorNodes = sceneNodes.map(
  /** 按完整原路径复用已导入的网格及材质 UUID，作者位置读取本关重定位数据。 */
  (node, index) => {
    const sourcePath = node.extras?.source_path || node.name;

    const binding = originalEditorMap.nodes.find(
      /** 只允许精确源路径匹配，防止同名模型错误绑定另一设施。 */
      (entry) => entry.sourcePath === sourcePath,
    );

    if (!binding?.meshUuid || !binding.materialUuids?.length)
      throw new Error(`Creator 原生模型绑定缺失：${sourcePath}`);

    return {
      ...binding,
      sourceIndex: index,
      sourcePath,
      translation: node.translation,
      rotation: node.rotation || [0, 0, 0, 1],
      scale: node.scale || [1, 1, 1],
      extras: structuredClone(node.extras),
      facilityId: node.extras.facilityId,
      sourceRoot: node.extras.sourceRoot,
    };
  },
);

definition.navigation.obstacles.push(...environment.navigationObstacles);

// 全开放夹具只用于作者静态导航校验，不把其资金、解锁、库存或人物进度写入生产定义。
const workPointFixture = new Game({ levelDefinition: definition, config: { maxCustomers: 0 } });
const visibleWorkSelections = [];

for (const stage of stages)
  if (!workPointFixture.state.unlockedStages.includes(stage.id))
    workPointFixture._openStage(stage.id);

for (const station of stations) {
  if (
    !visibleMatBindings.some(
      /** 没有可见Mat证据的牛和作物继续使用原生盒，不改成统一色块距离。 */
      (binding) => binding.stationId === station.id,
    )
  )
    continue;

  const fixtureStation = workPointFixture.station(station.id);

  const sides =
    station.kind === 'cashier'
      ? [['service', 'usePoint']]
      : station.kind === 'shelf'
        ? [['input', 'usePoint']]
        : [
            ['input', 'inputPoint'],
            ['output', 'outputPoint'],
          ];

  for (const [side, key] of sides) {
    let preferred = station[key];
    const areas = interactionAreas[station.id][side];

    if (!preferred || !areas.length) continue;

    let displayFrontLimit = Infinity;

    if (station.kind === 'shelf') {
      const polygon = areas[0].corners;
      const minX = Math.min(...polygon.map(/** 取真实色块横向边缘。 */ (point) => point.x));
      const minZ = Math.min(...polygon.map(/** 展示面原向朝逻辑负Z。 */ (point) => point.z));

      const frontObstacle = Math.min(
        ...station.navigationObstacles.map(
          /** 玩家半径三的停留点必须在物理架体之前。 */ (box) => box.z1,
        ),
      );

      preferred = { ...preferred, x: minX + 0.1, z: Math.min(minZ + 0.4, frontObstacle - 3.05) };
      displayFrontLimit = Math.min(minZ + 2, frontObstacle - 1.05);
    }

    let best = null;
    let bestDistance = Infinity;

    for (const area of areas) {
      for (const point of matCandidates(preferred, area.corners)) {
        if (
          point.z > displayFrontLimit ||
          !insidePolygon(point, area.corners) ||
          !workPointFixture.isWalkable(point.x, point.z, 3) ||
          !workPointFixture.playerInteractions.nativeContact(point, fixtureStation, side) ||
          !workPointFixture.findPath(definition.playerSpawn, { ...point, navigationRadius: 3 })
            .length
        )
          continue;

        const distance = Math.hypot(point.x - preferred.x, point.z - preferred.z);

        if (distance < bestDistance) {
          bestDistance = distance;
          best = point;
        }
      }
    }

    if (!best) throw new Error(`可见色Mat缺少墙内可达的${side}工作点：${station.id}`);

    station[key] = { ...preferred, x: best.x, z: best.z };
    fixtureStation[key] = station[key];

    visibleWorkSelections.push({
      stationId: station.id,
      side,
      key,
      point: station[key],
      selection: 'inside-visible-mat-radius3-connected',
    });
  }
}

const customerDisplayRebindings = [];

for (const station of stations) {
  if (station.kind !== 'shelf') continue;

  const fixtureStation = workPointFixture.station(station.id);
  const polygon = interactionAreas[station.id].input[0].corners;
  const minZ = Math.min(...polygon.map(/** 色Mat前沿决定顾客取货带。 */ (point) => point.z));

  const frontObstacle = Math.min(
    ...station.navigationObstacles.map(
      /** 顾客半径一停靠于架体之前，不投影到背面。 */ (box) => box.z1,
    ),
  );

  const frontZ = Math.min(minZ + 1.2, frontObstacle - 1.25);
  const oldSlots = station.customerSlots;
  const nextSlots = [];
  const looks = [];

  for (let index = 0; index < 3; index++) {
    const point = { x: station.x + (index - 1) * 4.2, y: oldSlots[index]?.y || 3.75, z: frontZ };
    let nearestProduct = station.inputSlots[0];
    let nearestDistance = Infinity;

    for (const productPoint of station.inputSlots) {
      const distance = Math.abs(productPoint.x - point.x);

      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearestProduct = productPoint;
      }
    }

    const lookAt = { x: nearestProduct.x, y: nearestProduct.y || 2, z: nearestProduct.z };

    if (
      !insidePolygon(point, polygon) ||
      !workPointFixture.isWalkable(point.x, point.z, 1) ||
      !workPointFixture.findPath(definition.playerSpawn, { ...point, navigationRadius: 1 }).length
    )
      throw new Error(`展示面顾客槽不可达：${station.id}:${index}`);

    const pose = authoredPose(oldSlots[index] || oldSlots[0], point, lookAt);

    pose.name = `展示面顾客站位${index + 1}`;
    nextSlots.push(pose);

    looks.push(
      authoredLookAt(
        pose.lookAtTransformId || `${station.id}:look:${index}`,
        '商品展示注视点',
        lookAt,
      ),
    );
  }

  station.customerSlots = nextSlots;
  station.customerPoint = structuredClone(nextSlots[0]);
  station.lookAtPoints = looks;

  station.customerSlotOffsets = [
    { x: 0, z: 0 },
    { x: 0, z: 0 },
    { x: 0, z: 0 },
  ];

  delete station.customerApproachPoints;
  delete station.customerApproachLayoutKey;
  slots[station.id].customerSlots = structuredClone(nextSlots);
  slots[station.id].lookAtPoints = structuredClone(looks);
  fixtureStation.customerSlots = structuredClone(nextSlots);
  fixtureStation.lookAtPoints = structuredClone(looks);

  customerDisplayRebindings.push({
    stationId: station.id,
    replacedCount: oldSlots.length,
    oldSlotIds: oldSlots.map(/** 保留所有旧槽定位以证明背侧记录已全部替换。 */ (slot) => slot.id),
    displaySlots: nextSlots,
    playerPoint: station.usePoint,
  });
}

fs.mkdirSync(destination, { recursive: true });
write('level-definition.json', definition);

write('scene.json', {
  geometryRoot: sourceRoot,
  omitGround: true,
  extraMeshes,
  extraMaterials: environment.materials,
  nodes: [...sceneNodes, ...environmentNodes],
});

// 原生环境映射由主流程合并；设施映射只复用大店导入引用，不生成第二份网格。
fs.writeFileSync(
  path.join(work, 'facility-map-input.json'),
  JSON.stringify(
    {
      ...originalEditorMap,
      source: '文兄关1：大店原生设施网格及材质引用，白板布局重定位',
      sceneName: 'Store01_Wenxiong',
      nodes: editorNodes,
      ground: null,
      environmentSourceIndexOffset: editorNodes.length,
    },
    null,
    2,
  ) + '\n',
);

write('interaction-slots.json', slots);
write('checkout-anchors.json', checkout);
write('world-ui-anchors.json', worldUi);

const padSources = {
  base: 'Mat_Activate_CashierDesk2',
  firstHarvest: 'Mat_Activate_Plant_Tomato2',
  tomatoShelf: 'Mat_Activate_Shelf02_Tomato',
  secondHarvest: 'Mat_Activate_Plant_Tomato2',
  sauceMachine: 'Mat_Activate_Blender',
  sauce: 'Mat_Activate_Shelf01_TomatoSauce',
  area2: 'Mat_Activate_S2_Expansion_1',
  milkSource: 'Mat_Activate_Animal_Cow',
  milk: 'Mat_Activate_Shelf05_Fridge',
  butterMachine: 'Mat_Activate_ButterChurner',
  butter: 'Mat_Activate_Fridge02_Butter',
  mozzarellaMachine: 'Mat_Activate_Mozzarella',
  mozzarella: 'Mat_Activate_Shelf03_Mozzarella',
  'job:cashier': 'Mat_Activate__Worker_Cashier_Section_1',
  'job:shelver': 'Mat_Activate__Worker_Shelf2_Section_1',
  'job:cashierRight': 'Mat_Activate__Worker_Cashier_Section_1',
  'job:shelverRight': 'Mat_Activate__Worker_Shelf2_Section_1',
};

const padDescriptors = {};

for (const [key, sourceKey] of Object.entries(padSources)) {
  const descriptor = originalPadVisuals.padDescriptors[sourceKey];

  const definition = key.startsWith('job:')
    ? jobs.find(
        /** 招聘名称与本关岗位对应，不沿用源场景的英文名称。 */
        (job) => job.id === key.slice(4),
      )
    : stages.find(
        /** 地贴显示本关建设阶段名称，图标复用实际解锁设施。 */
        (entry) => entry.id === key,
      );

  if (!descriptor?.icon || !originalPadVisuals.sprites[descriptor.icon] || !definition)
    throw new Error(`地贴源描述或原精灵缺失：${key} -> ${sourceKey}`);

  padDescriptors[key] = {
    icon: descriptor.icon,
    title: key === 'area2' ? '区域2解锁' : definition.name,
    shelf: !!descriptor.shelf,
    hasVisualBlockedGround: false,
    sourceDescriptor: sourceKey,
  };
}

write('pad-visuals.json', { visualRoot: sourceRoot, padDescriptors });

// 环境模型的原生引用同样附上最终门槛，防止作者重建时丢失区域2可见性。
const environmentMapPath = path.join(work, 'environment-map-input.json');
const environmentMap = JSON.parse(fs.readFileSync(environmentMapPath, 'utf8'));

for (const binding of environmentMap.nodes) {
  const node = environmentNodes.find(
    /** 原生网格按完整名称绑定最终场景描述，保留已导入 UUID 不变。 */
    (entry) => entry.name === binding.sourcePath,
  );

  if (!node) throw new Error(`环境原生映射缺少场景实例：${binding.sourcePath}`);

  binding.extras = structuredClone(node.extras);
}

fs.writeFileSync(environmentMapPath, JSON.stringify(environmentMap, null, 2) + '\n');

write('layout.json', {
  version: 1,
  title: '文兄关1',
  sourceDocument: 'DZ4CdpyEko2Gu2xtDL0caEOWnMf',
  sourceWhiteboard: 'Jn9zwqUWthBiQsbpgoccLni8nTf',
  geometryRoot: sourceRoot,
  boardTransform: { centerX: 1000, centerY: 700, unitsPerPixel: 0.12 },
  roomLayout,
  facilities: placements,
  visibleMatBindings,
  visibleWorkSelections,
  customerDisplayRebindings,
  deliveryTasks,
  landmarks: [
    { id: 'pyramid', name: '金字塔', sourceNodeId: 'o3:25', ...boardPoint(316.1875, 705.25) },
    { id: 'display', name: '展示', sourceNodeId: 'o3:22', ...boardPoint(500.625, 713) },
    { id: 'waiting', name: '尸体区域', sourceNodeId: 'o3:23', ...boardPoint(500.625, 650.5) },
    {
      id: 'leftCheckout',
      name: '收银台',
      sourceLabel: '祭坛功能',
      sourceNodeId: 'o1:1',
      ...boardPoint(612.875, 713),
    },
    { id: 'leftDoor', name: '门', sourceNodeId: 'o3:26', ...entrancePoint(492.875, 447.25) },
    { id: 'rightDoor', name: '门', sourceNodeId: 'o3:24', ...entrancePoint(1016.125, 447.25) },
  ],
  notes: [
    '各位置来自用户白板中心坐标；Creator 保存后的作者节点优先。',
    '只复用大店几何、纹理和动画，经营进度与存档完全独立。',
    '奶牛在本自定义关自动产奶，不要求原图未提供的小麦。',
    '祭祀区按批准方案映射为商品提交任务，不模拟死亡、祭祀或医疗行为。',
  ],
});

// 每次生成都用完整脉冲包围框检查模型、边墙及并存地贴，防止后续坐标修改重新遮挡价钱。
execFileSync(process.execPath, [path.join(root, 'scripts/check_wenxiong_pad_layout.mjs')], {
  cwd: root,
  stdio: 'pipe',
});

process.stdout.write(
  `文兄关1：${stations.length}设施、${sceneNodes.length}设施模型、` +
    `${environmentNodes.length}环境节点、3提交任务已生成。\n`,
);
