import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { loadModule, Node } = require('./helpers/rendering-harness.cjs');
const { NativePropAnimator } = loadModule('rendering/NativePropAnimator.ts');
const { RenderAssets } = loadModule('rendering/RenderAssets.ts');
const { RenderSpace } = loadModule('rendering/RenderSpace.ts');
const { PropRenderer } = loadModule('rendering/PropRenderer.ts');
const { sampleInterval } = loadModule('AnimationPlayback.ts');

/** 读取最终发布目录中的真实姿态数据，避免只测试手写动画夹具。 */
function readAsset(number, name) {
  return JSON.parse(
    readFileSync(
      new URL(`../cocos-first/assets/resources/mm/store${number}/${name}.json`, import.meta.url),
      'utf8',
    ),
  );
}

test(
  '两新关分别保存本店19与16套有效设施动画，原曲线全部绑定且不启用升级装饰',
  /** 核对原引用、完整覆盖和坐标归属。 */ () => {
    for (const [number, expected] of [
      ['03', 19],
      ['13', 16],
    ]) {
      const props = readAsset(number, 'props');
      const scene = readAsset(number, 'scene');
      const definition = readAsset(number, 'level-definition');

      const sources = new Set(
        scene.nodes.map(/** 保留完整原路径以发现跨店绑定。 */ (node) => node.name),
      );

      const factories = definition.stations.filter(
        /** 货架与收银台原来没有生产 Animator，不能虚构工作动作。 */
        (station) => !['cashier', 'shelf'].includes(station.kind),
      );

      assert.equal(props.items.length, expected);
      assert.equal(props.items.length, factories.length);

      for (const item of props.items) {
        const station = factories.find(
          /** 使用显式设施身份关联，避免依靠首店的名字推断。 */ (entry) =>
            entry.id === item.stationId,
        );

        assert(station);
        assert.equal('/' + item.sourcePath, station.sourcePath);
        assert(item.nativeAnimator.states[item.nativeAnimator.initialState].clip.endsWith('_Idle'));

        for (const renderer of item.topology) {
          assert(sources.has('/' + renderer.sourcePath), renderer.sourcePath);
          assert(!renderer.sourcePath.includes('/Decors/'));
          assert(!renderer.sourcePath.includes('/UpgradeZone/'));
        }

        for (const clip of Object.values(item.clips)) {
          assert.equal(clip.times[0], 0);
          assert(Math.abs(clip.times.at(-1) - clip.duration) < 0.00001);
          assert.equal(clip.frames[0].length, item.topology.length);
        }
      }
    }
  },
);

test(
  '原设施非循环Idle保持最后一帧，未指定循环字段的旧动作继续循环',
  /** 避免新店非循环状态影响旧角色或大店循环片段。 */ () => {
    const clip = { duration: 1, times: [0, 1], frames: [[[0, 0, 0]], [[4, 0, 0]]] };
    const once = sampleInterval({ ...clip, loop: false }, 1.5);
    const old = sampleInterval(clip, 1.5);

    assert.equal(once.left, 0);
    assert.equal(once.right, 1);
    assert.equal(once.alpha, 1);
    assert.equal(old.alpha, 0.5);
    assert.equal(old.right, 0);
  },
);

test(
  '原山羊保留Idle退出点和不可打断的0.25秒混合，原橄榄树等工作退出点再停止',
  /** 以真实原Controller值检查节点时序。 */ () => {
    const items = readAsset('13', 'props').items;

    const goat = items.find(
      /** 定位原山羊，而非借用奶牛动作。 */ (item) => item.name === 'Animal_Goat_Cheese',
    );

    const player = new NativePropAnimator(goat.nativeAnimator, goat.clips);

    assert.equal(player.update(true, 1.2).action, 'Goat_Idle');
    const eat = player.update(true, 0.04);

    assert.equal(eat.action, 'Goat_Eat');
    assert.equal(eat.time, 0);
    assert.equal(eat.transition, 0.25);
    assert.equal(player.update(false, 0.1).action, 'Goat_Eat');
    assert.equal(player.update(false, 0.16).action, 'Goat_Idle');

    const tree = items.find(
      /** 树的工作退出点与山羊的进入退出点不能混用。 */ (item) => item.name === 'Tree_Olive',
    );

    const treePlayer = new NativePropAnimator(tree.nativeAnimator, tree.clips);

    assert.equal(treePlayer.update(true, 0).action, 'Tree_Work');
    assert.equal(treePlayer.update(false, 1).action, 'Tree_Work');
    assert.equal(treePlayer.update(false, 0.51).action, 'Tree_Idle');

    const lateTree = new NativePropAnimator(tree.nativeAnimator, tree.clips);

    lateTree.update(true, 0);
    lateTree.update(true, 1.6);
    assert.equal(lateTree.update(false, 1.89).action, 'Tree_Work');
    assert.equal(lateTree.update(false, 0.02).action, 'Tree_Idle');
  },
);

test(
  '两店运行仓库真实加载本店动画，半满植株继续工作、满容量后停止，未解锁设施不播放',
  /** 覆盖实际渲染器接入及旧全静态分支的回归。 */ async () => {
    for (const number of ['03', '13']) {
      const assets = new RenderAssets(`mm/store${number}`, 1, true);

      await assets.loadWorld();
      await assets.loadProps();
      const definition = readAsset(number, 'level-definition');

      const stations = new Map(
        definition.stations.map(
          /** 只在隔离渲染夹具中显式启用，生产规则与用户存档不受影响。 */
          (station) => [station.id, { ...station, active: true, stock: 1, capacity: 3 }],
        ),
      );

      const root = new Node('scene');
      const space = new RenderSpace(root);
      const renderer = new PropRenderer(assets, space);

      renderer.initialize();
      const game = { /** 通过真实设施身份回查当前动画状态。 */ station: (id) => stations.get(id) };

      renderer.sync({}, game, 0.01);

      const plant = renderer.props.find(
        /** 两店都有原生番茄植株，可直接比较半满与满容量的生产表现。 */
        (prop) => prop.item.name === 'Plant_Tomato',
      );

      assert.equal(plant.pose.action, 'Plant_Work');
      stations.get(plant.stationId).stock = 3;
      renderer.sync({}, game, 0.3);
      assert.equal(plant.pose.action, 'Plant_Idle');
      stations.get(plant.stationId).active = false;
      renderer.sync({}, game, 0.01);
      assert.equal(plant.node.active, false);
      renderer.destroy();
      space.root.destroy();
      assets.destroy();
    }
  },
);
