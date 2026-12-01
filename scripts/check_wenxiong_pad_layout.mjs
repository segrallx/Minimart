import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const resourceRoot = path.join(root, 'cocos-first/assets/resources');
const datasetRoot = path.join(resourceRoot, 'mm/wenxiong1');
const pattern = { width: 10, depth: 16, clearance: 2.5, surfaceHeight: 0.38, planeZOffset: 0.1 };

/** 只读取生成结果与唯一源网格，检查过程不修改 Creator 作者场景。 */
function read(filename) {
  return JSON.parse(fs.readFileSync(filename, 'utf8'));
}

/** 将原网格顶点按节点真实缩放、旋转和平移变换，得到可遮挡地贴的模型平面范围。 */
function nodeBounds(node, meshes) {
  const [qx, qy, qz, qw] = node.rotation || [0, 0, 0, 1];
  const translation = node.translation || [0, 0, 0];
  const scale = node.scale || [1, 1, 1];

  const bounds = {
    minX: Infinity,
    minZ: Infinity,
    maxX: -Infinity,
    maxZ: -Infinity,
    minY: Infinity,
    maxY: -Infinity,
  };

  for (const part of meshes[node.mesh]) {
    for (let index = 0; index < part.positions.length; index += 3) {
      const x = part.positions[index] * scale[0];
      const y = part.positions[index + 1] * scale[1];
      const z = part.positions[index + 2] * scale[2];
      const ix = qw * x + qy * z - qz * y;
      const iy = qw * y + qz * x - qx * z;
      const iz = qw * z + qx * y - qy * x;
      const iw = -qx * x - qy * y - qz * z;
      const worldX = ix * qw - iw * qx - iy * qz + iz * qy + translation[0];
      const worldY = iy * qw - iw * qy - iz * qx + ix * qz + translation[1];
      const logicalZ = -(iz * qw - iw * qz - ix * qy + iy * qx + translation[2]);

      bounds.minX = Math.min(bounds.minX, worldX);
      bounds.maxX = Math.max(bounds.maxX, worldX);
      bounds.minY = Math.min(bounds.minY, worldY);
      bounds.maxY = Math.max(bounds.maxY, worldY);
      bounds.minZ = Math.min(bounds.minZ, logicalZ);
      bounds.maxZ = Math.max(bounds.maxZ, logicalZ);
    }
  }

  return bounds;
}

/** 两个轴对齐图案至少沿一条轴留足间隙；不能只测中心点避开模型。 */
function rectangleGap(a, b) {
  return Math.max(b.minX - a.maxX, a.minX - b.maxX, b.minZ - a.maxZ, a.minZ - b.maxZ);
}

/** 直接检查可见色Mat有序凸轮廓，不把背后导航点仅按距离判为可交互。 */
function polygonContains(point, polygon) {
  let positive = false;
  let negative = false;

  for (let index = 0; index < polygon.length; index++) {
    const a = polygon[index];
    const b = polygon[(index + 1) % polygon.length];
    const turn = (b.x - a.x) * (point.z - a.z) - (b.z - a.z) * (point.x - a.x);

    if (turn > 1e-7) positive = true;

    if (turn < -1e-7) negative = true;
  }

  return !(positive && negative);
}

const definition = read(path.join(datasetRoot, 'level-definition.json'));
const scene = read(path.join(datasetRoot, 'scene.json'));
const source = read(path.join(resourceRoot, scene.geometryRoot, 'scene.json'));
const sourceDefinition = read(path.join(resourceRoot, scene.geometryRoot, 'level-definition.json'));
const layout = read(path.join(datasetRoot, 'layout.json'));
const storeBounds = layout.roomLayout.roomBounds;
const halfWall = layout.roomLayout.innerWallThickness / 2;
const interactionSlots = read(path.join(datasetRoot, 'interaction-slots.json'));

const sourceInteractionSlots = read(
  path.join(resourceRoot, scene.geometryRoot, 'interaction-slots.json'),
);

const meshes = [...source.meshes, ...scene.extraMeshes];
const modelBounds = [];
const pads = [];
const issues = [];
const entranceInteractionChecks = [];

for (const station of definition.stations) {
  if (station.kind === 'shelf') {
    const sourceStation = sourceDefinition.stations.find(
      /** 库存槽与家具朝向仍用唯一源关卡核验，不随新顾客前沿重新旋转。 */
      (entry) => entry.id === station.id,
    );

    const dx = station.x - sourceStation.x;
    const dz = station.z - sourceStation.z;
    let customerDisplaySide = station.customerSlots.length > 0 && station.customerSlots.length <= 3;
    let inputSlotsPreserved = true;
    let modelRotationPreserved = true;

    for (const [afterSlots, beforeSlots] of [
      [station.inputSlots, sourceStation.inputSlots],
      [interactionSlots[station.id].inputSlots, sourceInteractionSlots[station.id].inputSlots],
    ]) {
      if (afterSlots.length !== beforeSlots.length) inputSlotsPreserved = false;

      for (let index = 0; index < beforeSlots.length; index++) {
        const before = beforeSlots[index];
        const after = afterSlots[index];

        if (
          !after ||
          Math.abs(after.x - before.x - dx) > 1e-6 ||
          Math.abs(after.z - before.z - dz) > 1e-6
        )
          inputSlotsPreserved = false;

        if (before.rotation && after?.rotation) {
          for (let component = 0; component < 4; component++)
            if (Math.abs(after.rotation[component] - before.rotation[component]) > 1e-7)
              inputSlotsPreserved = false;
        }
      }
    }

    for (const node of scene.nodes) {
      if (node.extras?.facilityId !== station.id) continue;

      const rotation = node.rotation || [0, 0, 0, 1];

      for (let index = 0; index < 4; index++)
        if (Math.abs(rotation[index] - node.extras.originalRotation[index]) > 1e-7)
          modelRotationPreserved = false;
    }

    const placement = layout.facilities.find(
      /** 比较最初未调玩家点的同一白板设施位置，不把当前修正后的点当成旧点。 */
      (entry) => entry.stationId === station.id,
    );

    const group = definition.customerGroups.find(
      /** 货架按实际商品归属门口计算距离，跨区订单不改变所属门。 */
      (entry) => entry.products.includes(station.product),
    );

    const reference = placement.entranceReferenceUsePoint;
    const door = group.spawnPoint;
    const oldDoorDistance = Math.hypot(reference.x - door.x, reference.z - door.z);
    const newDoorDistance = Math.hypot(station.usePoint.x - door.x, station.usePoint.z - door.z);

    const inputPolygon = definition.interactionAreas[station.id].input[0].corners;

    const playerDisplaySide =
      station.usePoint.z < station.z && polygonContains(station.usePoint, inputPolygon);

    for (let index = 0; index < station.customerSlots.length; index++) {
      const point = station.customerSlots[index];
      const lookAt = station.lookAtPoints[index];

      if (
        !polygonContains(point, inputPolygon) ||
        point.z >= station.z ||
        !lookAt ||
        lookAt.z <= point.z ||
        Math.abs(point.position[0] - point.x) > 1e-6 ||
        Math.abs(point.position[2] + point.z) > 1e-6 ||
        Math.abs(point.matrix[3] - point.x) > 1e-6 ||
        Math.abs(point.matrix[11] + point.z) > 1e-6 ||
        Math.hypot(point.x - station.usePoint.x, point.z - station.usePoint.z) < 1.8
      )
        customerDisplaySide = false;
    }

    const entranceSide = station.usePoint.z > station.z;

    const inside =
      station.usePoint.x >= storeBounds.minX + 3 &&
      station.usePoint.x <= storeBounds.maxX - 3 &&
      station.usePoint.z >= storeBounds.minZ + 3 &&
      station.usePoint.z <= storeBounds.maxZ - 3;

    if (
      !inside ||
      !customerDisplaySide ||
      !playerDisplaySide ||
      !inputSlotsPreserved ||
      !modelRotationPreserved ||
      !definition.interactionAreas[station.id]?.input?.length
    )
      issues.push(`${station.id} 玩家/顾客展示前沿、原模型或库存槽约束失效`);

    entranceInteractionChecks.push({
      id: station.id,
      kind: station.kind,
      playerPoint: station.usePoint,
      entranceSide,
      inside,
      customerDisplaySide,
      playerDisplaySide,
      inputSlotsPreserved,
      modelRotationPreserved,
      oldDoorDistance,
      newDoorDistance,
    });
  } else if (station.kind === 'cashier') {
    const serviceOppositeEntrance = station.usePoint.z < station.z;
    let queueEntranceSide = station.queueSlots.length > 0;

    for (const slot of station.queueSlots)
      if (
        slot.z <= station.z ||
        slot.x < storeBounds.minX + 3 ||
        slot.x > storeBounds.maxX - 3 ||
        slot.z > storeBounds.maxZ - 3
      )
        queueEntranceSide = false;

    if (!serviceOppositeEntrance || !queueEntranceSide)
      issues.push(`${station.id} 工作位与门侧队列约束失效`);

    if (station.id === 'CashierDesk2') {
      for (let index = 1; index < station.queueSlots.length; index++) {
        const previous = station.queueSlots[index - 1];
        const point = station.queueSlots[index];
        const lookAt = station.lookAtPoints[index];

        if (
          point.x <= previous.x ||
          Math.hypot(lookAt.x - previous.x, lookAt.z - previous.z) > 1e-6
        )
          issues.push('左收银台未从右侧向东排队或未面向前一位顾客');
      }
    }

    entranceInteractionChecks.push({
      id: station.id,
      kind: station.kind,
      playerPoint: station.usePoint,
      serviceOppositeEntrance,
      queueEntranceSide,
      queueSlots: station.queueSlots,
    });
  }
}

for (const node of scene.nodes) {
  const bounds = nodeBounds(node, meshes);

  // 低于贴面的地坪不会遮挡；高于贴面的模型、外墙与门柱按实际建成时机检查。
  if (bounds.maxY <= pattern.surfaceHeight) continue;

  const facilityId = node.extras?.facilityId;
  const stages = [];

  if (facilityId) {
    for (const stage of definition.stages)
      if (stage.stations.includes(facilityId)) stages.push(stage.id);
  } else if (!node.extras?.initiallyActive) {
    stages.push(...(node.extras?.activationStageIds || []));
  }

  modelBounds.push({ name: node.name, facilityId, stages, bounds });
}

const northernAlignmentChecks = [];
const southernAlignmentChecks = [];

for (const placement of layout.facilities) {
  if (!Number.isFinite(placement.northernModelEdge)) continue;

  let north = -Infinity;

  for (const model of modelBounds)
    if (model.facilityId === placement.stationId) north = Math.max(north, model.bounds.maxZ);

  const innerWallGap = storeBounds.maxZ - halfWall - north;

  if (Math.abs(north - placement.northernModelEdge) > 1e-6 || innerWallGap < 1.5 - 1e-6)
    issues.push(`${placement.stationId} 未按实际模型北缘留足1.5内墙间距`);

  northernAlignmentChecks.push({ id: placement.stationId, actualNorth: north, innerWallGap });
}

for (const placement of layout.facilities) {
  if (!Number.isFinite(placement.southernModelEdge)) continue;

  let south = Infinity;

  for (const model of modelBounds)
    if (model.facilityId === placement.stationId) south = Math.min(south, model.bounds.minZ);

  const innerWallGap = south - storeBounds.minZ - halfWall;

  const station = definition.stations.find(
    /** 底部物流点必须朝店内，不能为了靠墙把输入或输出留在南墙外。 */
    (entry) => entry.id === placement.stationId,
  );

  if (Math.abs(south - placement.southernModelEdge) > 1e-6 || innerWallGap < 1.5 - 1e-6)
    issues.push(`${placement.stationId} 未按实际模型南缘留足1.5内墙间距`);

  for (const point of [station.inputPoint, station.outputPoint])
    if (point && point.z <= station.z) issues.push(`${station.id} 底部物流点未朝向店内`);

  southernAlignmentChecks.push({ id: placement.stationId, actualSouth: south, innerWallGap });
}

let clusterSouth = Infinity;

for (const model of modelBounds)
  if (['Plant_Tomato', 'Plant_Tomato2'].includes(model.facilityId))
    clusterSouth = Math.min(clusterSouth, model.bounds.minZ);

if (clusterSouth - storeBounds.minZ - halfWall < 1.5 - 1e-6)
  issues.push('两番茄纵向组合未留足南墙间距');

for (const [kind, entries] of [
  ['stage', definition.stages],
  ['job', definition.jobs],
]) {
  for (const pad of entries) {
    if (pad.y !== 0.2) issues.push(`${kind}:${pad.id} 未采用统一逻辑高度0.2`);

    // 开局已完成阶段没有付款图案；其他地贴检查其真实可见时刻已建成的模型。
    if (kind === 'stage' && definition.initialUnlockedStages.includes(pad.id)) continue;

    const bounds = {
      minX: pad.x - pattern.width / 2,
      maxX: pad.x + pattern.width / 2,
      minZ: pad.z + pattern.planeZOffset - pattern.depth / 2,
      maxZ: pad.z + pattern.planeZOffset + pattern.depth / 2,
    };

    const borderClearance = Math.min(
      bounds.minX - storeBounds.minX,
      storeBounds.maxX - bounds.maxX,
      bounds.minZ - storeBounds.minZ,
      storeBounds.maxZ - bounds.maxZ,
    );

    const built = new Set([...definition.initialUnlockedStages, ...pad.requires]);
    const skippedFutureModels = [];
    let modelClearance = Infinity;
    let facilityDistance = null;

    if (borderClearance < pattern.clearance - 1e-7)
      issues.push(`${kind}:${pad.id} 完整图案未留足店铺边界间距`);

    if (kind === 'stage' && pad.stations.length === 1 && pad.id !== 'area2') {
      const station = definition.stations.find(
        /** 单设施地贴靠近自己将要建成的实体，区域大解锁地贴则允许留在分区入口处。 */
        (entry) => entry.id === pad.stations[0],
      );

      facilityDistance = Math.hypot(pad.x - station.x, pad.z - station.z);

      if (facilityDistance > 12)
        issues.push(`stage:${pad.id} 距对应设施${facilityDistance.toFixed(2)}，超过12单位`);
    }

    for (const model of modelBounds) {
      let present = model.stages.length === 0;

      for (const stage of model.stages) if (built.has(stage)) present = true;

      // 自己和后续未建模型尚不存在，可以将贴面放在它们的占位处，完成时地贴自然消失。
      if (!present) {
        skippedFutureModels.push(model.name);

        continue;
      }

      const gap = rectangleGap(bounds, model.bounds);

      modelClearance = Math.min(modelClearance, gap);

      if (gap < pattern.clearance - 1e-7)
        issues.push(`${kind}:${pad.id} 图案侵入当前已建模型或边墙：${model.name}`);
    }

    pads.push({
      kind,
      id: pad.id,
      key: kind === 'job' ? `job:${pad.id}` : pad.id,
      requires: pad.requires,
      bounds,
      borderClearance,
      modelClearance,
      facilityDistance,
      skippedFutureModels,
    });
  }
}

for (let first = 0; first < pads.length; first++) {
  for (let second = first + 1; second < pads.length; second++) {
    const a = pads[first];
    const b = pads[second];

    // 累计前置或串行招聘要求另一地贴已完成时，两者不可能同时显示。
    if (a.requires.includes(b.key) || b.requires.includes(a.key)) continue;

    if (rectangleGap(a.bounds, b.bounds) < pattern.clearance - 1e-7)
      issues.push(`${a.key} 与 ${b.key} 同时显示时未留足间距`);
  }
}

const remainingStages = definition.stages.filter(
  /** 初始项固定完成，其余逐个枚举任意历史存档组合。 */
  (stage) => !definition.initialUnlockedStages.includes(stage.id),
);

const historicalStatesChecked = 2 ** remainingStages.length;

for (let mask = 0; mask < historicalStatesChecked; mask++) {
  const completed = new Set(definition.initialUnlockedStages);

  for (let index = 0; index < remainingStages.length; index++)
    if (mask & (1 << index)) completed.add(remainingStages[index].id);

  let visible = 0;

  for (const stage of remainingStages) {
    if (completed.has(stage.id)) continue;

    let available = true;

    for (const required of stage.requires) if (!completed.has(required)) available = false;

    if (available) visible++;
  }

  if (visible > 1) {
    issues.push(`历史完成组合${mask}同时开放${visible}块主建设地贴`);

    break;
  }
}

const result = {
  pattern,
  storeBounds,
  pads,
  modelBounds,
  entranceInteractionChecks,
  northernAlignmentChecks,
  southernAlignmentChecks,
  tomatoClusterSouthGap: clusterSouth - storeBounds.minZ - halfWall,
  historicalStatesChecked,
  issues,
};

const audit = path.join(root, 'temp/wenxiong-plan/pad-clearance-audit.json');

fs.mkdirSync(path.dirname(audit), { recursive: true });
fs.writeFileSync(audit, JSON.stringify(result, null, 2) + '\n');

if (issues.length) throw new Error(issues.join('\n'));

process.stdout.write(
  `地贴检查通过：${pads.length}图案避开当前已建模型、贴近目标设施，` +
    `${historicalStatesChecked}历史完成组合均最多一块主建设。\n`,
);
