import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { Game } from './Game.ts';

const require = createRequire(import.meta.url);
const { loadModule, Node } = require('./helpers/rendering-harness.cjs');
const { SceneView } = loadModule('SceneView.ts');

const source = JSON.parse(
  fs.readFileSync(
    new URL(
      '../cocos-first/assets/resources/mm/unity-egypt1201-video/level-definition.json',
      import.meta.url,
    ),
  ),
);

/** 使用当前保存的地面供布定义，变体只覆盖待测许可字段，不复制另一套区域或货槽。 */
function fixture(change) {
  const definition = structuredClone(source);
  const area = definition.interactionAreas.u11.input[0];

  if (change) change(definition, area);

  return new Game({ levelDefinition: definition });
}

/** 允许的仅是楼梯左下新地面框，旧高台位置、祭祀和同位置错误高度仍被拒绝。 */
test('指定地面供布框接受零高布料，旧台上位置与台下祭祀不接受', () => {
  const game = fixture();
  const supply = game.station('u11');
  const altar = game.station('u145');
  const interactions = game.playerInteractions;

  assert.equal(supply.inputPoint.y, 0);
  assert(supply.inputPoint.x > 37 && supply.inputPoint.x < 42);
  assert(supply.inputPoint.z > 8 && supply.inputPoint.z < 15);

  assert.deepEqual(
    supply.usePoint,
    supply.inputPoint,
    '员工usePoint与玩家inputPoint均采用新地面位置',
  );

  assert.equal(interactions.nativeContact({ ...supply.inputPoint, y: 0 }, supply, 'input'), true);

  assert.equal(
    interactions.nativeContact({ ...supply.inputPoint, y: 2.5 }, supply, 'input'),
    false,
  );

  assert.equal(interactions.nativeContact({ x: 40, y: 2.5, z: 19.5 }, supply, 'input'), false);
  assert.equal(interactions.nativeContact({ ...supply.inputPoint, y: 0 }, altar, 'service'), false);
  assert.equal(interactions.nativeContact({ ...altar.usePoint, y: 0 }, altar, 'service'), false);
  assert.equal(interactions.nativeContact({ ...altar.usePoint, y: 2.5 }, altar, 'service'), true);

  assert.equal(
    interactions.nativeContact({ ...altar.cashApproachPoint, y: 0 }, altar, 'cash'),
    true,
  );

  const point = interactions.navigationPoint(supply, 'input', supply.inputPoint, 'cloth');

  assert(point && game.groundSurfaces.heightAt(point) === 0);
});

/** ID、用途、设施身份、资源根和有限高度必须同时匹配，不能泛化所有input为台下投料。 */
test('地面供布许可不会泄露到其它Mat、用途、设施或旧1201', () => {
  const variants = [
    /** 相邻输入盒即使带零高度也没有本关指定的许可身份。 */ (_d, area) => {
      area.contactId = 'video:unrelated-ground';
    },
    /** 未声明有限高度不能跳过台面约束。 */ (_d, area) => {
      delete area.contactHeight;
    },
    /** 无穷高度也不能构成有效独立地面。 */ (_d, area) => {
      area.contactHeight = Infinity;
    },
    /** 旧资源根即使误带相同字段仍遵守旧高台规则。 */ (d) => {
      d.datasetRoot = 'mm/unity-egypt1201';
      d.interactionAreas.u11.dataset = d.datasetRoot;
    },
    /** 许可只属于配置的供布台，不能拿另一个设施的ID冒用。 */ (d) => {
      d.ritual.supplyStationId = 'u140';
    },
  ];

  for (const change of variants) {
    const game = fixture(change);
    const supply = game.station('u11');

    assert.equal(
      game.playerInteractions.nativeContact({ ...supply.inputPoint, y: 0 }, supply, 'input'),
      false,
    );
  }

  const game = fixture();
  const supply = game.station('u11');

  assert.equal(
    game.playerInteractions.nativeContact({ ...supply.inputPoint, y: 0 }, supply, 'service'),
    false,
  );
});

/** 玩家携带现有两卷布正常走到地面供料框，货物必须从背包逐件进入原供布台。 */
test('玩家正常地面驻留补布，不需要登台且不会远程祭祀', () => {
  const game = fixture();
  const supply = game.station('u11');

  Object.assign(game.state.player, { x: 35, y: 0, z: 5, inventory: ['cloth', 'cloth'] });
  const before = supply.stock;

  game.moveTo(supply.inputPoint.x, supply.inputPoint.z);

  for (let frame = 0; frame < 200 && game.state.player.inventory.length; frame++) game.update(0.05);

  assert.equal(game.state.player.y, 0);
  assert.equal(supply.stock, before + 2);
  assert.equal(game.state.player.inventory.length, 0);
  assert.equal(game.ritualSystem.state.sequence, 0, '地面补货不能同时隔空启动祭祀');
});

/** 真运输员从原织布机取启动布并步行地面供料，真实飞行仍以台上作者货槽为落点。 */
test('运输员工到新地面点供布，布卷交接飞到台上保存货槽', async () => {
  const game = fixture();
  const supply = game.station('u11');
  const startingStock = supply.stock;
  const deliveries = [];

  assert(game._applyHire('worker-3'));

  const worker = game.state.workers.find(
    /** 使用正式岗位工厂创建的运输员。 */ (w) => w.jobId === 'worker-3',
  );

  const view = new SceneView(
    new Node('视频地面供布夹具'),
    undefined,
    game.levelDefinition.datasetRoot,
  );

  await view.load();
  await view.loadCharacters();
  await view.loadProps();
  await view.loadAccessories();
  view.sync(game.state, game);
  const targets = [];
  const task = game._workerTask(worker);

  assert.deepEqual(task.delivery, supply.inputPoint, '正式员工任务应采用新原生usePoint/inputPoint');

  game.onEvent = /** 保存提交时的真实员工姿态并交给正式物料飞行渲染器。 */ (event) => {
    if (event.type === 'stock' && event.to.id === supply.id)
      deliveries.push({ x: event.from.x, y: event.from.y, z: event.from.z });

    view.feedback(event);
  };

  for (let frame = 0; frame < 500 && supply.stock < startingStock + 2; frame++) {
    game.update(0.05);
    view.sync(game.state, game);

    for (const transfer of view.interactionRenderer.transfers) {
      if (transfer.kind !== 'stock' || transfer.destination.id !== supply.id) continue;

      targets.push([
        ...view.interactionRenderer.destinationPose(transfer.destination).pose.position,
      ]);
    }
  }

  assert.equal(supply.stock, startingStock + 2);
  assert.equal(deliveries.length, 2);

  for (const point of deliveries) {
    assert.equal(point.y, 0);
    assert.equal(game.playerInteractions.nativeContact(point, supply, 'input'), true);
  }

  assert(targets.length > 0, '必须实际创建员工布卷飞行');

  for (const position of targets) {
    assert(position[1] > 2.5, '地面员工交出的布必须飞到台上货槽，不能堆在地面框');

    assert(
      supply.inputSlots.some(
        /** 飞行终点必须精确对应现有台上作者槽，不能只是任意一个较高位置。 */
        (slot) =>
          Math.hypot(
            ...position.map(
              /** 逐轴计算货槽坐标差，排除重复设施变换或地面假货槽。 */
              (value, axis) => value - slot.position[axis],
            ),
          ) < 0.0001,
      ),
      '布卷应精确落到保存的台上货槽',
    );
  }

  for (let frame = 0; frame < 10; frame++) {
    game.update(0.05);
    view.sync(game.state, game);
  }

  const slots = view.stockRenderer.stock.get(supply.id);

  assert(slots.filter(/** 检查两卷货物已真正恢复为可见库存。 */ (n) => n.active).length >= 2);
  assert(slots[0].worldPosition.y > 2.5);
  view.destroy();
});
