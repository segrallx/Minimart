import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import {
  checkoutPackageData,
  sampleCheckoutPackage,
} from '../cocos-first/assets/scripts/CheckoutPresentation.ts';

const require = createRequire(import.meta.url);
const { cc, Node, makeMesh, loadModule } = require('./helpers/rendering-harness.cjs');

/** 从独立原 APK 证据及实际运行资源分别取值，避免以脚本自己的结果充当来源证明。 */
const json = (filename) => JSON.parse(readFileSync(new URL(filename, import.meta.url), 'utf8'));
const original = json('../fidelity-audit/checkout-container/container-evidence.json');
const resource = json('../cocos-first/assets/resources/mm/characters/checkout.json');

test(
  'ordinary sceneType1 uses the original cardboard package while only sceneType4 selects the event basket',
  /** Cashier 的篮字段不是实际收银来源，按原 MatCustomer 和池化分支核对普通箱与活动篮。 */ () => {
    assert.equal(original.selection.normalSceneType, 1);
    assert.equal(original.selection.basketSceneType, 4);
    assert.equal(original.selection.smallMatCustomer.boxPrefab.m_PathID, 24370);
    assert.equal(original.selection.smallMatCustomer.boxValPrefab.m_PathID, 24371);

    for (const customer of original.selection.bigMatCustomers) {
      assert.equal(customer.boxPrefab.m_PathID, 24370);
      assert.equal(customer.boxValPrefab.m_PathID, 24371);
    }

    for (const sceneType of [1, 2, 3, 6, 20]) {
      const selected = checkoutPackageData(resource, sceneType);

      assert(selected.sourcePrefab.includes(':24370 '), String(sceneType));

      assert.equal(
        selected.states.open.parts[0].sourceMeshId,
        original.models.box.states.open.meshId,
      );

      assert.equal(
        selected.states.closed.parts[0].sourceMeshId,
        original.models.box.states.closed.meshId,
      );
    }

    const basket = checkoutPackageData(resource, 4);

    assert(basket.sourcePrefab.includes(':24371 '));

    assert.equal(
      basket.states.open.parts[0].sourceMeshId,
      original.models.basket.states.open.meshId,
    );

    assert.equal(
      basket.states.closed.parts[0].sourceMeshId,
      original.models.basket.states.closed.meshId,
    );

    assert.deepEqual(basket.animations, {});

    for (const [key, variant] of Object.entries(resource.variants)) {
      for (const [state, data] of Object.entries(variant.states)) {
        assert.equal(
          data.parts[0].positions.length / 3,
          original.models[key].states[state].vertices,
        );

        assert.equal(data.parts[0].material, 'sharedassets0.assets:4');
        assert(data.parts[0].positions.every(Number.isFinite));
        assert(Math.max(...data.parts[0].indices) < data.parts[0].positions.length / 3);
      }
    }
  },
);

test(
  'original opened animation loops and the 0.6-second closing clip keeps its sealed endpoint',
  /** 检查全部原骨骼轨道匹配、真实封盖形变及非循环末帧，避免封好后突然重新打开。 */ () => {
    const { opened, closing } = resource.animations;
    const positions = new Float32Array(closing.frames[0].length);
    const normals = new Float32Array(positions.length);

    assert.equal(opened.sourceClipId, original.animation.opened.clipId);
    assert.equal(opened.duration, original.animation.opened.duration);
    assert.equal(opened.loop, true);
    assert.equal(closing.sourceClipId, original.animation.closing.clipId);
    assert.equal(closing.duration, original.animation.closing.duration);
    assert.equal(closing.loop, false);
    assert.equal(closing.sourceAnimatorId, original.animation.animatorId);
    assert.equal(closing.sourceControllerId, original.animation.controllerId);
    assert.equal(closing.matchedTracks, 21);
    assert.deepEqual(closing.unmatchedTracks, []);

    assert(
      closing.frames[0].some(
        /** 封盖必须来自原骨骼的真实位移，而非只交换两个静态容器。 */ (value, index) =>
          Math.abs(value - closing.frames.at(-1)[index]) > 0.1,
      ),
    );

    sampleCheckoutPackage(closing, 0, positions, normals);
    const first = [...positions];

    sampleCheckoutPackage(closing, closing.duration, positions, normals);
    const end = [...positions];

    assert.notDeepEqual(end, first);
    sampleCheckoutPackage(closing, 12, positions, normals);
    assert.deepEqual([...positions], end);
    sampleCheckoutPackage(opened, 0.13, positions, normals);
    const oneLoop = [...positions];

    sampleCheckoutPackage(opened, opened.duration + 0.13, positions, normals);
    assert.deepEqual([...positions], oneLoop);
    const snapshot = JSON.stringify(closing.frames);

    sampleCheckoutPackage(closing, 0.25, positions, normals);
    assert.equal(JSON.stringify(closing.frames), snapshot);
    assert([...normals].every(Number.isFinite));
  },
);

class PackageNode extends Node {
  listeners = new Map();

  /** 保存真实工厂的销毁监听，模拟 Creator 节点释放事件。 */
  on(event, listener) {
    this.listeners.set(event, listener);
  }

  /** 按真实节点生命周期发送销毁事件，确保动态网格由各实例独立释放一次。 */
  destroy() {
    if (this.destroyed) return;

    this.listeners.get('node-destroyed')?.();
    super.destroy();
  }
}

test(
  [
    'package instances animate independently and destroy their private ',
    'dynamic meshes without destroying shared geometry',
  ].join(''),
  /** 两台收银不能共享封盖姿态；离场顾客或临时结账销毁时必须释放其动态基础面与轮廓。 */ () => {
    const { RenderableFactory } = loadModule('rendering/RenderableFactory.ts', {
      ...cc,
      Node: PackageNode,
    });

    const checkoutModels = {};

    for (const [state, data] of Object.entries(resource.states)) {
      checkoutModels[state] = data.parts.map(
        /** 静态网格归资源层共享，测试确认销毁实例不会误删这些缓存。 */ (geometry) => ({
          mesh: makeMesh(geometry),
          outline: makeMesh(geometry),
          material: {},
        }),
      );
    }

    const factory = new RenderableFactory({
      checkoutData: resource,
      checkoutModels,
      outlineMat: {},
    });

    const first = factory.package();
    const second = factory.package();
    const firstPart = first.packageAnimations[0];
    const secondPart = second.packageAnimations[0];

    assert(firstPart);
    assert(secondPart);
    assert.notEqual(firstPart.dynamic.mesh, secondPart.dynamic.mesh);
    factory.animatePackage(first, 'closing', 0.1, 10);
    factory.animatePackage(second, 'closing', 0.5, 10);
    assert.notDeepEqual([...firstPart.positions], [...secondPart.positions]);
    const secondBefore = [...secondPart.positions];

    factory.animatePackage(first, 'packing', 0, 12);
    assert.deepEqual([...secondPart.positions], secondBefore);
    factory.setPackageClosed(first, true);
    assert.equal(first.openState.active, false);
    assert.equal(first.closedState.active, true);
    first.destroy();
    assert.equal(firstPart.dynamic.mesh.isValid, false);
    assert.equal(firstPart.dynamic.outline.isValid, false);
    assert.equal(secondPart.dynamic.mesh.isValid, true);
    assert.equal(checkoutModels.open[0].mesh.isValid, true);
    second.destroy();
    assert.equal(secondPart.dynamic.mesh.isValid, false);
    assert.equal(secondPart.dynamic.outline.isValid, false);
    assert.equal(checkoutModels.closed[0].mesh.isValid, true);
  },
);

test(
  [
    'both real store asset loaders select ordinary boxes and an explicit ',
    'sceneType4 retains the basket contract',
  ].join(''),
  /** 实际资源加载不能在大店只换锚点后又落回旧篮模型，也不删除原活动店的选择能力。 */ async () => {
    const { RenderAssets } = loadModule('rendering/RenderAssets.ts');

    for (const dataset of ['mm', 'mm/big-store1']) {
      const assets = new RenderAssets(dataset);

      await assets.loadAccessories();
      assert(assets.checkoutData.sourcePrefab.includes(':24370 '), dataset);
      assert.equal(assets.checkoutData.states.closed.parts[0].sourceMeshId, 879);
      assert.equal(assets.checkoutData.animations.closing.sourceClipId, 1063);
      assert(Object.keys(assets.checkoutData.cashiers).length > 0);
      assets.destroy();
    }

    const event = new RenderAssets('mm', 4);

    await event.loadAccessories();
    assert(event.checkoutData.sourcePrefab.includes(':24371 '));
    assert.deepEqual(JSON.parse(JSON.stringify(event.checkoutData.animations)), {});
    event.destroy();
  },
);
