import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { Game } from '../cocos-first/assets/scripts/Game.ts';
import { reconstructionScene } from '../cocos-first/assets/scripts/level/SceneCatalog.ts';

/** 从 Cocos 的独立数据包读取生成的模型或规则，确保验证对象就是发布资源。 */
function asset(number, name) {
  const file = new URL(
    `../cocos-first/assets/resources/mm/store${number}/${name}.json`,
    import.meta.url,
  );

  return JSON.parse(readFileSync(file, 'utf8'));
}

/** 使用正式模拟状态机等待实际顾客排队和付款，而不是向营业状态直接写入完成标记。 */
function serveFirst(definition) {
  const cashier = definition.stations.find(
    /** 验证结账的专用夹具只开放本关真实收银台，实际生产资源仍保持原版锁定与零库存。 */
    (station) => station.kind === 'cashier',
  );

  const fixture = {
    ...definition,
    stations: definition.stations.map(
      /** 测试显式备足各货架商品，让程序订单完整购物，不依赖生产数据中注入的试玩库存。 */
      (station) => ({
        ...station,
        active: true,
        unlocked: true,
        stock: station.kind === 'shelf' ? station.capacity : station.stock,
      }),
    ),
    initialUnlockedStages: definition.stages.map(
      /** 专用结账夹具显式开放原阶段，保留升级引用与原版解锁定义的完整性。 */
      (stage) => stage.id,
    ),
    customerActivationSlots: [
      { id: 'checkout-fixture', stage: cashier.id, initialPosition: definition.customerSpawns[0] },
    ],
  };

  const game = new Game({ levelDefinition: fixture, config: { maxCustomers: 1 } });

  const counter = game.state.stations.find(
    /** 两张原布局均只有一台店内柜台；避免使用旧店的硬编码 ID。 */ (station) =>
      station.kind === 'cashier',
  );

  game.moveTo(counter.usePoint.x, counter.usePoint.z);

  for (let tick = 0; tick < 7200 && !game.state.served; tick++) {
    if (game._cashierReady(counter)) game._pay(counter);

    game.update(1 / 60);
  }

  return game;
}

test(
  'reference stores use real layouts and finish an independent checkout',
  /** 核对关卡身份、源坐标、原三料配方和实际售出，防止渲染模型和交互位置脱节。 */
  () => {
    const portrait = asset('03', 'level-definition');
    const cross = asset('13', 'level-definition');
    const portraitArt = asset('03', 'scene');
    const crossArt = asset('13', 'scene');

    assert.equal(reconstructionScene('store03-portrait').title, '竖屏');
    assert.equal(reconstructionScene('store13-cross').title, '十字超市');
    assert.deepEqual(portrait.playerSpawn, { x: -15, z: -31 });
    assert.equal(portrait.stations.length, 27);
    assert.equal(cross.stations.length, 24);

    assert.deepEqual(
      cross.stations.find(
        /** 三料烤箱采用原组件的商品枚举，不沿用大店的双料配方。 */ (station) =>
          station.id.endsWith('Machine_Oven_Ratatouille'),
      ).recipe,
      { zucchini: 1, tomato: 1, olive: 1 },
    );

    assert(
      portraitArt.nodes.some(
        /** 确保竖向卖场几何来自三号店，而非复用首店地板。 */ (node) =>
          node.name.includes('Store3_Tile2'),
      ),
    );

    assert(
      crossArt.nodes.some(
        /** 确认十字扩建的独立地板网格存在。 */ (node) => node.name.includes('store13_Tile02'),
      ),
    );

    for (const definition of [portrait, cross]) {
      const game = serveFirst(definition);

      assert(game.state.served > 0, definition.id);
      assert(game.state.checkoutRevenue > 0, definition.id);
    }
  },
);
