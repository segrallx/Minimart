import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';

const require = createRequire(import.meta.url);
const { loadModule, cc } = require('./helpers/rendering-harness.cjs');
const { InteractionTransferRenderer } = loadModule('rendering/InteractionTransferRenderer.ts');
const { RenderableFactory } = loadModule('rendering/RenderableFactory.ts');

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
