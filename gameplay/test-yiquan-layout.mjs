import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { Game } from './Game.ts';
import { YiquanFlowDriver } from './yiquan-flow-driver.ts';
import { HARVEST_PLAYER_RADIUS } from '../cocos-first/assets/scripts/simulation/HarvestTriggerData.ts';

/** 每项检查读取独立数据，测试修改和随机经营状态不污染其他场景或后续用例。 */
function definition() {
  return JSON.parse(
    fs.readFileSync(
      new URL('../cocos-first/assets/resources/mm/yiquan1/level-definition.json', import.meta.url),
      'utf8',
    ),
  );
}

/** 独立将共享APK网格的高实体顶点转到本关世界平面，低矮地垫和底座不限制贴面靠近。 */
function highEntityBounds() {
  const scene = JSON.parse(
    fs.readFileSync(
      new URL('../cocos-first/assets/resources/mm/yiquan1/scene.json', import.meta.url),
      'utf8',
    ),
  );

  const geometry = JSON.parse(
    fs.readFileSync(
      new URL(`../cocos-first/assets/resources/${scene.geometryRoot}/scene.json`, import.meta.url),
      'utf8',
    ),
  );

  const meshes = [...geometry.meshes, ...scene.extraMeshes];
  const boxes = new Map();

  for (const node of scene.nodes) {
    const id = node.extras?.facilityId;

    if (!id) continue;

    const [qx, qy, qz, qw] = node.rotation || [0, 0, 0, 1];
    const [sx, sy, sz] = node.scale || [1, 1, 1];
    const [tx, ty, tz] = node.translation || [0, 0, 0];

    const rotation = [
      1 - 2 * (qy * qy + qz * qz),
      2 * (qx * qy - qw * qz),
      2 * (qx * qz + qw * qy),
      2 * (qx * qy + qw * qz),
      1 - 2 * (qx * qx + qz * qz),
      2 * (qy * qz - qw * qx),
      2 * (qx * qz - qw * qy),
      2 * (qy * qz + qw * qx),
      1 - 2 * (qx * qx + qy * qy),
    ];

    for (const part of meshes[node.mesh]) {
      for (let index = 0; index < part.positions.length; index += 3) {
        const x = part.positions[index] * sx;
        const y = part.positions[index + 1] * sy;
        const z = part.positions[index + 2] * sz;
        const height = rotation[3] * x + rotation[4] * y + rotation[5] * z + ty;

        if (height < 0.75) continue;

        const worldX = rotation[0] * x + rotation[1] * y + rotation[2] * z + tx;
        const logicalZ = -(rotation[6] * x + rotation[7] * y + rotation[8] * z + tz);
        const box = boxes.get(id) || { x1: Infinity, x2: -Infinity, z1: Infinity, z2: -Infinity };

        box.x1 = Math.min(box.x1, worldX);
        box.x2 = Math.max(box.x2, worldX);
        box.z1 = Math.min(box.z1, logicalZ);
        box.z2 = Math.max(box.z2, logicalZ);
        boxes.set(id, box);
      }
    }
  }

  return boxes;
}

/** 以独立点到矩形的距离检查物理净空，不复用生成器挑选地贴位置的算法。 */
function boxDistance(point, box) {
  const dx = Math.max(box.x1 - point.x, 0, point.x - box.x2);
  const dz = Math.max(box.z1 - point.z, 0, point.z - box.z2);

  return Math.hypot(dx, dz);
}

test(
  'Yiquan opening capital starts only its first real production and sales chain',
  /** 主线前三块需正价、可顺序开放，本金恰好覆盖开业而非直接预置库存。 */
  () => {
    const source = definition();
    const game = new Game({ levelDefinition: source });

    const first = ['cotton', 'loom1', 'gauzeShelf'].map(
      /** 按稳定业务键核对启动资金，而不依赖JSON中支线排列。 */ (id) =>
        source.stages.find(
          /** 在正式阶段表中定位本次开业所需的建设定义。 */ (stage) => stage.id === id,
        ),
    );

    assert.ok(
      first.every(
        /** 零元隐式步骤不能代替用户可理解的逐项建设。 */ (stage) => stage && stage.cost > 0,
      ),
    );

    assert.equal(
      source.startingMoney,
      first.reduce(
        /** 开业本金只覆盖必要启动阶段，后续推进依靠实际收入。 */ (sum, stage) => sum + stage.cost,
        0,
      ),
    );

    assert.deepEqual(game.state.unlockedStages, ['base']);

    assert.deepEqual(
      game.state.stations
        .filter(
          /** 初始只有祭台结帐区运作，不预开货源、货架或扩建台。 */ (station) => station.active,
        )
        .map(/** 比较业务身份，不依赖层级或数组顺序。 */ (station) => station.id),
      ['AltarCashier'],
    );

    assert.ok(
      game.state.stations.every(/** 没有测试库存作为首笔收入来源。 */ (station) => !station.stock),
    );

    const firstPad = game.unlocks.find(
      /** 棉花建设入口必须已显示且能从真实出生点到达。 */ (pad) => pad.id === 'cotton',
    );

    assert.equal(firstPad.available, true);
    assert.ok(game.findPath(game.state.player, firstPad).length > 0);
  },
);

test(
  'Yiquan cotton and resin chains retain their own recipes and checkout ownership',
  /** 首区售纱布枕头、上区售树脂香膏蜡烛，不能错误沿用文兄商品或跨台归属。 */
  () => {
    const source = definition();

    const stations = new Map(
      source.stations.map(
        /** 用业务ID检查真正运行的配方，名称仅作策划呈现。 */ (station) => [station.id, station],
      ),
    );

    for (const id of ['Loom1', 'Loom2']) {
      assert.equal(stations.get(id).product, 'flour');
      assert.equal(stations.get(id).recipe.wheat, 1);
      assert.ok(stations.get(id).inputPoint.z > stations.get(id).z, `${id} 投料位应朝上`);
      assert.ok(stations.get(id).outputPoint.z > stations.get(id).z, `${id} 取货位应朝上`);
    }

    assert.equal(stations.get('PillowMachine').recipe.flour, 1);
    assert.equal(stations.get('BalmMachine').recipe.milk, 1);
    assert.equal(stations.get('CandleMachine').recipe.milk, 1);

    for (const id of ['Cotton1', 'Cotton2', 'Cotton3', 'Cotton4'])
      assert.equal(stations.get(id).product, 'wheat');

    for (const id of ['Resin1', 'Resin2', 'Resin3']) assert.equal(stations.get(id).product, 'milk');

    const ownership = source.customerGroups.map(
      /** 两组顾客显式绑定自己的台，禁止依靠全店最近柜台隐式分流。 */ (group) =>
        group.cashierStationId,
    );

    assert.deepEqual([...ownership].sort(), ['AltarCashier', 'UpperCashier']);
    assert.ok(!source.deliveryTasks?.length, '停尸区没有提交或尸体业务');
  },
);

test(
  'Yiquan altar cashier is vertical with staff left and customers facing the right entrance',
  /** 按用户截图核对祭台收银台朝向和双方站位，不能只旋转模型而留下旧交互点。 */
  () => {
    const source = definition();

    const altar = source.stations.find(
      /** 下区祭台具有独立稳定身份，不能误测同样竖向的上区柜台。 */ (station) =>
        station.id === 'AltarCashier',
    );

    assert.ok(altar.width < altar.depth, '祭台收银台应为竖向');
    assert.ok(altar.usePoint.x < altar.x, '玩家与收银员工作位应位于左侧');
    assert.ok(altar.customerPoint.x > altar.x, '顾客应站在靠右门一侧');
    assert.ok(altar.queueSlots.length > 0);

    assert.ok(
      altar.queueSlots.every(
        /** 队首至队尾都保留在顾客侧，不能绕回员工工作区。 */ (point) => point.x > altar.x,
      ),
    );
  },
);

test(
  'Yiquan construction pads stay close to high bodies without overlapping the physical player',
  /** 整个付款圆只加真实物理半径1；导航半径3仅检查中心可走，低底座不强迫地贴远移。 */
  () => {
    const source = definition();
    const game = new Game({ levelDefinition: source });
    const bodies = highEntityBounds();

    assert.equal(source.simulation.padRange, 2, '一权关应显式采用独立的2单位付款半径');
    assert.equal(HARVEST_PLAYER_RADIUS, 1, '物理接触半径与导航烘焙半径不能混用');

    const stations = new Map(
      source.stations.map(
        /** 显式按地贴目标设施检查，其他未来设施不应把本地贴推离其自身目标。 */ (s) => [s.id, s],
      ),
    );

    for (const stage of source.stages) {
      if (source.initialUnlockedStages.includes(stage.id)) continue;

      const distances = [];

      for (const id of stage.stations || []) {
        const body = bodies.get(id);

        assert.ok(body, `${id} 应有真实高实体而非只用设计占地`);
        distances.push(boxDistance(stage, body));

        assert.ok(
          boxDistance(stage, body) + 1e-4 >= source.simulation.padRange + HARVEST_PLAYER_RADIUS,
          `${stage.id} 付款圆内的真实角色与 ${id} 高实体重叠`,
        );

        for (const box of stations.get(id)?.navigationObstacles || []) {
          assert.ok(
            boxDistance(stage, box) + 1e-7 >= game.config.radius,
            `${stage.id} 付款中心应在新设施导航净空外`,
          );
        }
      }

      if (stage.id !== 'area2' && distances.length)
        assert.ok(Math.min(...distances) <= 4.5, `${stage.id} 不应沿用过度外推的远距离地贴`);
    }
  },
);

test(
  'Yiquan naturally walks, builds, harvests, processes, stocks and makes its first sale',
  /** 用正式本金与真实输入推进首售，捕获缺口、工作位、产出和客流配置形成的开局死锁。 */
  () => {
    const game = new Game({ levelDefinition: definition() });
    const driver = new YiquanFlowDriver({ includeBranches: false });

    for (let frame = 0; frame < 8000 && !game.state.served; frame++) {
      driver.update(game, 0.05);
      game.update(0.05);
    }

    assert.ok(
      game.state.served > 0,
      JSON.stringify({
        mission: driver.mission,
        player: game.state.player,
        stages: game.state.unlockedStages,
        stations: game.state.stations,
      }),
    );

    assert.ok(driver.soldProducts.has('flour'));
    assert.equal(driver.sales[0].cashier, 'AltarCashier');
    assert.equal(driver.sales[0].group, 'lower');
    assert.equal(game.state.stats.upgradeSpent, game.levelDefinition.startingMoney);
  },
);
