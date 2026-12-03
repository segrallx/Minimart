import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from './Game.ts';
import { GroundSurfaceSystem } from '../cocos-first/assets/scripts/simulation/GroundSurfaceSystem.ts';

const surfaces = [
  { id: 'step-1', x1: 0, x2: 4, z1: -4, z2: -3, height: 0.5 },
  { id: 'step-2', x1: 0, x2: 4, z1: -3, z2: -2, height: 1 },
  { id: 'step-3', x1: 0, x2: 4, z1: -2, z2: -1, height: 1.5 },
  { id: 'step-4', x1: 0, x2: 4, z1: -1, z2: 0, height: 2 },
  { id: 'altar-platform', x1: -3, x2: 7, z1: 0, z2: 8, height: 2.5 },
];

/** 使用真实Game的解锁规则与角色状态，表面系统本身不依赖渲染或Creator。 */
function fixture(walkableSurfaces = surfaces) {
  const game = new Game();

  game.levelDefinition.walkableSurfaces = structuredClone(walkableSurfaces);
  const ground = new GroundSurfaceSystem(game);

  return { game, ground };
}

test(
  'legacy levels without authored ground surfaces never overwrite actor heights',
  /** 旧关已有的角色高度和未设置的Y必须逐值保留，不因引入模块变成零高。 */ () => {
    const game = new Game();
    const ground = new GroundSurfaceSystem(game);

    delete game.levelDefinition.walkableSurfaces;
    game.state.player.y = 7;

    game.state.workers = [
      { id: 'legacy-staff', x: 2, z: 2, y: 4 },
      { id: 'legacy-ground-staff', x: 0, z: 0 },
    ];

    ground.update();
    assert.equal(game.state.player.y, 7);
    assert.equal(game.state.workers[0].y, 4);
    assert.equal(Object.hasOwn(game.state.workers[1], 'y'), false);
  },
);

test(
  'four authored stair rectangles lead from ground to the elevated altar platform',
  /** 按真实平面位置跨越四级台阶，最高匹配规则同时覆盖相邻台阶的共享边界。 */ () => {
    const { ground } = fixture();

    assert.equal(ground.heightAt({ x: 2, z: -5 }), 0);
    assert.equal(ground.heightAt({ x: 2, z: -3.5 }), 0.5);
    assert.equal(ground.heightAt({ x: 2, z: -2.5 }), 1);
    assert.equal(ground.heightAt({ x: 2, z: -1.5 }), 1.5);
    assert.equal(ground.heightAt({ x: 2, z: -0.5 }), 2);
    assert.equal(ground.heightAt({ x: 2, z: 3 }), 2.5);
    assert.equal(ground.heightAt({ x: 2, z: -3 }), 1);
    assert.equal(ground.heightAt({ x: 2, z: 0 }), 2.5);
    assert.equal(ground.heightAt({ x: 10, z: 3 }), 0);
  },
);

test(
  'entering and leaving a platform recomputes height instead of keeping the previous saved Y',
  /** 角色跨边界或读档带有旧Y时，以当前作者台面高度为准，离台回到地面。 */ () => {
    const { game, ground } = fixture();

    Object.assign(game.state.player, { x: 2, z: 3, y: 99 });
    ground.update();
    assert.equal(game.state.player.y, 2.5);
    game.state.player.z = -2.5;
    ground.update();
    assert.equal(game.state.player.y, 1);
    game.state.player.x = 10;
    ground.update();
    assert.equal(game.state.player.y, 0);
    game.levelDefinition.walkableSurfaces[4].height = 3.25;
    Object.assign(game.state.player, { x: 2, z: 3, y: -42 });
    ground.update();
    assert.equal(game.state.player.y, 3.25);
  },
);

test(
  'surfaces requiring a real stage stay inactive until that stage is recorded as unlocked',
  /** 只读游戏现有前置规则，缺失阶段不能提前生成可站立高台。 */ () => {
    const { game, ground } = fixture([
      ...surfaces,
      { id: 'future-platform', x1: 10, x2: 20, z1: 0, z2: 8, height: 4, requires: ['area2'] },
    ]);

    assert.equal(ground.heightAt({ x: 15, z: 3 }), 0);
    game.state.unlockedStages.push('area2');
    assert.equal(ground.heightAt({ x: 15, z: 3 }), 4);

    game.state.unlockedStages = game.state.unlockedStages.filter(
      /** 回退诊断状态后表面应立即失效，不沿用第一次计算的缓存。 */
      (id) => id !== 'area2',
    );

    assert.equal(ground.heightAt({ x: 15, z: 3 }), 0);
  },
);

test(
  'all employees and the player use the same highest active surface rule',
  /** 祭祀、运输与棉田岗位统一贴地，重叠低台不能把已站上高台的人压下去。 */ () => {
    const { game, ground } = fixture([
      ...surfaces,
      { id: 'lower-overlap', x1: -2, x2: 6, z1: 1, z2: 7, height: 0.25 },
    ]);

    game.state.workers = [
      { id: 'altar-worker', role: 'cashier', x: 2, z: 3, y: 0 },
      { id: 'supply-worker', role: 'shelf', x: 2, z: -1.5, y: 0 },
      { id: 'mower-worker', role: 'mower', x: 12, z: -8, y: 5 },
    ];

    Object.assign(game.state.player, { x: 2, z: 3 });
    ground.update();
    assert.equal(game.state.player.y, 2.5);

    assert.deepEqual(
      game.state.workers.map(
        /** 同帧逐一确认每个岗位都读取其实际位置，不能套用玩家的高度。 */
        (worker) => worker.y,
      ),
      [2.5, 1.5, 0],
    );
  },
);

test(
  'an explicit empty surface list uses ground zero while an absent list preserves legacy Y',
  /** 作者主动移除本关全部平台后，不得继续保留此前台面的存档高度。 */ () => {
    const { game, ground } = fixture([]);

    game.state.player.y = 2.5;
    ground.update();
    assert.equal(game.state.player.y, 0);
  },
);
