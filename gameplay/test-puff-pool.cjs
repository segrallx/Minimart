const fs = require('fs'),
  vm = require('vm'),
  assert = require('assert/strict'),
  path = require('path');

const ts = require(
  [
    '/Applications/Cocos/Creator/3.8.6/CocosCreator.app/Contents/Resources/',
    'app.asar.unpacked/node_modules/typescript/lib/typescript.js',
  ].join(''),
);

const { loadModule } = require('./helpers/rendering-harness.cjs');
const { PuffRenderer } = loadModule('rendering/PuffRenderer.ts');
const view = new PuffRenderer({}, {});

const makeNode = /** 构造可记录变换的轻量节点，验证粒子池而无需启动渲染引擎。 */ () => ({
  active: false,
  position: [],
  scale: [],
  /** 保存粒子写入的位置，供移动有效性与节点复用断言检查。 */ setPosition(...p) {
    this.position = p;
  },
  /** 保存粒子写入的缩放，供尺寸范围和数值有效性断言检查。 */ setScale(...s) {
    this.scale = s;
  },
});

view.puffs = Array.from(
  { length: 32 },
  /** 预分配固定粒子槽，使持续发射能够验证原地循环复用。 */ () => ({ node: makeNode(), life: 0 }),
);

view.puffCursor = 0;

const nodes = view.puffs.map(
    /** 保存各槽位的节点引用，作为后续身份检查的固定基准。 */ (p) => p.node,
  ),
  pool = view.puffs;

for (let i = 0; i < 2000; i++) {
  view.emitPuff(i * 0.1, 0.2, -i * 0.1, 0.8, 0.3);
  view.update(1 / 60);
  assert.strictEqual(view.puffs, pool);
  assert.equal(view.puffs.length, 32);

  view.puffs.forEach(
    /** 逐槽核对节点身份，并验证活跃粒子的位置及缩放始终有效。 */ (p, index) => {
      assert.strictEqual(p.node, nodes[index]);

      if (p.node.active) {
        assert(p.node.scale.every(Number.isFinite));
        assert(p.node.scale[0] > 0 && p.node.scale[0] <= p.size);
        assert(p.node.position.every(Number.isFinite));
      }
    },
  );
}

view.update(1);
assert(view.puffs.every(/** 确认推进到存活时间之后所有粒子均已停用。 */ (p) => !p.node.active));
const cursor = view.puffCursor;

view.feedback({ type: 'coin', to: { x: 2, z: 3 } });
assert.equal(view.puffCursor, cursor, 'unrelated events emit nothing');
view.feedback({ type: 'pickup', from: { x: 2, z: 3 } });
assert.equal(view.puffCursor, cursor + 3);

assert.equal(
  view.puffs.filter(
    /** 统计拾取反馈激活的粒子，确认一次反馈只发射预期数量。 */ (p) => p.node.active,
  ).length,
  3,
);

view.update(1);
assert(view.puffs.every(/** 确认拾取反馈产生的粒子也会在超时后全部回收。 */ (p) => !p.node.active));

console.log(
  [
    'PASS original mesh dust pool: 2000 emissions retain 32 node identities, ',
    'finite movement/scales, expiry and filtered pickup feedback;',
    ' renderer modules TypeScript transpile.',
  ].join(''),
);
