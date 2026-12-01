import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';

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

const { RenderAssets } = loadModule('rendering/RenderAssets.ts');
const { RenderSpace } = loadModule('rendering/RenderSpace.ts');
const { StaticSceneRenderer } = loadModule('rendering/StaticSceneRenderer.ts');
const { PropRenderer } = loadModule('rendering/PropRenderer.ts');

const point = /** 把原始顶点通过指定矩阵转换为世界坐标，便于核对编辑器变换。 */ (matrix, value) =>
  Vec3.transformMat4(new Vec3(), new Vec3(...value), matrix);

const near = /** 比较三维点的距离，容许矩阵计算产生的微小浮点误差。 */ (a, b) =>
  assert(
    Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 0.0002,
    `${JSON.stringify(a)} != ${JSON.stringify(b)}`,
  );

test(
  [
    'world-baked animations follow independent authored leaf TRS without ',
    'hiding their transform parents',
  ].join(''),
  /** 验证独立叶节点的平移旋转缩放驱动烘焙动画，并在销毁时恢复原组件。 */ async () => {
    const assets = new RenderAssets();

    await assets.loadWorld();
    await assets.loadProps();

    const item = assets.propsData.items.find(
      /** 选取带采摘动画的番茄植株，覆盖可编辑道具的变换路径。 */ (item) =>
        item.name.startsWith('Plant_Tomato'),
    );

    const sourcePath = '/' + item.topology[0].sourcePath;

    const source = assets.sceneData.nodes.find(
      /** 从原场景查找道具的绑定节点，取得其原始变换基准。 */ (source) =>
        source.name === sourcePath,
    );

    // 同时加入非均匀缩放与原生旋转，验证一般矩阵求逆而非只覆盖平移。
    source.scale = [2, 0.7, 3];

    const original = Mat4.fromRTS(
      new Mat4(),
      new Quat(...source.rotation),
      new Vec3(...source.translation),
      new Vec3(...source.scale),
    );

    // 关卡预先转向后的源记录仍保留烘焙旋转，动态动画不能抵消这次作者旋转。
    source.extras = {
      ...source.extras,
      originalRotation: [...source.rotation],
      originalScale: [...source.scale],
    };

    const rebasedRotation = Quat.fromEuler(new Quat(), 0, 180, 0);

    source.rotation = [rebasedRotation.x, rebasedRotation.y, rebasedRotation.z, rebasedRotation.w];
    source.scale = [1.3, 1.1, 0.6];

    const scene = new Node('scene'),
      facility = new Node('edited facility'),
      leaf = new Node('edited source leaf');

    scene.addChild(facility);
    facility.addChild(leaf);

    facility.setRTS(
      Quat.fromEuler(new Quat(), 10, 63, 7),
      new Vec3(15, 4, -12),
      new Vec3(1.2, 0.8, 1.7),
    );

    leaf.setRTS(
      new Quat(...source.rotation),
      new Vec3(...source.translation),
      new Vec3(...source.scale),
    );

    const native = leaf.addComponent(MeshRenderer),
      mesh = makeMesh({ native: true });

    native.mesh = mesh;
    const unrelated = new Node('persistent editor locator');

    leaf.addChild(unrelated);

    const bindings = {
      getSourceNode: /** 只返回目标道具的编辑节点，模拟场景绑定查询。 */ (path) =>
        path === sourcePath ? leaf : null,
    };

    const space = new RenderSpace(scene, bindings),
      staticRenderer = new StaticSceneRenderer(assets, space),
      props = new PropRenderer(assets, space);

    staticRenderer.initialize();
    props.initialize();

    const prop = props.props.find(
      /** 定位当前道具的运行时动画实例，检查生成顶点与生命周期。 */ (prop) => prop.item === item,
    );

    const state = { player: { x: 0, z: 0 }, unlockedStages: ['tile1', 'tile2'] };

    const game = {
      station: /** 提供已启用且有库存的种植站点，使同步进入可见动画分支。 */ (id) => ({
        id,
        active: true,
        kind: 'plant',
        stock: 2,
      }),
    };

    const verify = /** 同步动画并对照叶节点世界矩阵，确认编辑变换生效且辅助子节点保留。 */ () => {
      props.sync(state, game, 1 / 60);
      staticRenderer.sync(state, game);
      const position = Array.from(prop.pose.positions[0].slice(0, 3));

      const expected = point(
        Mat4.multiply(new Mat4(), leaf.worldMatrix, Mat4.invert(new Mat4(), original)),
        position,
      );

      near(point(prop.renderers[0].mr.node.worldMatrix, position), expected);
      assert.equal(leaf.active, true);
      assert.equal(native.enabled, false);
      assert.equal(unrelated.active, true);
      assert(prop.authoredRoots[0].active);
    };

    verify();

    leaf.setPosition(
      source.translation[0] + 9,
      source.translation[1] + 5,
      source.translation[2] - 7,
    );

    leaf.setRotationFromEuler(17, -42, 23);
    leaf.setScale(0.9, 2.3, 0.4);
    verify();
    assert.strictEqual(native.mesh, mesh);
    props.destroy();
    staticRenderer.destroy();
    assert.equal(leaf.isValid, true);
    assert.equal(unrelated.isValid, true);
    assert.equal(native.enabled, true);
    assert.equal(leaf.children.length, 1, 'only runtime inverse hierarchy is destroyed');
    space.root.destroy();
    assets.destroy();
  },
);

test(
  [
    'unaltered native leaf transform cancels to the original baked pose, ',
    'including a rotated source',
  ].join(''),
  /** 验证未编辑叶节点时原始变换被抵消，烘焙顶点保持导出时的世界位置。 */ async () => {
    const assets = new RenderAssets();

    await assets.loadWorld();
    await assets.loadProps();

    const item = assets.propsData.items.find(
      /** 选择番茄动画作为原始旋转与缩放抵消的验证对象。 */ (item) =>
        item.name.startsWith('Plant_Tomato'),
    );

    const sourcePath = '/' + item.topology[0].sourcePath;

    const source = assets.sceneData.nodes.find(
      /** 找到对应场景源节点，为未编辑叶节点还原原始变换。 */ (source) =>
        source.name === sourcePath,
    );

    const scene = new Node('scene'),
      leaf = new Node('original leaf');

    scene.addChild(leaf);

    leaf.setRTS(
      new Quat(...source.rotation),
      new Vec3(...source.translation),
      new Vec3(...(source.scale || [1, 1, 1])),
    );

    const space = new RenderSpace(scene, {
      getSourceNode: /** 按资源路径绑定唯一叶节点，避免测试依赖额外隐藏父节点。 */ (path) =>
        path === sourcePath ? leaf : null,
    });

    const props = new PropRenderer(assets, space);

    props.initialize();

    const prop = props.props.find(
      /** 取得目标动画实例，逐点核对生成几何与原始烘焙位置。 */ (prop) => prop.item === item,
    );

    const vertex = Array.from(prop.pose.positions[0].slice(0, 3));

    near(point(prop.renderers[0].mr.node.worldMatrix, vertex), new Vec3(...vertex));
    props.destroy();
    space.root.destroy();
    assets.destroy();
  },
);
