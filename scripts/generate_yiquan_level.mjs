import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NATIVE_INTERACTION_AREAS } from '../cocos-first/assets/scripts/simulation/InteractionTriggerData.ts';
import {
  HARVEST_PLAYER_RADIUS,
  NATIVE_HARVEST_AREAS,
} from '../cocos-first/assets/scripts/simulation/HarvestTriggerData.ts';
import { validateLevelDefinition } from '../cocos-first/assets/scripts/level/LevelDefinition.ts';
import { Game } from '../cocos-first/assets/scripts/Game.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourceRoot = 'mm/big-store1';
const targetRoot = 'mm/yiquan1';
const source = path.join(root, 'cocos-first/assets/resources', sourceRoot);
const destination = path.join(root, 'cocos-first/assets/resources', targetRoot);
const work = path.join(root, 'temp/yiquan-plan');
const previousDefinitionPath = path.join(destination, 'level-definition.json');

const previousDefinition = fs.existsSync(previousDefinitionPath)
  ? JSON.parse(fs.readFileSync(previousDefinitionPath, 'utf8'))
  : null;

/** 读取共享源数据，不改动 APK 还原关的模型、配置和存档。 */
function read(name) {
  return JSON.parse(fs.readFileSync(path.join(source, name), 'utf8'));
}

/** 仅输出纯数据；原生场景、资源 UUID 及元信息由 Creator 创建。 */
function write(name, data) {
  fs.writeFileSync(path.join(destination, name), JSON.stringify(data, null, 2) + '\n');
}

/** 图中每格对应一个世界单位，右为正 X、上为正逻辑 Z。 */
function point(x, z) {
  return { x: x - 42, z: z - 48 };
}

/** 四角采用稳定顺序，保存为真正的可编辑互动多边形。 */
function rectangle(x1, z1, x2, z2) {
  return [
    { x: x1, z: z1 },
    { x: x2, z: z1 },
    { x: x2, z: z2 },
    { x: x1, z: z2 },
  ];
}

/** 对逻辑坐标应用围绕源设施的旋转、等比平面缩放与重定位。 */
function mapPoint(value, placement, vector = false) {
  const x = value.x - (vector ? 0 : placement.source.x);
  const z = value.z - (vector ? 0 : placement.source.z);
  const cosine = Math.cos(placement.radians);
  const sine = Math.sin(placement.radians);

  return {
    ...(value.y === undefined ? {} : { y: value.y }),
    x: (vector ? 0 : placement.target.x) + placement.scale * (cosine * x - sine * z),
    z: (vector ? 0 : placement.target.z) + placement.scale * (sine * x + cosine * z),
  };
}

/** 同步四元数的世界 Y 旋转，不让动态设施回到原场景朝向。 */
function mapRotation(value, placement) {
  const sine = Math.sin(placement.radians / 2);
  const cosine = Math.cos(placement.radians / 2);
  const [x, y, z, w] = value;

  return [
    cosine * x + sine * z,
    cosine * y + sine * w,
    cosine * z - sine * x,
    cosine * w - sine * y,
  ];
}

/** 嵌套货槽、现金、矩阵、工作点和导航盒必须与模型使用同一空间变换。 */
function relocate(value, placement, key = '') {
  if (Array.isArray(value)) {
    if (['position', 'translation'].includes(key) && value.length === 3) {
      const mapped = mapPoint({ x: value[0], y: value[1], z: -value[2] }, placement);

      return [mapped.x, mapped.y, -mapped.z];
    }

    if (key === 'rotation' && value.length === 4) return mapRotation(value, placement);

    if (key === 'scale' && value.length === 3)
      return [value[0] * placement.scale, value[1], value[2] * placement.scale];

    if (key === 'matrix' && value.length === 16) {
      const matrix = [...value];
      const cosine = Math.cos(placement.radians);
      const sine = Math.sin(placement.radians);

      for (let column = 0; column < 3; column++) {
        matrix[column] = placement.scale * (cosine * value[column] + sine * value[8 + column]);
        matrix[8 + column] = placement.scale * (-sine * value[column] + cosine * value[8 + column]);
      }

      const position = mapPoint({ x: value[3], z: -value[11] }, placement);

      matrix[3] = position.x;
      matrix[11] = -position.z;

      return matrix;
    }

    return value.map(
      /** 数组内容独立复制，防止重复机器共享可变库存和业务槽。 */
      (item) => relocate(item, placement, key),
    );
  }

  if (!value || typeof value !== 'object') return value;

  const result = {};

  for (const [childKey, child] of Object.entries(value))
    result[childKey] = relocate(child, placement, childKey);

  if (key === 'capsule' && typeof value.radius === 'number') result.radius *= placement.scale;

  if (typeof value.x === 'number' && typeof value.z === 'number')
    Object.assign(
      result,
      mapPoint(value, placement, ['cashStackStep', 'customerSlotOffsets'].includes(key)),
    );

  if (typeof value.x1 === 'number' && typeof value.z1 === 'number') {
    const corners = rectangle(value.x1, value.z1, value.x2, value.z2).map(
      /** 旋转后的导航盒取真实角点包围框，不能仅平移原轴对齐边界。 */
      (corner) => mapPoint(corner, placement),
    );

    result.x1 = Math.min(...corners.map(/** 提取旋转后左界。 */ (corner) => corner.x));
    result.x2 = Math.max(...corners.map(/** 提取旋转后右界。 */ (corner) => corner.x));
    result.z1 = Math.min(...corners.map(/** 提取旋转后下界。 */ (corner) => corner.z));
    result.z2 = Math.max(...corners.map(/** 提取旋转后上界。 */ (corner) => corner.z));
  }

  return result;
}

/** 生成队列或货架顾客的完整姿态；索引顺序决定实际队首与注视对象。 */
function pose(id, x, z, lookAt) {
  const yaw = -Math.atan2(lookAt.x - x, lookAt.z - z);
  const cosine = Math.cos(yaw);
  const sine = Math.sin(yaw);

  return {
    id,
    name: id,
    x,
    y: 0,
    z,
    lookAt,
    position: [x, 0, -z],
    rotation: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)],
    scale: [1, 1, 1],
    matrix: [cosine, 0, sine, x, 0, 1, 0, 0, -sine, 0, cosine, -z, 0, 0, 0, 1],
  };
}

/** 从真实子网格逐顶点求实体边缘，排除低矮地垫；不能用业务pivot代替模型中心。 */
function entityBounds(scene, sourcePath, minimumHeight = -Infinity) {
  const bounds = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };

  for (const node of scene.nodes) {
    const name = node.extras?.source_path || node.name;

    if (
      !name.startsWith(sourcePath + '/') ||
      /(?:_mat(?:\.\d+)?$|^Mat(?:_|$))/i.test(name.split('/').at(-1))
    )
      continue;

    const [qx, qy, qz, qw] = node.rotation || [0, 0, 0, 1];
    const scale = node.scale || [1, 1, 1];
    const translation = node.translation || [0, 0, 0];
    const points = [];
    let maxHeight = -Infinity;

    for (const part of scene.meshes[node.mesh])
      for (let index = 0; index < part.positions.length; index += 3) {
        const x = part.positions[index] * scale[0];
        const y = part.positions[index + 1] * scale[1];
        const z = part.positions[index + 2] * scale[2];
        const ix = qw * x + qy * z - qz * y;
        const iy = qw * y + qz * x - qx * z;
        const iz = qw * z + qx * y - qy * x;
        const iw = -qx * x - qy * y - qz * z;
        const height = iy * qw - iw * qy - iz * qx + ix * qz + translation[1];

        maxHeight = Math.max(maxHeight, height);

        if (height >= minimumHeight)
          points.push({
            x: ix * qw - iw * qx - iy * qz + iz * qy + translation[0],
            z: -(iz * qw - iw * qz - ix * qy + iy * qx + translation[2]),
          });
      }

    if (maxHeight <= 0.38) continue;

    for (const point of points) {
      bounds.minX = Math.min(bounds.minX, point.x);
      bounds.maxX = Math.max(bounds.maxX, point.x);
      bounds.minZ = Math.min(bounds.minZ, point.z);
      bounds.maxZ = Math.max(bounds.maxZ, point.z);
    }
  }

  if (!Number.isFinite(bounds.minX)) throw new Error(`设施缺少有效实体网格：${sourcePath}`);

  return bounds;
}

const original = read('level-definition.json');
const originalScene = read('scene.json');
const originalSlots = read('interaction-slots.json');
const originalWorldUi = read('world-ui-anchors.json');
const originalCheckout = read('checkout-anchors.json');
const originalPadVisuals = read('pad-visuals.json');

const originalMap = JSON.parse(
  fs.readFileSync(
    path.join(root, 'cocos-first/assets/editor-models-big-store1/mesh-map.json'),
    'utf8',
  ),
);

const environment = JSON.parse(
  fs.readFileSync(path.join(work, 'environment-geometry.json'), 'utf8'),
);

// 资源 ID 复用现有商品网格；策划名称、配方和经济均由一权关独立定义。
const productNames = {
  wheat: '棉花',
  flour: '纱布',
  sauce: '枕头',
  milk: '树脂',
  butter: '香膏',
  mozzarella: '蜡烛',
};

const productPrices = { wheat: 1, flour: 3, sauce: 6, milk: 3, butter: 6, mozzarella: 8 };

const specs = [
  ['Cotton1', 'Plant_Wheat1', '棉花', 3.5, 31.5, 0, 1, 'cotton'],
  ['Cotton2', 'Plant_Wheat2', '棉花', 10.5, 31.5, 0, 1, 'cotton'],
  ['Cotton3', 'Plant_Wheat3', '棉花', 3.5, 38.5, 0, 1, 'cotton'],
  ['Cotton4', 'Plant_Wheat4', '棉花', 10.5, 38.5, 0, 1, 'cotton'],
  ['Loom1', 'Machine_WheatMill', '纺布机1', 21, 30, 180, 0.9677, 'loom1'],
  ['Loom2', 'Machine_WheatMill', '纺布机2', 21, 40, 180, 0.9677, 'loom2'],
  ['GauzeShelf', 'Shelf04_FlourBag', '纱布货架', 54, 39.5, 0, 0.99, 'gauzeShelf'],
  ['PillowMachine', 'Machine_Blender', '枕头机', 75, 41, 0, 1, 'pillowMachine'],
  ['PillowShelf', 'Shelf01_TomatoSauce', '枕头货架', 74, 21, 0, 1, 'pillowShelf'],
  ['Resin1', 'Animal_Cow', '树脂树1', 10, 54, 0, 0.9, 'resin1'],
  ['Resin2', 'Animal_Cow02', '树脂树2', 10, 64, 0, 0.9, 'resin2'],
  ['Resin3', 'Animal_Cow03', '树脂树3', 10, 74, 0, 0.9, 'resin3'],
  ['ResinShelf', 'Shelf07_Wheat', '树脂货架', 54.5, 63.5, 0, 0.9, 'resinShelf'],
  ['BalmMachine', 'Machine_ButterChurner', '香膏机器', 75, 53, 0, 0.9677, 'balmMachine'],
  ['BalmShelf', 'Fridge02_Butter', '香膏货架', 76, 68, 0, 0.82, 'balmShelf'],
  ['CandleMachine', 'Machine_Mozzarella', '制烛台', 23, 91, 0, 0.9677, 'candleMachine'],
  ['CandleShelf', 'Shelf03_Mozzarella', '蜡烛货架', 55, 91, 0, 0.76, 'candleShelf'],
  ['AltarCashier', 'CashierDesk2', '祭台收银台', 43.5, 14.5, 90, 1, 'base'],
  ['UpperCashier', 'CashierDesk', '扩建区收银台', 39, 75, 90, 0.96, 'area2'],
];

const placements = [];
const stations = [];
const sceneNodes = [];
const editorNodes = [];
const slots = {};
const interactionAreas = {};

const worldUi = {
  sourceVersion: '一权关1独立布局',
  coordinateSystem: originalWorldUi.coordinateSystem,
  inputs: {},
  maxSlots: originalWorldUi.maxSlots,
  jobs: {},
};

const checkout = { sourceVersion: '一权关1独立收银', cashiers: {} };

for (const [id, sourceId, name, x, z, degrees, scale, stageId] of specs) {
  const sourceStation = original.stations.find(
    /** 精确选择已导出设施，不从同名或相邻场景猜测资源。 */
    (station) => station.id === sourceId,
  );

  if (!sourceStation) throw new Error(`源设施不存在：${sourceId}`);

  const placement = {
    stationId: id,
    sourceStationId: sourceId,
    name,
    stageId,
    source: { x: sourceStation.x, z: sourceStation.z },
    target: point(x, z),
    scale,
    radians: (degrees * Math.PI) / 180,
    rotationDegreesY: degrees,
    sourceRoot: `/Yiquan/${id}`,
    originalSourceRoot: sourceStation.sourcePath,
  };

  const fitSizes = {
    Loom1: [12, 4],
    Loom2: [12, 4],
    GauzeShelf: [8, 5],
    PillowMachine: [12, 4],
    PillowShelf: [8, 6],
    Resin1: [8, 8],
    Resin2: [8, 8],
    Resin3: [8, 8],
    ResinShelf: [5, 5],
    BalmMachine: [12, 4],
    BalmShelf: [8, 4],
    CandleMachine: [12, 4],
    CandleShelf: [8, 4],
    AltarCashier: [4, 17],
    UpperCashier: [4, 16],
  };

  const fit = fitSizes[id];

  if (fit) {
    const bounds = entityBounds(originalScene, sourceStation.sourcePath);
    const width = bounds.maxX - bounds.minX;
    const depth = bounds.maxZ - bounds.minZ;
    const rotated = degrees === 90;

    const ratio = Math.min(
      (fit[0] - 0.1) / (rotated ? depth : width),
      (fit[1] - 0.1) / (rotated ? width : depth),
    );

    const center = { x: (bounds.minX + bounds.maxX) / 2, z: (bounds.minZ + bounds.maxZ) / 2 };

    placement.scale = Math.min(1, ratio);
    const mapped = mapPoint(center, placement);

    placement.target.x += point(x, z).x - mapped.x;
    placement.target.z += point(x, z).z - mapped.z;
    placement.meshFit = { sourceBounds: bounds, desiredCenter: point(x, z), footprint: fit };
  }

  const station = relocate(sourceStation, placement);

  Object.assign(station, {
    id,
    name,
    active: false,
    unlocked: false,
    stock: 0,
    sourcePath: placement.sourceRoot,
  });

  delete station.sectionId;

  station.navigationObstacles = station.navigationObstacles.map(
    /** 重复设施的碰撞标识必须独立，作者节点可分别调整。 */
    (obstacle, index) => ({ ...obstacle, id: `${id}:obstacle:${index}` }),
  );

  station.width *= placement.scale;
  station.depth *= placement.scale;

  if (degrees === 90) [station.width, station.depth] = [station.depth, station.width];

  if (id === 'PillowMachine') {
    station.recipe = { flour: 1 };
    station.inputs = { flour: 0 };
  }

  if (id.startsWith('Resin') && station.kind === 'animal') {
    station.recipe = {};
    station.inputs = {};
    station.inputSlots = [];
    station.duration = 3;
    delete station.inputPoint;
  }

  if (id === 'ResinShelf') station.product = 'milk';

  if (station.kind === 'plant') station.duration = station.regrowDuration = 2;

  const areaSource = NATIVE_INTERACTION_AREAS[sourceId];
  const harvestSource = NATIVE_HARVEST_AREAS[sourceId];

  let areas = areaSource
    ? relocate(areaSource, placement)
    : {
        root: { ...placement.target },
        input: [],
        output: [],
        service: [],
        cash: [],
      };

  if (!areaSource && harvestSource)
    areas.output.push({
      product: station.product,
      corners: relocate(harvestSource.corners, placement),
    });

  if (station.kind === 'plant' && !areas.output.length)
    areas.output.push({
      product: station.product,
      corners: rectangle(station.x - 2, station.z - 2, station.x + 2, station.z + 2),
    });

  areas.dataset = targetRoot;

  if (station.kind === 'animal') areas.input = [];

  if (id === 'PillowMachine') for (const input of areas.input || []) input.product = 'flour';

  if (id === 'ResinShelf') for (const input of areas.input || []) input.product = 'milk';

  if (station.kind === 'shelf') {
    // 所有货架补货与顾客均在室内展示侧，保留模型视觉方向，不翻转整架。
    const frontZ = Math.min(
      ...station.navigationObstacles.map(
        /** 以真实架体前缘保留玩家半径三和通行间距。 */
        (obstacle) => obstacle.z1,
      ),
    );

    const useZ = Number.isFinite(frontZ) ? frontZ - 3.2 : station.z - 5;

    station.usePoint = { x: station.x - Math.min(2, station.width / 3), y: 0, z: useZ };
    station.customerSlots = [];
    station.lookAtPoints = [];

    for (let index = 0; index < 2; index++) {
      const at = { x: station.x + (index ? 1.2 : -1.2), z: useZ, y: 2 };
      const lookAt = { x: station.x, z: station.z, y: 2 };

      station.customerSlots.push(pose(`${id}:customer:${index}`, at.x, at.z, lookAt));

      station.lookAtPoints.push(
        pose(`${id}:look:${index}`, lookAt.x, lookAt.z, { ...lookAt, z: lookAt.z + 1 }),
      );
    }

    station.customerPoint = structuredClone(station.customerSlots[0]);

    station.customerSlotOffsets = [
      { x: 0, z: 0 },
      { x: 0, z: 0 },
    ];

    delete station.customerApproachPoints;
    delete station.customerApproachLayoutKey;

    areas = {
      ...areas,
      input: [
        {
          product: station.product,
          corners: rectangle(station.x - 4, useZ - 1.5, station.x + 4, useZ + 1.5),
        },
      ],
    };
  }

  if (station.kind === 'cashier') {
    areas.service = [
      {
        product: '',
        corners: rectangle(
          station.usePoint.x - 1.5,
          station.usePoint.z - 1.5,
          station.usePoint.x + 1.5,
          station.usePoint.z + 1.5,
        ),
      },
    ];

    areas.cash = [{ product: 'cash', corners: structuredClone(station.cashPickupArea) }];
    station.queueSlots = [];
    station.lookAtPoints = [];

    for (let index = 0; index < 3; index++) {
      const at = { x: station.x + 5, z: station.z + index * 5 };

      const lookAt = index ? station.queueSlots[index - 1] : station;

      station.queueSlots.push(
        pose(`${id}:queue:${index}`, at.x, at.z, { x: lookAt.x, z: lookAt.z, y: 2 }),
      );

      station.lookAtPoints.push(
        pose(`${id}:look:${index}`, lookAt.x, lookAt.z, { x: station.x, z: station.z + 1 }),
      );
    }

    station.customerPoint = structuredClone(station.queueSlots[0]);
    const tail = station.queueSlots.at(-1);

    station.queueEntryPoint = { x: tail.x + 4, z: tail.z };
    station.capacity = station.queueSlots.length;
  }

  for (const side of ['input', 'output', 'service', 'cash'])
    for (const [index, contact] of (areas[side] || []).entries())
      contact.contactId = `${id}:${side}:${index}`;

  stations.push(station);
  placements.push(placement);

  slots[id] = {
    ...relocate(originalSlots[sourceId] || {}, placement),
    customerSlots: station.customerSlots,
    lookAtPoints: station.lookAtPoints,
    queueSlots: station.queueSlots,
    inputSlots: station.inputSlots,
  };

  interactionAreas[id] = areas;

  if (originalWorldUi.inputs[sourceId] && station.kind !== 'animal')
    worldUi.inputs[id] = relocate(originalWorldUi.inputs[sourceId], placement);

  if (id === 'PillowMachine' && worldUi.inputs[id]?.tomato) {
    worldUi.inputs[id].flour = { ...worldUi.inputs[id].tomato, sourceObjectType: 2 };
    delete worldUi.inputs[id].tomato;
  }

  if (id === 'ResinShelf' && worldUi.inputs[id]?.wheat) {
    worldUi.inputs[id].milk = { ...worldUi.inputs[id].wheat, sourceObjectType: 12 };
    delete worldUi.inputs[id].wheat;
  }

  if (originalCheckout.cashiers[sourceId])
    checkout.cashiers[id] = relocate(originalCheckout.cashiers[sourceId], placement);

  for (const sourceNode of originalScene.nodes) {
    const originalPath = sourceNode.extras?.source_path || sourceNode.name;

    if (!originalPath.startsWith(sourceStation.sourcePath + '/')) continue;

    const binding = originalMap.nodes.find(
      /** 原路径只用于绑定共享几何，目标路径则保持本关实例唯一。 */
      (entry) => entry.sourcePath === originalPath,
    );

    if (!binding?.meshUuid || !binding.materialUuids?.length)
      throw new Error(`Creator源网格缺失：${originalPath}`);

    const node = relocate(sourceNode, placement);

    const originalScale = sourceNode.scale || [1, 1, 1];
    const [qx, qy, qz, qw] = sourceNode.rotation || [0, 0, 0, 1];

    const verticalAxes = [
      2 * (qx * qy + qz * qw),
      1 - 2 * (qx * qx + qz * qz),
      2 * (qy * qz - qx * qw),
    ];

    node.scale = originalScale.map(
      /** 部分货架局部轴有九十度俯仰，按各轴在世界竖直方向的分量保留真实高度。 */
      (value, index) =>
        value *
        Math.sqrt(placement.scale ** 2 + (1 - placement.scale ** 2) * verticalAxes[index] ** 2),
    );

    node.rotation = mapRotation(sourceNode.rotation || [0, 0, 0, 1], placement);

    node.name = placement.sourceRoot + originalPath.slice(sourceStation.sourcePath.length);

    node.extras = {
      ...node.extras,
      source_path: node.name,
      facilityId: id,
      sourceRoot: placement.sourceRoot,
      sourceStationId: sourceId,
      originalSourceRoot: sourceStation.sourcePath,
      originalTranslation: sourceNode.translation || [0, 0, 0],
      originalRotation: sourceNode.rotation || [0, 0, 0, 1],
      originalScale: sourceNode.scale || [1, 1, 1],
      ...(/(?:_mat(?:\.\d+)?$|^Mat(?:_|$))/i.test(originalPath.split('/').at(-1))
        ? { runtimeVisible: false }
        : {}),
      activationStageIds: [stageId],
      initiallyActive: stageId === 'base',
    };

    editorNodes.push({
      ...binding,
      sourceIndex: sceneNodes.length,
      sourcePath: node.name,
      translation: node.translation,
      rotation: node.rotation || [0, 0, 0, 1],
      scale: node.scale || [1, 1, 1],
      extras: structuredClone(node.extras),
      facilityId: id,
      sourceRoot: placement.sourceRoot,
    });

    sceneNodes.push(node);
  }
}

for (const [name, logicalZ, stageId] of [
  ['Lower', -39.5, 'base'],
  ['Upper', 39.5, 'area2'],
]) {
  const placement = {
    source: { x: -43.265506744384766, z: 27.779099464416504 },
    target: { x: 42, z: logicalZ },
    scale: 1,
    radians: Math.PI / 2,
  };

  for (const sourceNode of originalScene.nodes) {
    const match = sourceNode.name.match(/\/door_Sliding_(Left|Right)$/);

    if (!match) continue;

    const binding = originalMap.nodes.find(
      /** 双叶保持原网格和原pivot，通过共同刚体变换放到右侧门洞。 */
      (entry) => entry.sourcePath === sourceNode.name,
    );

    if (!binding?.meshUuid) throw new Error(`门叶源引用缺失：${sourceNode.name}`);

    const node = relocate(sourceNode, placement);

    node.name = `/Yiquan/${name}/Door_Sliding/door_Sliding/door_Sliding_${match[1]}`;
    node.rotation = mapRotation(sourceNode.rotation || [0, 0, 0, 1], placement);
    node.scale = [1, 1, 1];

    node.extras = {
      ...node.extras,
      source_path: node.name,
      facilityId: null,
      activationStageIds: [stageId],
      initiallyActive: stageId === 'base',
    };

    editorNodes.push({
      ...binding,
      sourceIndex: sceneNodes.length,
      sourcePath: node.name,
      translation: node.translation,
      rotation: node.rotation,
      scale: node.scale,
      extras: structuredClone(node.extras),
      facilityId: null,
    });

    sceneNodes.push(node);
  }
}

const highEntityHeight = 0.75;
const facilityGeometry = { meshes: originalScene.meshes, nodes: sceneNodes };
const highBounds = {};

for (const placement of placements)
  highBounds[placement.stationId] = entityBounds(
    facilityGeometry,
    placement.sourceRoot,
    highEntityHeight,
  );

// 这块货架前沿只是低矮托板，不能把它当作挡人的高架体把地贴和角色推远。
const obstacleChanges = [];

const pillowShelf = stations.find(
  /** 仅修本关已确认允许踏上的低底座，不改共享设施。 */ (station) => station.id === 'PillowShelf',
);

for (const obstacle of pillowShelf.navigationObstacles) {
  const before = structuredClone(obstacle);

  obstacle.z1 = Math.max(obstacle.z1, highBounds.PillowShelf.minZ);

  obstacleChanges.push({
    stationId: pillowShelf.id,
    id: obstacle.id,
    before,
    after: structuredClone(obstacle),
  });
}

/** 建设地贴只依赖直接上一步，支线不重复连接全部历史节点。 */
function stage(id, name, cost, requires, x, z) {
  return {
    id,
    name,
    cost,
    requires,
    ...point(x, z),
    y: 0.2,
    nodeName: `Yiquan_${id}`,
    stations: placements
      .filter(/** 聚合当前建设激活的设施。 */ (entry) => entry.stageId === id)
      .map(/** 只保存稳定设施标识。 */ (entry) => entry.stationId),
  };
}

const stages = [
  stage('base', '开局祭台', 0, [], 43.5, 14.5),
  stage('cotton', '棉花田', 5, ['base'], 15, 34),
  stage('loom1', '纺布机1', 5, ['cotton'], 21, 30),
  stage('gauzeShelf', '纱布货架', 5, ['loom1'], 54, 39),
  stage('pillowMachine', '枕头机', 15, ['gauzeShelf'], 75, 41),
  stage('pillowShelf', '枕头货架', 10, ['pillowMachine'], 74, 21),
  stage('area2', '扩建区域', 30, ['pillowShelf'], 44, 45),
  stage('resin1', '树脂树1', 10, ['area2'], 10, 54),
  stage('resinShelf', '树脂货架', 10, ['resin1'], 54, 63),
  stage('balmMachine', '香膏机器', 20, ['resinShelf'], 75, 53),
  stage('balmShelf', '香膏货架', 15, ['balmMachine'], 76, 68),
  stage('candleMachine', '制烛台', 25, ['balmShelf'], 23, 91),
  stage('candleShelf', '蜡烛货架', 20, ['candleMachine'], 55, 91),
  stage('loom2', '纺布机2', 10, ['gauzeShelf'], 21, 40),
  stage('resin2', '树脂树2', 15, ['balmShelf'], 10, 64),
  stage('resin3', '树脂树3', 15, ['candleShelf'], 10, 74),
];

// 全部地贴贴近高实体前沿；低地垫可搭边，物理角色半径一与导航半径三分开处理。
const frontOffset = definitionFrontOffset();

/** 付款圆二加真实物理胶囊一，另留小量边缘净空；不再把导航半径叠到付款圆。 */
function definitionFrontOffset() {
  return 2 + HARVEST_PLAYER_RADIUS + 0.17;
}

const padPlacements = {
  cotton: { x: highBounds.Cotton2.maxX + frontOffset, z: -13 },
  loom1: { x: -21, z: highBounds.Loom1.maxZ + frontOffset },
  gauzeShelf: { x: 12, z: highBounds.GauzeShelf.minZ - frontOffset },
  pillowMachine: { x: 33, z: highBounds.PillowMachine.minZ - frontOffset },
  pillowShelf: { x: 32, z: highBounds.PillowShelf.minZ - frontOffset },
  area2: { x: 2, z: -frontOffset },
  resin1: { x: highBounds.Resin1.maxX + frontOffset, z: 6 },
  resin2: { x: highBounds.Resin2.maxX + frontOffset, z: 16 },
  resin3: { x: highBounds.Resin3.maxX + frontOffset, z: 26 },
  resinShelf: { x: 12.5, z: highBounds.ResinShelf.minZ - frontOffset },
  balmMachine: { x: 33, z: highBounds.BalmMachine.minZ - frontOffset },
  balmShelf: { x: 34, z: highBounds.BalmShelf.minZ - frontOffset },
  candleMachine: { x: -19, z: highBounds.CandleMachine.minZ - frontOffset },
  candleShelf: {
    x: 13,
    z: Math.min(
      highBounds.CandleShelf.minZ - frontOffset,
      ...stations
        .find(
          /** 此架原导航盒略超高实体，额外保留不足三分之一单位以保证中心能到。 */ (station) =>
            station.id === 'CandleShelf',
        )
        .navigationObstacles.map(
          /** 不扩大付款半径，只向真正可站立的前沿微调。 */ (obstacle) => obstacle.z1 - 3.17,
        ),
    ),
  },
  loom2: { x: -21, z: highBounds.Loom2.maxZ + frontOffset },
};

const padChanges = [];

for (const entry of stages) {
  const coordinates = padPlacements[entry.id];

  if (!coordinates) continue;

  const previous = previousDefinition?.stages.find(
    /** 保留当前已保存数据的旧位置供 Creator 定向同步。 */ (stage) => stage.id === entry.id,
  );

  const before = previous ? { x: previous.x, z: previous.z } : { x: entry.x, z: entry.z };

  Object.assign(entry, coordinates);

  padChanges.push({
    id: entry.id,
    before,
    after: { x: entry.x, z: entry.z },
    creator: { x: entry.x, y: 0.28, z: -entry.z },
  });
}

const lowerSpawn = { x: 48, z: -39.5 };
const upperSpawn = { x: 48, z: 39.5 };

const jobs = [
  {
    id: 'lowerCashier',
    name: '祭台收银员',
    role: 'cashier',
    visualRole: 'worker2',
    cost: 20,
    requires: ['pillowShelf'],
    x: highBounds.AltarCashier.minX - frontOffset,
    z: -39,
    spawnPoint: lowerSpawn,
    cashierStationId: 'AltarCashier',
    stations: ['AltarCashier'],
  },
  {
    id: 'upperCashier',
    name: '扩建区收银员',
    role: 'cashier',
    visualRole: 'worker2',
    cost: 20,
    requires: ['resinShelf'],
    x: highBounds.UpperCashier.minX - frontOffset,
    z: 33,
    spawnPoint: upperSpawn,
    cashierStationId: 'UpperCashier',
    stations: ['UpperCashier'],
  },
  {
    id: 'feeder',
    name: '原料搬运工',
    role: 'feed',
    visualRole: 'worker3',
    cost: 25,
    requires: ['pillowShelf'],
    x: highBounds.Loom2.maxX + frontOffset,
    z: -9.5,
    spawnPoint: lowerSpawn,
    products: ['wheat', 'flour', 'milk'],
    sourceStations: [
      'Cotton1',
      'Cotton2',
      'Cotton3',
      'Cotton4',
      'Loom1',
      'Loom2',
      'Resin1',
      'Resin2',
      'Resin3',
    ],
    targetStations: ['Loom1', 'Loom2', 'PillowMachine', 'BalmMachine', 'CandleMachine'],
  },
  {
    id: 'shelver',
    name: '补货员',
    role: 'shelf',
    visualRole: 'worker1',
    cost: 25,
    requires: ['balmShelf'],
    x: highBounds.GauzeShelf.maxX + frontOffset,
    z: -7,
    spawnPoint: lowerSpawn,
    products: ['flour', 'sauce', 'milk', 'butter', 'mozzarella'],
    sourceStations: [
      'Loom1',
      'Loom2',
      'PillowMachine',
      'Resin1',
      'Resin2',
      'Resin3',
      'BalmMachine',
      'CandleMachine',
    ],
    targetStations: ['GauzeShelf', 'PillowShelf', 'ResinShelf', 'BalmShelf', 'CandleShelf'],
  },
];

const catalog = {};

for (const job of jobs) {
  const previous = previousDefinition?.jobs.find(
    /** 招聘地贴与建设一样输出原生节点移动清单。 */ (entry) => entry.id === job.id,
  );

  padChanges.push({
    id: `job:${job.id}`,
    before: previous ? { x: previous.x, z: previous.z } : null,
    after: { x: job.x, z: job.z },
    creator: { x: job.x, y: 0.28, z: -job.z },
  });
}

for (const [id, name] of Object.entries(productNames))
  catalog[id] = { ...original.productCatalog[id], name, price: productPrices[id], demandQuota: 2 };

const definition = {
  id: 'minimart-yiquan1-v1',
  datasetRoot: targetRoot,
  startingMoney: 15,
  productCatalog: catalog,
  customerDemand: {
    mode: 'procedural',
    orders: [{ id: 'fallback-gauze', types: [2], required: [1] }],
    productTypes: {
      0: 'wheat',
      2: 'flour',
      3: 'sauce',
      12: 'milk',
      75: 'butter',
      135: 'mozzarella',
    },
    basicDemandUpToIndex: 0,
    startProceduralFromIndex: 0,
    startCodeProceduralFromIndex: 0,
    maxUnachievablePressure: 0,
  },
  customerGroups: [
    {
      id: 'lower',
      products: ['flour', 'sauce'],
      cashierStationId: 'AltarCashier',
      requires: ['gauzeShelf'],
      mixedChance: 0,
      spawnPoint: lowerSpawn,
      exitPoint: { x: 49, z: -39.5 },
    },
    {
      id: 'upper',
      products: ['milk', 'butter', 'mozzarella'],
      cashierStationId: 'UpperCashier',
      requires: ['resinShelf'],
      mixedChance: 0,
      spawnPoint: upperSpawn,
      exitPoint: { x: 49, z: 39.5 },
    },
  ],
  playerSpawn: point(27, 19),
  initialCash: [],
  stages,
  jobs,
  stations,
  initialUnlockedStages: ['base'],
  facilityTransforms: {},
  interactionAreas,
  deliveryTasks: [],
  customerSpawns: [lowerSpawn, upperSpawn],
  customerExits: [
    { x: 49, z: -39.5 },
    { x: 49, z: 39.5 },
  ],
  customerActivationSlots: [
    {
      id: 'lowerGuest1',
      stage: 'gauzeShelf',
      customerGroupId: 'lower',
      initialPosition: lowerSpawn,
    },
    {
      id: 'lowerGuest2',
      stage: 'pillowShelf',
      customerGroupId: 'lower',
      initialPosition: { x: 48, z: -36.5 },
    },
    {
      id: 'upperGuest1',
      stage: 'resinShelf',
      customerGroupId: 'upper',
      initialPosition: upperSpawn,
    },
    {
      id: 'upperGuest2',
      stage: 'balmShelf',
      customerGroupId: 'upper',
      initialPosition: { x: 48, z: 36.5 },
    },
  ],
  navigation: {
    bounds: environment.layout.navigationBounds,
    obstacles: environment.navigationObstacles,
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
  completionStageId: 'candleShelf',
  simulation: { maxCustomers: 4, goal: 1000000, capacity: 3, customerSlotJitter: 0, padRange: 2 },
};

// 全开放仅用于静态几何检查；不把夹具资金、库存或进度写回正式开局。
const fixture = new Game({ levelDefinition: definition, config: { maxCustomers: 0 } });

for (const entry of stages) fixture._openStage(entry.id);

for (const station of stations) {
  const fixtureStation = fixture.station(station.id);

  const keys =
    station.kind === 'machine'
      ? ['inputPoint', 'outputPoint']
      : station.kind === 'animal'
        ? ['outputPoint']
        : ['usePoint'];

  for (const key of keys) {
    const preferred = station[key];

    const side =
      station.kind === 'cashier'
        ? 'service'
        : station.kind === 'shelf' || key === 'inputPoint'
          ? 'input'
          : 'output';

    if (!preferred) continue;

    let nearest = null;
    let distance = Infinity;

    for (let dx = -10; dx <= 10; dx += 0.5)
      for (let dz = -10; dz <= 10; dz += 0.5) {
        const candidate = { x: preferred.x + dx, z: preferred.z + dz, y: preferred.y || 0 };
        const length = dx * dx + dz * dz;

        if (
          length >= distance ||
          !fixture.isWalkable(candidate.x, candidate.z, 3) ||
          !fixture.playerInteractions.nativeContact(candidate, fixtureStation, side) ||
          !fixture.findPath(definition.playerSpawn, { ...candidate, navigationRadius: 3 }).length
        )
          continue;

        nearest = candidate;
        distance = length;
      }

    if (!nearest) throw new Error(`一权关工作点缺少连续可达接触面：${station.id}:${key}`);

    station[key] = nearest;
    fixtureStation[key] = nearest;

    if (key === 'outputPoint') station.usePoint = nearest;
  }
}

/** 判断另一建设能否先完成；只排除依赖当前地贴的未来物体，支线按合法并存处理。 */
function dependsOn(id, ancestor, visited = new Set()) {
  if (id === ancestor) return true;

  if (visited.has(id)) return false;

  visited.add(id);
  const entry = stages.find(/** 以真实直接前置检查合法建设顺序。 */ (stage) => stage.id === id);

  return (entry?.requires || []).some(
    /** 可选分支也必须追溯依赖，不能只按数组中的索引猜当前阶段。 */
    (dependency) => dependsOn(dependency, ancestor, visited),
  );
}

/** 点到投影实体包围盒的最短欧氏距离，用于整个付款圆及角色半径的最坏情况检查。 */
function rectangleDistance(point, bounds) {
  const dx = Math.max(bounds.minX - point.x, point.x - bounds.maxX, 0);
  const dz = Math.max(bounds.minZ - point.z, point.z - bounds.maxZ, 0);

  return Math.hypot(dx, dz);
}

const finalGeometry = { meshes: originalScene.meshes, nodes: sceneNodes };

const bodyBounds = placements.map(
  /** 原网格已经完成本关 TRS，审计直接测最终实体而非设计占地。 */
  (placement) => ({
    stationId: placement.stationId,
    stageId: placement.stageId,
    ...entityBounds(finalGeometry, placement.sourceRoot),
  }),
);

const highBodyBounds = placements.map(
  /** 高于低底座的实体用于实际角色净空，完整实体仍单独保留以便复核允许的底座搭边。 */
  (placement) => ({
    stationId: placement.stationId,
    stageId: placement.stageId,
    ...highBounds[placement.stationId],
  }),
);

const paymentRadius = definition.simulation.padRange;
const actorRadius = HARVEST_PLAYER_RADIUS;
const navigationRadius = fixture.config.radius;
const clearance = paymentRadius + actorRadius + 0.15;
// 根地贴动画最多一倍，只有金额在原框内放大，不能把整个背景虚增到一倍二而推远地贴。
const visualHalfWidth = (originalPadVisuals.runtimeLayout.width * 0.6) / 2;
const visualHalfDepth = (originalPadVisuals.runtimeLayout.height * 0.6) / 2;
const padAudit = [];

for (const pad of [...stages, ...jobs]) {
  if (pad.id === 'base') continue;

  const isJob = jobs.includes(pad);

  const possible = highBodyBounds.filter(
    /** 招聘可能一直保留到全建设，所以全部实体都需要避开。 */
    (body) => isJob || body.stageId === pad.id || !dependsOn(body.stageId, pad.id),
  );

  const checked = [];

  const possibleStages = stages.filter(
    /** 导航只加载当前地贴建成后合法可能并存的阶段，不提前放入依赖它的未来物体。 */
    (stage) => isJob || stage.id === pad.id || !dependsOn(stage.id, pad.id),
  );

  const phase = new Game({
    levelDefinition: {
      ...definition,
      initialUnlockedStages: possibleStages.map(
        /** 构造纯几何夹具，不写回正式进度。 */ (stage) => stage.id,
      ),
    },
    config: { maxCustomers: 0 },
  });

  const centerWalkable = phase.isWalkable(pad.x, pad.z, navigationRadius);

  const centerReachable =
    phase.findPath(definition.playerSpawn, { ...pad, navigationRadius }).length > 0;

  const legalSamples = [];

  for (let ring = 0; ring <= 2; ring++)
    for (let index = 0; index < (ring ? 24 : 1); index++) {
      const angle = (index * Math.PI) / 12;
      const sample = { x: pad.x + ring * Math.cos(angle), z: pad.z + ring * Math.sin(angle) };

      if (!phase.isWalkable(sample.x, sample.z, navigationRadius)) continue;

      const minimumDistance = Math.min(
        ...possible.map(
          /** 实际能站住的付款点只使用真实物理半径一检查。 */ (body) =>
            rectangleDistance(sample, body),
        ),
      );

      legalSamples.push({
        ...sample,
        minimumDistance,
        safe: minimumDistance >= actorRadius + 0.15 - 1e-8,
      });
    }

  for (const body of possible) {
    const distance = rectangleDistance(pad, body);

    const fullVisualOverlaps =
      pad.x + visualHalfWidth > body.minX - 0.05 &&
      pad.x - visualHalfWidth < body.maxX + 0.05 &&
      pad.z + 0.06 + visualHalfDepth > body.minZ - 0.05 &&
      pad.z + 0.06 - visualHalfDepth < body.maxZ + 0.05;

    checked.push({ stationId: body.stationId, distance, fullVisualOverlaps });
  }

  for (const obstacle of environment.navigationObstacles) {
    const bounds = { minX: obstacle.x1, maxX: obstacle.x2, minZ: obstacle.z1, maxZ: obstacle.z2 };
    const distance = rectangleDistance(pad, bounds);

    const fullVisualOverlaps =
      pad.x + visualHalfWidth > bounds.minX &&
      pad.x - visualHalfWidth < bounds.maxX &&
      pad.z + 0.06 + visualHalfDepth > bounds.minZ &&
      pad.z + 0.06 - visualHalfDepth < bounds.maxZ;

    checked.push({ stationId: obstacle.id, distance, fullVisualOverlaps });
  }

  padAudit.push({
    id: isJob ? `job:${pad.id}` : pad.id,
    x: pad.x,
    z: pad.z,
    clearance,
    centerWalkable,
    centerReachable,
    legalSamples,
    minimumDistance: Math.min(
      ...checked.map(/** 汇总最不利的付款圆净空。 */ (entry) => entry.distance),
    ),
    failures: checked.filter(
      /** 付款最远侧也不得与现存或新出现实体重叠。 */ (entry) =>
        entry.distance < clearance - 1e-8 || entry.fullVisualOverlaps,
    ),
    checked,
  });
}

fs.writeFileSync(
  path.join(work, 'pad-safety-audit.json'),
  JSON.stringify(
    {
      paymentRadius,
      actorRadius,
      navigationRadius,
      actorRadiusEvidence:
        'HarvestTriggerData.HARVEST_PLAYER_RADIUS与PlayerInteractionSystem实际胶囊接触',
      highEntityHeight,
      clearance,
      visualHalfWidth,
      visualHalfDepth,
      bodyBounds,
      highBodyBounds,
      pads: padAudit,
    },
    null,
    2,
  ) + '\n',
);

const unsafePads = padAudit.filter(
  /** 合法中心不可达或真实付款点碰到高模型时，均阻止交付生成。 */ (entry) =>
    entry.failures.length ||
    !entry.centerWalkable ||
    !entry.centerReachable ||
    entry.legalSamples.some(
      /** 低底座可搭边，但任何合法付款站位都不得碰高实体。 */ (sample) => !sample.safe,
    ),
);

if (unsafePads.length) {
  const conflicts = unsafePads.map(
    /** 精确回报冲突对象供作者调整。 */
    (entry) => ({ id: entry.id, failures: entry.failures }),
  );

  throw new Error(`一权关地贴净空不足：${JSON.stringify(conflicts)}`);
}

const extraMeshes = environment.meshes.map(
  /** 环境网格复用独立材质段，不覆盖 APK 网格和纹理。 */
  (parts) =>
    parts.map(
      /** 追加材质后保持各子网格局部数据不变。 */
      (part) => ({ ...part, material: part.material + originalScene.materials.length }),
    ),
);

const environmentNodes = environment.nodes.map(
  /** 环境位于设施节点之后，sourceIndex由构建工具按此顺序合并。 */
  (node) => ({ ...node, mesh: node.mesh + originalScene.meshes.length }),
);

fs.mkdirSync(destination, { recursive: true });
validateLevelDefinition(definition);
write('level-definition.json', definition);

write('scene.json', {
  geometryRoot: sourceRoot,
  omitGround: true,
  extraMeshes,
  extraMaterials: environment.materials,
  nodes: [...sceneNodes, ...environmentNodes],
});

write('interaction-slots.json', slots);
write('checkout-anchors.json', checkout);
write('world-ui-anchors.json', worldUi);

const padSources = {
  base: 'Mat_Activate_CashierDesk2',
  cotton: 'Mat_Activate_Plant_Wheat1',
  loom1: 'Mat_Activate_WheatMill',
  loom2: 'Mat_Activate_WheatMill',
  gauzeShelf: 'Mat_Activate_Shelf04_FlourBag',
  pillowMachine: 'Mat_Activate_Blender',
  pillowShelf: 'Mat_Activate_Shelf01_TomatoSauce',
  area2: 'Mat_Activate_S2_Expansion_1',
  resin1: 'Mat_Activate_Animal_Cow',
  resin2: 'Mat_Activate_Animal_Cow',
  resin3: 'Mat_Activate_Animal_Cow',
  resinShelf: 'Mat_Activate_Shelf05_Fridge',
  balmMachine: 'Mat_Activate_ButterChurner',
  balmShelf: 'Mat_Activate_Fridge02_Butter',
  candleMachine: 'Mat_Activate_Mozzarella',
  candleShelf: 'Mat_Activate_Shelf03_Mozzarella',
};

const padDescriptors = {};

for (const entry of [...stages, ...jobs]) {
  const key = stages.includes(entry) ? entry.id : `job:${entry.id}`;

  const sourceKey =
    padSources[key] ||
    (entry.role === 'cashier'
      ? 'Mat_Activate__Worker_Cashier_Section_1'
      : 'Mat_Activate__Worker_Shelf2_Section_1');

  const descriptor =
    originalPadVisuals.padDescriptors[sourceKey] ||
    originalPadVisuals.padDescriptors.Mat_Activate_Plant_Tomato2;

  padDescriptors[key] = {
    icon: descriptor.icon,
    title: entry.name,
    shelf: !!descriptor.shelf,
    hasVisualBlockedGround: false,
    sourceDescriptor: sourceKey,
  };
}

// 一权关用紧凑地贴适应两机间通道；文字、图标、背景及金额区域同步缩放，不裁剪内容。
const runtimeLayout = structuredClone(originalPadVisuals.runtimeLayout);
const padVisualScale = 0.6;

runtimeLayout.width *= padVisualScale;
runtimeLayout.height *= padVisualScale;
runtimeLayout.renderPlaneZOffset *= padVisualScale;

for (const key of [
  'background',
  'icon',
  'shelf',
  'shelfItem',
  'name',
  'amount',
  'lockedText',
  'lockIcon',
]) {
  const rectangle = runtimeLayout[key];

  if (!rectangle) continue;

  for (const dimension of ['x', 'y', 'width', 'height', 'fontSize', 'fontSizeMin', 'fontSizeMax'])
    if (typeof rectangle[dimension] === 'number') rectangle[dimension] *= padVisualScale;
}

runtimeLayout.background.pixelsPerUnit /= padVisualScale;
write('pad-visuals.json', { visualRoot: sourceRoot, padDescriptors, runtimeLayout });

write('layout.json', {
  version: 1,
  title: '一权关1',
  sourceDocument: 'UxkJsmCyXhddBetaD0AcqANknSc',
  sourceSheet: '7Zq4au',
  sourceRevision: 3445,
  sourcePolicy: '用户确认以当前色块图为准，旧坐标清单不参与施工',
  geometryRoot: sourceRoot,
  boardTransform: { offsetX: -42, offsetZ: -48, unitsPerCell: 1 },
  roomLayout: environment.layout,
  facilities: placements,
  resourceMapping: productNames,
  notes: [
    '祭台就是收银台，停尸区仅为无业务规划区域。',
    '棉花使用原版小麦模型，纱布使用面粉，枕头使用番茄酱外观。',
    '树脂使用自动产奶牛与牛奶外观；香膏、蜡烛分别使用黄油、马苏里拉外观。',
    '所有世界点、槽位、触发和模型统一变换，正式运行读取保存作者节点。',
  ],
});

fs.writeFileSync(
  path.join(work, 'facility-map-input.json'),
  JSON.stringify(
    {
      ...originalMap,
      source: '一权关1共享APK几何与独立设施布局',
      sceneName: 'Store01_Yiquan',
      nodes: editorNodes,
      ground: null,
      environmentSourceIndexOffset: sceneNodes.length,
    },
    null,
    2,
  ) + '\n',
);

fs.writeFileSync(
  path.join(work, 'pad-position-updates.json'),
  JSON.stringify(padChanges, null, 2) + '\n',
);

fs.writeFileSync(
  path.join(work, 'obstacle-position-updates.json'),
  JSON.stringify(obstacleChanges, null, 2) + '\n',
);

console.log(
  `一权关：${stations.length}设施、${sceneNodes.length}设施模型、${environmentNodes.length}环境节点。`,
);
