import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { loadModule } = require('./helpers/rendering-harness.cjs');
const { Hud } = loadModule('Hud.ts');

/** 专项只提供正式房号与可观察的目标卡，不构造浏览器或修改业务状态。 */
function fixture() {
  const hud = Object.create(Hud.prototype);
  let writes = 0;

  const panel = {
    hidden: true,
    dataset: {},
    /** 记录真正替换内容的次数，避免每帧重新播报目标或重建节点。 */
    set innerHTML(markup) {
      this.markup = markup;
      writes++;
    },
    /** 读取界面实际生成的文案，而不是旁路再实现一遍显示模型。 */
    get innerHTML() {
      return this.markup || '';
    },
  };

  const rooms = Array.from(
    { length: 6 },
    /** 六房身份与正式顺序一致，状态顺序可独立变化。 */ (_, index) => ({
      id: 'clinic-room-' + String(index + 1).padStart(2, '0'),
    }),
  );

  hud.game = { levelDefinition: { clinic: { requiresStage: 'clinic-expansion', rooms } } };

  hud.state = {
    unlockedStages: [],
    clinic: {
      turnovers: 0,
      completed: false,
      rooms: rooms.map(
        /** 初始未建房不提前作为成功营业计数。 */ (room) => ({
          ...room,
          built: false,
          completedTurnovers: 0,
        }),
      ),
    },
  };

  hud.q = /** 返回目标卡本体，任何错误选择器立即暴露。 */ (selector) => {
    assert.equal(selector, '.mm-clinic-goal');

    return panel;
  };

  return {
    hud,
    panel,
    /** 连续同步只更新变更的内容，隐藏和重新显示不重复重建。 */
    writes: () => writes,
  };
}

/** 只有区域已经真正解锁才显示目标，普通店与尚未入章的存档保持原HUD。 */
test('医馆目标在实际区域解锁后显露，切换旧场景或重开立即隐藏', () => {
  const { hud, panel, writes } = fixture();

  hud.renderClinicGoal();
  assert.equal(panel.hidden, true);
  assert.equal(writes(), 0);
  hud.state.unlockedStages.push('clinic-expansion');
  hud.renderClinicGoal();
  assert.equal(panel.hidden, false);
  assert.match(panel.innerHTML, /第3章 · 医馆目标/);
  assert.match(panel.innerHTML, /成功周转<b>0\/12/);
  assert.match(panel.innerHTML, /成功营业房间<b>0\/6/);
  assert.match(panel.innerHTML, /已建0\/6房/);
  hud.state.unlockedStages = [];
  hud.renderClinicGoal();
  assert.equal(panel.hidden, true);
  hud.state.unlockedStages.push('clinic-expansion');
  hud.game.levelDefinition = {};
  hud.renderClinicGoal();
  assert.equal(panel.hidden, true);
});

/** 治疗完成、单边付款或清扫都不能靠HUD补成成功，达到十二次仍需每间真实营业。 */
test('已建房和治疗轮数不冒充成功营业，十二周转但缺一房保持未完成', () => {
  const { hud, panel } = fixture();

  hud.state.unlockedStages.push('clinic-expansion');
  hud.state.clinic.turnovers = 12;

  for (const room of hud.state.clinic.rooms) {
    room.built = true;
    room.healingProgress = 1;
    room.cleaned = true;
  }

  hud.state.clinic.rooms[0].completedTurnovers = 12;
  hud.renderClinicGoal();
  assert.match(panel.innerHTML, /成功周转<b>12\/12/);
  assert.match(panel.innerHTML, /成功营业房间<b>1\/6/);
  assert.match(panel.innerHTML, /每房收费并清扫后计入周转/);
  assert.equal(panel.dataset.complete, 'false');
  assert.doesNotMatch(panel.innerHTML, /第3章目标完成/);

  for (const room of hud.state.clinic.rooms.slice(1, 5)) room.completedTurnovers = 1;

  hud.renderClinicGoal();
  assert.match(panel.innerHTML, /成功营业房间<b>5\/6/);
  assert.equal(panel.dataset.complete, 'false');
});

/** 完成反馈直接来自既有持久完成标记，加载、暂停与后续收入不能使它被瞬时提示覆盖。 */
test('完成目标常驻且JSON读档可恢复，持续营业更新真实周转不改存档', () => {
  const { hud, panel, writes } = fixture();

  hud.state.unlockedStages.push('clinic-expansion');
  hud.state.clinic.turnovers = 14;
  hud.state.clinic.completed = true;

  for (const room of hud.state.clinic.rooms) {
    room.built = true;
    room.completedTurnovers = 1;
  }

  hud.state.clinic.rooms.reverse();
  hud.state = JSON.parse(JSON.stringify(hud.state));
  const before = JSON.stringify(hud.state);

  hud.renderClinicGoal();
  assert.match(panel.innerHTML, /第3章目标完成/);
  assert.match(panel.innerHTML, /成功周转<b>14\/12/);
  assert.match(panel.innerHTML, /成功营业房间<b>6\/6/);
  assert.match(panel.innerHTML, /可继续接诊经营/);
  assert.equal(panel.dataset.complete, 'true');
  hud.renderClinicGoal();
  assert.equal(writes(), 1);
  assert.equal(JSON.stringify(hud.state), before);
  hud.state.clinic.turnovers++;
  hud.state.money = 30;
  hud.state.paused = true;
  hud.renderClinicGoal();
  assert.match(panel.innerHTML, /成功周转<b>15\/12/);
  assert.match(panel.innerHTML, /第3章目标完成/);
  assert.equal(writes(), 2);
});
