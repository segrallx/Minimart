import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { loadModule, Node, Quat, Vec3 } = require('./helpers/rendering-harness.cjs');
const { RenderAssets } = loadModule('rendering/RenderAssets.ts');
const { RenderableFactory } = loadModule('rendering/RenderableFactory.ts');
const { StockRenderer } = loadModule('rendering/StockRenderer.ts');
const { InteractionTransferRenderer } = loadModule('rendering/InteractionTransferRenderer.ts');

/** 每次读取当前已保存资源，避免专项用内置抬高坐标掩盖作者槽没有落盘。 */
function readResource(relative) {
  return JSON.parse(readFileSync(new URL('../cocos-first/assets/' + relative, import.meta.url)));
}

/** 沿原生父链恢复完整变换，鸡窝缩放和盖板局部高度不能只看节点中心。 */
function sceneNodes(scene) {
  const cache = new Map();

  /** 仅构建变换层，不启动Creator或实例化场景脚本及业务。 */
  function get(index) {
    if (cache.has(index)) return cache.get(index);

    const source = scene[index];
    const node = new Node(source._name);

    cache.set(index, node);

    if (source._parent) get(source._parent.__id__).addChild(node);

    const position = source._lpos || { x: 0, y: 0, z: 0 };
    const rotation = source._lrot || { x: 0, y: 0, z: 0, w: 1 };
    const scale = source._lscale || { x: 1, y: 1, z: 1 };

    node.setPosition(position.x, position.y, position.z);
    node.setRotation(new Quat(rotation.x, rotation.y, rotation.z, rotation.w));
    node.setScale(scale.x, scale.y, scale.z);

    return node;
  }

  return get;
}

/** 收集指定设施下全部后代，禁止把相邻鸡窝同名槽拿来替代当前引用。 */
function descendants(scene, index) {
  const result = [index];

  for (const child of scene[index]._children || [])
    result.push(...descendants(scene, child.__id__));

  return result;
}

/** 用模型八角顶点计算世界高度范围，覆盖完整缩放和旋转而非手填中心高度。 */
function heightBounds(node, bounds) {
  const heights = [];

  for (const x of [bounds[0][0], bounds[1][0]])
    for (const y of [bounds[0][1], bounds[1][1]])
      for (const z of [bounds[0][2], bounds[1][2]])
        heights.push(Vec3.transformMat4(new Vec3(), new Vec3(x, y, z), node.worldMatrix).y);

  return [Math.min(...heights), Math.max(...heights)];
}

/** 比较引擎向量与保存的坐标，允许父链矩阵计算产生的极小浮点误差。 */
function nearPosition(actual, expected) {
  assert(Math.hypot(actual.x - expected[0], actual.y - expected[1], actual.z - expected[2]) < 1e-6);
}

/** 读取鸡窝原GLB三角面；黄巢底UV已由其内嵌原调色板实采为RGB(237,237,107)。 */
function yellowNestFloor() {
  const bytes = readFileSync(
    new URL('../cocos-first/assets/editor-models/level1-editable.glb', import.meta.url),
  );

  const length = bytes.readUInt32LE(12);
  const gltf = JSON.parse(bytes.subarray(20, 20 + length));
  const binary = bytes.subarray(28 + length);
  const meta = readResource('editor-models/level1-editable.glb.meta');
  const primitive = gltf.meshes[meta.subMetas['0e3aa'].userData.gltfIndex].primitives[0];

  /** 按原访问器步长解码顶点与索引，不能用手填的推荐槽坐标替代模型范围。 */
  function accessor(index) {
    const value = gltf.accessors[index];
    const view = gltf.bufferViews[value.bufferView];
    const components = { SCALAR: 1, VEC2: 2, VEC3: 3 }[value.type];

    const format = { 5126: 'readFloatLE', 5123: 'readUInt16LE', 5125: 'readUInt32LE' }[
      value.componentType
    ];

    const size = value.componentType === 5123 ? 2 : 4;
    const stride = view.byteStride || components * size;
    const offset = (view.byteOffset || 0) + (value.byteOffset || 0);

    return Array.from(
      { length: value.count },
      /** 每个访问器元素保留自己的分量，不把交错顶点缓冲误读成连续数组。 */ (_, item) =>
        Array.from(
          { length: components },
          /** 每个索引或坐标按原二进制类型读取。 */ (_, component) =>
            binary[format](offset + item * stride + component * size),
        ),
    );
  }

  const vertices = accessor(primitive.attributes.POSITION);
  const uvs = accessor(primitive.attributes.TEXCOORD_0);
  const indices = accessor(primitive.indices).flat();
  const triangles = [];

  for (let index = 0; index < indices.length; index += 3) {
    const triangle = indices.slice(index, index + 3);

    if (
      triangle.every(
        /** 只接受真实淡黄巢底，棕色投料坑和白鸡网格不能充当目标平面。 */ (vertex) =>
          Math.abs(uvs[vertex][0] - 0.154569) < 1e-6 && Math.abs(uvs[vertex][1] - 0.035052) < 1e-6,
      )
    )
      triangles.push(
        triangle.map(/** 保留原顶点供完整作者矩阵转换。 */ (vertex) => vertices[vertex]),
      );
  }

  assert(triangles.length > 0, '原鸡窝必须包含已核对的淡黄色巢底');

  return triangles;
}

/** 垂直投影必须落在真实巢底三角形内部，包围盒相交不足以证明鸡蛋摆在黄色巢中。 */
function aboveTriangle(point, triangle) {
  const [a, b, c] = triangle;
  const denominator = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z);

  if (Math.abs(denominator) < 1e-9) return false;

  const u = ((b.z - c.z) * (point.x - c.x) + (c.x - b.x) * (point.z - c.z)) / denominator;
  const v = ((c.z - a.z) * (point.x - c.x) + (a.x - c.x) * (point.z - c.z)) / denominator;

  return u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6;
}

/** 原生槽、基础定义和资源槽必须共同升高，使真实鸡蛋底部高于盖板而不是埋进地面。 */
test('三组十八个原生存蛋槽与正式资源一致，原鸡蛋完整露在盖板上方', () => {
  const definition = readResource('resources/mm/unity-egypt1201-video/level-definition.json');
  const slots = readResource('resources/mm/unity-egypt1201-video/interaction-slots.json');
  const scene = readResource('scenes/Store1201_Video.scene');
  const egg = readResource('resources/mm/products.json').products.egg;
  const getNode = sceneNodes(scene);
  const yellowTriangles = yellowNestFloor();

  assert(egg.bounds[0][1] < -0.6, '专项必须使用枢轴位于蛋中心的原鸡蛋几何');

  for (const id of definition.restaurant.eggStationIds) {
    const facility = scene.find(
      /** 稳定设施身份绑定原生作者父节点，不凭名称或数组次序猜测鸡窝。 */
      (entry) => entry.stationId === id && entry.baselinePosition,
    );

    assert(facility, id + '缺少原生设施引用');
    const indices = descendants(scene, facility.node.__id__);

    const nestIndex = indices.find(
      /** 取同一组原生模型，避免套用邻窝或未经缩放旋转的原始顶点。 */
      (index) => scene[index]._name === 'MiniMart原生鸡窝',
    );

    assert.notEqual(nestIndex, undefined);

    const floor = yellowTriangles.map(
      /** 鸡窝原模型的完整变换决定黄色巢底实际落点。 */ (triangle) =>
        triangle.map(
          /** 每个顶点都通过实际模型父链，不能只平移设施中心。 */ (vertex) =>
            Vec3.transformMat4(new Vec3(), new Vec3(...vertex), getNode(nestIndex).worldMatrix),
        ),
    );

    const pointAuthors = [];

    for (const index of indices)
      for (const component of scene[index]._components || []) {
        const author = scene[component.__id__];

        if (author.kind === 'outputSlots') pointAuthors.push(author);
      }

    pointAuthors.sort(/** 库存与取货飞行按同一原生槽序排列。 */ (a, b) => a.index - b.index);

    const station = definition.stations.find(
      /** 对照当前鸡窝真实定义，不以备用槽覆盖缺失数据。 */ (entry) => entry.id === id,
    );

    assert.equal(pointAuthors.length, 6, id + '必须保留六个独立原生槽');
    assert.equal(station.outputSlots.length, 6);
    assert.equal(slots[id].outputSlots.length, 6);

    const coverIndex = indices.find(
      /** 盖板仍沿用鸡窝子节点缩放，必须计算它真正的顶面。 */
      (index) => scene[index]._name === '自然产蛋 · 关闭原番茄投料坑',
    );

    assert.notEqual(coverIndex, undefined, id + '缺少原生盖板');

    const coverTop = heightBounds(getNode(coverIndex), [
      [-0.5, -0.5, -0.5],
      [0.5, 0.5, 0.5],
    ])[1];

    for (const [index, author] of pointAuthors.entries()) {
      const point = getNode(author.node.__id__);
      const saved = station.outputSlots[index];
      const resource = slots[id].outputSlots[index];

      assert.equal(author.index, index);
      assert(Math.abs(point.worldPosition.y - 1.3) < 1e-6, id + '存蛋槽必须在Creator保存升高');
      nearPosition(point.worldPosition, saved.position);
      nearPosition(point.worldPosition, resource.position);

      assert(
        floor.some(
          /** 每一粒都须落在黄色巢底，而非只保证整堆中心靠近鸡窝。 */
          (triangle) => aboveTriangle(point.worldPosition, triangle),
        ),
        `${id}第${index + 1}蛋未落在原模型黄色巢底`,
      );

      assert.equal(saved.y, saved.position[1]);
      assert.equal(resource.y, resource.position[1]);
      const eggNode = new Node('按真实槽摆放原鸡蛋');

      eggNode.setPosition(...saved.position);
      eggNode.setRotation(new Quat(...saved.rotation));
      eggNode.setScale(...saved.scale);
      const eggBottom = heightBounds(eggNode, egg.bounds)[0];

      assert(eggBottom > coverTop + 0.05, `${id}第${index + 1}蛋仍被盖板埋住`);
      assert(eggBottom > 0, id + '不能把蛋的一半埋在地面以下');
    }
  }
});

/** 用原商品工厂与正式槽执行显隐，不创建业务库存，且世界槽不能再次继承设施偏移。 */
test('真实库存零一六蛋逐槽可见，取蛋飞行与常驻库存使用同一世界姿态', async () => {
  const definition = readResource('resources/mm/unity-egypt1201-video/level-definition.json');
  const source = new RenderAssets('mm/unity-egypt1201-video');

  await source.loadRestaurantProducts();
  source.slots = readResource('resources/mm/unity-egypt1201-video/interaction-slots.json');
  const root = new Node('存蛋表现专项');
  let facilityReads = 0;

  const space = {
    root,
    /** 若错误使用设施父节点，额外偏移会使世界槽断言失败并暴露重复变换。 */
    facilityRoot() {
      facilityReads++;
      const node = new Node('不应再应用的设施差量');

      root.addChild(node);
      node.setPosition(100, 4, 100);

      return node;
    },
  };

  const factory = new RenderableFactory(source);
  const renderer = new StockRenderer(source, space, factory);

  const transfer = new InteractionTransferRenderer(
    source,
    space,
    factory,
    { actors: new Map() },
    renderer,
  );

  for (const id of definition.restaurant.eggStationIds) {
    const station = structuredClone(
      definition.stations.find(
        /** 每组独立库存仅用专项夹具数量验证渲染，不冒充自然经营或修改正式定义。 */
        (entry) => entry.id === id,
      ),
    );

    station.active = true;

    for (const amount of [0, 1, 6, 1, 0, 6]) {
      station.stock = amount;
      const before = JSON.stringify(station);

      renderer.sync({ stations: [station] });
      const nodes = renderer.stock.get(id);

      assert.equal(
        nodes.filter(/** 统计真实商品节点，不只检查库存数字。 */ (node) => node.active).length,
        amount,
      );

      for (const [index, node] of nodes.entries()) {
        if (!node.active) continue;

        assert.equal(node.parent, root);
        assert(node.children.length > 0, '必须实例化原鸡蛋网格，空Node不能代表可见货物');
        nearPosition(node.worldPosition, station.outputSlots[index].position);
        const pose = transfer.stationPose(station, 'egg', index, false);

        nearPosition(node.worldPosition, pose.position);
      }

      assert.equal(JSON.stringify(station), before);
    }

    const lastEgg = renderer.stock.get(id)[5];
    const lastPosition = lastEgg.worldPosition;

    station.stock = 5;

    transfer.feedback({
      type: 'pickup',
      time: 0,
      product: 'egg',
      from: station,
      to: { id: 'player', role: 'player', x: 0, z: 0, yaw: 0, inventory: ['egg'] },
    });

    nearPosition(lastPosition, transfer.transfers.at(-1).from.position);
    renderer.sync({ stations: [station] });
    assert.equal(lastEgg.active, false);
    assert.equal(station.stock, 5);
  }

  assert.equal(facilityReads, 0, '原生世界蛋槽不再套用设施差量');
  renderer.destroy();
  transfer.destroy();
});
