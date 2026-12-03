import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  CarryDecaySystem,
  DEFAULT_CARRY_DECAY,
  validateCarryDecayDefinition,
} from '../cocos-first/assets/scripts/simulation/CarryDecaySystem.ts';

/** 独立模拟夹具只提供真实背包、钱包和共有时钟，系统不得依赖Creator或另造库存。 */
function fixture({ inventory = [], money = 0, time = 0, definition, state } = {}) {
  const events = [];

  const game = {
    levelDefinition: { carryDecay: definition ?? { ...DEFAULT_CARRY_DECAY } },
    state: state || {
      player: { id: 'player', x: 10, y: 2.5, z: 12, yaw: 0, inventory: [...inventory] },
      money,
      time,
      paused: false,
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

/** 警告和实际损失的边界不能提前，间歇掉落也不能按每帧重复扣数。 */
test('三十秒警告、三十三秒首掉，之后一点五秒只掉一件', () => {
  const { game, system, events, advance } = fixture({ inventory: ['cotton', 'cotton', 'cotton'] });

  advance(29.999);
  assert.deepEqual(system.warning, { cash: 0, products: {}, itemIndices: [] });
  assert.equal(game.state.player.inventory.length, 3);
  advance(0.001);

  assert.deepEqual(system.warning, {
    cash: 0,
    products: { cotton: 3 },
    itemIndices: [0, 1, 2],
  });

  advance(2.999);
  assert.equal(game.state.player.inventory.length, 3);
  advance(0.001);
  assert.equal(game.state.player.inventory.length, 2);
  assert.equal(system.state.lostProducts.cotton, 1);
  assert.equal(events.length, 1);
  advance(1.499);
  assert.equal(game.state.player.inventory.length, 2);
  advance(0.001);
  assert.equal(game.state.player.inventory.length, 1);
  assert.equal(events.length, 2);
  assert.equal(events[0].amount, 1);
  assert.notEqual(events[0].dropId, events[1].dropId);
});

/** 同类货物的新批次独立计时，拿一朵新棉花不能让旧棉花重获三十秒宽限。 */
test('同类新货不重置旧货年龄，也不跟着旧货提前闪烁掉落', () => {
  const { game, system, advance } = fixture({ inventory: ['cotton', 'cotton'] });

  advance(29);
  game.state.player.inventory.push('cotton');
  game._emit('pickup', '新棉花入包');
  advance(1);
  assert.deepEqual(system.warning.itemIndices, [0, 1]);
  advance(3);
  assert.equal(game.state.player.inventory.length, 2);
  assert.deepEqual(system.warning.itemIndices, [0]);
  advance(1.5);
  assert.equal(game.state.player.inventory.length, 1);
  assert.deepEqual(system.warning.itemIndices, []);
  advance(24.5);
  assert.equal(game.state.time, 59);
  assert.deepEqual(system.warning.itemIndices, [0]);
  advance(3);
  assert.equal(game.state.player.inventory.length, 0);
  assert.equal(system.state.lostProducts.cotton, 3);
});

/** 先花旧币、后花新币，给工人发工资不应刷新其它剩余金币的取得时间。 */
test('部分支付按旧批次扣款，剩余老金币仍按原年龄掉落', () => {
  const { game, system, advance } = fixture({ money: 3 });

  advance(20);
  game.state.money += 2;
  game._emit('coin-collected', '收取新币');
  advance(9);
  game.state.money -= 2;
  game._emit('worker-wage-payment', '支付两枚工资');
  advance(1);
  assert.equal(system.warning.cash, 1);
  advance(3);
  assert.equal(game.state.money, 2);
  assert.equal(system.state.lostMoney, 1);
  assert.equal(system.warning.cash, 0);
  advance(17);
  assert.equal(system.warning.cash, 2);
  advance(3);
  assert.equal(game.state.money, 1);
});

/** 相同一帧花一枚又收一枚虽然余额不变，但重新收到的金币必须保持新年龄。 */
test('同帧支出与收入分别观察，净额相同也不会把新币当旧币', () => {
  const { game, system, advance } = fixture({ money: 2 });

  advance(32);
  game.state.money--;
  game._emit('worker-wage-payment', '一枚工资');
  game.state.money++;
  game._emit('coin-collected', '同帧新币');
  advance(1);
  assert.equal(game.state.money, 1);
  assert.equal(system.state.lostMoney, 1);
  assert.equal(system.warning.cash, 0);
  advance(1.5);
  assert.equal(game.state.money, 1);
  advance(27.5);
  assert.equal(game.state.time, 62);
  assert.equal(system.warning.cash, 1);
});

/** 商品投料与新收货遵守同样的FIFO规则，旧货交出后不凭空记作掉落损失。 */
test('正常交付与重新取得不混淆损失，所有商品共用一个年龄规则', () => {
  const { game, system, advance } = fixture({ inventory: ['cloth', 'cotton'], money: 1 });

  advance(31);
  game.state.player.inventory.splice(0, 1);
  game._emit('stock', '正常放布');
  game.state.player.inventory.push('cloth');
  game._emit('pickup', '取新布');
  assert.deepEqual(system.warning.products, { cotton: 1 });
  assert.deepEqual(system.warning.itemIndices, [0]);
  advance(2);
  assert.deepEqual(game.state.player.inventory, ['cloth']);
  assert.equal(game.state.money, 1);
  advance(1.5);
  assert.equal(game.state.money, 0);
  assert.deepEqual(system.state.lostProducts, { cotton: 1 });
  assert.equal(system.state.lostMoney, 1);
  assert.deepEqual(system.warning.itemIndices, []);
});

/** 真实存档保留取得时刻及掉落节流，重载不得重获宽限或重复掉同一枚金币。 */
test('警告与掉落中的JSON重载保留年龄、损失与间歇', () => {
  const original = fixture({ money: 3 });

  original.advance(31);
  const restored = fixture({ state: JSON.parse(JSON.stringify(original.game.state)) });

  assert.equal(restored.system.warning.cash, 3);
  restored.advance(2);
  assert.equal(restored.game.state.money, 2);
  restored.advance(0.5);
  const savedAfterDrop = fixture({ state: JSON.parse(JSON.stringify(restored.game.state)) });

  savedAfterDrop.advance(0.9);
  assert.equal(savedAfterDrop.game.state.money, 2);
  savedAfterDrop.advance(0.1);
  assert.equal(savedAfterDrop.game.state.money, 1);
  assert.equal(savedAfterDrop.system.state.lostMoney, 2);
});

/** 首次迁移旧存档不能根据存档已玩总时长立即丢货，宽限从接入系统时开始。 */
test('旧档已有钱物给完整宽限，新档年龄不因重开对象而丢失', () => {
  const { game, system, advance } = fixture({ money: 2, inventory: ['cloth'], time: 1000 });

  assert.equal(system.warning.cash, 0);
  advance(29.99);
  assert.equal(game.state.money, 2);
  advance(0.01);
  assert.equal(system.warning.cash, 2);
  advance(3);
  assert.equal(game.state.player.inventory.length, 0);
  assert.equal(game.state.money, 2);
});

/** 暂停不推进共有时钟，即使继续调用系统也不能扣除背上的钱物。 */
test('暂停期间不老化、不掉落，恢复后接续剩余秒数', () => {
  const { game, system, advance } = fixture({ money: 1 });

  advance(32);
  game.state.paused = true;
  advance(100);
  assert.equal(game.state.time, 32);
  assert.equal(game.state.money, 1);
  assert.equal(system.warning.cash, 1);
  game.state.paused = false;
  advance(1);
  assert.equal(game.state.money, 0);
});

/** 长时间跳步也只触发一件，性能顿帧不能把所有已过期单位追补成一帧清空。 */
test('长帧与重复同刻更新都不会成批清空背包', () => {
  const { game, system, advance } = fixture({ inventory: ['cloth', 'cloth', 'cloth'], money: 5 });

  advance(10000);
  assert.equal(game.state.player.inventory.length, 2);
  system.update(0);
  system.update(0);
  assert.equal(game.state.player.inventory.length, 2);
  assert.equal(game.state.money, 5);
  advance(1.5);
  assert.equal(game.state.player.inventory.length, 1);
});

/** 大金钱包按批次保存而不逐币建对象，真实一枚损失仍保持余额与账目守恒。 */
test('大额钱包批次紧凑且真实余额每次只减一枚', () => {
  const { game, system, advance } = fixture({ money: 100000 });

  assert.equal(system.state.lots.length, 1);
  assert.equal(system.state.lots[0].count, 100000);
  advance(33);
  assert.equal(game.state.money, 99999);
  assert.equal(system.state.lostMoney, 1);
  assert.equal(system.state.lots.length, 1);
  assert.equal(game.state.money + system.state.lostMoney, 100000);
});

/** 掉落事件保留当时位置并落到实际可行走地面，不创建可再拾取金币导致复制循环。 */
test('事件使用独立玩家快照和真实地面，障碍拒绝时落在玩家脚边', () => {
  const { game, events, advance } = fixture({ money: 1 });

  game.isWalkable = /** 附近有墙时不把临时掉落终点放进墙里。 */ () => false;
  advance(33);
  assert.equal(events[0].product, 'cash');
  assert.deepEqual(events[0].groundPoint, { x: 10, z: 12, y: 0.625 });
  assert.equal(events[0].lifetime, 1.2);
  assert.equal(events[0].sourceIndex, 0);
  game.state.player.x = 50;
  assert.equal(events[0].from.x, 10);
  assert.equal(game.state.cashPickups, undefined);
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

  assert.equal(game.carryDecaySystem.warning.cash, 4);
  assert.deepEqual(game.carryDecaySystem.warning.itemIndices, [0]);
  const restored = new Game({ levelDefinition: definition });

  assert(restored.load(game.serialize()));
  assert.equal(restored.carryDecaySystem.warning.cash, 4);
  assert.deepEqual(restored.carryDecaySystem.warning.itemIndices, [0]);

  for (let frame = 0; frame < 40; frame++) restored.update(0.05);

  assert.equal(restored.state.money, 3);
  assert.equal(restored.state.carryDecay.lostMoney, 1);
  assert.equal(restored.state.player.inventory.length, 1);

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
