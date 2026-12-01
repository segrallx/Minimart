import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Game } from './Game.ts';
import { BigStoreRunDriver } from '../cocos-first/assets/scripts/qa/BigStoreRunDriver.ts';

const definition = JSON.parse(
  readFileSync(
    new URL('../cocos-first/assets/resources/mm/big-store1/level-definition.json', import.meta.url),
    'utf8',
  ),
);

const apkExpectations = JSON.parse(
  readFileSync(new URL('./fixtures/big-store-apk-expectations.json', import.meta.url), 'utf8'),
);

const actualPads = definition.stages.concat(definition.jobs);
let actualCost = 0;

assert.equal(actualPads.length, apkExpectations.cashPadCount);

for (const expected of apkExpectations.cashPads) {
  const actual = actualPads.find(
    /** 按原始 Mat 名称匹配独立 RC 价格证据，不能由待验证的模拟定义自行生成预期。 */
    (pad) => (pad.nodeName || pad.id).split('/').at(-1) === expected.nodeName,
  );

  assert(actual, 'APK cash mat must exist in this store: ' + expected.nodeName);
  assert.equal(actual.cost, expected.cost, expected.nodeName + ' first matching native RC cost');
  actualCost += actual.cost;
}

assert.equal(actualCost, apkExpectations.cashPadCostTotal);
const stocked = new Set();
const produced = new Set();
const pickedUp = new Set();
const inputProducts = new Set();
const paidPads = new Set();
let paymentCount = 0;
let paymentTotal = 0;
const paidAmounts = new Map();
let invalidPayment = false;

const game = new Game({
  levelDefinition: definition,
  onEvent:
    /** 只记录真实经营和递增付款事件，作为普通输入通关没有注资或直接解锁的证据。 */
    (event) => {
      if (event.type === 'stock' && event.to?.kind === 'shelf') stocked.add(event.product);

      if (event.type === 'pickup') pickedUp.add(event.product);

      if (event.type === 'input' || (event.type === 'stock' && event.to?.recipe))
        inputProducts.add(event.product);

      if (event.type === 'produced') produced.add(event.product);

      if (event.type === 'expansion-payment') {
        paymentCount++;
        paidPads.add((event.isJob ? 'job:' : '') + event.stageId);

        const key = (event.isJob ? 'job:' : '') + event.stageId;
        const paid = (paidAmounts.get(key) || 0) + event.amount;

        if (
          !Number.isInteger(event.amount) ||
          event.amount <= 0 ||
          event.from.id !== 'player' ||
          event.paid !== paid ||
          paid > event.cost
        )
          invalidPayment = true;

        paidAmounts.set(key, paid);
        paymentTotal += event.amount;
      }
    },
});

const driver = new BigStoreRunDriver();
const originalConfig = JSON.stringify(game.config);

assert.equal(game.state.money, 0);
assert.equal(game.state.player.inventory.length, 0);
assert.equal(game.state.initialCash.length, 10);

for (const note of game.state.initialCash) assert.equal(note.value, 2);

const productAssets = JSON.parse(
  readFileSync(
    new URL('../cocos-first/assets/resources/mm/big-store1/products.json', import.meta.url),
    'utf8',
  ),
);

for (const product of Object.keys(game.products))
  assert(
    productAssets.products[product],
    'catalog product must have APK asset evidence: ' + product,
  );

const expectedStock = [];
let actualShelfCount = 0;

for (const station of definition.stations) if (station.kind === 'shelf') actualShelfCount++;

assert.equal(actualShelfCount, apkExpectations.shelves.length);

for (const original of apkExpectations.shelves) {
  const station = definition.stations.find(
    /** 原控制器组件编号和库存类型独立核对每个真实货架，避免仅比较相同商品总数掩盖错配。 */
    (candidate) => candidate.id === original.id,
  );

  const product = Object.keys(productAssets.products).find(
    /** 通过 APK 导出物品的 objectType 关联运行标识，不根据显示名猜咖啡或可乐类型。 */
    (id) => productAssets.products[id].objectType === original.objectType,
  );

  assert(station, 'original shelf must exist: ' + original.id);
  assert.equal(station.kind, 'shelf');
  assert.equal(station.sourceComponentId, original.sourceComponentId);
  assert(product, 'original shelf objectType must have an APK product: ' + original.objectType);
  assert.equal(station.product, product);

  if (!expectedStock.includes(product)) expectedStock.push(product);
}

let openingVerified = false;

for (let frame = 0; frame < 2000000 && !driver.done; frame++) {
  driver.update(game, 0.05);
  game.update(0.05);

  if (frame > 0 && frame % 100000 === 0)
    console.log(
      JSON.stringify({
        milestone: 'natural-run-checkpoint',
        gameSeconds: game.state.time,
        unlocked: game.state.unlockedStages.length,
        hired: game.state.hired.length,
        served: game.state.served,
        money: game.state.money,
        spent: game.state.stats.upgradeSpent,
        stocked: Array.from(stocked),
        mission: driver.mission?.kind,
        goal: driver.goal,
      }),
    );

  if (!openingVerified && game.state.served > 0) {
    openingVerified = true;

    console.log(
      JSON.stringify({
        milestone: 'first-natural-sale',
        gameSeconds: game.state.time,
        unlocked: game.state.unlockedStages.slice(),
        money: game.state.money,
        initialCollected: game.state.stats.initialCashCollected,
        revenue: game.state.checkoutRevenue,
        stocked: Array.from(stocked),
      }),
    );
  }
}

const activatedStationIds = [];
const inactiveStationIds = [];

for (const station of game.state.stations) {
  if (station.active) activatedStationIds.push(station.id);
  else inactiveStationIds.push(station.id);
}

const summary = {
  done: driver.done,
  gameSeconds: game.state.time,
  configuredFacilities: game.state.stations.length,
  activeFacilities: activatedStationIds.length,
  inactiveStationIds,
  buildPads: game.levelDefinition.stages.length,
  jobPads: game.levelDefinition.jobs.length,
  unlocked: game.state.unlockedStages.length,
  hired: game.state.hired.length,
  served: game.state.served,
  initialCollected: game.state.stats.initialCashCollected,
  earned: game.state.earned,
  spent: game.state.stats.upgradeSpent,
  money: game.state.money,
  stocked: Array.from(stocked).sort(),
  produced: Array.from(produced).sort(),
  pickedUp: Array.from(pickedUp).sort(),
  inputProducts: Array.from(inputProducts).sort(),
  paymentCount,
  paidPads: paidPads.size,
  routeTimeouts: driver.history.filter(
    /** 汇总真实导航超时，完整通过时也保留路线稳定性证据。 */
    (entry) => entry.type === 'route-timeout',
  ).length,
  lastMission: driver.done ? null : driver.mission,
  lastGoal: driver.done ? null : driver.goal,
};

console.log(JSON.stringify(summary));
assert(driver.done, 'Big Store must complete through normal path/dwell/delivery inputs');
assert.equal(game.state.unlockedStages.length, game.levelDefinition.stages.length);
assert.equal(game.state.hired.length, game.levelDefinition.jobs.length);

const expectedActive = [];

for (const stage of definition.stages)
  for (const id of stage.stations) if (!expectedActive.includes(id)) expectedActive.push(id);

for (const station of definition.stations)
  if (station.active && !expectedActive.includes(station.id)) expectedActive.push(station.id);

assert.deepEqual(activatedStationIds.slice().sort(), expectedActive.sort());

assert.equal(game.state.stats.initialCashCollected, apkExpectations.startingCashAmount);

assert.equal(
  game.state.money,
  apkExpectations.startingCashAmount + game.state.earned - game.state.stats.upgradeSpent,
);

assert.equal(game.state.stats.upgradeSpent, apkExpectations.cashPadCostTotal);
assert.equal(paymentTotal, game.state.stats.upgradeSpent);
assert.equal(invalidPayment, false);
assert.equal(JSON.stringify(game.config), originalConfig);
const expectedProduction = [];
const expectedPickup = [];
const expectedInput = [];

for (const station of game.state.stations) {
  if (
    (station.kind === 'plant' || station.kind === 'delivery' || station.recipe) &&
    !expectedPickup.includes(station.product)
  )
    expectedPickup.push(station.product);

  if (station.recipe || station.kind === 'delivery') {
    if (!expectedProduction.includes(station.product)) expectedProduction.push(station.product);

    for (const product of Object.keys(station.recipe || {}))
      if (!expectedInput.includes(product)) expectedInput.push(product);
  }
}

assert.deepEqual(Array.from(stocked).sort(), expectedStock.sort());
assert.deepEqual(Array.from(produced).sort(), expectedProduction.sort());
assert.deepEqual(Array.from(pickedUp).sort(), expectedPickup.sort());
assert.deepEqual(Array.from(inputProducts).sort(), expectedInput.sort());

for (const entry of driver.history) {
  if (entry.type !== 'ledger') continue;

  assert(entry.walletOK, 'wallet conservation at ' + entry.time);
  assert(entry.revenueOK, 'sales conservation at ' + entry.time);
  assert(entry.paymentLedgerOK, 'per-coin construction ledger at ' + entry.time);
}

console.log('PASS Big Store fresh-account natural full playthrough with per-coin payments');
