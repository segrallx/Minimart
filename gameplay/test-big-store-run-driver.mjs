import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { Game } from './Game.ts';
import { BigStoreRunDriver } from '../cocos-first/assets/scripts/qa/BigStoreRunDriver.ts';

const definition = JSON.parse(
  readFileSync(
    new URL('../cocos-first/assets/resources/mm/big-store1/level-definition.json', import.meta.url),
    'utf8',
  ),
);

/** 准备已有番茄营业链的决策夹具，资金和前置是单项回归条件，不充作自然通关数据。 */
function fixture() {
  const game = new Game({ levelDefinition: definition, config: { maxCustomers: 0 } });
  const driver = new BigStoreRunDriver();

  game.state.initialCash = [];

  game.state.unlockedStages = definition.stages
    .filter(
      /** Cafe 仍未建造，保留一条远高于当前余额的真实扩店目标。 */ (stage) =>
        stage.id !== 'Mat_Activate_S4_Expansion_1',
    )
    .map(/** 让测试只关注营业后的雇工决策，依赖仍由真实标识检查。 */ (stage) => stage.id);

  for (const id of ['CashierDesk', 'Shelf02_Tomato', 'Plant_Tomato']) {
    const station = game.station(id);

    station.active = station.unlocked = true;
  }

  game.obstacles = game.navigation.buildObstacles();
  driver.goal = { keys: ['Mat_Activate_S4_Expansion_1'], cost: 3200 };

  return { game, driver };
}

test(
  'an affordable useful employee interrupts a costly expansion goal through ordinary per-coin payment',
  /** 已营业且足够雇收银员时，不再为整条远期目标无限攒钱；通过真实移动停留完成招聘。 */ () => {
    const { game, driver } = fixture();

    game.state.served = 1;
    game.state.money = 10;
    const goal = driver.goal;
    const planned = driver.plan(game);

    assert.equal(planned.kind, 'pad');
    assert.equal(planned.key, 'job:Mat_Activate__Worker_Cashier_Section_1');
    assert.equal(game.state.money, 10, 'planning never directly spends or injects cash');
    assert.equal(driver.goal, goal, 'hiring preserves the unfinished expansion goal');

    for (
      let frame = 0;
      frame < 1200 && !game.state.hired.includes('Mat_Activate__Worker_Cashier_Section_1');
      frame++
    ) {
      driver.update(game, 0.05);
      game.update(0.05);
    }

    assert(game.state.hired.includes('Mat_Activate__Worker_Cashier_Section_1'));
    assert.equal(game.state.jobPaid.Mat_Activate__Worker_Cashier_Section_1, 10);
    assert.equal(game.state.money, 0);
    assert.equal(game.state.stats.upgradeSpent, 10);
    assert.equal(driver.goal, goal);
  },
);

test(
  'staff recruitment neither consumes opening funds before a sale nor invents unaffordable spending',
  /** 开局未形成收入前继续原建设链，余额不足时不跳过原招聘费用。 */ () => {
    const { game, driver } = fixture();

    game.state.money = 10;
    assert(!driver.plan(game).key?.startsWith('job:'), 'first sale still protects the opening');
    game.state.served = 1;
    game.state.money = 9;
    assert(!driver.plan(game).key?.startsWith('job:'), 'a 10-cash employee needs all 10 cash');
    assert.equal(game.state.money, 9);
    assert.equal(game.state.hired.length, 0);
  },
);

test(
  'persistent demand for one product cannot starve another active supply chain forever',
  /** 固定热销番茄与无人等待的胡萝卜缺口，检查普通规划在有限时间内轮到后者。 */ () => {
    const { game, driver } = fixture();

    game.state.money = 0;
    const carrot = game.station('Shelf02_Carrot');

    const producer = game.state.stations.find(
      /** 使用原大店已注册的胡萝卜作物，不能替测试补造供应来源。 */ (station) =>
        station.kind === 'plant' && station.product === 'carrot',
    );

    carrot.active = producer.active = true;
    game.station('Plant_Tomato').stock = producer.stock = 3;

    game.state.customers = Array.from(
      { length: 13 },
      /** 这里只检查规划器对同一需求快照的选择，不推进这些顾客的经营状态。 */ () => ({
        phase: 'browse',
        currentProduct: 'tomato',
      }),
    );

    let carrotTurn = -1;

    for (let second = 0; second < 400; second++) {
      game.state.time = second;
      const task = driver.plan(game);

      assert.equal(task.kind, 'fetch');

      if (task.delivery === carrot.id) {
        carrotTurn = second;

        break;
      }
    }

    assert(carrotTurn > 0 && carrotTurn < 400, 'a low-demand product eventually receives supply');
  },
);

test(
  'an already carried ingredient reaches its production destination before another cash collection',
  /** 收银不断产钱时也先完成当前搬运，防止新商品原料被永远夹在多次领钱之间。 */ () => {
    const { game, driver } = fixture();
    const chicken = game.station('Animal_Chicken');

    chicken.active = true;
    game.state.money = 0;
    game.state.player.inventory = ['tomato'];
    driver.delivery = { station: chicken.id, product: 'tomato' };
    game.state.cashPickups = [{ id: 'cash', cashierId: 'CashierDesk', value: 1 }];
    const task = driver.plan(game);

    assert.equal(task.kind, 'deliver');
    assert.equal(task.station, chicken.id);
    assert.equal(task.product, 'tomato');
    assert.equal(game.state.cashPickups.length, 1);
    assert.deepEqual(game.state.player.inventory, ['tomato']);
  },
);
