import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Game } from './Game.ts';
import { Unity1201FlowDriver } from './unity1201-flow-driver.ts';

const scene = JSON.parse(
  readFileSync(new URL('../cocos-first/assets/scenes/Store1201_Video.scene', import.meta.url)),
);

const definition = JSON.parse(
  readFileSync(
    new URL(
      '../cocos-first/assets/resources/mm/unity-egypt1201-video/level-definition.json',
      import.meta.url,
    ),
  ),
);

const nativePads = scene.filter(
  /** 从场景实际保存的组件取业务身份，不把层级显示名称当作解锁数据。 */
  (entry) => typeof entry.unlockId === 'string' && typeof entry.kind === 'number',
);

/** 场景作者地贴区分建设与招聘，同名业务ID不能相互覆盖经济配置。 */
function nativeKey(pad) {
  return pad.kind === 1 ? 'job:' + pad.unlockId : pad.unlockId;
}

/** 前置节点引用必须解析到同场景真实地贴，不能仅比较保存数组的长度。 */
function referencedKey(reference) {
  const node = scene[reference.__id__];

  assert(node, '前置地贴引用必须指向已保存节点');

  const pad = node._components
    .map(/** 原生节点以组件索引保存，按引用读取其真实业务身份。 */ (entry) => scene[entry.__id__])
    .find(/** 排除同节点上与解锁无关的组件。 */ (entry) => typeof entry.unlockId === 'string');

  assert(pad, '前置节点必须挂载真实解锁地贴');

  return nativeKey(pad);
}

/** 只等待真实经营动作完成，超时明确失败，既不补库存也不修改钱包。 */
function advanceUntil(game, condition, message, seconds = 8) {
  for (let elapsed = 0; elapsed < seconds && !condition(); elapsed += 0.05) game.update(0.05);

  assert(condition(), message);
}

/** 独立推进真实祭台模块来标定包裹阶段，不混入角色取货或付款的等待时间。 */
function advanceRitual(game, seconds) {
  for (let elapsed = 0; elapsed < seconds - 1e-8; elapsed += 0.05) {
    const dt = Math.min(0.05, seconds - elapsed);

    game.state.time += dt;
    game.ritualSystem.update(dt);
  }
}

test(
  'saved native pads preserve the same economic costs and direct prerequisites as the definition',
  /** 逐个跨格式核对全部地贴，防止只改JSON而Editor仍收旧价或以错误岗位解锁。 */ () => {
    const expected = new Map([
      ...definition.stages.map(
        /** 建设直接使用阶段ID，包含开局已建的零价设施。 */ (stage) => [stage.id, stage],
      ),
      ...definition.jobs.map(
        /** 招聘显式加前缀，与原生作者组件的类型保持一致。 */ (job) => ['job:' + job.id, job],
      ),
    ]);

    assert.equal(nativePads.length, expected.size, '原生场景不得缺失或多出经济地贴');
    assert.equal(new Set(nativePads.map(nativeKey)).size, nativePads.length, '地贴业务ID必须唯一');

    for (const pad of nativePads) {
      const key = nativeKey(pad);
      const source = expected.get(key);

      assert(source, '原生地贴必须属于本视频关：' + key);
      assert(Number.isSafeInteger(pad.cost) && pad.cost >= 0, '地贴价格必须是非负整数：' + key);
      assert.equal(pad.cost, source.cost, '原生场景与定义价格必须一致：' + key);

      assert.deepEqual(
        pad.prerequisites.map(referencedKey),
        source.requires || [],
        '直接前置必须来自同一经营链：' + key,
      );

      assert.deepEqual(
        (pad.prerequisitesAny || []).map(referencedKey),
        source.requiresAny || [],
        '任一前置不得偷偷改变经济开放顺序：' + key,
      );
    }
  },
);

test(
  'the post-opening investment curve starts at eighty and strictly rises through transport and expansion',
  /** 以原生地贴价格验证真实后期投入，且每项必须直接承接上一项而非只排出递增数字。 */ () => {
    const chain = ['job:cotton-mower', 'job:worker-3', 'video-expansion'];

    const costs = chain.map(
      /** 每个目标都必须在Creator保存为唯一地贴。 */ (key) => {
        const pad = nativePads.find(
          /** 按业务键定位，不能受场景组件序列化顺序影响。 */ (entry) => nativeKey(entry) === key,
        );

        assert(pad, '缺少递增经济节点：' + key);

        return pad.cost;
      },
    );

    assert.equal(costs[0], 80, '棉田工是明确的80元投资节点');

    for (let index = 0; index < costs.length; index++) {
      assert(costs[index] >= 80);

      if (!index) continue;

      assert(costs[index] > costs[index - 1], '运输员与扩张不能退回早期20元价位');

      const pad = nativePads.find(
        /** 取出下一节点的真实前置引用以验证价格曲线实际生效顺序。 */
        (entry) => nativeKey(entry) === chain[index],
      );

      assert.deepEqual(pad.prerequisites.map(referencedKey), [chain[index - 1]]);
    }
  },
);

test(
  'one real twenty-coin opening service can fund the saved cotton field from an empty wallet',
  /** 保留正式开局，仅用传送进入真实触发区隔离走路时间，收入须经落地领取后才能支付开田。 */ () => {
    const game = new Game({ levelDefinition: definition });
    const driver = new Unity1201FlowDriver();

    const fieldPad = nativePads.find(
      /** 领取首单收入要支付Creator真正保存的棉田价，而不是测试内另配一个便宜地贴。 */
      (pad) => nativeKey(pad) === 'build-142',
    );

    assert(fieldPad);
    assert.equal(fieldPad.cost, 20);
    assert.equal(game.state.money, 0);
    assert.equal(game.state.initialCash.length, 0);
    assert.equal(game.unlock('build-142'), false);
    assert.equal(game.station('u142').active, false);
    assert.equal(definition.ritual.reward, 20);
    assert.equal(definition.ritual.firstReward, 20);
    assert.equal(definition.ritual.firstWrapSeconds, 1.2);
    assert.equal(definition.ritual.wrapSeconds, 2.5);
    assert.equal(game.ritualSystem.state.cashCapacity, 300);

    const machine = game.state.stations.find(
      /** 从真实已建生产链定位织布机，招聘数组重排不应影响首单经济验收。 */
      (station) =>
        station.active && station.product === definition.ritual.product && station.recipe?.cotton,
    );

    assert(machine, '开局必须有已建成的织布机');
    const startupStock = machine.stock;
    const take = driver.contactPoint(game, machine, 'output');

    assert.equal(startupStock, 2, '开局保留正式两卷布，不因每单改两卷而补赠启动库存');
    assert.equal(definition.ritual.materialPerService, 2);
    game.teleport(take.x, take.z);

    advanceUntil(
      game,
      /** 必须从机器真实取足两卷，不把首件已入包误当作完整配方。 */ () =>
        game.state.player.inventory.filter(/** 只累计正式取走的布卷。 */ (item) => item === 'cloth')
          .length === 2,
      '两卷启动布应可全部实际取走',
    );

    assert.equal(machine.stock, 0);
    const supply = game.station(definition.ritual.supplyStationId);
    const drop = driver.contactPoint(game, supply, 'input');

    game.teleport(drop.x, drop.z);

    advanceUntil(
      game,
      /** 两卷必须分别真实进入供布台，不能在第一卷交付时提前开单。 */ () => supply.stock === 2,
      '两卷启动布应可实际送入供布台',
    );

    const supplied = supply.stock;
    const altar = game.station(definition.ritual.altarStationId);
    const service = driver.contactPoint(game, altar, 'service');

    game.teleport(service.x, service.z);
    // 此夹具直接调用祭祀系统，先执行正式贴地阶段，不能继承台下放布的旧高度。
    game.groundSurfaces.update();
    game.ritualSystem.update(0.05);
    assert.equal(game.ritualSystem.state.phase, 'wrapping');
    assert.equal(supply.stock, supplied - 2);
    advanceRitual(game, 1.15);
    assert.equal(game.ritualSystem.state.phase, 'wrapping');
    assert.equal(game.ritualSystem.pendingCash, 0);
    advanceRitual(game, 0.05);
    assert.equal(game.ritualSystem.state.phase, 'coffin-output');
    advanceRitual(game, definition.ritual.outputSeconds);
    assert.equal(game.ritualSystem.state.completed, 1);
    assert.equal(game.ritualSystem.pendingCash, 20);
    assert.equal(game.state.checkoutRevenue, 20);
    assert.equal(game.state.money, 0, '金币未领取时不能提前进钱包');
    assert.equal(game.unlock('build-142'), false, '落地收益不能绕过实际领取直接支付');
    advanceRitual(game, definition.ritual.transportSeconds + 10);
    assert.equal(game.ritualSystem.state.completed, 1, '两卷启动布只够首单，等再久也不能包第二具');
    assert.equal(game.ritualSystem.state.dispatched, 1);
    assert.equal(game.ritualSystem.state.sequence, 1);
    assert.equal(supply.stock, 0);
    assert.equal(machine.stock, 0);

    const collect = driver.contactPoint(game, altar, 'cash');

    game.teleport(collect.x, collect.z);

    advanceUntil(
      game,
      /** 经过真实现金触发区与逐枚拾取，首单收入必须完整进入钱包。 */ () =>
        game.state.money === 20 && game.ritualSystem.pendingCash === 0,
      '首单20元应可实际领取',
    );

    assert.equal(game.state.stats.initialCashCollected || 0, 0);
    assert.equal(game.unlock('build-142'), true, '首轮20元实收必须足以支付原生棉田');
    assert.equal(game.state.money, 0);
    assert.equal(game.state.stats.upgradeSpent, fieldPad.cost);
    assert.equal(game.station('u142').active, true);
  },
);
