import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { Game, resolveLevelDefinition } from './Game.ts';
import { transformRenderPoint } from '../cocos-first/assets/scripts/level/LevelDefinition.ts';

const require = createRequire(import.meta.url);

const {
  loadModule,
  Node,
  MeshRenderer,
  Mat4,
  Quat,
  Vec3,
  makeMesh,
} = require('./helpers/rendering-harness.cjs');

const { SceneView } = loadModule('SceneView.ts');

const sceneData = JSON.parse(
  readFileSync(new URL('../cocos-first/assets/resources/mm/scene.json', import.meta.url)),
);

const near =
  /** 以空间容差比较坐标或缩放，兼容矩阵运算的浮点误差并保留失败说明。 */
  (actual, expected, message = '') =>
    assert(
      Math.hypot(
        ...actual.map(/** 逐轴计算位置差，供空间距离容差断言使用。 */ (v, i) => v - expected[i]),
      ) < 0.0001,
      `${message}: ${actual} != ${expected}`,
    );

const vector = /** 将引擎向量转换为数组，统一编辑器变换的断言输入。 */ (p) => [p.x, p.y, p.z];

const delta = Mat4.fromRTS(
  new Mat4(),
  Quat.fromEuler(new Quat(), 0, 90, 0),
  new Vec3(11, 4, -7),
  new Vec3(2, 1.5, 3),
);

const matrix = Mat4.toArray([], delta);

const definition = resolveLevelDefinition({
  facilityTransforms: { tomato1: matrix, tomatoShelf: matrix, cashierA: matrix },
});

const scene = new Node('scene');

const source = sceneData.nodes.find(
  /** 定位原始番茄货架来源节点，为保留编辑器原生网格的断言建立绑定。 */
  (node) => node.name.includes('/Shelf02_Tomato/'),
);

const bound = new Node('authored native source');

scene.addChild(bound);
bound.setPosition(123, 7, -67);
bound.setRotationFromEuler(0, 37, 0);
bound.setScale(1.2, 0.8, 0.9);

const nativeRenderer = bound.addComponent(MeshRenderer),
  nativeMesh = makeMesh({ native: true }),
  nativeMaterial = { native: true };

nativeRenderer.mesh = nativeMesh;
nativeRenderer.sharedMaterials = [nativeMaterial];

const buildAnchor = new Node('authored build pad'),
  hireAnchor = new Node('authored hire pad');

scene.addChild(buildAnchor);
scene.addChild(hireAnchor);
buildAnchor.setPosition(17, 6, 9);
buildAnchor.setRotationFromEuler(0, 25, 0);
buildAnchor.setScale(2, 1, 3);
hireAnchor.setPosition(31, 8, 10);
hireAnchor.setScale(0.7, 0.9, 1.3);

const facilities = new Map(
  ['tomato1', 'tomatoShelf', 'cashierA'].map(
    /** 为每个测试设施创建独立节点，模拟编辑器中已有的设施层级。 */
    (id) => [id, new Node(id)],
  ),
);

let bindingReads = 0;

const bindings = {
  /** 仅为匹配的原始资源路径返回编辑器节点，避免绑定到其他来源物件。 */
  getSourceNode: (path) => (path === source.name ? bound : null),
  /** 读取设施节点并统计访问次数，以检测逐帧重复扫描绑定的开销。 */
  getFacilityNode: (id) => {
    bindingReads++;

    return facilities.get(id) || null;
  },
  /** 返回编辑器设施变换并统计读取次数，用于验证静态布局缓存。 */
  getFacilityDelta: () => {
    bindingReads++;

    return delta;
  },
  /** 按标记用途返回独立的建造或雇佣节点，保留两者各自的编辑器变换。 */
  getMarkerNode: (id, kind) =>
    id === 'cashierA' ? (kind === 'hire' ? hireAnchor : buildAnchor) : null,
};

const view = new SceneView(scene, bindings);

await view.load();
await view.loadCharacters();
await view.loadProps();
await view.loadAccessories();
const game = new Game({ config: { maxCustomers: 0 }, levelDefinition: definition });

game.station('tomato1').active = true;
game.station('tomatoShelf').active = true;
game.station('tomatoShelf').stock = 3;
game.station('tomato1').stock = 2;
game.station('cashierA').active = true;
game.state.player.y = 6;
view.sync(game.state, game);

test(
  [
    'Editor native static MeshRenderer and authored TRS are retained rather ',
    'than reconstructed at APK coordinates',
  ].join(''),
  /** 验证原生网格和编辑器已保存的位移缩放保持原样，并核对运行时物件数量。 */
  () => {
    assert.strictEqual(nativeRenderer.mesh, nativeMesh);
    near(vector(bound.position), [123, 7, -67]);
    near(vector(bound.scale), [1.2, 0.8, 0.9]);
    assert.equal(view.sourceNodes.length, 117);
    assert.equal(view.props.length, 22);
    assert.equal(view.puffs.length, 32);
    assert.equal(view.actors.size, 1);
  },
);

test(
  [
    'original stock slots and world-baked animated geometry receive the full ',
    'authored matrix once',
  ].join(''),
  /** 验证库存槽和已烘焙动画几何只接收一次设施完整变换，而玩家不受该变换影响。 */
  () => {
    const slot = view.slots.tomatoShelf.inputSlots[0],
      stock = view.stock.get('tomatoShelf')[0];

    near(vector(stock.worldPosition), transformRenderPoint(matrix, slot.position), 'stock');

    const prop = view.props.find(
        /** 定位番茄设施动画物件，以核对其局部顶点到世界坐标的变换结果。 */
        (p) => p.stationId === 'tomato1',
      ),
      local = Array.from(prop.pose.positions[0].slice(0, 3)),
      world = Vec3.transformMat4(new Vec3(), new Vec3(...local), prop.node.worldMatrix);

    near(vector(world), transformRenderPoint(matrix, local), 'baked prop');
    const player = view.actors.get('player');

    near(
      vector(player.node.worldPosition),
      [game.state.player.x, 6, -game.state.player.z],
      'actor Game point must not receive facility delta',
    );
  },
);

test(
  [
    'resolved cash locations are not transformed twice;',
    ' bill geometry, layer axis and 32bit indices remain correct',
  ].join(''),
  /** 验证现金坐标不被二次变换，大批量网格使用三十二位索引且静态帧复用缓存。 */
  () => {
    game.state.cashPickups = Array.from(
      { length: 410 },
      /** 生成足以跨越十六位索引上限的现金实例，覆盖大额现金堆叠边界。 */
      (_, index) => ({
        id: 'bill' + index,
        cashierId: 'cashierA',
        value: 1,
        age: 1,
      }),
    );

    game._cashSlotLayout(game.station('cashierA'));
    view.sync(game.state, game);

    const batch = view.cashBatches.get('cashierA'),
      part = batch.parts[0],
      cash = game.state.cashPickups[0],
      sourceCash = view.accessories.assets.cash,
      p = sourceCash.positions,
      rotated = [p[2], p[1], -p[0]],
      translated = transformRenderPoint(matrix, rotated),
      origin = transformRenderPoint(matrix, [0, 0, 0]),
      expected = [
        cash.x + translated[0] - origin[0],
        cash.y + translated[1] - origin[1],
        -cash.z + translated[2] - origin[2],
      ],
      actual = Vec3.transformMat4(
        new Vec3(),
        new Vec3(...part.geometry.positions.slice(0, 3)),
        batch.node.worldMatrix,
      );

    near(vector(actual), expected, 'cash vertex');
    assert(part.geometry.indices32 instanceof Uint32Array);
    assert(part.geometry.verticesPerBill * 410 > 65535);

    const last = game.state.cashPickups.at(-1),
      arrival = view.checkoutRenderer.cashArrivalSlot(game.station('cashierA'), 409);

    near(
      [arrival.x, arrival.y, arrival.z],
      [last.x, last.y, last.z],
      'cash landing matches authored stack axis',
    );

    const mesh = part.mesh,
      updates = part.mesh.updates,
      reads = bindingReads;

    for (let i = 0; i < 60; i++) {
      game.state.time += 1 / 60;
      view.sync(game.state, game);
    }

    assert.strictEqual(part.mesh, mesh);
    assert.equal(part.mesh.updates, updates, 'unchanged cash does not upload');

    assert.equal(
      bindingReads,
      reads,
      'static layout does not rescan components each animation frame',
    );
  },
);

test(
  [
    'checkout anchors follow the facility while construction and hire ',
    'markers retain separate authored TRS',
  ].join(''),
  /** 验证结账锚点跟随设施，而建造和雇佣标记保持独立编辑器变换。 */
  () => {
    const pose = view.checkoutRenderer.anchorPose('cashierA');

    near(pose.position, transformRenderPoint(matrix, view.checkoutData.cashiers.cashierA.position));

    view.markerRenderer.sync(game.state, {
      unlocks: [{ id: 'cashierA', cost: 4, x: 0, z: 0, available: true, complete: false }],
      jobs: [{ id: 'cashierA', cost: 30, x: 0, z: 0, available: true, complete: false }],
    });

    assert.equal(view.markers.size, 2);
    assert.strictEqual(view.markers.get('cashierA'), buildAnchor);
    assert.strictEqual(view.markers.get('job:cashierA'), hireAnchor);
    near(vector(buildAnchor.position), [17, 6, 9]);
    near(vector(buildAnchor.scale), [2, 1, 3]);
    near(vector(hireAnchor.position), [31, 8, 10]);
    near(vector(hireAnchor.scale), [0.7, 0.9, 1.3]);
  },
);

test(
  'legacy logical or empty slots keep asset TRS while authored visual slots use world TRS once',
  /** 覆盖旧逻辑槽、空数组与新作者视觉槽三种输入，货物显示及飞行端点必须采用同一坐标规则。 */
  () => {
    const { StockRenderer, authoredVisualStockSlots } = loadModule('rendering/StockRenderer.ts');
    const { InteractionTransferRenderer } = loadModule('rendering/InteractionTransferRenderer.ts');
    const base = game.station('tomatoShelf');
    const assetSlot = view.slots.tomatoShelf.inputSlots[0];

    for (const inputSlots of [[], [{ x: 123, y: 9, z: 81 }]]) {
      const station = { ...base, inputSlots, stock: 1 };
      const renderer = new StockRenderer(view.assets, view.space, view.factory);

      assert.equal(authoredVisualStockSlots(station), undefined);
      renderer.sync({ stations: [station] });

      near(
        vector(renderer.stock.get(station.id)[0].worldPosition),
        transformRenderPoint(matrix, assetSlot.position),
        'legacy slots retain original asset transform',
      );

      const transfer = new InteractionTransferRenderer(
        view.assets,
        view.space,
        view.factory,
        view.actorRenderer,
        renderer,
      );

      near(
        transfer.stationPose(station, 'tomato', 0, false).position,
        transformRenderPoint(matrix, assetSlot.position),
        'legacy flight endpoint matches stock mesh',
      );

      renderer.destroy();
    }

    const rotation = Quat.fromEuler(new Quat(), 0, 23, 0);

    const authoredSlot = {
      position: [123, 9, -81],
      rotation: [rotation.x, rotation.y, rotation.z, rotation.w],
      scale: [0.5, 0.7, 0.9],
    };

    const station = { ...base, inputSlots: [authoredSlot], stock: 1 };
    const renderer = new StockRenderer(view.assets, view.space, view.factory);

    renderer.sync({ stations: [station] });
    const mesh = renderer.stock.get(station.id)[0];

    assert.strictEqual(mesh.parent, view.space.root);
    near(vector(mesh.worldPosition), authoredSlot.position, 'authored world slot is not doubled');
    near(vector(mesh.scale), authoredSlot.scale, 'authored scale is not multiplied by facility');

    const transfer = new InteractionTransferRenderer(
      view.assets,
      view.space,
      view.factory,
      view.actorRenderer,
      renderer,
    );

    const pose = transfer.stationPose(station, 'tomato', 0, false);

    near(pose.position, authoredSlot.position, 'authored flight endpoint matches displayed stock');
    near(pose.scale, authoredSlot.scale, 'authored flight scale matches displayed stock');

    near(
      [pose.rotation.x, pose.rotation.y, pose.rotation.z, pose.rotation.w],
      authoredSlot.rotation,
      'authored flight rotation is already in world space',
    );

    renderer.destroy();
  },
);

test(
  [
    'destroying runtime rendering releases only runtime objects and restores ',
    'the persistent Editor material',
  ].join(''),
  /** 验证销毁仅释放运行时物件，并恢复持久编辑器节点的材质和变换。 */
  () => {
    view.destroy();
    assert(bound.isValid);
    assert(nativeMesh.isValid);
    assert.strictEqual(nativeRenderer.sharedMaterials[0], nativeMaterial);
    near(vector(bound.position), [123, 7, -67]);
    assert(!view.root.isValid);
  },
);
