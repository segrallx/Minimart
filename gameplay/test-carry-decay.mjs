import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  CarryDecaySystem,
  DEFAULT_CARRY_DECAY,
  validateCarryDecayDefinition,
} from '../cocos-first/assets/scripts/simulation/CarryDecaySystem.ts';

/** 独立模拟夹具只提供真实背包、钱包和共有时钟，系统不得依赖Creator或另造库存。 */
function fixture({
  inventory = [],
  money = 0,
  time = 0,
  definition,
  state,
  datasetRoot,
  unlockedStages = [],
} = {}) {
  const events = [];

  const game = {
    levelDefinition: { carryDecay: definition ?? { ...DEFAULT_CARRY_DECAY }, datasetRoot },
    state: state || {
      player: { id: 'player', x: 10, y: 2.5, z: 12, yaw: 0, inventory: [...inventory] },
      money,
      time,
      paused: false,
      unlockedStages: [...unlockedStages],
    },
    groundSurfaces: {
      /** 地面高度刻意区别于角色脚底，用实际掉落端点验证跨平台表现仍落地。 */
      heightAt() {
        return 0.625;
      },
    },
    /** 默认每个附近掉落位置可行走，个别测试可替换为真实障碍拒绝。 */
    isWalkable() {
      return true;
    },
    /** 复现门面先提交数量再发事件的契约，同帧进出也必须分别记录年龄变化。 */
    _emit(type, text, extra = {}) {
      system.observeEvent();
      events.push({ type, text, ...extra, time: game.state.time });
    },
  };

  const system = new CarryDecaySystem(game);

  system.observeEvent();

  /** 通过共有模拟时钟推进，暂停时不偷走游戏时间或直接改内部批次。 */
  function advance(seconds) {
    if (!game.state.paused) game.state.time += seconds;

    system.update(seconds);
  }

  return { game, system, events, advance };
}

/** 警告和实际损失的边界不能提前，到期一次清空并发出整堆事件。 */
test('三十秒整堆警告、三十三秒全部掉落且只发一次事件', () => {
  const { game, system, events, advance } = fixture({ inventory: ['cotton', 'cotton', 'cotton'] });

  advance(29.999);
  assert.deepEqual(system.warning, { cash: 0, products: {}, itemIndices: [] });
  assert.equal(game.state.player.inventory.length, 3);
  advance(0.001);
  assert.deepEqual(system.warning, { cash: 0, products: { cotton: 3 }, itemIndices: [0, 1, 2] });
  advance(2.999);
  assert.equal(game.state.player.inventory.length, 3);
  advance(0.001);
  assert.deepEqual(game.state.player.inventory, []);
  assert.equal(system.state.lostProducts.cotton, 3);
  assert.equal(events.length, 1);
  assert.equal(events[0].amount, 3);

  assert.deepEqual(events[0].items, [
    { product: 'cotton', sourceIndex: 0 },
    { product: 'cotton', sourceIndex: 1 },
    { product: 'cotton', sourceIndex: 2 },
  ]);

  system.update(0);
  advance(100);
  assert.equal(events.length, 1);
});

/** 收割小批次不各自延迟逐件掉落，新货随当前货堆到期，清空后才能开始新周期。 */
test('同类新货不重置最早年龄，整堆一起闪烁和掉落', () => {
  const { game, system, events, advance } = fixture({ inventory: ['cotton'] });

  for (let batch = 0; batch < 2; batch++) {
    advance(0.2);
    game.state.player.inventory.push('cotton');
    game._emit('pickup', '连续收割小批次');
  }

  advance(28.6);
  game.state.player.inventory.push('cotton');
  game._emit('pickup', '到期前拿新棉花');
  advance(1);
  assert.deepEqual(system.warning.itemIndices, [0, 1, 2, 3]);
  advance(3);
  assert.deepEqual(game.state.player.inventory, []);
  assert.equal(system.state.lostProducts.cotton, 4);

  assert.equal(
    events.filter(/** 普通收货事件不算损失。 */ (e) => e.type === 'carry-decay-drop').length,
    1,
  );

  game.state.player.inventory.push('cotton');
  game._emit('pickup', '清空后重新拿货');
  advance(29.999);
  assert.deepEqual(system.warning.itemIndices, []);
  advance(0.001);
  assert.deepEqual(system.warning.itemIndices, [0]);
  advance(3);
  assert.deepEqual(game.state.player.inventory, []);
  assert.equal(system.state.lostProducts.cotton, 5);
});

/** 金币收入与工资支出仍改变真实钱包，但任何持有时长都不建立年龄或触发损失。 */
test('新旧金币在收入、支付和长期持有后均不闪烁或掉落', () => {
  const { game, system, events, advance } = fixture({ money: 3 });

  advance(20);
  game.state.money += 2;
  game._emit('coin-collected', '收取新币');
  game.state.money -= 2;
  game._emit('worker-wage-payment', '支付两枚工资');
  advance(10000);
  assert.equal(game.state.money, 3);
  assert.equal(system.state.lostMoney, 0);
  assert.equal(system.warning.cash, 0);
  assert.deepEqual(system.state.lots, []);

  assert.equal(
    events.filter(/** 收支事件本身不应变成掉落。 */ (e) => e.type === 'carry-decay-drop').length,
    0,
  );
});

/** 旧档现金年龄被移除，原有损失账目保留；不补币也不继续扣币。 */
test('旧现金批次安全迁移且历史损失与小偷落地币保持原样', () => {
  const state = {
    player: { id: 'player', x: 0, y: 0, z: 0, inventory: ['cloth'] },
    time: 100,
    money: 7,
    paused: false,
    cashPickups: [{ id: 'thief-drop-1', source: 'thief-drop', value: 1 }],
    carryDecay: {
      version: 1,
      nextId: 3,
      lastDropAt: 98,
      lostMoney: 9,
      lostProducts: { cotton: 2 },
      lots: [
        { id: 1, product: 'cash', count: 7, receivedAt: 0 },
        { id: 2, product: 'cloth', count: 1, receivedAt: 90 },
      ],
    },
  };

  const { game, system, advance } = fixture({ state });

  assert.deepEqual(
    system.state.lots.map(/** 迁移只留下真实货物。 */ (lot) => lot.product),
    ['cloth'],
  );

  advance(100);
  assert.equal(game.state.money, 7);
  assert.equal(system.state.lostMoney, 9);
  assert.equal(system.state.lostProducts.cotton, 2);

  assert.deepEqual(game.state.cashPickups, [
    { id: 'thief-drop-1', source: 'thief-drop', value: 1 },
  ]);
});

/** 正常投料不算损失，但旧货仍在时新货加入同一超时货堆，混合商品一起清空。 */
test('正常交付与重新取得不混淆损失，混货整堆掉落', () => {
  const { game, system, advance } = fixture({ inventory: ['cloth', 'cotton'], money: 1 });

  advance(31);
  game.state.player.inventory.splice(0, 1);
  game._emit('stock', '正常放布');
  game.state.player.inventory.push('cloth');
  game._emit('pickup', '取新布');
  assert.deepEqual(system.warning.products, { cotton: 1, cloth: 1 });
  assert.deepEqual(system.warning.itemIndices, [0, 1]);
  advance(2);
  assert.deepEqual(game.state.player.inventory, []);
  assert.equal(game.state.money, 1);
  assert.deepEqual(system.state.lostProducts, { cotton: 1, cloth: 1 });
  assert.equal(system.state.lostMoney, 0);
  assert.deepEqual(system.warning.itemIndices, []);
});

/** 同类货物正常先交出旧批次后，只余新货应按新批次年龄继续，不凭空保留旧计时。 */
test('FIFO消耗全部旧货后新货仍保留自己的取得年龄', () => {
  const { game, system, advance } = fixture({ inventory: ['cotton', 'cotton'] });

  advance(20);
  game.state.player.inventory.push('cotton');
  game._emit('pickup', '新棉花入包');
  game.state.player.inventory.splice(0, 2);
  game._emit('stock', '两件旧棉花正常交付');
  advance(13);
  assert.deepEqual(game.state.player.inventory, ['cotton']);
  assert.deepEqual(system.warning.itemIndices, []);
  advance(17);
  assert.deepEqual(system.warning.itemIndices, [0]);
  advance(3);
  assert.deepEqual(game.state.player.inventory, []);
  assert.deepEqual(system.state.lostProducts, { cotton: 1 });
});

/** 货物取得时刻及整堆损失必须保存，警告中重载不延长宽限，掉落后重载不重复扣除。 */
test('货物警告与掉落后的JSON重载保留年龄及整堆损失', () => {
  const original = fixture({ money: 3, inventory: ['cloth', 'cloth', 'cloth'] });

  original.advance(31);
  const restored = fixture({ state: JSON.parse(JSON.stringify(original.game.state)) });

  assert.deepEqual(restored.system.warning.itemIndices, [0, 1, 2]);
  restored.advance(2);
  assert.equal(restored.game.state.player.inventory.length, 0);
  assert.equal(restored.system.state.lostProducts.cloth, 3);
  assert.equal(restored.events.length, 1);
  const savedAfterDrop = fixture({ state: JSON.parse(JSON.stringify(restored.game.state)) });

  savedAfterDrop.advance(100);
  assert.equal(savedAfterDrop.game.state.player.inventory.length, 0);
  assert.equal(savedAfterDrop.system.state.lostProducts.cloth, 3);
  assert.equal(savedAfterDrop.game.state.money, 3);
  assert.equal(savedAfterDrop.events.length, 0);
});

/** 首次迁移旧存档不能根据存档已玩总时长立即丢货，宽限从接入系统时开始。 */
test('旧档已有钱物给完整宽限，新档年龄不因重开对象而丢失', () => {
  const { game, system, advance } = fixture({ money: 2, inventory: ['cloth'], time: 1000 });

  assert.equal(system.warning.cash, 0);
  advance(29.99);
  assert.equal(game.state.money, 2);
  advance(0.01);
  assert.equal(system.warning.cash, 0);
  advance(3);
  assert.equal(game.state.player.inventory.length, 0);
  assert.equal(game.state.money, 2);
});

/** 暂停不推进共有时钟，货物警告及剩余寿命在恢复后接续。 */
test('暂停期间货物不老化、不消失，金币始终保留', () => {
  const { game, system, advance } = fixture({ money: 1, inventory: ['cloth'] });

  advance(32);
  game.state.paused = true;
  advance(100);
  assert.equal(game.state.time, 32);
  assert.equal(game.state.player.inventory.length, 1);
  assert.deepEqual(system.warning.itemIndices, [0]);
  game.state.paused = false;
  advance(1);
  assert.equal(game.state.player.inventory.length, 0);
  assert.equal(game.state.money, 1);
});

/** 长时间跳步仍一次清空整堆，重复更新不能重复损失或发事件。 */
test('长帧一次清空整堆且重复同刻更新不再扣除', () => {
  const { game, system, events, advance } = fixture({
    inventory: ['cloth', 'cloth', 'cloth'],
    money: 5,
  });

  advance(10000);
  assert.deepEqual(game.state.player.inventory, []);
  system.update(0);
  system.update(0);
  assert.deepEqual(game.state.player.inventory, []);
  assert.equal(system.state.lostProducts.cloth, 3);
  assert.equal(events.length, 1);
  assert.equal(game.state.money, 5);
});

/** 钱包规模不再影响年龄表，长帧既不创建金币批次也不损失余额。 */
test('大额钱包不建立衰减记录', () => {
  const { game, system, advance } = fixture({ money: 100000 });

  assert.equal(system.state.lots.length, 0);
  advance(100000);
  assert.equal(game.state.money, 100000);
  assert.equal(system.state.lostMoney, 0);
  assert.equal(system.state.lots.length, 0);
});

/** 批量事件保留扣除前实际槽位和真实地面高度，只有短表现，不生成可拾回库存。 */
test('整堆事件包含全部货槽及下落端点，障碍时回落脚下且钱包不变', () => {
  const { game, events, advance } = fixture({ inventory: ['cloth', 'cotton'], money: 1 });

  game.isWalkable = /** 掉落前方有障碍时应回落到当前可站立点。 */ () => false;
  advance(33);

  assert.deepEqual(events[0].items, [
    { product: 'cloth', sourceIndex: 0 },
    { product: 'cotton', sourceIndex: 1 },
  ]);

  assert.deepEqual(events[0].products, { cloth: 1, cotton: 1 });
  assert.equal(events[0].amount, 2);
  assert.deepEqual(events[0].from.inventory, ['cloth', 'cotton']);
  assert.deepEqual(events[0].groundPoint, { x: 10, y: 0.625, z: 12 });
  assert.equal(events[0].lifetime, 1.2);
  assert.deepEqual(game.state.player.inventory, []);
  assert.equal(game.state.money, 1);
  assert.equal(game.state.cashPickups, undefined);
});

/** 历史金币商品与元数据标注的货币也不得闪烁或掉落，不仅保护钱包数字。 */
test('混货到期保留全部货币物件并保留原货槽编号', () => {
  const { game, system, events, advance } = fixture({
    inventory: ['coin', 'cotton', 'cash', 'gold', 'voucher', 'cloth'],
    money: 23,
  });

  game.products = { voucher: { isCurrency: true } };
  system.observeEvent();
  advance(30);
  assert.deepEqual(system.warning.itemIndices, [1, 5]);
  advance(3);
  assert.deepEqual(game.state.player.inventory, ['coin', 'cash', 'gold', 'voucher']);
  assert.deepEqual(system.state.lostProducts, { cotton: 1, cloth: 1 });

  assert.deepEqual(events[0].items, [
    { product: 'cotton', sourceIndex: 1 },
    { product: 'cloth', sourceIndex: 5 },
  ]);

  assert.equal(game.state.money, 23);
  advance(1000);
  assert.deepEqual(system.state.lots, []);
  assert.deepEqual(system.warning.itemIndices, []);
});

/** 启动布是开田前唯一生产入口，正式首章中无论持有多久都不闪、不损失或计龄。 */
test('正式首章开田前启动布不超时且不建立年龄，金币与历史账目不变', () => {
  const { game, system, events, advance } = fixture({
    datasetRoot: 'mm/unity-egypt1201-video',
    inventory: ['cloth', 'cloth'],
    money: 7,
  });

  advance(10000);
  assert.deepEqual(game.state.player.inventory, ['cloth', 'cloth']);
  assert.deepEqual(system.warning, { cash: 0, products: {}, itemIndices: [] });
  assert.deepEqual(system.state.lots, []);
  assert.deepEqual(system.state.lostProducts, {});
  assert.equal(system.state.lostMoney, 0);
  assert.equal(game.state.money, 7);
  assert.equal(events.length, 0);
});

/** 开田前读档清掉旧布龄，其他过期货物照常掉落，开田事件才为真实剩余布建立新年龄。 */
test('旧档启动布安全保护，其他货物照常掉落，开田后布有完整三十秒宽限', () => {
  const state = {
    player: { id: 'player', x: 0, y: 0, z: 0, inventory: ['cloth', 'cotton', 'cloth'] },
    time: 100,
    money: 9,
    paused: false,
    unlockedStages: [],
    carryDecay: {
      version: 1,
      nextId: 4,
      lastDropAt: 98,
      lostMoney: 2,
      lostProducts: { cloth: 3 },
      lots: [
        { id: 1, product: 'cloth', count: 2, receivedAt: 0 },
        { id: 2, product: 'cotton', count: 1, receivedAt: 0 },
      ],
    },
  };

  const { game, system, events, advance } = fixture({
    datasetRoot: 'mm/unity-egypt1201-video',
    state,
  });

  assert.deepEqual(system.warning.itemIndices, [1]);
  advance(0);
  assert.deepEqual(game.state.player.inventory, ['cloth', 'cloth']);
  assert.deepEqual(system.state.lostProducts, { cloth: 3, cotton: 1 });
  assert.deepEqual(events[0].items, [{ product: 'cotton', sourceIndex: 1 }]);
  advance(100);
  game.state.unlockedStages.push('build-142');
  game._emit('stage-unlocked', '正常开田事件');
  system.update(0);
  assert.deepEqual(game.state.player.inventory, ['cloth', 'cloth']);
  assert.equal(system.state.lots[0].receivedAt, 200);
  assert.deepEqual(system.warning.itemIndices, []);
  advance(29.999);
  assert.deepEqual(system.warning.itemIndices, []);
  advance(0.001);
  assert.deepEqual(system.warning.itemIndices, [0, 1]);

  const restored = fixture({
    datasetRoot: 'mm/unity-egypt1201-video',
    state: JSON.parse(JSON.stringify(game.state)),
  });

  restored.advance(2.999);
  assert.deepEqual(restored.game.state.player.inventory, ['cloth', 'cloth']);
  restored.advance(0.001);
  assert.deepEqual(restored.game.state.player.inventory, []);
  assert.deepEqual(restored.system.state.lostProducts, { cloth: 5, cotton: 1 });
  assert.equal(restored.game.state.money, 9);
  assert.equal(restored.system.state.lostMoney, 2);
});

/** 未开田时反复保存只保存实物，不能把总游玩时间转成布龄或读档时补发已丢物品。 */
test('未开田存档反复重载仍保护原有布，不补发已经损失的布', () => {
  const original = fixture({
    datasetRoot: 'mm/unity-egypt1201-video',
    inventory: ['cloth'],
    money: 1,
  });

  original.advance(70);
  original.system.state.lostProducts.cloth = 4;

  const restored = fixture({
    datasetRoot: 'mm/unity-egypt1201-video',
    state: JSON.parse(JSON.stringify(original.game.state)),
  });

  restored.advance(80);
  assert.deepEqual(restored.game.state.player.inventory, ['cloth']);
  assert.deepEqual(restored.system.state.lots, []);
  assert.equal(restored.system.state.lostProducts.cloth, 4);
  restored.game.state.player.inventory = [];
  restored.game._emit('stock', '启动布正常投入祭台');
  restored.advance(100);
  assert.deepEqual(restored.game.state.player.inventory, []);
  assert.equal(restored.game.state.money, 1);
  assert.equal(restored.system.state.lostProducts.cloth, 4);
});

/** 保护仅限正式首章且棉田未开，派生章节和已开田档仍遵守原整堆三十加三秒。 */
test('启动布保护不扩散到已开田和其他dataset', () => {
  for (const settings of [
    { datasetRoot: 'mm/unity-egypt1201-video', unlockedStages: ['build-142'] },
    { datasetRoot: 'mm/unity-egypt1201-video-chapter3' },
    { datasetRoot: 'mm/unity-egypt1201' },
    { datasetRoot: undefined },
  ]) {
    const { game, system, advance } = fixture({ ...settings, inventory: ['cloth'] });

    advance(30);
    assert.deepEqual(system.warning.itemIndices, [0]);
    advance(3);
    assert.deepEqual(game.state.player.inventory, []);
    assert.deepEqual(system.state.lostProducts, { cloth: 1 });
  }
});

/** 没声明此系统的旧场景既不增加存档字段也不改变旧玩家库存。 */
test('缺省关闭保持旧场景隔离，非法配置明确拒绝', () => {
  const { game, system, advance } = fixture({ money: 2, inventory: ['cotton'], definition: false });

  advance(1000);
  assert.equal(game.state.money, 2);
  assert.deepEqual(game.state.player.inventory, ['cotton']);
  assert.equal(game.state.carryDecay, undefined);
  assert.equal(system.state, undefined);
  assert.deepEqual(system.warning, { cash: 0, products: {}, itemIndices: [] });

  for (const key of ['holdSeconds', 'dropInterval', 'dropLifetime'])
    for (const value of [0, -1, Infinity, NaN])
      assert.throws(
        /** 不接受永不失效的无限参数或导致每帧掉落的零间隔。 */ () =>
          validateCarryDecayDefinition({ ...DEFAULT_CARRY_DECAY, [key]: value }),
      );

  for (const value of [-1, Infinity, NaN])
    assert.throws(
      /** 警告可以显式设为零，但不能是负数或非有限值。 */ () =>
        validateCarryDecayDefinition({ ...DEFAULT_CARRY_DECAY, warningSeconds: value }),
    );
});

/** 真实Game必须接通事件、逐帧计时与存档，单模块夹具通过不能替代完整门面集成。 */
test('正式Game逐帧更新与真实序列化保持警告年龄和一次掉落', async () => {
  const { Game } = await import('./Game.ts');

  const source = JSON.parse(
    readFileSync(
      new URL(
        '../cocos-first/assets/resources/mm/unity-egypt1201-video/level-definition.json',
        import.meta.url,
      ),
    ),
  );

  const definition = {
    ...source,
    startingMoney: 4,
    initialCash: [],
    playerSpawn: { x: 70, y: 0, z: -30 },
    carryDecay: { ...DEFAULT_CARRY_DECAY },
    workerFatigue: false,
    thief: false,
  };

  const events = [];

  const game = new Game({
    levelDefinition: definition,
    /** 记录正式门面发出的事件，不手动调用掉落方法或直接扣除钱物。 */
    onEvent: (event) => events.push(event),
  });

  game.state.player.inventory.push('cotton');
  game._emit('pickup', '集成夹具收到一朵棉花');

  for (let frame = 0; frame < 620; frame++) game.update(0.05);

  assert.equal(game.carryDecaySystem.warning.cash, 0);
  assert.deepEqual(game.carryDecaySystem.warning.itemIndices, [0]);
  const restored = new Game({ levelDefinition: definition });

  assert(restored.load(game.serialize()));
  assert.equal(restored.carryDecaySystem.warning.cash, 0);
  assert.deepEqual(restored.carryDecaySystem.warning.itemIndices, [0]);

  for (let frame = 0; frame < 40; frame++) restored.update(0.05);

  assert.equal(restored.state.money, 4);
  assert.equal(restored.state.carryDecay.lostMoney, 0);
  assert.equal(restored.state.player.inventory.length, 0);

  assert.equal(
    events.filter(
      /** 保存前尚在三秒警告期，不应提前发出损失。 */ (event) => event.type === 'carry-decay-drop',
    ).length,
    0,
  );

  restored.reset();
  assert.equal(restored.state.money, 4);
  assert.equal(restored.state.carryDecay.lostMoney, 0);
  assert.equal(restored.carryDecaySystem.warning.cash, 0);
});
