// 使用从 APK 还原的真实选项生成器验证界面契约；浏览器布局和触控另在 Cocos 构建中检查。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { Game } from './Game.ts';
import {
  buildUpgradeOptions,
  applyUpgradeToOwner,
} from '../cocos-first/assets/scripts/UpgradeRules.ts';

const require = createRequire(import.meta.url);

const ts = require(
  [
    '/Applications/Cocos/Creator/3.8.6/CocosCreator.app/Contents/Resources/',
    'app.asar.unpacked/node_modules/typescript/lib/typescript.js',
  ].join(''),
);

// Creator 的生产转译假设数组展开对象本身为数组；此处沿用同样的宽松迭代约束，
// 不借助原生 ES2020 的 Map 展开，并在无浏览器或 Cocos 运行时的条件下加载真实拆分模块。
const modules = new Map();

/** 以 Creator 的降级转译规则递归加载真实 HUD 模块，覆盖数组展开兼容约束。 */
function loadUiModule(url) {
  const key = url.href;

  if (modules.has(key)) return modules.get(key).exports;

  const compiled = ts.transpileModule(readFileSync(url, 'utf8'), {
    compilerOptions: {
      target: ts.ScriptTarget.ES5,
      module: ts.ModuleKind.CommonJS,
      downlevelIteration: false,
    },
    reportDiagnostics: true,
  });

  assert.equal(compiled.diagnostics.length, 0, key);
  const module = { exports: {} };

  modules.set(key, module);

  const context = {
    exports: module.exports,
    module,
    require: /** 限制 HUD 为本地依赖并解析相邻模块，防止测试悄然依赖浏览器运行环境。 */ (
      specifier,
    ) => {
      assert(specifier.startsWith('.'), 'HUD modules have no external runtime dependencies');

      return loadUiModule(new URL(specifier.endsWith('.ts') ? specifier : specifier + '.ts', url));
    },
  };

  vm.runInNewContext(compiled.outputText, context, { filename: url.pathname });

  return module.exports;
}

const uiRoot = new URL('../cocos-first/assets/scripts/', import.meta.url);
const { Hud } = loadUiModule(new URL('Hud.ts', uiRoot));

const assets = loadUiModule(new URL('ui/HudAssets.ts', uiRoot)),
  styles = loadUiModule(new URL('ui/HudStyles.ts', uiRoot));

assert.equal(
  modules.size,
  5,
  'HUD logic, styles, product presentation, generated assets and video currency rules load separately',
);

assert(
  modules.has(new URL('VideoPresentation.ts', uiRoot).href),
  'HUD currency imports the real scene-isolated presentation rules',
);

assert(
  styles.HUD_CSS.includes(assets.HUD_FONT_URL),
  'split stylesheet resolves the original embedded font',
);

assert(Object.isFrozen(assets.HUD_UPGRADE_ICONS));
assert(Object.isFrozen(assets.HUD_SIDE_ICONS));

const originalSettings = readFileSync(
  new URL('../character-export/ui-icons/settings.png', import.meta.url),
);

assert.equal(
  assets.HUD_SIDE_ICONS.settings,
  'data:image/png;base64,' + originalSettings.toString('base64'),
  'mobile settings uses the original sharedassets0:67 Sprite bytes',
);

assert.equal(assets.HUD_SIDE_ICONS.upgrades, assets.HUD_UPGRADE_ICONS.upgrades);

for (const key of ['blender', 'mill', 'chicken', 'cow']) {
  const original = readFileSync(
    new URL(`../character-export/ui-upgrades/${key}-model-preview.png`, import.meta.url),
  );

  assert.equal(
    assets.HUD_UPGRADE_ICONS[key],
    'data:image/png;base64,' + original.toString('base64'),
    'resource separation preserves the exact original-model preview',
  );
}

const font = readFileSync(
  new URL('../character-export/ui-upgrades/LondrinaSolid-Regular.ttf', import.meta.url),
);

assert.equal(assets.HUD_FONT_URL, 'data:font/ttf;base64,' + font.toString('base64'));

const hud = Object.create(Hud.prototype),
  game = new Game();

// 此夹具跳过DOM构造，补齐构造函数原本设置的旧店独立货币字段。
hud.cashIcon = assets.HUD_CASH_ICON;
hud.videoEconomy = false;

Object.defineProperty(game, 'upgrades', {
  get: /** 实时从游戏状态生成升级选项，让界面断言覆盖购买后的等级与价格变化。 */ () =>
    buildUpgradeOptions(game),
});

let writes = 0;

const panel = {
  dataset: {},
  /** 补齐面板聚焦接口，使升级弹窗逻辑在无浏览器环境运行。 */
  focus() {},
  /** 补齐面板属性接口，将断言重点保留在生成内容与显示状态。 */
  setAttribute() {},
  /** 保存面板内容并累计替换次数，以验证未变化界面不会重建卡片。 */
  set innerHTML(value) {
    this.value = value;
    writes++;
  },
  /** 返回最近渲染的内容，供卡片、价格与禁用状态断言读取。 */
  get innerHTML() {
    return this.value;
  },
};

const tabs = ['workers', 'machines', 'animals'].map(
  /** 为三类升级页签创建独立数据标记，验证分类切换。 */ (category) => ({
    dataset: { upgradeCategory: category },
    classList: {
      /** 补齐页签样式切换接口，不引入与内容断言无关的浏览器行为。 */
      toggle() {},
    },
    /** 补齐页签无障碍属性接口，使真实渲染流程完整执行。 */
    setAttribute() {},
  }),
);

const rootClasses = new Set();

hud.root = {
  classList: {
    add: /** 记录弹窗开启类名，验证横屏弹窗的根节点状态。 */ (name) => rootClasses.add(name),
    remove: /** 删除弹窗类名，验证关闭后样式状态同步清理。 */ (name) => rootClasses.delete(name),
  },
  querySelector: /** 将单节点查询指向测试面板，收集真实 HUD 的渲染输出。 */ () => panel,
  querySelectorAll: /** 将多节点查询指向三类页签，覆盖分类状态更新。 */ () => tabs,
};

hud.state = game.state;
hud.game = game;
hud.upgradesOpen = true;
hud.upgradeCategory = 'workers';
hud.lastUpgradeMarkup = '';
hud.renderUpgrades();
assert.equal((panel.value.match(/data-upgrade-owner=/g) || []).length, 5);

assert.equal(
  (panel.value.match(/class="mm-upgrade-buy/g) || []).length,
  1,
  'only PLAYER can upgrade before hiring',
);

assert(panel.value.includes('玩家'));
assert(panel.value.includes('移动速度'));
assert(panel.value.includes('升级已关闭'));
assert(panel.value.includes('3 → 4'));
assert(panel.value.includes('???'));
assert(panel.value.includes('disabled'));
const before = writes;

hud.renderUpgrades();
assert.equal(writes, before, 'unchanged UI does not replace cards');
game.state.money = 100;
hud.renderUpgrades();
assert(panel.value.includes('can-afford'));
assert(panel.value.includes('data-option="capacity"'));

const original = game.upgrades.find(
  /** 定位玩家容量升级，校验 APK 初始价格与购买结果。 */ (o) => o.id === 'capacity',
);

assert.equal(original.cost, 15);
game.state.money -= original.cost;
assert(applyUpgradeToOwner(game, original));
hud.renderUpgrades();
assert(panel.value.includes('手持物品 · 等级 2/5'));
assert(panel.value.includes('<span>50</span>'));

game.state.workers.push({
  jobId: 'shelfA',
  role: 'shelf',
  currentStackLevel: 0,
  currentSpeedLevel: 0,
  capacity: 3,
  speed: 9,
});

hud.renderUpgrades();
assert(panel.value.includes('data-option="worker:shelfA:speed"'));

assert(
  !panel.value.includes('data-option="worker:shelfA:stack"'),
  'APK next-for-owner controls the single purchase action',
);

hud.upgradeCategory = 'machines';
hud.renderUpgrades();
assert.equal((panel.value.match(/data-upgrade-owner=/g) || []).length, 3);

assert(
  !panel.value.includes('data-kind="upgrade"'),
  'unbuilt machines have no active purchase action',
);

game.station('blender').active = true;
hud.renderUpgrades();
assert(panel.value.includes('data-option="factory:blender:speed"'));
assert(panel.value.includes('Blender'));
hud.upgradeCategory = 'animals';
hud.renderUpgrades();
assert.equal((panel.value.match(/data-upgrade-owner=/g) || []).length, 3);
assert.equal(panel.dataset.category, 'animals');
let destination;

hud.handlers = {
  move: /** 捕获引导生成的导航终点，验证收款目标采用可行走的员工侧位置。 */ (x, z) =>
    (destination = { x, z }),
};

hud.setMenu = /** 隔离菜单显示副作用，让导航断言只关注目的地。 */ () => {};

hud.toast = /** 隔离提示显示副作用，使测试可在无 DOM 通知环境执行引导。 */ () => {};

game.station('cashierA').active = true;
game.station('cashierA').unlocked = true;
game.state.cashPickups = [{ id: 'cash', cashierId: 'cashierA', x: 2.55, z: -2 }];
hud.guide();

assert.deepEqual(
  destination,
  game.station('cashierA').usePoint,
  'cash guidance uses the walkable employee pickup side, not counter geometry',
);

const liveGame = new Game({ config: { maxCustomers: 0 } });

liveGame.state.money = 100000;

for (let pass = 0; pass < 40; pass++) {
  for (const pad of liveGame.unlocks.filter(
    /** 筛选当前可支付且未完成的地贴，为所有设施导航构造完整场景。 */ (p) =>
      p.available && !p.complete,
  ))
    assert(liveGame.unlock(pad.id));

  for (const job of liveGame.jobs.filter(
    /** 筛选可雇佣且尚未雇佣的岗位，构造固定收银员占位场景。 */ (j) => j.available && !j.hired,
  ))
    assert(liveGame.hire(job.id));
}

hud.game = liveGame;
hud.state = liveGame.state;

for (const id of ['cashierA', 'cashierB']) {
  const station = liveGame.station(id),
    worker = liveGame.state.workers.find(
      /** 找到对应收银员，验证辅助到达点与其保持足够间距。 */ (w) => w.jobId === id,
    );

  assert(worker);
  hud.goTo(station);
  assert.equal(destination.x, station.usePoint.x - 2 * liveGame.config.radius);
  assert.equal(destination.z, station.usePoint.z);

  assert(
    Math.hypot(destination.x - worker.x, destination.z - worker.z) >= 2 * liveGame.config.radius,
    'auxiliary arrival does not occupy the fixed cashier',
  );

  assert(liveGame.isWalkable(destination.x, destination.z));
  assert(liveGame._insideCashPickupTrigger(destination, id));
  liveGame.state.cashPickups = [];
  liveGame._spawnCash(1, station);

  const coinId = liveGame.state.cashPickups[0].id,
    earned = liveGame.state.earned;

  // 引导保留设施类型和标识，因此应同样使用雇佣收银员旁侧的到达点。
  hud.guide();
  assert.equal(destination.x, station.usePoint.x - 2 * liveGame.config.radius);
  assert(liveGame.moveTo(destination.x, destination.z));

  for (let i = 0; i < 240; i++) liveGame.update(0.05);

  assert(
    !liveGame.state.cashPickups.some(
      /** 检查指定现金是否仍在场景中，确认普通移动已实际拾取该笔收入。 */ (c) => c.id === coinId,
    ),
    'ordinary movement to the auxiliary arrival actually picks up the cash',
  );

  assert.equal(liveGame.state.earned, earned + 1);
}

// 候选点受阻或位于触发区外时，必须保留原始权威交互点。
const station = liveGame.station('cashierA'),
  walkable = liveGame.isWalkable;

liveGame.isWalkable = /** 强制候选位置不可行走，验证引导回退到权威交互点。 */ () => false;
hud.goTo(station);
assert.deepEqual(destination, station.usePoint);
liveGame.isWalkable = walkable;
hud.menuOpen = true;
hud.tab = 'stations';
hud.lastMenu = '';
hud.renderMenu();
assert(panel.value.includes('data-station="tomato1"'));
assert(panel.value.includes('data-station="wheat1"'));
assert(!panel.value.includes('data-station="wheat11"'));
assert.equal((panel.value.match(/data-station="wheat[0-9]+"/g) || []).length, 1);
assert.equal((panel.value.match(/data-station="tomato[0-9]+"/g) || []).length, 1);
hud.axis = { x: 0, z: 0 };
hud.showUpgrades();
assert(rootClasses.has('mm-upgrades-open'));
assert.equal(panel.hidden, false);
hud.hideUpgrades();
assert(!rootClasses.has('mm-upgrades-open'));
assert.equal(panel.hidden, true);

console.log(
  [
    'PASS split HUD modules load without Cocos;',
    ' original bitmaps/font remain byte-identical;',
    ' modal state class tracks the landscape presentation.',
  ].join(''),
);

const sceneHud = Object.create(Hud.prototype);
let selectedScene = '';
let closedSceneDialog = 0;

sceneHud.handlers = {
  sceneOptions: [
    { id: 'store01-classic', title: '第1店 · 普通版', current: true },
    { id: 'store01-big', title: '第1店 · 手机版大店' },
  ],
  selectScene: /** 记录主场景入口收到的合法标识，测试中不加载场景或改写存档。 */ (id) => {
    selectedScene = id;
  },
};

sceneHud.closeOverlay = /** 记录选择后关闭弹窗，不在 HUD 中自行跳转 URL。 */ () => {
  closedSceneDialog++;
};

assert.match(sceneHud.scenePickerButton(), /mm-scene-launch/);
assert.match(sceneHud.scenePickerButton(true), /data-cmd="scene-picker"/);
assert.doesNotMatch(sceneHud.scenePickerButton(true), /mm-scene-launch/);
assert(sceneHud.sceneChoices().includes('各关卡经营进度分别保存'));
assert(sceneHud.sceneChoices().includes('data-scene="store01-big"'));
assert(sceneHud.sceneChoices().includes('disabled aria-current="true"'));

sceneHud.onClick({
  target: {
    /** 将点击定位到一个真实提供的场景按钮。 */
    closest() {
      return { dataset: { scene: 'store01-big' } };
    },
  },
});

assert.equal(selectedScene, 'store01-big');
assert.equal(closedSceneDialog, 1);
selectedScene = '';

sceneHud.onClick({
  target: {
    /** 模拟来自未登记标识的按钮，确保无法绕过场景目录。 */
    closest() {
      return { dataset: { scene: 'unregistered-scene' } };
    },
  },
});

assert.equal(selectedScene, '');
sceneHud.handlers = {};
assert.equal(sceneHud.sceneChoices(), '', 'legacy callers do not gain an unconfigured selector');

const bigLevel = JSON.parse(
  readFileSync(
    new URL('../cocos-first/assets/resources/mm/big-store1/level-definition.json', import.meta.url),
  ),
);

const bigIcons = JSON.parse(
  readFileSync(
    new URL('../cocos-first/assets/resources/mm/big-store1/ui-icons.json', import.meta.url),
  ),
);

const bigGame = new Game({ levelDefinition: bigLevel });

hud.game = bigGame;
hud.state = bigGame.state;
hud.upgradesOpen = true;
hud.setProductIcons(bigIcons);

let bigOwnerCount = 0;

for (const category of ['workers', 'machines', 'animals']) {
  hud.upgradeCategory = category;
  hud.renderUpgrades();

  const cards = panel.value.match(/data-upgrade-owner=/g) || [];
  const images = panel.value.match(/class="mm-upgrade-owner-icon"/g) || [];

  assert.equal(
    images.length,
    cards.length,
    `${category}: every real Big owner has an original icon`,
  );

  assert(!panel.value.includes('src="undefined"'));
  bigOwnerCount += cards.length;
}

assert.equal(
  bigOwnerCount,
  40,
  'player, 22 mobile workers and 17 factories use real owner identities',
);

console.log(
  [
    'PASS cashierA/B hired side arrivals: walkable, in original pickup ',
    'trigger, six units clear of fixed workers, ordinary movement collects ',
    'cash; blocked alternative falls back;',
    ' one representative crop per product.',
  ].join(''),
);

console.log(
  [
    'PASS upgrade UI: original three categories, 11 owner cards, locked ',
    'states, affordability, immediate level/price refresh, one APK next ',
    'action per owner, stable unchanged card DOM.',
  ].join(''),
);

// 玩家两轨使用真实规则和购买入口，手持锁定不能阻挡已经开放的速度升级。
const twoTrackGame = new Game({
  levelDefinition: {
    id: 'two-player-upgrade-tracks-ui',
    balance: {
      player: {
        capacity: {
          enabled: true,
          levels: [
            {
              value: 6,
              cost: 15,
              requires: ['tomatoShelf'],
              requiresAny: ['tomato1', 'tomato2'],
              minRank: 2,
            },
          ],
        },
        speed: { enabled: true, levels: [{ value: 30, cost: 10, requires: [] }] },
      },
    },
  },
});

twoTrackGame.state.money = 10;
hud.game = twoTrackGame;
hud.state = twoTrackGame.state;
hud.upgradesOpen = true;
hud.upgradeCategory = 'workers';
hud.lastUpgradeMarkup = '';
hud.renderUpgrades();

/** 提取独立玩家轨道的内容，避免员工卡上的按钮影响状态断言。 */
function playerTrack(id) {
  const marker = `data-upgrade-track="${id}">`;
  const html = panel.value.split(marker)[1];

  assert.ok(html, `player track ${id}`);

  return html.split('<div class="mm-player-upgrade-track"')[0].split('</article>')[0];
}

assert.match(playerTrack('capacity'), /手持物品 · 等级 1\/2/);
assert.match(playerTrack('capacity'), /3 → 6/);
assert.match(playerTrack('capacity'), /未解锁 · 需完成：/);
assert.match(playerTrack('capacity'), /需任选完成：/);
assert.match(playerTrack('capacity'), /需达到等级 2/);
assert.match(playerTrack('capacity'), /data-option="capacity" disabled/);
assert.match(playerTrack('speed'), /23 → 30/);
assert.match(playerTrack('speed'), /data-option="speed" aria-describedby/);
assert.doesNotMatch(playerTrack('speed'), / disabled/);
assert.match(playerTrack('speed'), /可升级/);
const purchases = [];

hud.handlers = {
  /** 使用真实游戏购买，验证两按钮分发稳定身份且立即刷新各自等级。 */
  action: (kind, id) => {
    purchases.push({ kind, id });
    assert.equal(twoTrackGame.upgrade(id), true);
  },
};

hud.onClick({
  target: {
    /** 模拟点击独立速度按钮，不通过直接修改等级绕过购买流程。 */
    closest: () => ({ dataset: { kind: 'upgrade', option: 'speed' } }),
  },
});

assert.deepEqual(purchases, [{ kind: 'upgrade', id: 'speed' }]);
assert.equal(twoTrackGame.state.upgrades.capacity, 0);
assert.equal(twoTrackGame.state.upgrades.speed, 1);
assert.equal(twoTrackGame.state.money, 0);
assert.match(playerTrack('speed'), /已满级/);
assert.match(playerTrack('speed'), /data-option="speed" disabled/);
twoTrackGame.state.unlockedStages.push('tomatoShelf', 'tomato2');
twoTrackGame.state.playerLevelXP = 1;
hud.renderUpgrades();
assert.match(playerTrack('capacity'), /现金不足，还差 15/);
assert.doesNotMatch(playerTrack('capacity'), /未解锁/);
twoTrackGame.state.money = 15;
hud.renderUpgrades();
assert.match(playerTrack('capacity'), /可升级/);
assert.doesNotMatch(playerTrack('capacity'), /data-option="capacity" disabled/);

hud.onClick({
  target: {
    /** 余额补齐后独立购买手持轨道，不重复购买已满级速度。 */
    closest: () => ({ dataset: { kind: 'upgrade', option: 'capacity' } }),
  },
});

assert.equal(twoTrackGame.state.player.capacity, 6);
assert.equal(twoTrackGame.state.upgrades.speed, 1);
assert.match(playerTrack('capacity'), /已满级/);
assert.match(playerTrack('capacity'), /data-option="capacity" disabled/);
assert.equal(twoTrackGame.state.money, 0);

console.log(
  'PASS player upgrade tracks: independent buttons, exact gate reasons, cash shortage and max levels.',
);
