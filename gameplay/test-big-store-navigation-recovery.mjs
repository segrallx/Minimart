import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { Game } from './Game.ts';
import { BigStoreRunDriver } from '../cocos-first/assets/scripts/qa/BigStoreRunDriver.ts';

const definition = JSON.parse(
  readFileSync(
    new URL('../cocos-first/assets/resources/mm/big-store1/level-definition.json', import.meta.url),
    'utf8',
  ),
);

const cashierPad = definition.stages.find(
  /** 使用造成实际长跑停滞的原柜台地贴，保留其真实费用、位置与设施碰撞盒。 */ (stage) =>
    stage.id === 'Mat_Activate_CashierDesk4',
);

/** 单独准备柜台建成前一刻；前置进度仅作为测试夹具，不作为自然经营通关证据。 */
function fixture() {
  const game = new Game({ levelDefinition: definition, config: { maxCustomers: 0 } });

  game.state.initialCash = [];

  game.state.unlockedStages = definition.stages
    .filter(/** 隔离待测试的单个柜台建造，其余前置均已完成。 */ (stage) => stage !== cashierPad)
    .map(/** 保留原阶段标识，使分区与依赖检查继续走真实规则。 */ (stage) => stage.id);

  game.state.money = cashierPad.cost;

  return game;
}

test(
  'CashierDesk4 construction can surround the pad center without permanently trapping the player',
  /** 复现真实原地贴建成后的重叠，确认玩家按原速度沿脱离路段走出而非瞬移。 */ () => {
    const game = fixture();
    const player = game.state.player;

    player.x = cashierPad.x;
    player.z = cashierPad.z;
    assert(game.isWalkable(player.x, player.z));
    assert(game.unlock(cashierPad.id));
    assert(!game.isWalkable(player.x, player.z), 'original new cashier overlaps pad center');
    const start = { x: player.x, z: player.z };
    const target = { x: start.x + 15, z: start.z + 12 };

    assert(game.moveTo(target.x, target.z));
    const positionBefore = { x: player.x, z: player.z };

    assert.deepEqual(positionBefore, start, 'planning must not relocate the player');
    let distance = 0;

    for (
      let frame = 0;
      frame < 400 && Math.hypot(player.x - target.x, player.z - target.z) > 0.1;
      frame++
    ) {
      const before = { x: player.x, z: player.z };

      game.update(0.05);
      const step = Math.hypot(player.x - before.x, player.z - before.z);

      assert(step <= game.config.speed * 0.05 + 1e-7, 'recovery respects ordinary movement speed');
      distance += step;
    }

    assert(distance > 3);
    assert(game.isWalkable(player.x, player.z));
    assert(Math.hypot(player.x - target.x, player.z - target.z) < 0.1);
  },
);

test(
  'ordinary directional movement also escapes a newly activated cashier at the unchanged speed',
  /** 使用玩家正常方向输入复现摇杆脱困，保证修复不只对点击路径有效。 */ () => {
    const game = fixture();
    const player = game.state.player;

    player.x = cashierPad.x;
    player.z = cashierPad.z;
    assert(game.unlock(cashierPad.id));
    const start = player.x;

    for (let frame = 0; frame < 3; frame++) game.update(0.05, { x: 1, z: 0 });

    assert(Math.abs(player.x - start - game.config.speed * 0.15) < 1e-7);
    assert(game.isWalkable(player.x, player.z));
  },
);

test(
  'overlap recovery rejects inward motion, outside wall crossing and a second obstacle',
  /** 放宽的仅是已重叠角色向外脱离，普通角色与其他障碍的阻挡仍必须有效。 */ () => {
    const game = fixture();

    assert(game.unlock(cashierPad.id));
    const center = { x: cashierPad.x, z: cashierPad.z };
    const inside = { x: center.x - 1, z: center.z };
    const outside = { x: center.x + 6, z: center.z };

    assert(!game._clearLine(center, inside), 'cannot deepen existing overlap');
    assert(game._clearLine(center, outside), 'can leave through the nearest original face');
    assert(!game._clearLine(outside, center), 'outside players cannot enter the cashier');
    const cashier = game.station('CashierDesk4');
    const insideBody = { x: cashier.x, z: cashier.z + 0.5 };

    assert(!game._clearLine(insideBody, cashier), 'a center inside the box cannot move deeper');

    assert(
      game._clearLine(insideBody, { x: cashier.x, z: cashier.z + 6 }),
      'a center inside the box can leave through its nearest face',
    );

    game.obstacles.push({
      id: 'other-wall',
      x1: center.x + 3,
      x2: center.x + 4,
      z1: center.z - 5,
      z2: center.z + 5,
    });

    assert(!game._clearLine(center, outside), 'escape cannot enter another obstacle');
  },
);

test(
  'BigStoreRunDriver pays inside the original cashier pad from a safe edge and can continue',
  /** 验证 QA 通过正常行走与逐币支付建成真实柜台，站位仍在原框内并可继续行走。 */ () => {
    const game = fixture();
    const driver = new BigStoreRunDriver();
    const player = game.state.player;

    player.x = cashierPad.x + 12;
    player.z = cashierPad.z + 12;
    driver.goal = { keys: [cashierPad.id], cost: cashierPad.cost };
    const task = driver.plan(game);

    assert.equal(task.kind, 'pad');
    assert.equal(task.key, cashierPad.id);
    assert(Math.hypot(task.point.x - cashierPad.x, task.point.z - cashierPad.z) < 4.5);
    assert(game.moveTo(task.point.x, task.point.z));

    for (let frame = 0; frame < 1600 && !game.state.unlockedStages.includes(cashierPad.id); frame++)
      game.update(0.05);

    assert(game.state.unlockedStages.includes(cashierPad.id));
    assert.equal(game.state.money, 0);
    assert.equal(game.state.expansionPaid[cashierPad.id], cashierPad.cost);
    assert(game.isWalkable(player.x, player.z), 'QA payment point remains clear after activation');
    assert(game.moveTo(task.point.x + 10, task.point.z + 10));
    const before = { x: player.x, z: player.z };

    game.update(0.05);
    assert(Math.hypot(player.x - before.x, player.z - before.z) > 0);
  },
);
