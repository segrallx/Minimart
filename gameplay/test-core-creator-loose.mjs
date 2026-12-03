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

// Creator 的生产转换假定展开对象为数组，Node 原生 TypeScript 执行不会覆盖这一限制。
// 因此递归编译真实的引擎无关入口及其导入的玩法模块，验证生产转换路径。
const modules = new Map();

/** 按 Creator 的 ES5 松散转换递归加载真实核心模块，缓存导出以保留跨模块状态并暴露数组展开兼容问题。 */
function loadCoreModule(url) {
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

      /** 只解析核心内部的相对导入，防止测试绕过真实依赖或意外加载 Cocos 运行时。 */
      require(specifier) {
        assert(specifier.startsWith('.'), 'core has no Cocos/runtime dependency');

        return loadCoreModule(
          new URL(specifier.endsWith('.ts') ? specifier : specifier + '.ts', url),
        );
      },
    },
    { filename: url.pathname },
  );

  return module.exports;
}

const { Game } = loadCoreModule(new URL('../cocos-first/assets/scripts/Game.ts', import.meta.url));

/** 把虚拟机对象转成当前上下文的普通数据，避免原型差异干扰状态断言。 */
const plain = (value) => JSON.parse(JSON.stringify(value));

/** 构造无顾客的收银台钱堆并记录事件，让每个数量分支仅受拾钞逻辑影响。 */
function fixture(count) {
  const events = [];

  const game = new Game({
    config: { maxCustomers: 0 },
    onEvent:
      /** 保存核心发出的原始事件，用于核对编译后拾钞的数量与交接数据。 */
      (e) => events.push(e),
  });

  game.state.initialCash = [];
  const cashier = game.station('cashierA');

  game.teleport(cashier.usePoint.x, cashier.usePoint.z);
  game._spawnCash(count, cashier);

  return { game, events };
}

test(
  'Creator loose ES5 real Game.update actually collects every cash pile branch',
  /** 验证真实核心在 ES5 转换后仍覆盖各钱堆分支，并在同一帧阻止重复领取。 */
  () => {
    assert(modules.size >= 15, 'recursively load the full real facade, not a CashSystem mock');

    for (const [count, expected] of [
      [0, 0],
      [1, 1],
      [9, 1],
      [10, 1],
      [20, 1],
      [21, 2],
      [40, 2],
    ]) {
      const { game, events } = fixture(count);

      const expectedIds = game.state.cashPickups
        .slice(-expected)
        .reverse()
        .map(
          /** 提取预期后进先出的钞票编号，核对实际领取顺序。 */
          (coin) => coin.id,
        );

      game.update(0.05);

      assert.equal(
        game.state.earned,
        expected,
        `pile=${count}: compiled cashier lookup and batch must work`,
      );

      assert.equal(game.state.cashPickups.length, count - expected);

      const pickups = events.filter(
        /** 仅保留领钱事件，避免其他玩法事件影响批量数量断言。 */
        (e) => e.type === 'coin-collected',
      );

      assert.equal(pickups.length, expected);

      if (expected)
        assert.deepEqual(
          pickups.map(
            /** 提取已领取钞票编号，与预期的后进先出顺序比较。 */
            (e) => e.coinId,
          ),
          plain(expectedIds),
        );

      assert(
        pickups.every(
          /** 逐条检查事件时间与玩家朝向，确保编译后的交接参数对应当前帧。 */
          (e) => e.time === game.state.time && e.to.yaw === game.state.player.yaw,
        ),
      );

      game._updateCashPickups(0.05);
      assert.equal(game.state.earned, expected, 'compiled same-frame guard remains effective');
    }
  },
);

test(
  'Creator loose ES5 save/load keeps real unlock ids, inventory and pickup deadline',
  /** 验证 ES5 核心读档保留真实解锁编号、背包和拾钞截止时间，防止读档额外领取。 */
  () => {
    const { game } = fixture(9);

    game.state.unlockedStages = ['cashierA', 'tomatoShelf', 'tomato1'];
    game.state.stage = 3;
    game.state.player.inventory.push('tomato');
    game.update(0.05);
    assert.equal(game.state.earned, 1);
    const nextAt = game.station('cashierA').cashPickupNextAt;
    const restored = new Game({ config: { maxCustomers: 0 } });

    assert(restored.load(game.serialize()));
    assert.deepEqual(plain(restored.state.unlockedStages), ['cashierA', 'tomatoShelf', 'tomato1']);
    assert.equal(restored.state.stage, 3);

    assert.equal(
      restored.station('tomato1').active,
      true,
      'restored facilities use real unlock ids',
    );

    assert.deepEqual(plain(restored.state.player.inventory), ['tomato']);
    assert.equal(restored.station('cashierA').cashPickupNextAt, nextAt);
    restored.update(0.05);
    assert.equal(restored.state.earned, 1, 'load cannot reset small-pile deadline');
    restored.update(0.05);
    assert.equal(restored.state.earned, 2);
  },
);

test(
  'Creator loose ES5 transfers from all 44 factory boxes and four cow capsules with separate Mat contact ids',
  /** 生产发布转换实际执行48个原Mat的Update，覆盖双输入商品门控及胶囊，不能仅检查数据常量存在。 */ () => {
    const native = JSON.parse(
      readFileSync(
        new URL(
          '../fidelity-audit/chicken-interaction/all-factory-typed-mats.json',
          import.meta.url,
        ),
      ),
    );

    const cases = JSON.parse(
      readFileSync(
        new URL(
          '../fidelity-audit/chicken-interaction/all-factory-contact-cases.json',
          import.meta.url,
        ),
      ),
    ).rows;

    const big = JSON.parse(
      readFileSync(
        new URL(
          '../cocos-first/assets/resources/mm/big-store1/level-definition.json',
          import.meta.url,
        ),
      ),
    );

    for (const mat of native.areas) {
      const events = [];

      const game = new Game({
        levelDefinition: mat.dataset === 'mm' ? undefined : big,
        config: { maxCustomers: 0 },
        onEvent: /** 记录发布核心实际发出的一件输入或取货，避免只测模块导入。 */ (event) =>
          events.push(event),
      });

      events.length = 0;
      game.state.initialCash = [];

      for (const station of game.state.stations) station.active = station.id === mat.stationId;

      const station = game.station(mat.stationId);

      const row = cases.find(
        /** 按原独立Mat定位可走反例，双输入不得退回stationId。 */ (candidate) =>
          candidate.key === mat.key,
      );

      station.stock = mat.role === 'output' ? 1 : 0;
      station.processing = true;
      station.processingProgress = 0;
      station.duration = Infinity;
      Object.assign(game.state.player, row.point);
      game.state.player.inventory = mat.role === 'input' ? [mat.product] : [];
      game.update(0.05);

      const moved = events.filter(
        /** 每次隔离只应出现一次实际转移，不能由错误Mat或重复输出凑数。 */ (event) =>
          event.type === 'input' || event.type === 'pickup',
      );

      assert.equal(moved.length, 1, mat.key);
      assert.equal(moved[0].product, mat.product);
      assert.equal(moved[0].type, mat.role === 'input' ? 'input' : 'pickup');
    }
  },
);

test(
  'Creator loose ES5 thief finds actual cash through Map entries and steals after walking in',
  /** Creator将迭代器展开假定为数组，真实转译后仍必须选中钱堆并从门口走去逐枚偷取。 */
  () => {
    const definition = JSON.parse(
      readFileSync(
        new URL(
          '../cocos-first/assets/resources/mm/unity-egypt1201-video/level-definition.json',
          import.meta.url,
        ),
        'utf8',
      ),
    );

    definition.workerFatigue = false;
    definition.carryDecay = false;

    definition.thief = {
      spawnPoint: { x: 16, y: 0, z: 40 },
      entryPoint: { x: 16, y: 0, z: 36 },
      firstSpawnSeconds: 0,
      wanderSeconds: 60,
      patrolBounds: { minX: 0, maxX: 72, minZ: 0, maxZ: 40 },
    };

    const game = new Game({ levelDefinition: definition });

    game.state.unlockedStages.push('build-142');
    game.state.stage = game.state.unlockedStages.length;
    game.state.hired.push('worker-4');
    Object.assign(game.state.player, { x: -60, y: 0, z: -30 });
    game._spawnCash(25, game.station('u145'));

    for (const coin of game.state.cashPickups) coin.age = 1;

    game.update(0.05);
    assert.equal(game.state.thief.spawned, 1, 'MapIterator不能被编译成一个假数组元素');
    assert.equal(game.state.thieves[0].phase, 'enter');
    assert.equal(game.state.thieves[0].money, 0);

    for (let frame = 0; frame < 600 && game.state.thieves[0]?.money < 20; frame++)
      game.update(0.05);

    assert.equal(game.state.thieves[0].money, 20);
    assert.equal(game.state.thief.stolen, 20);
    assert.equal(game.state.cashPickups.length, 5);
    assert.equal(game.state.money, 0);
  },
);

test(
  'Creator loose ES5 thief walks to selected second cashier instead of fixed altar fallback',
  /** 实际生产转译也要按更富柜台自己的现金站位走路，不能在旧祭台远程改另一现金数组。 */
  () => {
    const definition = JSON.parse(
      readFileSync(
        new URL(
          '../cocos-first/assets/resources/mm/unity-egypt1201-video/level-definition.json',
          import.meta.url,
        ),
        'utf8',
      ),
    );

    definition.workerFatigue = false;
    definition.carryDecay = false;

    definition.thief = {
      spawnPoint: { x: 16, y: 0, z: 40 },
      entryPoint: { x: 16, y: 0, z: 36 },
      stealPoint: { x: 60, y: 0, z: 13 },
      firstSpawnSeconds: 0,
      wanderSeconds: 60,
      patrolBounds: { minX: 0, maxX: 72, minZ: 0, maxZ: 40 },
    };

    const second = structuredClone(
      definition.stations.find(
        /** 添加另一个明确世界位置的真实柜台，不靠一个station重复改ID伪造多目标。 */
        (station) => station.id === 'u145',
      ),
    );

    Object.assign(second, {
      id: 'second-cashier',
      x: 5,
      y: 0,
      z: 12,
      usePoint: { x: 5, y: 0, z: 4 },
      cashPoint: { x: 5, y: 0, z: 3 },
      cashApproachPoint: { x: 5, y: 0, z: 3 },
      navigationObstacles: [],
      platformHeight: 0,
      cashOutputSlots: [{ id: 'second-cash', x: 5, y: 0.2, z: 3 }],
    });

    definition.stations.push(second);
    const events = [];

    const game = new Game({
      levelDefinition: definition,
      /** 保留完整转译后事件的实际角色位置，以区分真走路和远程偷币。 */
      onEvent: (event) => events.push(event),
    });

    game.state.unlockedStages.push('build-142');
    game.state.stage = game.state.unlockedStages.length;
    game.state.hired.push('worker-4');
    Object.assign(game.state.player, { x: -60, y: 0, z: -30 });
    game._spawnCash(5, game.station('u145'));
    game._spawnCash(25, game.station('second-cashier'));

    for (const coin of game.state.cashPickups) coin.age = 1;

    for (let frame = 0; frame < 600 && (game.state.thieves?.[0]?.money || 0) < 20; frame++)
      game.update(0.05);

    assert.equal(game.state.thieves[0].cashierId, 'second-cashier');
    assert.equal(game.state.thieves[0].money, 20);

    const steals = events.filter(
      /** 正式盗取事件是转译后行为证据，不只检查目标配置字段。 */
      (event) => event.type === 'thief-steal',
    );

    assert.equal(steals.length, 20);

    for (const event of steals) assert(Math.hypot(event.to.x - 5, event.to.z - 3) <= 0.6);

    assert.equal(
      game.state.cashPickups.filter(
        /** 旧祭台五枚真实现金必须保留。 */
        (coin) => coin.cashierId === 'u145',
      ).length,
      5,
    );
  },
);
