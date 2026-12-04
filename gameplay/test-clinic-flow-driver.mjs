import test from 'node:test';
import assert from 'node:assert/strict';
import { EgyptClinicFlowDriver } from './egypt-clinic-flow-driver.ts';

/** 只隔离经营驱动的目标顺序，不执行付费、不修改真实Game或模拟通关结果。 */
function fixture({ built = true, taught = true } = {}) {
  const driver = new EgyptClinicFlowDriver();

  driver.restaurantReady = true;
  driver.restaurantInvestment = /** 餐馆建设已完成作为本段驱动单测前提。 */ () => null;

  driver.firstChapter.plan = /** 记录正常经营筹资分支，不能给钱或直接开放诊室。 */ () => ({
    kind: 'funding',
  });

  const game = {
    state: {
      time: 1,
      money: 80,
      hired: [],
      unlockedStages: ['clinic-expansion'],
      cashPickups: [],
      customers: [{ clinic: true, phase: 'clinic-wait' }],
      clinic: {
        openingGuide: { phase: taught ? 'done' : 'reception' },
        rooms: [{ id: 'room1', built, phase: 'empty' }],
      },
    },
    levelDefinition: {
      clinic: {
        requiresStage: 'clinic-expansion',
        receptionPoint: { x: 0, z: 0 },
        rooms: [
          { id: 'room1', stationId: 'room1' },
          { id: 'room2', stationId: 'room2' },
        ],
      },
    },
    unlocks: [
      { id: 'clinic-expansion', stations: [], complete: true, remaining: 0 },
      {
        id: 'room1',
        stations: ['room1'],
        complete: built,
        available: !built,
        remaining: 120,
        x: 1,
        z: 1,
      },
      {
        id: 'room2',
        stations: ['room2'],
        complete: false,
        available: false,
        remaining: 100,
        x: 2,
        z: 2,
      },
    ],
    jobs: [{ id: 'clinic-housekeeper', available: built, hired: false, remaining: 40, x: 3, z: 3 }],
  };

  return { game, driver };
}

/** 新前置要求先付清洁工招聘费再开二房，驱动必须真的驻留招聘地贴并等待雇佣状态。 */
test('医馆驱动首轮完成后先招聘清洁员，再按真实前置建设第二房', () => {
  const { game, driver } = fixture();
  const before = JSON.stringify(game);
  const mission = driver.plan(game);

  assert.equal(mission.kind, 'job');
  assert.equal(mission.key, 'clinic-housekeeper');
  assert.equal(JSON.stringify(game), before, '规划不能直接雇人或扣款');
  assert.equal(driver.missionComplete(game, mission), false);
  game.state.hired.push('clinic-housekeeper');
  game.jobs[0].hired = true;
  game.state.money = 110;
  game.unlocks[2].available = true;
  assert.equal(driver.missionComplete(game, mission), true);
  assert.equal(driver.plan(game).key, 'room2');
});

/** 病人已能先候诊，但未凑够首房费用时应继续经营，不永久站在接诊台等不存在的床。 */
test('未建首房但已有候诊者时驱动继续筹资，首轮未完不抢先招聘', () => {
  const { game, driver } = fixture({ built: false, taught: false });

  assert.equal(driver.plan(game).kind, 'funding');
  game.state.clinic.rooms[0].built = true;
  game.unlocks[1].complete = true;
  game.jobs[0].available = true;
  assert.equal(driver.plan(game).kind, 'clinic-admit');
});

/** 新终点不能被旧周转成就替代，驱动须补齐岗位并沿真实区域四地贴目标继续。 */
test('配置区域四后驱动只在终点付款完成才结束', () => {
  const { game, driver } = fixture();

  game.unlockSystem = { videoFinaleStageId: 'video-finale' };
  game.state.clinic.completed = true;
  game.state.completed = false;
  game.state.clinic.rooms.push({ id: 'room2', built: true, phase: 'empty' });
  game.unlocks[2].complete = true;
  game.jobs[0].hired = true;
  game.jobs.push({ id: 'clinic-nurse', available: true, hired: false, remaining: 40, x: 4, z: 4 });
  assert.equal(driver.goalComplete(game), false);
  assert.equal(driver.plan(game).key, 'clinic-nurse');
  game.jobs[1].hired = true;
  game.state.money = 300;

  game.unlocks.push({
    id: 'video-finale',
    stations: [],
    available: true,
    complete: false,
    remaining: 300,
    x: 68,
    z: -81,
  });

  assert.equal(driver.plan(game).key, 'video-finale');
  assert.equal(driver.goalComplete(game), false);
  game.state.unlockedStages.push('video-finale');
  game.state.completed = true;
  assert.equal(driver.goalComplete(game), true);
});
