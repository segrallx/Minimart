import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { Game } from '../gameplay/Game.ts';
import { EgyptClinicFlowDriver } from '../gameplay/egypt-clinic-flow-driver.ts';

const root = new URL('../', import.meta.url);

const definition = JSON.parse(
  await fs.readFile(process.argv[2] || new URL('temp/egypt-chapter3/compiled.json', root), 'utf8'),
);

const game = new Game({ levelDefinition: definition });
const driver = new EgyptClinicFlowDriver({ stopBeforeClinic: true });

for (let frame = 0; frame < 120000 && !driver.done; frame++) {
  driver.update(game, 0.05);
  game.update(0.05);
}

assert(driver.done && driver.restaurantReady, '试玩起点必须由真实经营建齐餐厅并留足区域和首房费用');

assert(
  !game.state.unlockedStages.includes(definition.clinic.requiresStage),
  '医馆区域仍需玩家踩地贴解锁',
);

assert(
  definition.clinic.rooms.every(
    /** 区内房间均保留付费建设，不能在试玩入口提前启用。 */
    (room) => !game.station(room.stationId).active,
  ),
);

game.cancelMove();

assert.equal(
  game.clinicSystem.pendingTherapyChoice,
  null,
  '未建房的自然试玩起点不提前触发疗法选择',
);

const web = new URL('cocos-first/build/web-desktop/', root);
const output = new URL('temp/egypt-clinic/', root);

await fs.access(new URL('index.html', web));
await fs.mkdir(output, { recursive: true });
await fs.writeFile(new URL('clinic-trial-save.json', web), game.serialize());

await fs.writeFile(
  new URL('trial-origin.json', output),
  JSON.stringify(
    {
      naturalCommandsOnly: true,
      simulatedSeconds: game.state.time,
      money: game.state.money,
      stages: game.state.unlockedStages,
      hired: game.state.hired,
      milestones: driver.milestones,
      position: game.state.player,
    },
    null,
    2,
  ),
);

const html = [
  '<!doctype html><html lang="zh-CN"><meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width,initial-scale=1">',
  '<title>第3章疗养试玩</title><style>',
  'body{margin:0;min-height:100vh;display:grid;place-items:center;',
  'background:#e5e7d7;color:#28433b;font:18px/1.7 system-ui;text-align:center}',
  'main{padding:28px}h1{font-size:26px}a{color:#174f7c}</style>',
  '<main><h1>正在进入第3章…</h1>',
  '<p>餐厅已发展完成。踩地贴开放疗养区，建房选择疗法后靠近床侧完成疗养。</p>',
  '<p>顾客会到房门口放金币并离院；走近领取，再到清扫框打扫房间。</p>',
  '<a href="/?scene=unity-egypt1201-video">从第一章开始</a></main>',
  '<script>',
  '/** 首次访问才写独立自然试玩档，再次进入保留当前经营进度。 */',
  '(async function enterClinic(){',
  'const key="mm-unity-egypt1201-video-v1:unlock-editor:clinic:chapter3-trial-v1";',
  'if(localStorage.getItem(key)===null){',
  'const response=await fetch("clinic-trial-save.json",{cache:"no-store"});',
  'if(!response.ok)throw new Error("疗养试玩存档尚未就绪");',
  'localStorage.setItem(key,await response.text());}',
  'const target=new URL("/",location.href);',
  'target.searchParams.set("scene","unity-egypt1201-video");',
  'target.searchParams.set("qaSlot","unlock-editor");',
  'target.searchParams.set("plan","clinic");',
  'target.searchParams.set("run","chapter3-trial-v1");',
  'location.replace(target.href);',
  '})().catch(',
  '/** 保留明确的失败界面与原入口，不将缺失资源误作成功进入游戏。 */',
  'function showFailure(error){console.error(error);',
  'document.querySelector("h1").textContent="暂时无法进入，请刷新重试";});',
  '</script></html>',
].join('\n');

await fs.writeFile(new URL('clinic-trial.html', web), html);

console.log(
  JSON.stringify({
    trial: 'clinic-trial.html',
    simulatedSeconds: game.state.time,
    money: game.state.money,
  }),
);
