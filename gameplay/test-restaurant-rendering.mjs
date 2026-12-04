import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';

const require = createRequire(import.meta.url);
const { loadModule, cc, Node, Vec3, Quat } = require('./helpers/rendering-harness.cjs');
const { InteractionTransferRenderer } = loadModule('rendering/InteractionTransferRenderer.ts');
const { RenderableFactory } = loadModule('rendering/RenderableFactory.ts');
const { StockRenderer } = loadModule('rendering/StockRenderer.ts');

/** 最小共享资源只验证本章槽位语义，不借用运行库存或改动其他场景。 */
function assets() {
  return {
    datasetRoot: 'mm/unity-egypt1201-video',
    slots: {},
    productData: {},
    coinMesh: {},
    sphere: {},
    productMaterials: {},
  };
}

/** 二十个作者槽必须各显示一件，静态货堆和投料动画均使用同一真实世界位置。 */
test('厨房满二十件全部可见且投料落点与作者槽一致', () => {
  const definition = JSON.parse(
    fs.readFileSync(
      new URL(
        '../cocos-first/assets/resources/mm/unity-egypt1201-video/level-definition.json',
        import.meta.url,
      ),
    ),
  );

  const kitchen = definition.stations.find(
    /** 直接核对正式作者编译数据，不用临时二十槽掩盖实际只有十二槽的问题。 */
    (station) => station.id === definition.restaurant.kitchenStationId,
  );

  const source = assets();
  const root = new Node('厨房世界');

  const renderer = new StockRenderer(
    source,
    { root },
    {
      /** 每件原料单独实例，缺少槽位就无法通过可见数量断言。 */
      product: (product) => new Node(product),
    },
  );

  const transfer = new InteractionTransferRenderer(source, {}, {}, { actors: new Map() }, {});

  kitchen.active = true;
  kitchen.stock = 0;
  kitchen.inputs = { tomato: 20, egg: 20 };
  renderer.sync({ stations: [kitchen] });

  for (const product of ['tomato', 'egg']) {
    const slots = kitchen.restaurantInputSlots[product];
    const nodes = renderer.stock.get(`${kitchen.id}:input:${product}`);

    assert.equal(slots.length, 20);

    assert.equal(
      nodes.filter(/** 统计真实原料节点显隐，库存数字本身不算可见证据。 */ (node) => node.active)
        .length,
      20,
    );

    assert.equal(
      new Set(
        slots.map(
          /** 同层格点或不同层高度必须可区分，不能把额外货物重叠在最后一槽。 */ (slot) =>
            slot.position.join(','),
        ),
      ).size,
      20,
    );

    assert.deepEqual(transfer.stationPose(kitchen, product, 19, true).position, slots[19].position);

    assert.deepEqual(
      [nodes[19].position.x, nodes[19].position.y, nodes[19].position.z],
      slots[19].position,
    );
  }

  kitchen.inputs = { tomato: 24, egg: 21 };
  renderer.sync({ stations: [kitchen] });
  assert.deepEqual(kitchen.inputs, { tomato: 24, egg: 21 });
});

/** 保存后的世界原料槽不能再次套设施差量，投料落点须与静态原料堆一致。 */
test('餐馆交接读取分别保存的双原料世界槽并保留旋转缩放', () => {
  const renderer = new InteractionTransferRenderer(assets(), {}, {}, { actors: new Map() }, {});

  const kitchen = {
    id: 'video-kitchen',
    kind: 'machine',
    restaurantInputSlots: {
      tomato: [{ position: [-52, 2, -16], scale: [1, 2, 1], rotation: [0, 0, 0, 1] }],
      egg: [{ position: [-44, 2, -16], scale: [1, 1, 1], rotation: [0, 0, 0, 1] }],
    },
  };

  assert.deepEqual(renderer.stationPose(kitchen, 'tomato', 0, true).position, [-52, 2, -16]);
  assert.deepEqual(Array.from(renderer.stationPose(kitchen, 'tomato', 0, true).scale), [1, 2, 1]);
  assert.deepEqual(renderer.stationPose(kitchen, 'egg', 0, true).position, [-44, 2, -16]);
});

/** 背包混有原料时，领取动画和常驻大餐仍落同一手前槽，不飞回棉花背负槽。 */
test('餐盘交接终点与原料背负分开且成品节点可被同类转移找到', () => {
  const source = assets();
  const renderer = new InteractionTransferRenderer(source, {}, {}, { actors: new Map() }, {});
  const plain = { id: 'player', role: 'player', x: 0, z: 0, yaw: 0, inventory: ['meal'] };
  const mixed = { ...plain, inventory: ['tomato', 'egg', 'meal'] };

  assert.deepEqual(renderer.actorPose(plain, 0, 'meal'), renderer.actorPose(mixed, 2, 'meal'));
  assert(renderer.actorPose(plain, 0, 'meal').position[2] < 0);
  const factory = new RenderableFactory(source);
  const meal = factory.product('meal');

  assert.equal(meal.name, 'meal');
  assert(meal.children.length > 5);
});

/** 商品桥接必须引用真实持久贴图，不能把导出元数据旧源名交给运行时加载。 */
test('餐馆番茄鸡蛋沿用实际存在的MiniMart商品调色板', async () => {
  const texturePaths = [];

  const customCC = {
    ...cc,
    resources: {
      /** 对真实资源路径做存在性检查，再由既有测试资源层返回纹理替身。 */
      load(name, Type, callback) {
        if (Type === cc.Texture2D) {
          const file = new URL(
            '../cocos-first/assets/resources/' + name.replace(/\/texture$/, '.png'),
            import.meta.url,
          );

          assert(fs.existsSync(file), '运行纹理不存在：' + name);
          texturePaths.push(name);
        }

        cc.resources.load(name, Type, callback);
      },
    },
  };

  const { RenderAssets } = loadModule('rendering/RenderAssets.ts', customCC);
  const source = new RenderAssets('mm/unity-egypt1201-video');

  const egypt = JSON.parse(
    fs.readFileSync(
      new URL('../cocos-first/assets/resources/mm/unity-egypt1201/products.json', import.meta.url),
      'utf8',
    ),
  );

  source.productData = { ...egypt.products };
  await source.loadProductParts(egypt, 'mm/unity-egypt1201');
  const originalCoffinParts = source.productParts.goldCoffin;
  const originalCoffinMaterial = originalCoffinParts[0].material;
  const originalCoffinData = source.productData.goldCoffin;

  await source.loadRestaurantProducts();
  assert.equal(texturePaths.at(-1), 'mm/products-palette/texture');
  assert(source.productParts.tomato.length > 0);
  assert(source.productParts.egg.length > 0);
  assert(originalCoffinParts.length > 0);
  assert.equal(source.productParts.goldCoffin, originalCoffinParts);
  assert.equal(source.productParts.goldCoffin[0].material, originalCoffinMaterial);
  assert.equal(source.productData.goldCoffin, originalCoffinData);
});

/** 建立有真实世界矩阵的持物和餐盘节点，交接测试不依赖假库存作为目标。 */
function restaurantTransferFixture() {
  const source = assets();
  const root = new Node('餐馆世界');
  const playerNode = new Node('玩家');
  const carry = new Node('持物');
  const customerNode = new Node('外带客');
  const customerCarry = new Node('顾客端盘');

  root.addChild(playerNode);
  root.addChild(customerNode);
  playerNode.addChild(carry);
  customerNode.addChild(customerCarry);
  playerNode.setPosition(-65.5, 0, -30);
  customerNode.setPosition(-64, 0, -30);
  const factory = new RenderableFactory(source);
  const meal = factory.product('meal');

  carry.addChild(meal);
  meal.setPosition(0, 2.5, 1.7);

  source.presentation = {
    anchors: { customer: { hand: [{ position: [0, 2.36, 1.45], matrix: [1, 0, 0] }] } },
  };

  const player = { node: playerNode, role: 'player', carry, yaw: Math.PI };
  const customer = { node: customerNode, role: 'customer', carry: customerCarry, yaw: Math.PI };

  const actors = {
    actors: new Map([
      ['player', player],
      ['takeaway', customer],
    ]),
    /** 用节点世界矩阵采样真实手部位置，目标顾客移动时交接终点应跟随。 */
    actorPoint(actor, local) {
      const world = Vec3.transformMat4(new Vec3(), new Vec3(...local), actor.node.worldMatrix);

      return [world.x, world.y, world.z];
    },
  };

  const renderer = new InteractionTransferRenderer(source, { root }, factory, actors, {
    stock: new Map(),
  });

  const state = {
    time: 0,
    money: 37,
    player: { id: 'player', x: -65.5, z: 30, yaw: Math.PI, inventory: [] },
    customers: [],
    stations: [],
  };

  renderer.beforeSync(0);
  renderer.sync(state);

  return { root, renderer, state, meal, customerNode, customerCarry, factory };
}

/** 丢弃只让已扣掉的物料短弧入桶并销毁，不能建立库存、重复扣包或动钱包。 */
test('垃圾桶物料飞行从真实持物到桶内，末端销毁且金币不会入桶', () => {
  const fixture = restaurantTransferFixture();
  const { renderer, state, meal } = fixture;
  const before = JSON.stringify(state);
  const sourcePosition = meal.worldPosition;

  renderer.feedback({
    type: 'restaurant-discard',
    product: 'meal',
    time: 0,
    from: state.player,
    to: { x: -69, y: 2.4, z: 30 },
  });

  const transfer = renderer.transfers[0];

  assert.equal(transfer.kind, 'discard');
  assert.equal(transfer.destination.kind, 'discard');

  assert.deepEqual(Array.from(transfer.from.position), [
    sourcePosition.x,
    sourcePosition.y,
    sourcePosition.z,
  ]);

  assert.deepEqual(Array.from(transfer.destination.fallback.position), [-69, 2.4, -30]);
  state.time = 0.175;
  renderer.sync(state);
  const flight = transfer.node;

  assert(flight.active);
  assert(flight.position.y > 2.4);
  state.time = 0.35;
  renderer.sync(state);
  assert.equal(renderer.transfers.length, 0);
  assert.equal(flight.isValid, false);
  state.time = 0;
  assert.equal(JSON.stringify(state), before);

  renderer.feedback({
    type: 'restaurant-discard',
    product: 'cash',
    time: 0,
    from: state.player,
    to: { x: -69, y: 2.4, z: 30 },
  });

  assert.equal(renderer.transfers.length, 0);
});

/** 外带交付从玩家端盘位置到顾客手中，离场客仍持原餐盘，不出现假收银纸箱。 */
test('外带餐盘交接跟随顾客手部且不改变支付金额或模拟背包', () => {
  const { renderer, state, factory, customerCarry, customerNode } = restaurantTransferFixture();
  const customerMeal = factory.product('meal');

  customerCarry.addChild(customerMeal);
  customerMeal.setPosition(0, 2.36, 1.45);

  const customer = {
    id: 'takeaway',
    x: -64,
    z: 30,
    yaw: Math.PI,
    basket: ['meal'],
    phase: 'restaurant-pay',
  };

  const before = JSON.stringify({ player: state.player, money: state.money, customer });

  renderer.feedback({
    type: 'restaurant-takeaway',
    product: 'meal',
    time: 0,
    from: state.player,
    to: customer,
  });

  const transfer = renderer.transfers[0];

  assert.equal(transfer.destination.kind, 'actor');
  assert.equal(transfer.destination.id, customer.id);
  assert.equal(transfer.product, 'meal');
  customerNode.setPosition(-62, 0, -30);
  state.time = 0.15;
  renderer.sync(state);
  assert.equal(customerMeal.active, false);
  assert.equal(JSON.stringify({ player: state.player, money: state.money, customer }), before);
});
