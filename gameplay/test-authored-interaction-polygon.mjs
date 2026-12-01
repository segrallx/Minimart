import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Game } from './Game.ts';
import { HARVEST_PLAYER_RADIUS } from '../cocos-first/assets/scripts/simulation/HarvestTriggerData.ts';

const concave = [
  { x: 0, z: 0 },
  { x: 10, z: 0 },
  { x: 10, z: 4 },
  { x: 4, z: 4 },
  { x: 4, z: 10 },
  { x: 0, z: 10 },
];

/** 复用文兄关真实模拟与接触入口，只替换待测作者多边形，不改正式资源或库存。 */
function fixture(corners, matrix) {
  const definition = JSON.parse(
    readFileSync(
      new URL(
        '../cocos-first/assets/resources/mm/wenxiong1/level-definition.json',
        import.meta.url,
      ),
      'utf8',
    ),
  );

  definition.interactionAreas.Shelf02_Tomato.input[0].corners = corners;

  if (matrix) definition.facilityTransforms = { Shelf02_Tomato: matrix };

  const game = new Game({ levelDefinition: definition });
  const station = game.station('Shelf02_Tomato');

  /** 查询真实运行接触，不用另写一份多边形算法代替被测系统。 */
  return (point) => game.playerInteractions.nativeContact(point, station, 'input');
}

test(
  'authored concave regions include their legs and exclude the distant notch',
  /** 拖成 L 形后，两条腿内部应按显示范围交互，远离边界的凹口仍不可互动。 */
  () => {
    for (const polygon of [concave, [...concave].reverse()]) {
      const contact = fixture(polygon);

      assert.equal(contact({ x: 2, z: 7 }), true);
      assert.equal(contact({ x: 7, z: 2 }), true);
      assert.equal(contact({ x: 7, z: 7 }), false);
    }
  },
);

test(
  'concave boundaries retain the original player capsule contact tolerance',
  /** 在凹口内侧与外墙分别核对原玩家半径，不能为支持凹形而扩大接触距离。 */
  () => {
    const contact = fixture(concave);
    const radius = HARVEST_PLAYER_RADIUS;

    assert.equal(contact({ x: 4 + radius, z: 8 }), true);
    assert.equal(contact({ x: 4 + radius + 0.01, z: 8 }), false);
    assert.equal(contact({ x: -radius, z: 7 }), true);
    assert.equal(contact({ x: -radius - 0.01, z: 7 }), false);
    assert.equal(contact({ x: 4.6, z: 4.6 }), true);
  },
);

test(
  'authored polygon contacts follow a facility rotation and translation exactly once',
  /** 绕 Y 轴旋转九十度并平移设施，凹区内部、缺口与边缘均使用变换后的真实位置。 */
  () => {
    const matrix = [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 25, 0, -15, 1];
    const contact = fixture(concave, matrix);

    assert.equal(contact({ x: 18, z: 17 }), true);
    assert.equal(contact({ x: 18, z: 22 }), false);
    assert.equal(contact({ x: 18, z: 14 }), true);
    assert.equal(contact({ x: 18, z: 13.99 }), false);
    assert.equal(contact({ x: 2, z: 7 }), false);
  },
);

test(
  'original convex rectangles keep their analytic capsule footprint in both windings',
  /** 用矩形解析距离独立检查原凸盒，不让新奇偶规则改变边、角和内部的接触结果。 */
  () => {
    const rectangle = [
      { x: 0, z: 0 },
      { x: 10, z: 0 },
      { x: 10, z: 10 },
      { x: 0, z: 10 },
    ];

    for (const polygon of [rectangle, [...rectangle].reverse()]) {
      const contact = fixture(polygon);

      for (let x = -2; x <= 12; x += 0.5) {
        for (let z = -2; z <= 12; z += 0.5) {
          const dx = Math.max(0, -x, x - 10);
          const dz = Math.max(0, -z, z - 10);

          assert.equal(contact({ x, z }), Math.hypot(dx, dz) <= HARVEST_PLAYER_RADIUS);
        }
      }
    }
  },
);

test(
  'empty and degenerate authored regions preserve their prior boundary-only behavior',
  /** 空区域保持无效，点与共线边只按玩家半径接触，不凭射线产生不存在的面积。 */
  () => {
    assert.equal(fixture([])({ x: 0, z: 0 }), false);
    const single = fixture([{ x: 0, z: 0 }]);

    assert.equal(single({ x: 0.5, z: 0.5 }), true);
    assert.equal(single({ x: 2, z: 0 }), false);

    const line = fixture([
      { x: 0, z: 0 },
      { x: 5, z: 0 },
      { x: 10, z: 0 },
    ]);

    assert.equal(line({ x: 5, z: 1 }), true);
    assert.equal(line({ x: 5, z: 1.01 }), false);
  },
);
