import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const resourceRoot = path.join(root, 'cocos-first/assets/resources');
const datasetRoot = path.join(resourceRoot, 'mm/wenxiong1');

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
const padVisuals = read(path.join(datasetRoot, 'pad-visuals.json'));
const originalVisuals = read(path.join(resourceRoot, padVisuals.visualRoot, 'pad-visuals.json'));

// 完整画布含名称和价格；付款脉冲最大1.15倍，再按单项视觉缩放核对真实最大足迹。
const pattern = {
  width: originalVisuals.runtimeLayout.width * 1.15,
  depth: originalVisuals.runtimeLayout.height * 1.15,
  clearance: 2.5,
  surfaceHeight: 0.38,
  planeZOffset: -originalVisuals.runtimeLayout.renderPlaneZOffset,
  maximumPulseScale: 1.15,
};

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

const remainingPads = [
  ...definition.stages.map(
    /** 建设和招聘共享一条顺序链，用稳定键区分身份。 */ (stage) => ({ ...stage, key: stage.id }),
  ),
  ...definition.jobs.map(
    /** 招聘以job前缀连接相邻建设，不能被算作并行免费动作。 */ (job) => ({
      ...job,
      key: `job:${job.id}`,
    }),
  ),
].filter(
  /** 开局项固定完成，不出现付费贴面。 */ (pad) =>
    !definition.initialUnlockedStages.includes(pad.key),
);

const completionPrefixes = [new Set(definition.initialUnlockedStages)];
const orderedPads = [];

while (orderedPads.length < remainingPads.length) {
  const completed = completionPrefixes.at(-1);

  const available = remainingPads.filter(
    /** 从实际依赖求下一个合法目标，招聘也必须只有一块。 */ (pad) =>
      visibleAtPrefix(pad, completed),
  );

  if (available.length !== 1) {
    issues.push(
      `串行编排出现${available.length}个下一目标：${available.map(/** 保留冲突身份供作者定位。 */ (pad) => pad.key).join(',')}`,
    );

    break;
  }

  orderedPads.push(available[0]);
  completionPrefixes.push(new Set([...completed, available[0].key]));
}

/** 建设和招聘均完成直接前置后才出现，保证一次只付费一个目标。 */
function visibleAtPrefix(pad, completed) {
  return (
    !completed.has(pad.key || pad.id) &&
    pad.requires.every(
      /** 传递依赖由有效完成前缀隐含满足，不要求配置重复列出所有祖先。 */
      (required) => completed.has(required),
    )
  );
}

for (const [kind, entries] of [
  ['stage', definition.stages],
  ['job', definition.jobs],
]) {
  for (const pad of entries) {
    if (pad.y !== 0.2) issues.push(`${kind}:${pad.id} 未采用统一逻辑高度0.2`);

    // 开局已完成阶段没有付款图案；其他地贴检查其真实可见时刻已建成的模型。
    if (kind === 'stage' && definition.initialUnlockedStages.includes(pad.id)) continue;

    const key = kind === 'job' ? `job:${pad.id}` : pad.id;
    const worldScale = padVisuals.padDescriptors[key]?.worldScale ?? 1;

    if (worldScale < 1) issues.push(`${key} 不能缩小原版地贴而降低文字可读性`);

    const bounds = {
      minX: pad.x - (pattern.width * worldScale) / 2,
      maxX: pad.x + (pattern.width * worldScale) / 2,
      minZ: pad.z + pattern.planeZOffset - (pattern.depth * worldScale) / 2,
      maxZ: pad.z + pattern.planeZOffset + (pattern.depth * worldScale) / 2,
    };

    const borderClearance = Math.min(
      bounds.minX - storeBounds.minX,
      storeBounds.maxX - bounds.maxX,
      bounds.minZ - storeBounds.minZ,
      storeBounds.maxZ - bounds.maxZ,
    );

    const built =
      completionPrefixes.find(
        /** 按首次正常显露时刻读取已建设施，保持原有模型边界与间距计算不变。 */
        (completed) => visibleAtPrefix(pad, completed),
      ) || new Set(definition.initialUnlockedStages);

    const skippedFutureModels = [];
    let modelClearance = Infinity;
    let facilityDistance = null;
    let postBuildStandingClearance = null;
    let constructionTarget = null;

    if (borderClearance < pattern.clearance - 1e-7)
      issues.push(`${kind}:${pad.id} 完整图案未留足店铺边界间距`);

    if (kind === 'stage' && pad.stations.length === 1 && pad.id !== 'area2') {
      const ownModels = modelBounds.filter(
        /** 地贴应对应真正可见实体占地，不能把偏到墙边的设施枢轴当成中心。 */
        (model) => model.facilityId === pad.stations[0],
      );

      const center = {
        x:
          (Math.min(...ownModels.map(/** 取实体西缘。 */ (model) => model.bounds.minX)) +
            Math.max(...ownModels.map(/** 取实体东缘。 */ (model) => model.bounds.maxX))) /
          2,
        z:
          (Math.min(...ownModels.map(/** 取实体南缘。 */ (model) => model.bounds.minZ)) +
            Math.max(...ownModels.map(/** 取实体北缘。 */ (model) => model.bounds.maxZ))) /
          2,
      };

      facilityDistance = Math.hypot(pad.x - center.x, pad.z - center.z);

      const ownBounds = {
        minX: Math.min(
          ...ownModels.map(/** 合并目标真实实体西缘。 */ (model) => model.bounds.minX),
        ),
        maxX: Math.max(
          ...ownModels.map(/** 合并目标真实实体东缘。 */ (model) => model.bounds.maxX),
        ),
        minZ: Math.min(
          ...ownModels.map(/** 合并目标真实实体南缘。 */ (model) => model.bounds.minZ),
        ),
        maxZ: Math.max(
          ...ownModels.map(/** 合并目标真实实体北缘。 */ (model) => model.bounds.maxZ),
        ),
      };

      postBuildStandingClearance = Math.hypot(
        Math.max(ownBounds.minX - pad.x, 0, pad.x - ownBounds.maxX),
        Math.max(ownBounds.minZ - pad.z, 0, pad.z - ownBounds.maxZ),
      );

      const placement = layout.facilities.find(
        /** 使用目标设施的作者语义判断标区或工作面。 */ (entry) =>
          entry.stationId === pad.stations[0],
      );

      constructionTarget = placement.constructionTarget;

      if (constructionTarget === 'cotton-region') {
        const name = pad.id === 'firstHarvest' ? '棉田一' : '棉田二';

        const region = scene.nodes.find(
          /** 棉田解锁图案应落在对应平面标区，不挤到旁边种植边栏。 */ (node) =>
            node.name === `/WenxiongEnvironment/区域/${name}地面`,
        );

        const plot = nodeBounds(region, meshes);

        if (
          bounds.minX < plot.minX ||
          bounds.maxX > plot.maxX ||
          pad.z < plot.minZ ||
          pad.z > plot.maxZ
        )
          issues.push(`${pad.id} 地贴未落在本棉田标区内的可读空地`);
      } else {
        const frontGap =
          placement.constructionFrontDirection > 0
            ? pad.z - ownBounds.maxZ
            : ownBounds.minZ - pad.z;

        if (Math.abs(pad.x - center.x) > 1e-6 || frontGap < 3 || frontGap > 5)
          issues.push(`${pad.id} 地贴未放在设施朝店内的前方3到5单位`);
      }

      if (postBuildStandingClearance < 3)
        issues.push(`${pad.id} 建成后人物站位落入模型或过近：${postBuildStandingClearance}`);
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
      postBuildStandingClearance,
      constructionTarget,
      worldScale,
      skippedFutureModels,
    });
  }
}

for (let first = 0; first < pads.length; first++) {
  for (let second = first + 1; second < pads.length; second++) {
    const a = pads[first];
    const b = pads[second];

    const simultaneous = completionPrefixes.some(
      /** 不同时可见的前后主线不作贴面冲突，正常营业时的招聘分支仍需保留间距。 */
      (completed) => visibleAtPrefix(a, completed) && visibleAtPrefix(b, completed),
    );

    if (!simultaneous) continue;

    if (rectangleGap(a.bounds, b.bounds) < pattern.clearance - 1e-7)
      issues.push(`${a.key} 与 ${b.key} 同时显示时未留足间距`);
  }
}

const orderedPrefixesChecked = completionPrefixes.length;

for (const [prefixIndex, completed] of completionPrefixes.entries()) {
  const visible = remainingPads.filter(
    /** 建设与招聘共用串行付款，实物提交任务不占这条收费队列。 */
    (stage) => visibleAtPrefix(stage, completed),
  );

  const expected = prefixIndex < orderedPads.length ? orderedPads[prefixIndex].key : null;

  if (visible.length !== (expected ? 1 : 0) || (expected && visible[0].key !== expected))
    issues.push(`顺序完成前缀${prefixIndex}未只开放下一块建设或招聘：${expected || '全部完成'}`);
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
  orderedPrefixesChecked,
  orderedTargets: orderedPads.map(/** 输出真实串行序列作为作者同步证据。 */ (pad) => pad.key),
  issues,
};

const audit = path.join(root, 'temp/wenxiong-plan/pad-clearance-audit.json');

fs.mkdirSync(path.dirname(audit), { recursive: true });
fs.writeFileSync(audit, JSON.stringify(result, null, 2) + '\n');

if (issues.length) throw new Error(issues.join('\n'));

process.stdout.write(
  `地贴检查通过：${pads.length}图案避开当前已建模型、贴近目标设施，` +
    `${orderedPrefixesChecked}个有效顺序前缀均只显示下一块主建设。\n`,
);
