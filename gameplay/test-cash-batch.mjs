import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { Game } from './Game.ts';
import {
  CashBatchGeometry,
  cashLayoutSnapshot,
  cashLayoutMatches,
} from '../cocos-first/assets/scripts/CashBatchGeometry.ts';

const source = JSON.parse(
  readFileSync(new URL('../cocos-first/assets/resources/mm/accessories.json', import.meta.url)),
).assets.cash;

const indices = source.submeshes[0].indices;

const close = /** 以浮点容差比较批次顶点与原始几何的预期坐标。 */ (a, b) =>
  assert(Math.abs(a - b) < 0.00015, `${a} != ${b}`);

/** 逐张逐点验证旋转、描边外扩与位移结果，避免批处理改变原始形状。 */ function verifyEveryVertex(
  geometry,
  bills,
  outlineWidth = 0,
) {
  const p = source.positions,
    n = source.normals;

  for (let bill = 0; bill < bills.length; bill++)
    for (let i = 0; i < p.length; i += 3) {
      const b = bills[bill],
        o = bill * p.length + i,
        local = [
          p[i] + n[i] * outlineWidth,
          p[i + 1] + n[i + 1] * outlineWidth,
          p[i + 2] + n[i + 2] * outlineWidth,
        ];

      // 先绕纵轴精确旋转九十度，再应用每张纸币的原始位移。
      const expected = [b.x + local[2], (b.y ?? 2.45) + local[1], -b.z - local[0]];

      for (let axis = 0; axis < 3; axis++) close(geometry.positions[o + axis], expected[axis]);
    }
}

test(
  'initial ten bills preserve every original vertex, local shading and UV under Y90',
  /** 验证初始十张纸币批处理后保持原始顶点、明暗、法线与贴图坐标。 */ () => {
    const bills = new Game().state.initialCash;

    assert.equal(bills.length, 10);
    const geometry = new CashBatchGeometry(source, indices, 16);

    geometry.update(bills);
    verifyEveryVertex(geometry, bills);

    for (let b = 0; b < 10; b++)
      for (let i = 0; i < source.positions.length; i += 3) {
        const vertex = b * geometry.verticesPerBill + i / 3,
          c = vertex * 4,
          ni = b * source.positions.length + i,
          shade =
            0.88 +
            0.12 *
              Math.max(
                0,
                source.normals[i] * -0.35 +
                  source.normals[i + 1] * 0.8 +
                  source.normals[i + 2] * 0.48,
              );

        close(geometry.colors[c], shade);
        close(geometry.normals[ni], source.normals[i + 2]);
        close(geometry.normals[ni + 1], source.normals[i + 1]);
        close(geometry.normals[ni + 2], -source.normals[i]);
        close(geometry.uvs[vertex * 2], source.uvs[(i / 3) * 2]);
        close(geometry.uvs[vertex * 2 + 1], source.uvs[(i / 3) * 2 + 1]);
      }
  },
);

test(
  '1679 original-layout bills use 32bit indices without overflow and retain outlines/heights',
  /** 用超过十六位索引上限的纸币数量，验证索引、描边和高度均不溢出。 */ () => {
    const game = new Game();

    game.state.cashPickups = Array.from(
      { length: 1679 },
      /** 生成唯一纸币记录以构造大批次边界，随后由真实布局逻辑定位。 */ (_, i) => ({
        id: 'cash' + i,
        cashierId: 'cashierA',
        value: 1,
        age: 1,
      }),
    );

    game._cashSlotLayout(game.station('cashierA'));

    const bills = game.state.cashPickups,
      geometry = new CashBatchGeometry(source, indices, 2048),
      outline = new CashBatchGeometry(source, indices, 2048, 0.045);

    geometry.update(bills);
    outline.update(bills);
    verifyEveryVertex(geometry, bills);
    verifyEveryVertex(outline, bills, 0.045);
    assert(geometry.indices32 instanceof Uint32Array);
    assert(bills.length * geometry.verticesPerBill > 65535);
    const maxIndex = Math.max(...indices) + (bills.length - 1) * geometry.verticesPerBill;

    assert(maxIndex > 65535);

    assert.equal(
      geometry.updateGeometry().indices32.at(-1),
      indices.at(-1) + (bills.length - 1) * geometry.verticesPerBill,
    );

    assert.equal(
      geometry.updateGeometry().positions.length,
      bills.length * source.positions.length,
    );

    close(
      geometry.maxPos.y,
      Math.max(...bills.map(/** 提取各纸币高度，核对批次包围盒是否覆盖最高一层。 */ (b) => b.y)) +
        Math.max(
          ...source.positions.filter(
            /** 从交错顶点数组取出纵坐标，计算原始纸币自身的最高点。 */ (_, i) => i % 3 === 1,
          ),
        ),
    );
  },
);

test(
  [
    'same bills/age changes skip updates; collection/reflow and position ',
    'edits invalidate layout',
  ].join(''),
  /** 验证年龄变化不触发重建，而收款重排及位置修改会使布局缓存失效。 */ () => {
    const game = new Game();

    game.state.cashPickups = Array.from(
      { length: 35 },
      /** 构造可收款并重新排布的纸币集合，验证布局快照的失效条件。 */ (_, i) => ({
        id: 'cash' + i,
        cashierId: 'cashierA',
        value: 1,
        age: 1,
      }),
    );

    game._cashSlotLayout(game.station('cashierA'));

    const bills = game.state.cashPickups,
      snapshot = cashLayoutSnapshot(bills);

    assert(cashLayoutMatches(snapshot, bills));
    bills.forEach(/** 仅增加纸币年龄，确认非几何状态不影响布局缓存。 */ (b) => b.age++);
    assert(cashLayoutMatches(snapshot, bills));
    bills[2].y += 0.1;
    assert(!cashLayoutMatches(snapshot, bills));
    bills[2].y -= 0.1;

    const geometry = new CashBatchGeometry(source, indices, 64),
      positions = geometry.positions,
      indexBuffer = geometry.indices32;

    geometry.update(bills);
    bills.splice(7, 1);
    game._cashSlotLayout(game.station('cashierA'));
    assert(!cashLayoutMatches(snapshot, bills));
    geometry.update(bills);
    verifyEveryVertex(geometry, bills);
    assert.strictEqual(geometry.positions, positions);
    assert.strictEqual(geometry.indices32, indexBuffer);
    assert.equal(geometry.updateGeometry().indices32.length, 34 * indices.length);
  },
);
