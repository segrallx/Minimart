import assert from 'node:assert/strict';
import test from 'node:test';
import { Game, createDefaultLevelDefinition } from './Game.ts';

/** 用矩形组合出凹多边形轮廓；继续走生产碰撞实现，不把实际障碍换成测试桩。 */
function fixture({ dynamicWall = false } = {}) {
  const definition = createDefaultLevelDefinition();

  const originalStation = definition.stations.find(
    /** 复用合法设施字段，只隔离本组路径所需的障碍与解锁归属。 */ (station) =>
      station.kind === 'plant',
  );

  definition.navigation = {
    bounds: { minX: -30, maxX: 30, minZ: -30, maxZ: 30 },
    obstacles: [
      { id: 'wall-a', x1: -3, x2: 3, z1: -15, z2: 10 },
      { id: 'wall-b', x1: 3, x2: 18, z1: 4, z2: 10 },
      { id: 'island', x1: -18, x2: -10, z1: 10, z2: 20 },
    ],
  };

  definition.stations = dynamicWall
    ? [
        {
          ...originalStation,
          id: 'dynamic-wall',
          navigationObstacles: [{ id: 'new-wall', x1: -9, x2: 9, z1: -20, z2: -11 }],
        },
      ]
    : [];

  definition.stages = dynamicWall
    ? [
        {
          ...definition.stages[0],
          id: 'build-wall',
          requires: [],
          requiresAny: [],
          stations: ['dynamic-wall'],
          cost: 10,
        },
      ]
    : [];

  definition.jobs = [];
  definition.initialUnlockedStages = [];
  definition.customerActivationSlots = [];
  definition.initialCash = [];
  definition.playerSpawn = { x: -24, z: -24 };

  return new Game({ levelDefinition: definition, config: { radius: 1, gridSize: 2 } });
}

const baselinePaths = [
  {
    name: '凹轮廓下方绕行',
    from: { x: -14, z: 0 },
    to: { x: 16, z: 0 },
    path: [
      { x: -4, z: -16 },
      { x: 4, z: -16 },
      { x: 16, z: 0 },
      { x: 16, z: 0 },
    ],
  },
  {
    name: '斜向避开岛与墙角',
    from: { x: -24, z: -20 },
    to: { x: 24, z: 20 },
    path: [
      { x: -4, z: 12 },
      { x: 24, z: 20 },
      { x: 24, z: 20 },
    ],
  },
  {
    name: '障碍内目标按原顺序修复',
    from: { x: 22, z: 0 },
    to: { x: 0, z: 0 },
    path: [{ x: 4, z: 0 }],
  },
  {
    name: '障碍内起点先沿合法脱离段离开',
    from: { x: 0, z: 0 },
    to: { x: 22, z: 0 },
    path: [
      { x: 4, z: 0 },
      { x: 22, z: 0 },
    ],
  },
  {
    name: '顾客原半径保留更宽转角',
    from: { x: -14, z: 0, navigationRadius: 3 },
    to: { x: 16, z: 0 },
    path: [
      { x: -6, z: -18 },
      { x: 6, z: -18 },
      { x: 16, z: 0 },
      { x: 16, z: 0 },
    ],
  },
  {
    name: '反向相同评分沿原邻居顺序取舍',
    from: { x: 16, z: 0 },
    to: { x: -14, z: 0 },
    path: [
      { x: 4, z: -16 },
      { x: -4, z: -16 },
      { x: -14, z: 0 },
      { x: -14, z: 0 },
    ],
  },
  {
    name: '边界入口仍使用原近邻修复',
    from: { x: -29, z: -29 },
    to: { x: 29, z: 29 },
    path: [
      { x: -2, z: 14 },
      { x: 28, z: 28 },
      { x: 29, z: 29 },
    ],
  },
];

for (const entry of baselinePaths) {
  test(
    `原优化前路径逐点不变：${entry.name}`,
    /** 预期由修改前实现独立采集，连末尾重复路点也保留，防止偷偷改变搜索与简化顺序。 */ () => {
      const game = fixture();
      const path = game.findPath(entry.from, entry.to);

      assert.deepEqual(path, entry.path);
      let from = entry.from;

      for (const point of path) {
        assert(game._clearLine(from, point, entry.from.navigationRadius ?? game.config.radius));
        from = point;
      }
    },
  );
}

test(
  '单次搜索每个网格碰撞只算一次，并减少已关闭邻居的整段检查',
  /** 用真实碰撞调用计数证明工作量减少；不靠机器时钟或重复实现产生自己的期望。 */ () => {
    const game = fixture();
    const walkable = game.isWalkable;
    const clearLine = game._clearLine;
    const gridCalls = new Map();
    let lineCalls = 0;

    game.isWalkable =
      /** 只计偶数坐标网格，排除非网格实际起终点的独立合法性检查。 */
      function (x, z, radius) {
        if (x % 2 === 0 && z % 2 === 0) {
          const key = `${x}:${z}`;

          gridCalls.set(key, (gridCalls.get(key) || 0) + 1);
        }

        return walkable.call(this, x, z, radius);
      };

    game._clearLine =
      /** 计入端点修复、网格边与最后路径简化的全部真实整段检查。 */
      function (...args) {
        lineCalls++;

        return clearLine.apply(this, args);
      };

    assert.deepEqual(game.findPath({ x: -14.2, z: 0.3 }, { x: 16.2, z: 0.3 }), [
      { x: -4, z: -16 },
      { x: 4, z: -16 },
      { x: 16, z: 0 },
      { x: 16.2, z: 0.3 },
    ]);

    assert(gridCalls.size > 30, '夹具必须真的进入网格搜索');
    assert.equal(Math.max(...gridCalls.values()), 1, '缓存包括可站立与不可站立格');
    assert(lineCalls < 1000, '修改前同路径需要1398次整段检查');
  },
);

test(
  '真实建设解锁后重新检测新障碍，不复用上次寻路的可站立缓存',
  /** 先缓存一条旧路线，再走真实扣费解锁刷新障碍；新路线每段必须避开新设施。 */ () => {
    const game = fixture({ dynamicWall: true });
    const start = { x: -14, z: 0 };
    const goal = { x: 16, z: 0 };
    const before = game.findPath(start, goal);

    assert.deepEqual(before, baselinePaths[0].path);
    assert(game._navCache.size > 0);
    game.state.money = 10;
    assert(game.unlock('build-wall'));
    assert.equal(game._navCache.size, 0);
    assert(!game._clearLine(before[0], before[1]), '原下方路线已被新设施阻断');
    const after = game.findPath(start, goal);

    assert(after.length > 0);
    assert.notDeepEqual(after, before);
    let from = start;

    for (const point of after) {
      assert(game.isWalkable(point.x, point.z));
      assert(game._clearLine(from, point));
      from = point;
    }

    assert.deepEqual(after.at(-1), goal);
  },
);
