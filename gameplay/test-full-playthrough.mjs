import assert from 'node:assert/strict';
import { Game, PRODUCTS } from './Game.ts';
import { FullRunDriver } from '../cocos-first/assets/scripts/qa/FullRunDriver.ts';

const stocked = new Set(),
  produced = new Set();

const game = new Game({
  onEvent: /** 记录真实补货和生产事件，确保完整通关路线覆盖全部商品链。 */ (event) => {
    if (event.type === 'stock') stocked.add(event.product);

    if (event.type === 'produced') produced.add(event.product);
  },
});

const driver = new FullRunDriver();

assert.equal(game.state.money, 0);
assert.equal(game.state.initialCash.length, 10);
assert.equal(game.state.player.inventory.length, 0);

for (let i = 0; i < 240000 && !driver.done; i++) {
  driver.update(game, 0.05);
  game.update(0.05);
}

assert(driver.done, 'ordinary path/dwell/delivery inputs must complete the entire first level');

assert.equal(
  game.state.stations.filter(
    /** 筛选已激活设施，验证自然输入通关后开放全部三十一处设施。 */ (s) => s.active,
  ).length,
  31,
);

assert.equal(game.state.hired.length, 6);
assert.equal(game.state.unlockedStages.length, 34);
assert.equal(game.state.stats.initialCashCollected, 10);
assert.equal(game.state.money, 10 + game.state.earned - game.state.stats.upgradeSpent);

const inFlight = game.state.stations.reduce(
  /** 累计已付款但尚未落地的现金，补全收入守恒检查的在途金额。 */ (sum, s) =>
    sum + (s.checkout?.phase === 'cash-flight' && !s.checkout.cashLanded ? s.checkout.total : 0),
  0,
);

assert.equal(
  game.state.checkoutRevenue,
  game.state.earned +
    game.state.cashPickups.reduce(
      /** 累计场景中未领取现金，与已领取收入共同核对销售总额。 */ (sum, c) => sum + c.value,
      0,
    ) +
    inFlight,
);

assert.deepEqual([...stocked].sort(), Object.keys(PRODUCTS).sort());
assert.deepEqual([...produced].sort(), ['bread', 'egg', 'flour', 'milk', 'sauce']);
assert.equal(game.config.speed, 23);
assert.equal(game.config.capacity, 3);
assert.equal(driver.history[0].type, 'start');
assert.equal(driver.history[0].money, 0);
assert.equal(driver.history[0].activeFacilities, 0);

console.log(
  JSON.stringify({
    result: 'PASS full fresh-account ordinary-input playthrough; no injected money/items/unlocks',
    gameSeconds: game.state.time,
    facilities: 31,
    hires: 6,
    buildPads: 34,
    served: game.state.served,
    earned: game.state.earned,
    spent: game.state.stats.upgradeSpent,
    money: game.state.money,
    allSevenProductsStocked: true,
    routeTimeouts: driver.history.filter(
      /** 统计路线超时记录，为完整通关结果提供导航稳定性指标。 */ (e) => e.type === 'route-timeout',
    ).length,
    resourceReplans: driver.history.filter(
      /** 统计资源等待后的重新规划次数，为通关结果保留供应调度指标。 */ (e) =>
        e.type === 'resource-wait-replan',
    ).length,
  }),
);
