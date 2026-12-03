import fs from 'node:fs/promises';
import { Game } from '../gameplay/Game.ts';
import { Unity1201FlowDriver } from '../gameplay/unity1201-flow-driver.ts';

const definition = JSON.parse(
  await fs.readFile(
    new URL(
      '../cocos-first/assets/resources/mm/unity-egypt1201/level-definition.json',
      import.meta.url,
    ),
    'utf8',
  ),
);

const game = new Game({ levelDefinition: definition });
const driver = new Unity1201FlowDriver({ includeJobs: true });
let failure = null;
let previous = '';

try {
  for (let frame = 0; frame < 200000 && !driver.done; frame++) {
    driver.update(game, 0.05);
    game.update(0.05);
    const current = JSON.stringify([game.state.unlockedStages, game.state.hired]);

    if (current !== previous) {
      previous = current;

      console.log(
        JSON.stringify({
          time: game.state.time,
          money: game.state.money,
          served: game.state.served,
          stages: game.state.unlockedStages,
          hired: game.state.hired,
        }),
      );
    }
  }

  if (!driver.done) throw new Error('自然经营未在允许时长内完成');
} catch (error) {
  failure = error.stack || String(error);
}

await fs.mkdir(new URL('../temp/unity1201/', import.meta.url), { recursive: true });

await fs.writeFile(
  new URL('../temp/unity1201/natural-flow.json', import.meta.url),
  JSON.stringify(
    {
      success: driver.done,
      failure,
      sales: driver.sales,
      history: driver.history,
      state: game.state,
    },
    null,
    2,
  ),
);

console.log(
  JSON.stringify({
    success: driver.done,
    failure,
    sales: driver.sales.length,
    products: [...driver.soldProducts],
    mission: driver.mission,
  }),
);

if (failure) process.exitCode = 1;
