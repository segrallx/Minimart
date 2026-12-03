import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { Game } from '../gameplay/Game.ts';
import { EgyptRestaurantFlowDriver } from '../gameplay/egypt-restaurant-flow-driver.ts';

const root = new URL('../', import.meta.url);

const definition = JSON.parse(
  await fs.readFile(new URL('temp/egypt-chapter2/compiled.json', root), 'utf8'),
);

const game = new Game({ levelDefinition: definition });
const driver = new EgyptRestaurantFlowDriver();
const expansion = definition.restaurant.requiresStage;

// 仅自然挣到第二章扩张，田地及餐馆仍需玩家自己付币建设。
for (let frame = 0; frame < 24000 && !game.state.unlockedStages.includes(expansion); frame++) {
  driver.update(game, 0.05);
  game.update(0.05);
}

assert(game.state.unlockedStages.includes(expansion), '第二章起点必须由自然经营完成西区扩张');
assert(!game.station(definition.restaurant.tomatoFieldId)?.active, '第二章起点番茄田必须付币解锁');

assert(
  definition.restaurant.tables.every(
    /** 第二章的餐桌仍由玩家按真实价格建造，不提前开放座位。 */
    (table) => !game.station(table.stationId)?.active,
  ),
  '第二章起点不能预建餐桌',
);

assert(!game.state.hired.includes('restaurant-chef'), '开业试玩保留手动加工体验');
assert(!game.state.hired.includes('restaurant-porter'), '开业试玩保留手动搬原料体验');
assert(!game.state.hired.includes('restaurant-waiter'), '开业试玩保留送餐和清理体验');
game.cancelMove();

const web = new URL('cocos-first/build/web-desktop/', root);

await fs.access(new URL('index.html', web));
await fs.writeFile(new URL('restaurant-trial-save.json', web), game.serialize());

const html = [
  '<!doctype html><html lang="zh-CN"><meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width,initial-scale=1">',
  '<title>第二章餐馆试玩</title><style>',
  'body{margin:0;min-height:100vh;display:grid;place-items:center;',
  'background:#d4bc88;color:#3f321e;font:18px/1.7 system-ui;text-align:center}',
  'main{padding:28px}h1{font-size:26px}a{color:#174f7c}</style>',
  '<main><h1>正在进入餐馆…</h1>',
  '<p>从第二章扩张完成处起步，番茄田需要付币解锁。</p>',
  '<a href="/?scene=unity-egypt1201-video">从第一章开始</a></main>',
  '<script>',
  '/** 首次访问仅建立独立试玩档，再进入正常游戏入口；再次访问继续已有进度。 */',
  '(async function enterRestaurant(){',
  'const key="mm-unity-egypt1201-video-v1:unlock-editor:restaurant:chapter2-trial-v2";',
  'if(localStorage.getItem(key)===null){',
  'const response=await fetch("restaurant-trial-save.json",{cache:"no-store"});',
  'if(!response.ok)throw new Error("餐馆试玩存档尚未就绪");',
  'localStorage.setItem(key,await response.text());}',
  'const target=new URL("/",location.href);',
  'target.searchParams.set("scene","unity-egypt1201-video");',
  'target.searchParams.set("qaSlot","unlock-editor");',
  'target.searchParams.set("plan","restaurant");',
  'target.searchParams.set("run","chapter2-trial-v2");',
  'location.replace(target.href);',
  '})().catch(',
  '/** 资源尚未可用时保留可读页面及原入口，方便刷新重试。 */',
  'function showFailure(error){console.error(error);',
  'document.querySelector("h1").textContent="暂时无法进入，请刷新重试";});',
  '</script></html>',
].join('\n');

await fs.writeFile(new URL('restaurant-trial.html', web), html);

await fs.writeFile(
  new URL('temp/egypt-restaurant/trial-origin.json', root),
  JSON.stringify(
    {
      naturalCommandsOnly: true,
      simulatedSeconds: game.state.time,
      money: game.state.money,
      unlockedStages: game.state.unlockedStages,
      hired: game.state.hired,
      firstChapter: driver.firstChapter.milestones,
      trial: 'restaurant-trial.html',
    },
    null,
    2,
  ),
);

console.log(JSON.stringify({ trial: 'restaurant-trial.html', time: game.state.time }));
