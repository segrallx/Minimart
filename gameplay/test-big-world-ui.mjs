import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

/** 从仓库内原场景证据读取 JSON，测试无需原安装包、模拟器或 Cocos 图形设备。 */
function read(path) {
  return JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
}

const level = read('../cocos-first/assets/resources/mm/big-store1/level-definition.json');
const anchors = read('../cocos-first/assets/resources/mm/big-store1/world-ui-anchors.json');
const native = read('../fidelity-audit/mobile-first-level/scene21-business-components.json');

const components = new Map(
  native.map(
    /** 以原组件身份建立索引，避免靠相似名字把普通版锚点混入大店。 */
    (row) => [row.componentId, row],
  ),
);

test(
  'Big all recipe inputs use the matching scene21 MatInput requirementTextSlot references',
  /** 逐原料核对运行目录、真实 MatInput 引用与当前商品类型，双原料机器也不能交换。 */
  () => {
    let count = 0;

    for (const station of level.stations) {
      for (const product of Object.keys(station.recipe || {})) {
        const anchor = anchors.inputs[station.id]?.[product];

        assert(anchor, `${station.id}:${product}`);
        assert(anchor.sourcePath.startsWith('/BigMart01/'));
        assert([anchor.x, anchor.y, anchor.z].every(Number.isFinite));

        const mat = components.get(anchor.sourceMatInputComponentId);

        assert.equal(mat.class, 'MatInputController');
        assert.equal(mat.data.requirementTextSlot.m_FileID, 0);
        assert.equal(mat.data.requirementTextSlot.m_PathID, anchor.sourceTransformId);
        assert.equal(anchor.sourceObjectType, level.productCatalog[product].objectType);
        count++;
      }
    }

    assert.equal(count, 19);
    assert.equal(Object.keys(anchors.inputs).length, 16);
  },
);

test(
  'Big player and every mobile job retain their own original MAX slots and hiring arrow identity',
  /** 验证岗位键来自原招聘 Mat，MAX 来自对应员工组件，固定收银员不会被伪造背包上限。 */
  () => {
    assert.equal(anchors.maxSlots.player.sourceTransformId, 14906);
    assert.equal(anchors.maxSlots.player.sourcePath, '/PLAYER/Player_Chef/maxSlotTransform');
    let moving = 0;

    for (const job of level.jobs) {
      const arrow = anchors.jobs[job.id];

      assert(arrow, job.id);
      assert(arrow.sourcePath.startsWith('/BigMart01/'));
      assert.equal(arrow.sourceWorkerComponentId, job.workerSourceComponentId);

      if (job.role === 'cashier') continue;

      const maximum = anchors.maxSlots[job.id];
      const worker = components.get(job.workerSourceComponentId);

      assert(maximum, job.id);
      assert.equal(maximum.sourceTransformId, worker.data.maxSlotTransform.m_PathID);
      assert(maximum.localPosition.every(Number.isFinite));
      assert.equal(maximum.localPosition.length, 3);
      moving++;
    }

    assert.equal(moving, 22);
    assert.equal(Object.keys(anchors.maxSlots).length, moving + 1);
    assert.equal(Object.keys(anchors.jobs).length, 27);
  },
);
