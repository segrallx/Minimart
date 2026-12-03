import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { Game } from './Game.ts';
import { groundPadLocalOffset } from '../cocos-first/assets/scripts/rendering/PadPresentation.ts';

const require = createRequire(import.meta.url);
const { Mat4, Quat, Vec3 } = require('./helpers/rendering-harness.cjs');

const scene = JSON.parse(
  readFileSync(new URL('../cocos-first/assets/scenes/Store1201_Video.scene', import.meta.url)),
);

const definition = JSON.parse(
  readFileSync(
    new URL(
      '../cocos-first/assets/resources/mm/unity-egypt1201-video/level-definition.json',
      import.meta.url,
    ),
  ),
);

const padVisuals = JSON.parse(
  readFileSync(
    new URL('../cocos-first/assets/resources/mm/big-store1/pad-visuals.json', import.meta.url),
  ),
);

const pad = scene.find(
  /** 原生地贴身份由已保存组件决定，不依赖层级中的显示名称。 */
  (entry) => entry.unlockId === 'video-expansion',
);

const courtyard = scene.find(
  /** 找出同时保存初始区与未来区引用的原生院落组件。 */
  (entry) => entry.initialRegion && entry.futureRegion && entry.partition,
);

/** 递归组合真实保存的作者TRS，避免把局部位置误当世界高度来漏掉道路遮挡。 */
function worldMatrix(index) {
  const node = scene[index];
  const position = node._lpos || { x: 0, y: 0, z: 0 };
  const rotation = node._lrot || { x: 0, y: 0, z: 0, w: 1 };
  const scale = node._lscale || { x: 1, y: 1, z: 1 };

  const local = Mat4.fromRTS(
    new Mat4(),
    new Quat(rotation.x, rotation.y, rotation.z, rotation.w),
    new Vec3(position.x, position.y, position.z),
    new Vec3(scale.x, scale.y, scale.z),
  );

  return node._parent ? Mat4.multiply(new Mat4(), worldMatrix(node._parent.__id__), local) : local;
}

/** 原生层级的全部祖先都必须位于初始可见分支，不能依靠提前开放未来区来显示购买入口。 */
function ancestors(index) {
  const result = [];

  while (index !== undefined) {
    result.push(index);
    index = scene[index]._parent?.__id__;
  }

  return result;
}

test(
  'video expansion purchase anchor remains outside the hidden future region',
  /** 购买入口的父链与未来建筑隔离，原生显示状态正确，实际价格和前置引用保持不变。 */ () => {
    assert(pad && courtyard);
    const chain = ancestors(pad.node.__id__);

    assert(!chain.includes(courtyard.futureRegion.__id__));

    assert(
      chain.every(
        /** 当前锚点与祖先都保持启用，不能给隐藏祖先下的子节点单独active来假装修复。 */
        (index) => scene[index]._active !== false,
      ),
    );

    assert.equal(pad.cost, 200);
    assert.equal(scene[pad.node.__id__]._lpos.x, -2);
    assert.equal(scene[pad.node.__id__]._lpos.z, -5);

    const expansion = definition.stages.find(
      /** 原生入口与运行触发同步北移，不能只把金额图挪到另一处。 */
      (stage) => stage.id === 'video-expansion',
    );

    assert.equal(expansion.cost, pad.cost);
    assert.equal(expansion.z, 5);
    assert.equal(expansion.x, scene[pad.node.__id__]._lpos.x);

    assert.deepEqual(
      pad.prerequisites.map(
        /** 原生前置节点应继续指向真实布卷运输员，不因显隐调整而取消解锁条件。 */
        (reference) =>
          scene[reference.__id__]._components.map(
            /** 从被引用的原生地贴节点取得稳定业务ID。 */
            (component) => scene[component.__id__].unlockId,
          ),
      ),
      [['worker-3']],
    );
  },
);

test(
  'available expansion graphic is above the saved initial road surface',
  /** 复现地贴在Y0.10被Y0.15道路埋住的问题，要求当前保存锚点给实际绘制平面留出净空。 */ () => {
    const matrix = worldMatrix(pad.node.__id__);
    const offset = groundPadLocalOffset(padVisuals.runtimeLayout, false);
    const plane = Vec3.transformMat4(new Vec3(), new Vec3(...offset), matrix);

    const roadIndex = scene.findIndex(
      /** 初始道路是持久盒体，不能用未来区域隐藏来规避此遮挡检查。 */
      (node) => node._name === '初始东西主路短段',
    );

    assert(roadIndex >= 0);
    const road = worldMatrix(roadIndex);

    // 新入口北移至z5避免南墙遮挡金额，同时仍保留高于道路的绘制净空。
    assert.equal(-scene[pad.node.__id__]._lpos.z, 5);
    assert(plane.y >= 0.1999);

    let highest = -Infinity;

    for (const x of [-0.5, 0.5])
      for (const z of [-0.5, 0.5]) {
        const corner = Vec3.transformMat4(new Vec3(), new Vec3(x, 0.5, z), road);

        highest = Math.max(highest, corner.y);
      }

    assert(
      plane.y >= highest + 0.02,
      `扩张地贴平面Y=${plane.y}必须高于初始道路顶面Y=${highest}并保留0.02净空`,
    );
  },
);

test(
  'raising the authored graphic cannot bypass expansion availability or payment',
  /** 原生显示修正不改经营条件：未招聘运输员仍锁定，已开放但无钱也不能直接解锁。 */ () => {
    const game = new Game({ levelDefinition: definition });

    assert.equal(
      game.unlocks.find(
        /** 只检查本次故障对应扩张入口，不依赖其它关卡的地贴顺序。 */
        (entry) => entry.id === 'video-expansion',
      ).available,
      false,
    );

    game.state.hired.push('worker-4', 'cotton-mower');

    assert.equal(
      game.unlocks.find(
        /** 只完成前两个岗位仍不满足真实运输员前置。 */
        (entry) => entry.id === 'video-expansion',
      ).available,
      false,
    );

    game.state.hired.push('worker-3');

    const expansion = game.unlocks.find(
      /** 已满足招聘条件时地贴应可见，即使钱包尚不足以支付200。 */
      (entry) => entry.id === 'video-expansion',
    );

    assert.equal(expansion.available, true);
    assert.equal(expansion.remaining, 200);
    assert.equal(game.unlock('video-expansion'), false);
    assert(!game.state.unlockedStages.includes('video-expansion'));
  },
);
