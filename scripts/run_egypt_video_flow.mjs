import fs from 'node:fs/promises';
import { Game } from '../gameplay/Game.ts';
import { EgyptVideoFlowDriver } from '../gameplay/egypt-video-flow-driver.ts';

const definition = JSON.parse(
  await fs.readFile(
    process.argv[2] ||
      new URL(
        '../cocos-first/assets/resources/mm/unity-egypt1201-video/level-definition.json',
        import.meta.url,
      ),
    'utf8',
  ),
);

const game = new Game({ levelDefinition: definition });
const driver = new EgyptVideoFlowDriver();
let failure = null;
let continuation = null;
let naturalCompletedAt = null;

try {
  for (let frame = 0; frame < 6000 && !driver.done; frame++) {
    driver.update(game, 0.05);
    game.update(0.05);
  }

  if (!driver.done) throw new Error('视频关自然流程未在300模拟秒内完成');

  naturalCompletedAt = game.state.time;
  const eventStart = driver.events.length;

  const before = {
    money: game.state.money,
    served: game.state.served,
    dispatched: game.state.ritual.dispatched,
    inventory: [...game.state.player.inventory],
  };

  game.cancelMove();

  for (let frame = 0; frame < 600; frame++) game.update(0.05);

  const continuingEvents = driver.events.slice(eventStart);

  const serviceCount = continuingEvents.filter(
    /** 玩家停止行动后，只计祭台员工自行启动的完整服务。 */
    (event) => event.type === 'ritual-start' && event.operatorId !== 'player',
  ).length;

  const mowerCount = continuingEvents.filter(
    /** 员工挥割命中事件来自原收割系统实际扣料，不把行走算工作。 */
    (event) => event.type === 'worker-mow',
  ).length;

  const cottonDeliveryCount = continuingEvents.filter(
    /** 背棉模式必须证明员工本人到入口交货，不能只看到割棉和运输动画。 */
    (event) => event.type === 'worker-cotton-delivered',
  ).length;

  const transportCount = continuingEvents.filter(
    /** 必须实际送抵供应台，员工带着货走动不能算完成运输。 */
    (event) => event.type === 'stock' && event.from === 'worker-worker-3',
  ).length;

  continuation = {
    seconds: 30,
    playerCommands: 0,
    before,
    after: {
      money: game.state.money,
      served: game.state.served,
      dispatched: game.state.ritual.dispatched,
      inventory: [...game.state.player.inventory],
    },
    serviceCount,
    mowerCount,
    transportCount,
    cottonDeliveryCount,
  };

  if (
    !serviceCount ||
    !mowerCount ||
    !transportCount ||
    (game.station('u142').mowToInventory && !cottonDeliveryCount) ||
    game.state.ritual.dispatched <= before.dispatched
  )
    throw new Error('玩家停止操作30秒后，员工分工或棺材持续送走未通过');
} catch (error) {
  failure = error.stack || String(error);
}

const report = {
  success: driver.done && !failure,
  failure,
  naturalCompletedAt,
  continuation,
  levelId: definition.id,
  datasetRoot: definition.datasetRoot,
  pacing: driver.pacing(),
  milestones: driver.milestones,
  events: driver.events,
  history: driver.history,
  state: game.state,
};

await fs.mkdir(new URL('../temp/egypt-video/', import.meta.url), { recursive: true });

await fs.writeFile(
  new URL('../temp/egypt-video/natural-flow.json', import.meta.url),
  JSON.stringify(report, null, 2),
);

console.log(
  JSON.stringify({
    success: driver.done && !failure,
    failure,
    naturalCompletedAt,
    continuation,
    pacing: report.pacing,
    milestones: driver.milestones,
    mission: driver.mission,
    money: game.state.money,
    served: game.state.served,
    hired: game.state.hired,
  }),
);

if (failure) process.exitCode = 1;
