import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Game } from '../gameplay/Game.ts';
import { WenxiongFlowDriver } from '../gameplay/wenxiong-flow-driver.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const definitionPath =
  process.argv[2] ||
  path.join(root, 'cocos-first/assets/resources/mm/wenxiong1/level-definition.json');

const outputPath = process.argv[3] || path.join(root, 'temp/wenxiong-plan/pacing.json');
const definition = JSON.parse(await fs.readFile(definitionPath, 'utf8'));
const events = [];
let firstSale = null;
let previous = 0;

const game = new Game({
  levelDefinition: definition,
  onEvent:
    /** 仅记录实际成交、建设和招聘时刻，不向经营状态补钱或生成库存。 */
    (event) => {
      if (event.type === 'sale' && firstSale === null) firstSale = event.time;

      if (!['unlock', 'hire'].includes(event.type)) return;

      events.push({
        key: event.type === 'hire' ? `job:${event.jobId}` : event.stageId,
        time: event.time,
        interval: event.time - previous,
        money: game.state.money,
        served: game.state.served,
      });

      previous = event.time;
    },
});

const driver = new WenxiongFlowDriver();

// 功能验收另测建架前的取货并丢弃；玩家节奏测量不加入这项额外往返。
for (const product of ['tomato', 'sauce', 'butter', 'mozzarella'])
  driver.probedWithoutShelf.add(product);

const seen = new Set();
const arrivals = [];
let minimumDistance = null;
let nearestPair = null;

for (let frame = 0; frame < 36000 && !driver.done; frame++) {
  driver.update(game, 0.05);
  game.update(0.05);
  const customers = game.state.customers;

  for (let index = 0; index < customers.length; index++) {
    const customer = customers[index];

    if (!seen.has(customer.id)) {
      seen.add(customer.id);
      arrivals.push({ id: customer.id, time: game.state.time, slot: customer.populationSlot });
    }

    for (const other of customers.slice(index + 1)) {
      const distance = Math.hypot(customer.x - other.x, customer.z - other.z);

      if (minimumDistance === null || distance < minimumDistance) {
        minimumDistance = distance;
        nearestPair = { time: game.state.time, ids: [customer.id, other.id] };
      }
    }
  }
}

const report = {
  capturedAt: new Date().toISOString(),
  scope: '真实寻路、采集、补货、收银和地贴付款；不注资、不造货；不加建架前取货丢弃的专项往返',
  scene: definition.id,
  completed: driver.done,
  simulationSeconds: game.state.time,
  firstSale,
  served: game.state.served,
  minimumDistance,
  nearestPair,
  costs: {
    stages: definition.stages.map(
      /** 保留本次实际采用的费用，以便区分测试版本。 */ (entry) => [entry.id, entry.cost],
    ),
    jobs: definition.jobs.map(
      /** 招聘独立记录，避免把建设间隔漏掉员工收费阶段。 */ (entry) => [entry.id, entry.cost],
    ),
  },
  prices: Object.fromEntries(
    Object.entries(definition.productCatalog).map(
      /** 记录售卖所得的真实单价，避免只用总余额推断节奏。 */ ([id, product]) => [
        id,
        product.price,
      ],
    ),
  ),
  stats: game.state.stats,
  events,
  arrivals,
  ...(!driver.done ? { lastMission: driver.mission, customers: game.state.customers } : {}),
};

await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.writeFile(outputPath, JSON.stringify(report, null, 2) + '\n');

console.log(
  JSON.stringify({ outputPath, seconds: report.simulationSeconds, events, minimumDistance }),
);

assert.equal(driver.done, true, '节奏测量须完成真实经营和三项交货');

if (definition.simulation.customerMinDistance > 0)
  assert.ok(minimumDistance >= definition.simulation.customerMinDistance - 1e-6);
