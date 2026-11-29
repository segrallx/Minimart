import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { loadModule, Node, makeMesh } = require('./helpers/rendering-harness.cjs');
const { RenderAssets } = loadModule('rendering/RenderAssets.ts');
const { RenderableFactory } = loadModule('rendering/RenderableFactory.ts');
const { RenderSpace } = loadModule('rendering/RenderSpace.ts');
const { StaticSceneRenderer } = loadModule('rendering/StaticSceneRenderer.ts');
const { PropRenderer } = loadModule('rendering/PropRenderer.ts');
const { sourceFacilityId } = loadModule('rendering/RenderPrimitives.ts');

const productData = JSON.parse(
  readFileSync(
    new URL('../cocos-first/assets/resources/mm/big-store1/products.json', import.meta.url),
  ),
);

test(
  'Big store products retain native submeshes and cannot fall back to primitive boxes',
  /** 验证新目录里的每个真实商品都按原子网格实例化，资源遗漏时明确拒绝占位盒子。 */
  async () => {
    const assets = new RenderAssets('mm/big-store1');

    assets.productData = productData.products;
    await assets.loadProductParts(productData);
    const factory = new RenderableFactory(assets);

    for (const [id, product] of Object.entries(productData.products)) {
      const node = factory.product(id);

      assert.equal(node.name, id);
      assert.equal(node.children.length, product.submeshes.length * 2);
      assert.equal(assets.productParts[id].length, product.submeshes.length);
      assert(product.positions.length > 0, id);
      assert(product.indices.length > 0, id);
    }

    assert.throws(
      /** 模拟错误商品标识，确保新店不会悄悄退化成通用几何。 */
      () => factory.product('missing-native-product'),
      /Missing original product geometry/,
    );

    assets.destroy();
  },
);

test(
  'Big full source paths keep same-named stations in different sections independent',
  /** 验证显式设施、完整根路径和路径边界优先于旧短名，避免跨区同名模型始终常开。 */
  () => {
    const roots = {
      '/BigMart01/Section_1/Machine_Blender': 'section1-blender',
      '/BigMart01/Section_2/Machine_Blender': 'section2-blender',
    };

    assert.equal(sourceFacilityId('/PROGRESS MANAGER/Machine_Blender/model'), 'blender');

    assert.equal(
      sourceFacilityId('/BigMart01/Section_1/Machine_Blender/model', undefined, roots),
      'section1-blender',
    );

    assert.equal(
      sourceFacilityId('/BigMart01/Section_2/Machine_Blender/model', undefined, roots),
      'section2-blender',
    );

    assert.equal(
      sourceFacilityId('/BigMart01/Section_1/Machine_BlenderExtra/model', undefined, roots),
      null,
    );

    assert.equal(
      sourceFacilityId('/PROGRESS MANAGER/Machine_Blender/model', { facilityId: null }, roots),
      null,
    );

    const assets = new RenderAssets('mm/big-store1');
    const space = new RenderSpace(new Node('scene'));

    assets.sceneData = { nodes: [] };
    assets.sceneMeshes = [];
    assets.groundMesh = makeMesh({ positions: [], indices: [] });
    assets.groundMaterial = assets.white;

    for (const [sourceRoot, facilityId] of Object.entries(roots)) {
      assets.sceneData.nodes.push({
        name: sourceRoot + '/model',
        mesh: -1,
        extras: { facilityId, sourceRoot },
      });
    }

    assets.sceneData.nodes.push({
      name: '/BigMart01/Section_2/S2_Expansion_1/floor',
      mesh: -1,
      extras: {
        facilityId: null,
        initiallyActive: false,
        activationStageIds: ['expand-from-A', 'expand-from-B'],
      },
    });

    const renderer = new StaticSceneRenderer(assets, space);

    renderer.initialize();

    renderer.sync(
      { player: { x: 0, z: 0 }, unlockedStages: [] },
      {
        /** 只启用第一区的同名机器，检查第二分区的节点仍被关闭。 */
        station: (id) => ({ active: id === 'section1-blender' }),
      },
    );

    assert.equal(renderer.sourceNodes[0].node.active, true);
    assert.equal(renderer.sourceNodes[1].node.active, false);
    assert.notEqual(renderer.sourceNodes[0].node.parent, renderer.sourceNodes[1].node.parent);
    assert.equal(renderer.sourceNodes[2].node.active, false);

    renderer.sync(
      { player: { x: 0, z: 0 }, unlockedStages: ['expand-from-B'] },
      {
        /** 扩建完成后仍保持第二分区机器未购买，核对两个开关独立生效。 */
        station: (id) => ({ active: id === 'section1-blender' }),
      },
    );

    assert.equal(renderer.sourceNodes[2].node.active, true);
    assert.equal(renderer.sourceNodes[1].node.active, false);
    renderer.destroy();
    assets.destroy();
  },
);

test(
  'Big production props select each exported controller clip instead of old station-name rules',
  /** 验证新奶酪机与水泵使用各自真实片段，原站名分支不会覆盖导出的动作元数据。 */
  () => {
    const actions = [];
    const renderer = new PropRenderer({}, {});

    renderer.props.push({
      stationId: 'Machine_Mozzarella',
      node: new Node('mozzarella'),
      authoredRoots: [],
      renderers: [],
      item: { idleClip: 'machine_idle', workClip: 'machine_work' },
      clipTime: 0,
      pose: {
        update: /** 记录实际选中的片段，核对生产状态切换。 */ (action) => actions.push(action),
      },
    });

    const station = { active: true, kind: 'processor', processing: true };

    const game = {
      station: /** 返回新店的奶酪加工站，不沿用旧 mill 或 cow 标识。 */ () => station,
    };

    renderer.sync({}, game, 0.1);
    station.processing = false;
    renderer.sync({}, game, 0.1);
    assert.deepEqual(actions, ['machine_work', 'machine_idle']);
  },
);

test(
  'Big dual-input stock and flight targets use the exported product slot groups',
  /** 验证牛奶与咖啡袋使用各自原槽位，并且普通首店的旧烤箱规则保持兼容。 */
  () => {
    const { productInputGroup } = loadModule('rendering/StockRenderer.ts');
    const milk = { name: 'Mat_Input', productId: 'milk', objectType: 12, slots: [{ x: 1 }] };

    const coffeeBag = {
      name: 'Mat_Input_2',
      productId: 'coffeeBag',
      objectType: 20,
      slots: [{ x: 2 }],
    };

    const entry = { inputGroups: [milk, coffeeBag] };
    const station = { id: 'Machine_LatteMachine' };

    assert.equal(productInputGroup(entry, station, 'milk', 12), milk);
    assert.equal(productInputGroup(entry, station, 'coffeeBag', 20), coffeeBag);

    const legacy = { inputGroups: [{ name: 'Mat_Input_1' }, { name: 'Mat_Input_2' }] };

    assert.equal(productInputGroup(legacy, { id: 'oven' }, 'flour').name, 'Mat_Input_2');
    assert.equal(productInputGroup(legacy, { id: 'oven' }, 'egg').name, 'Mat_Input_1');
  },
);

test(
  'Big checkout reuses package geometry while loading all five native cashier anchors',
  /** 验证五个新收银台的取箱锚点都可用，避免共享旧店两台柜台导致新店结账动画缺失。 */
  async () => {
    const assets = new RenderAssets('mm/big-store1');

    await assets.loadAccessories();
    const { CheckoutRenderer } = loadModule('rendering/CheckoutRenderer.ts');
    const space = new RenderSpace(new Node('scene'));
    const renderer = new CheckoutRenderer(assets, space, {}, new RenderableFactory(assets));

    assert.equal(Object.keys(assets.checkoutData.cashiers).length, 5);
    assert(assets.checkoutData.states.open.parts.length > 0);

    for (const id of [
      'CashierDesk',
      'CashierDesk2',
      'CashierDesk3',
      'CashierDesk4',
      'CashierDesk5',
    ]) {
      const pose = renderer.anchorPose(id);

      assert(pose, id);
      assert.equal(pose.position.length, 3);
      assert(Number.isFinite(pose.rotation.w));
    }

    assert(renderer.anchorPose('cashierA') == null);
    assets.destroy();
  },
);

test(
  'explicit worker job roles survive original uppercase station identifiers',
  /** 验证原岗位名称大小写不会改变员工模型与工作动作，显式职责优先于旧字符串推断。 */
  () => {
    const { characterRole, characterAction } = loadModule('CharacterPresentation.ts');

    assert.equal(
      characterRole({ role: 'worker', jobRole: 'cashier', jobId: 'Worker01' }),
      'worker2',
    );

    assert.equal(characterRole({ role: 'worker', jobRole: 'shelf', jobId: 'Worker02' }), 'worker1');

    assert.equal(
      characterAction(
        { role: 'worker', jobRole: 'cashier', jobId: 'Worker01', working: true },
        false,
      ),
      'Work_Cashier',
    );

    assert.equal(characterRole({ role: 'worker', jobId: 'cashierA' }), 'worker2');

    assert.equal(
      characterRole({ role: 'worker', jobRole: 'feed', visualRole: 'worker3', jobId: 'Worker_17' }),
      'worker3',
    );

    assert.equal(
      characterRole({ role: 'worker', jobRole: 'feed', visualRole: 'worker4', jobId: 'Worker_18' }),
      'worker4',
    );
  },
);

test(
  'real Big dataset loads all resources and synchronizes native delivery separately from roadside stock',
  /** 实载完整新店资源，核对新旧外观门、原配送车出回程和独立车厢库存能共同工作。 */
  async () => {
    const definition = JSON.parse(
      readFileSync(
        new URL(
          '../cocos-first/assets/resources/mm/big-store1/level-definition.json',
          import.meta.url,
        ),
      ),
    );

    const { Game } = loadModule('Game.ts');
    const { SceneView } = loadModule('SceneView.ts');
    const game = new Game({ levelDefinition: definition });
    const view = new SceneView(new Node('scene'), undefined, 'mm/big-store1');

    await view.load();
    await view.loadCharacters();
    await view.loadProps();
    await view.loadAccessories();
    assert.equal(Object.keys(view.assets.productParts).length, 17);
    assert.equal(view.propRenderer.props.length, 64);

    game.state.unlockedStages = definition.stages.map(
      /** 打开所有原扩建门，让渲染核验只关注设施与车辆自身状态。 */
      (stage) => stage.id,
    );

    for (const station of game.state.stations) {
      station.active = true;
      station.stock = station.product ? Math.min(2, station.capacity) : 0;
    }

    const truck = game.station('DeliveryTruck_Cola');

    truck.deliveryPhase = 'departure';
    truck.deliveryPhaseClock = 1.5;
    truck.deliveryLoad = 8;
    game.state.time = 10;
    view.sync(game.state, game);

    const prop = view.propRenderer.props.find(
      /** 找到新外观配送车的动态实例，核对其独立动画与货槽。 */
      (entry) => entry.stationId === truck.id,
    );

    assert.equal(prop.item.delivery.bodyAnimatorId, 31433);
    assert.equal(prop.item.delivery.cargoAnimatorId, 31537);
    assert.equal(prop.renderers.length, 2);
    assert.equal(prop.node.active, true);
    assert.equal(view.stockRenderer.props, view.propRenderer);
    const cargo = view.stockRenderer.stock.get(truck.id + ':truck')[0];
    const movingSlot = view.propRenderer.deliverySlots.get(truck.id)[0];
    const expectedSlot = view.space.point(truck.id, movingSlot.position);

    assert(
      Math.hypot(
        cargo.worldPosition.x - expectedSlot[0],
        cargo.worldPosition.y - expectedSlot[1],
        cargo.worldPosition.z - expectedSlot[2],
      ) < 0.0001,
    );

    assert.equal(
      view.stockRenderer.stock.get(truck.id + ':truck').filter(
        /** 仅统计仍在车厢显示的货物，路边商品另用独立索引。 */
        (node) => node.active,
      ).length,
      8,
    );

    for (const source of view.staticRenderer.sourceNodes) {
      if (source.extras?.runtimeVisible === false)
        assert.equal(source.node.active, false, source.name);
    }

    truck.deliveryPhase = 'producing';
    game.state.time += 0.1;
    view.sync(game.state, game);
    assert.equal(prop.node.active, false);
    assert.equal(view.stockRenderer.stock.get(truck.id + ':truck')[0].active, false);
    assert.equal(view.stockRenderer.stock.get(truck.id)[0].active, true);

    truck.deliveryPhase = 'return';
    truck.deliveryPhaseClock = 1.5;
    game.state.time += 0.1;
    view.sync(game.state, game);
    assert.equal(prop.node.active, true);
    assert.equal(view.stockRenderer.stock.get(truck.id + ':truck')[0].active, true);
    view.destroy();
  },
);

test(
  'native delivery delays and circular easing preserve departure and return endpoints',
  /** 核对原半秒延迟、两秒车程及循环外显隐，不把生产时钟误当车辆移动时长。 */
  () => {
    const { deliveryMotion } = loadModule('DeliveryPresentation.ts');

    const props = JSON.parse(
      readFileSync(
        new URL('../cocos-first/assets/resources/mm/big-store1/props.json', import.meta.url),
      ),
    );

    const item = props.items.find(
      /** 精确选择原配送车元数据，缓动和位移来自 APK 提取值。 */
      (item) => item.stationId === 'DeliveryTruck_Cola',
    );

    const data = item.delivery;

    assert.equal(data.departureTween.easeEnum, 20);
    assert.equal(data.returnTween.easeEnum, 21);
    assert.equal(data.returnAnimationRate, -10);

    assert(
      Math.abs(
        deliveryMotion(data, { deliveryPhase: 'departure', deliveryPhaseClock: 0.5 }).offset[0],
      ) < 1e-10,
    );

    const middle = deliveryMotion(data, { deliveryPhase: 'departure', deliveryPhaseClock: 1.5 });

    assert(Math.abs(middle.offset[0] - data.awayVector[0] * (1 - Math.sqrt(0.75))) < 0.0001);

    assert.equal(
      deliveryMotion(data, { deliveryPhase: 'departure', deliveryPhaseClock: 2.5 }).offset[0],
      data.awayVector[0],
    );

    assert.equal(
      deliveryMotion(data, { deliveryPhase: 'return', deliveryPhaseClock: 0.5 }).offset[0],
      data.awayVector[0],
    );

    assert(
      Math.abs(
        deliveryMotion(data, { deliveryPhase: 'return', deliveryPhaseClock: 2.5 }).offset[0],
      ) < 1e-10,
    );

    assert.equal(deliveryMotion(data, { deliveryPhase: 'producing' }).visible, false);
    assert.equal(deliveryMotion(data, { deliveryPhase: 'ready' }).moving, false);
  },
);
