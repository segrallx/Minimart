import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Game } from './Game.ts';

/** 从独立资源包或原 APK 审计读取数据，不触及旧店默认定义。 */
function read(relativePath) {
  return JSON.parse(readFileSync(new URL('../' + relativePath, import.meta.url), 'utf8'));
}

const resource = 'cocos-first/assets/resources/mm/big-store1/';
const audit = 'fidelity-audit/mobile-first-level/';
const level = read(resource + 'level-definition.json');
const slots = read(resource + 'interaction-slots.json');
const entities = read(audit + 'entity-map.json');
const raw = read(audit + 'scene21-business-components.json');

const components = new Map(
  raw.map(/** 保留真实原组件编号，避免同名子节点误配。 */ (r) => [r.componentId, r]),
);

/** 检查新店拥有完整原实体集合及独立资源、存档身份。 */
test('BigStore1 retains every original business entity and keeps the Classic dataset isolated', () => {
  assert.equal(level.id, 'minimart-apk-1.89.5-store01-big');
  assert.equal(level.datasetRoot, 'mm/big-store1');
  assert.equal(level.stations.length, 88);
  assert.equal(level.stages.length, 97);
  assert.equal(level.jobs.length, 27);
  assert.equal(Object.keys(level.productCatalog).length, 17);
  assert.equal(level.completionStageId, 'Mat_Activate_Mat_NextMart');
  assert.notEqual(level.completionAllPads, true);

  for (const native of entities.facilities) {
    const station = level.stations.find(
      /** 按原经营根名称定位，不能借旧柜台命名。 */ (s) => s.id === native.id,
    );

    assert(station);
    assert.equal(station.sourceComponentId, native.sourceComponentId);
    assert.equal(station.sourcePath, native.sourceRoot);
    assert.deepEqual({ x: station.x, y: station.y, z: station.z }, native.position);
    assert(slots[station.id]);
  }
});

/** 核对原槽位的世界矩阵、独立朝向与多输入映射，防止反射或引用发生二次转换。 */
test('BigStore1 slots preserve native transforms, independent lookAt and ingredient identities', () => {
  for (const station of level.stations) {
    const entry = slots[station.id];

    for (const key of [
      'customerSlots',
      'queueSlots',
      'workerSlots',
      'inputSlots',
      'outputSlots',
      'cashOutputSlots',
      'truckSlots',
    ]) {
      for (const item of entry[key] || []) {
        assert.deepEqual(item.position, [item.x, item.y, -item.z]);
        assert.deepEqual([item.matrix[3], item.matrix[7], item.matrix[11]], item.position);
        assert(Math.abs(Math.hypot(...item.rotation) - 1) < 1e-6);
      }
    }

    for (const item of [...entry.customerSlots, ...entry.queueSlots]) {
      const source = raw.find(
        /** 原槽位 MonoBehaviour 与 Transform 一一关联。 */ (r) => r.transformId === item.id,
      );

      assert.equal(item.lookAtTransformId, source.data.lookAtTransform.m_PathID);
    }

    for (const group of entry.inputGroups) {
      assert.equal(level.productCatalog[group.productId].objectType, group.objectType);
      assert(station.recipe[group.productId] > 0);
      assert(group.slots.length >= station.inputCapacity);
      assert.equal(components.get(group.sourceComponentId).class, 'MatInputController');
    }
  }

  assert.equal(slots.DeliveryTruck_Cola.truckSlots.length, 18);
  assert.equal(slots.DeliveryTruck_Cola.outputSlots.length, 8);
});

/** 验证启动现金、原出生高度和两类烘焙导航半径，避免把禁用避让半径当墙体净空。 */
test('BigStore1 native starting cash and worker navigation permit the first cashier slot', () => {
  const game = new Game({ levelDefinition: level });

  const cashier = game.state.stations.find(
    /** 首收银工作点必须保持原位置。 */ (s) => s.id === 'CashierDesk',
  );

  const workerNav = read(audit + 'navmesh115-metadata.json');
  const customerNav = read(audit + 'navmesh113-metadata.json');

  assert.equal(level.playerSpawn.y, 0.2240000069141388);
  assert.equal(level.initialCash.length, 10);

  assert.equal(
    level.initialCash.reduce(
      /** 累加原十张每张二元现金，不改变物体个数。 */ (sum, c) => sum + c.value,
      0,
    ),
    20,
  );

  assert.equal(game.config.radius, workerNav.m_NavMeshBuildSettings.agentRadius);

  assert.equal(
    game.config.customerNavigationRadius,
    customerNav.m_NavMeshBuildSettings.agentRadius,
  );

  assert(game.isWalkable(cashier.usePoint.x, cashier.usePoint.z));

  for (const activation of level.customerActivationSlots) {
    const point = activation.initialPosition;

    assert(point.x >= level.navigation.bounds.minX && point.x <= level.navigation.bounds.maxX);
    assert(point.z >= level.navigation.bounds.minZ && point.z <= level.navigation.bounds.maxZ);
  }
});

/** 岗位职责和外观分别读取原目标引用和 Animator，跨分区供料不由通用角色猜测。 */
test('BigStore1 workers preserve explicit native source lists, targets and Animator roles', () => {
  const visuals = read(audit + 'worker-visual-evidence.json');

  for (const job of level.jobs) {
    const worker = components.get(job.workerSourceComponentId);
    const original = worker.data;

    assert.equal(worker.name, job.nativeWorkerName);
    assert.equal(original.animator.m_PathID, job.animatorSourceId);
    assert.match(job.visualRole, /^worker[1-4]$/);

    const visual = visuals.workers.find(
      /** 原 Avatar 资源和既有导出骨架交叉核对，避免仅凭 Animator 根名称猜服装。 */
      (entry) => entry.jobId === job.id,
    );

    assert.equal(visual.avatar, visuals.roles[job.visualRole].avatar);
    assert.equal(visual.sharedRigAvatarVerified, true);

    if (job.role === 'cashier') {
      assert.equal(components.get(original.cashierInstance.m_PathID).name, job.cashierStationId);
    } else {
      const source = original.factorySourceList.map(
        /** 将真实控制器 PPtr 转为稳定设施名称。 */ (r) => components.get(r.m_PathID).name,
      );

      const target = (job.role === 'shelf' ? original.shelfList : original.factoryDropOffList).map(
        /** 保留岗位原目标引用列表的顺序。 */ (r) => components.get(r.m_PathID).name,
      );

      assert.deepEqual(job.sourceStations, source);
      assert.deepEqual(job.targetStations, target);
    }
  }
});

/** 原大地面采用静态批处理的世界顶点，恢复正确纹理及尺寸而非再乘节点缩放。 */
test('BigStore1 restores original ground and native new-version visibility gates', () => {
  const ground = read(resource + 'original-ground.json');
  const scene = read(resource + 'scene.json');
  const modes = read(audit + 'scene21-new-visuals.json');

  assert.equal(ground.positions.length / 3, 121);
  assert.equal(ground.indices.length / 3, 200);
  assert.equal(ground.material, 29);
  assert.equal(scene.materials[29].name, 'BigMart_Ground');
  assert.equal(scene.materials[29].image, null);

  assert.deepEqual(
    scene.materials[29].color,
    [0.47748786211013794, 0.8396226167678833, 0.37624597549438477, 1],
  );

  assert.equal(modes.length, 40);

  for (const source of scene.nodes) {
    const matching = modes.filter(
      /** 运行时父节点禁用会同时影响原子模型，不重置原几何。 */ (mode) =>
        source.name === mode.sourceRoot || source.name.startsWith(mode.sourceRoot + '/'),
    );

    if (matching.length)
      assert.equal(
        source.extras.runtimeVisible,
        matching.every(
          /** 原新视觉开关开启，所有相关祖先均需可见。 */ (mode) => mode.runtimeVisible,
        ),
      );
  }
});
