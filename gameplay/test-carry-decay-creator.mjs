import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);

const ts = require(
  [
    '/Applications/Cocos/Creator/3.8.6/CocosCreator.app/Contents/Resources/',
    'app.asar.unpacked/node_modules/typescript/lib/typescript.js',
  ].join(''),
);

const modules = new Map();

/** 递归采用Creator ES5松散配置编译真实Game依赖，不能让原生Node迭代器掩盖发布端失效。 */
function load(url) {
  if (modules.has(url.href)) return modules.get(url.href).exports;

  const result = ts.transpileModule(readFileSync(url, 'utf8'), {
    compilerOptions: {
      target: ts.ScriptTarget.ES5,
      module: ts.ModuleKind.CommonJS,
      downlevelIteration: false,
    },
    reportDiagnostics: true,
  });

  assert.equal(result.diagnostics.length, 0, url.pathname);
  const module = { exports: {} };

  modules.set(url.href, module);

  vm.runInNewContext(
    result.outputText,
    {
      module,
      exports: module.exports,
      /** 只递归载入真实核心相对路径，不用模块桩替代现金、工资或保存规则。 */
      require(specifier) {
        assert(specifier.startsWith('.'));

        return load(new URL(specifier.endsWith('.ts') ? specifier : specifier + '.ts', url));
      },
    },
    { filename: url.pathname },
  );

  return module.exports;
}

const { Game } = load(new URL('../cocos-first/assets/scripts/Game.ts', import.meta.url));

/** 去除虚拟机原型差异，只比较完整业务值，不掩盖未执行的迭代器分支。 */
function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

/** 配置短诊断时间与标准岗位，正式默认仍为三十秒；事件和更新始终经过真实门面。 */
function fixture(workerFatigue = false) {
  const definition = JSON.parse(
    readFileSync(
      new URL(
        '../cocos-first/assets/resources/mm/unity-egypt1201-video/level-definition.json',
        import.meta.url,
      ),
    ),
  );

  definition.startingMoney = 25;
  definition.initialCash = [];
  definition.playerSpawn = { x: -60, y: 0, z: -30 };
  definition.workerFatigue = workerFatigue;
  definition.thief = false;

  definition.carryDecay = {
    holdSeconds: 5,
    warningSeconds: 1,
    dropInterval: 0.5,
    dropLifetime: 0.2,
  };

  definition.jobs.push({
    id: 'creator-ledger',
    name: 'Creator账本诊断员工',
    role: 'shelf',
    x: 70,
    y: 0,
    z: -30,
    cost: 1,
    requires: [],
    spawnPoint: { x: 70, y: 0, z: -30 },
    sourceStations: [],
    targetStations: [],
  });

  const events = [];

  const game = new Game({
    levelDefinition: definition,
    /** 观察编译后正式业务事件，判定是否真正发生损失而不是只存在配置。 */
    onEvent: (event) => events.push(event),
  });

  return { game, events, definition };
}

/** 每次执行真实Game.update到指定模拟边界，测试不直接调用内部过期扣量。 */
function until(game, predicate, message, frames = 600) {
  for (let frame = 0; frame < frames && !predicate(); frame++) game.update(0.05);

  assert(predicate(), message);
}

/** 实际ES5必须记录Map数量、移除正常交付批次，并保留Array.entries得到的商品闪烁索引。 */
test('Creator loose ES5实际记录钱物年龄、交付FIFO及库存闪烁索引', () => {
  const { game, events } = fixture();

  game.state.player.inventory.push('cotton', 'cloth', 'cotton');
  game._emit('pickup', '诊断背负三件物品');
  const lots = game.carryDecaySystem.state.lots;

  assert.equal(
    lots.reduce(/** 真实批次必须覆盖二十五币和三件商品。 */ (sum, lot) => sum + lot.count, 0),
    28,
  );

  game.state.player.inventory.splice(0, 1);
  game._emit('input', '诊断正常投出第一件棉花');
  until(game, /** 等进入短诊断警告期。 */ () => game.state.time >= 5, '真实计时应进入警告');
  assert.equal(game.carryDecaySystem.warning.cash, 25);
  assert.deepEqual(plain(game.carryDecaySystem.warning.products), { cloth: 1, cotton: 1 });
  assert.deepEqual(plain(game.carryDecaySystem.warning.itemIndices), [0, 1]);

  until(
    game,
    /** 现金最早取得，首个到期单位须真实扣钱包。 */ () => game.state.carryDecay.lostMoney === 1,
    '编译后应实际掉一枚钱',
  );

  assert.equal(game.state.money, 24);
  assert.equal(game.state.player.inventory.length, 2);

  assert.equal(
    events.filter(
      /** 不能只更新计时而未执行损失事件。 */ (event) => event.type === 'carry-decay-drop',
    ).length,
    1,
  );

  assert.equal(game.state.money + game.state.carryDecay.lostMoney, 25);
});

/** 工资和收币会在同一编译门面里逐次改变Map，读档不能把剩余旧币的年龄全部重置。 */
test('Creator loose ES5真实工资FIFO、部分余额与警告读档不失效', () => {
  const fatigue = { cyclesPerPayment: 5, wage: 20, payDwell: 0.05, payInterval: 0.05 };
  const { game, definition } = fixture(fatigue);

  assert(game._applyHire('creator-ledger'));
  const worker = game.state.workers[0];

  for (let cycle = 1; cycle <= 5; cycle++)
    game.workerFatigueSystem.recordCycle(worker, 'creator-cycle-' + cycle);

  until(game, /** 先让初始本金老化一秒。 */ () => game.state.time >= 1, '本金开始计龄');
  game._spawnCash(10, game.station('u145'));
  const cash = game.station('u145').cashApproachPoint;

  game.teleport(cash.x, cash.z);

  until(
    game,
    /** 后收到的十枚金币必须由正式现金系统加入钱包。 */ () => game.state.money === 35,
    '正常收取新币',
  );

  game.teleport(worker.x, worker.z);

  until(
    game,
    /** 二十工资按正式近身支付流程扣除。 */ () => worker.fatigue.paid === 20,
    '工资应完整支付',
  );

  assert.equal(game.state.money, 15);
  assert.equal(game.state.stats.workerWages, 20);
  const loaded = new Game({ levelDefinition: definition });

  assert(loaded.load(game.serialize()));

  until(
    loaded,
    /** 恢复后的旧本金仍在五秒进入警告，新币继续保留自己的年龄。 */ () => loaded.state.time >= 5,
    '旧币按原时间警告',
  );

  assert.equal(loaded.carryDecaySystem.warning.cash, 5);

  until(
    loaded,
    /** 首次丢掉旧币后，新币金额不能一起被错误删除。 */ () =>
      loaded.state.carryDecay.lostMoney === 1,
    '旧币仍应掉落',
  );

  assert.equal(loaded.state.money, 14);
  assert.equal(loaded.carryDecaySystem.warning.cash, 4);

  assert.equal(
    loaded.state.money + loaded.state.stats.workerWages + loaded.state.carryDecay.lostMoney,
    35,
  );
});
