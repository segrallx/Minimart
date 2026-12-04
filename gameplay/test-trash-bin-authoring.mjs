import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const { Node } = require('./helpers/rendering-harness.cjs');

/** 作者测试只替换引擎基类，节点仍使用真实父链TRS计算世界坐标。 */
class Component {}

/** 多边形引用只提供其原生顶点数组，不生成运行范围或复制模拟逻辑。 */
class InteractionAreaAuthoring {}

/** 装饰器不改变被测类，字段和方法直接执行本次真实作者源码。 */
function decorator() {}

const compiled = ts.transpileModule(
  readFileSync(
    new URL('../cocos-first/assets/scripts/authoring/TrashBinAuthoring.ts', import.meta.url),
    'utf8',
  ),
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.CommonJS,
      experimentalDecorators: true,
    },
  },
);

const exports = {};

vm.runInNewContext(compiled.outputText, {
  exports,
  /** 作者类只依赖引擎与原生多边形，禁止用另一套运行实现替代位置编译。 */
  require(name) {
    if (name === 'cc')
      return {
        Node,
        Component,
        _decorator: { ccclass: decorator, property: decorator, menu: decorator },
      };

    if (name === './InteractionAreaAuthoring') return { InteractionAreaAuthoring };

    throw new Error('未知作者依赖：' + name);
  },
});

const { TrashBinAuthoring } = exports;

/** 移动作者桶根后，操作点、桶口和多边形应随同变化，不能只移动可见模型。 */
test('垃圾桶编译当前原生站位/桶口/顶点且按自身阶段显隐', () => {
  const root = new Node('第一章垃圾桶');
  const author = root.addComponent(TrashBinAuthoring);

  author.binId = 'video-opening-trash-bin';
  author.interactionPoint = new Node('站位');
  author.interactionPoint.setPosition(3.5, 0, 0);
  root.addChild(author.interactionPoint);
  author.dropPoint = new Node('桶口');
  author.dropPoint.setPosition(0, 2.4, 0);
  root.addChild(author.dropPoint);
  const areaNode = new Node('多边形');

  root.addChild(areaNode);
  author.area = areaNode.addComponent(InteractionAreaAuthoring);

  author.area.vertices = [
    [2, 1.5],
    [5, 1.5],
    [5, -1.5],
    [2, -1.5],
  ].map(
    /** 每一个业务角点均为可移动的原生作者节点。 */ ([x, z]) => {
      const node = new Node('顶点');

      node.setPosition(x, 0, z);
      areaNode.addChild(node);

      return node;
    },
  );

  root.setPosition(-3.5, 0, -36);
  const initial = author.getDefinition();

  assert.equal(initial.id, 'video-opening-trash-bin');
  assert.deepEqual(JSON.parse(JSON.stringify(initial.point)), { x: 0, y: 0, z: 36 });
  assert.deepEqual(JSON.parse(JSON.stringify(initial.dropPoint)), { x: -3.5, y: 2.4, z: 36 });
  assert.equal(initial.area[0].x, -1.5);
  assert.equal(initial.area[0].z, 34.5);
  author.updateVisibility([]);
  assert.equal(root.active, true);
  author.requiresStage = 'later';
  author.updateVisibility([]);
  assert.equal(root.active, false);
  author.updateVisibility(['later']);
  assert.equal(root.active, true);
  root.setPosition(10, 2.5, -20);
  const moved = author.getDefinition();

  assert.deepEqual(JSON.parse(JSON.stringify(moved.point)), { x: 13.5, y: 2.5, z: 20 });
  assert.equal(moved.area[0].x, 12);
  assert.equal(moved.area[0].z, 18.5);
  assert.equal(moved.requiresStage, 'later');
});

/** 引用残缺应在作者编译时明确报错，不能生成一个看得到但不能丢货的空桶。 */
test('垃圾桶缺少原生业务引用时拒绝编译', () => {
  const author = new TrashBinAuthoring();

  assert.throws(
    /** 未填写任何作者引用的空组件必须失败。 */ () => author.getDefinition(),
    /垃圾桶作者/,
  );
});
