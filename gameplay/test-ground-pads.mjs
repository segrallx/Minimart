import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import {
  groundPadKey,
  groundPadRemaining,
  groundPadScale,
  groundPadLocalOffset,
  groundAmountScale,
  groundPadVisible,
  groundPadLockText,
  groundPadDescriptor,
} from '../cocos-first/assets/scripts/rendering/PadPresentation.ts';
import * as presentation from '../cocos-first/assets/scripts/rendering/PadPresentation.ts';
import * as videoPresentation from '../cocos-first/assets/scripts/VideoPresentation.ts';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const original = JSON.parse(
  readFileSync(
    new URL('../cocos-first/assets/resources/mm/pad-visuals.json', import.meta.url),
    'utf8',
  ),
);

test(
  '两张新店即使共用原角色模型，也从各自地编数据根读取地贴图文',
  /** 防止 archiveLayout 将西葫芦、橄榄及本店招聘入口误映射到普通首店。 */
  async () => {
    const MarkerRenderer = loadRenderer();

    for (const datasetRoot of ['mm/store03', 'mm/store13']) {
      const renderer = new MarkerRenderer(
        {
          datasetRoot,
          archiveLayout: true,
          /** 原平面生成与数据根选择互不影响，复用真实构造函数的加载流程。 */
          mesh(geometry) {
            return geometry;
          },
        },
        { root: new NodeStub('本关世界') },
      );

      await Promise.resolve();
      assert.equal(renderer.source.loadedRoot, datasetRoot);
      renderer.destroy();
    }
  },
);

test(
  '新两店按原生开关使用旧金额地贴，并保留原角框几何和独立目标映射',
  /** 核对完整关卡资源及包内默认；十字店不能被全局新版开关强行套上缺失设施图文。 */
  () => {
    for (const number of ['03', '13']) {
      const root = `../cocos-first/assets/resources/mm/store${number}/`;
      const data = JSON.parse(readFileSync(new URL(root + 'pad-visuals.json', import.meta.url)));

      const definition = JSON.parse(
        readFileSync(new URL(root + 'level-definition.json', import.meta.url)),
      );

      assert.equal(data.visualMode, 'legacy-amount');
      assert.equal(data.nativeVisualActivation.apkDefaultEnabled, false);
      assert.equal(data.legacyGeometry.sourceMesh, 'sharedassets1.assets:764');
      assert.equal(data.legacyGeometry.positions.length, 248 * 3);
      assert.equal(data.legacyGeometry.colors.length, 248 * 4);
      assert.equal(data.legacyGeometry.uvs.length, 248 * 2);

      assert.equal(
        Object.keys(data.padDescriptors).length,
        definition.stages.length + definition.jobs.length,
      );

      for (const [kind, pads] of [
        ['build', definition.stages],
        ['hire', definition.jobs],
      ]) {
        for (const pad of pads) {
          const key = kind === 'hire' ? `job:${pad.id}` : pad.id;
          const descriptor = data.padDescriptors[key];

          assert(descriptor, key);
          assert.equal(descriptor.hasVisualBlockedGround, pad.hasVisualBlockedGround);

          if (descriptor.icon) assert(data.sprites[descriptor.icon], key);
          else assert.equal(descriptor.nativeVisualFieldsEmpty, true, key);

          if (kind === 'hire') assert(descriptor.sourceClass.includes('Worker'), key);
        }
      }
    }
  },
);

test(
  'Big 店内地贴与城市建筑分离，原 Section 锁定态可见但不冒充可收款地贴',
  /** 核对真实导出的 124 店内描述、17 世界建筑清单和 Section 名，覆盖原节点别名回溯。 */
  () => {
    const big = JSON.parse(
      readFileSync(
        new URL('../cocos-first/assets/resources/mm/big-store1/pad-visuals.json', import.meta.url),
        'utf8',
      ),
    );

    assert.equal(Object.keys(big.padDescriptors).length, 124);
    assert.equal(big.excludedWorldMapComponents.length, 17);

    assert.deepEqual(big.sectionNames, {
      1: 'Produce',
      2: 'General',
      3: 'Pizzeria',
      4: 'Cafe',
    });

    for (const descriptor of Object.values(big.padDescriptors)) {
      assert(big.sprites[descriptor.icon], descriptor.sourcePadPath);
      assert.equal(typeof descriptor.hasVisualBlockedGround, 'boolean');
    }

    const nodeName = 'Mat_Activate_Fridge01_Water';
    const descriptor = groundPadDescriptor(big, 'job:custom-runtime-key', `/BigMart01/${nodeName}`);

    assert.equal(descriptor.sourceClass, 'ShelfFridgeController');
    assert.equal(descriptor.title, 'Water Bottle\nFridge');

    const locked = {
      id: nodeName,
      cost: 25,
      visible: true,
      available: false,
      lockedBySection: true,
      sectionGate: { sectionId: 1, expansionId: 3 },
    };

    assert.equal(groundPadVisible(locked), true);
    assert.equal(groundPadLockText(locked, big.sectionNames), 'Produce\nLevel 3');
    assert.equal(groundPadVisible({ ...locked, visible: false }), false);
    assert.equal(groundPadVisible({ ...locked, complete: true }), false);
    assert.equal(groundPadVisible({ id: 'old', cost: 2, available: false }), false);
    assert.equal(groundPadLockText({ ...locked, lockedBySection: false }), '');
  },
);

test(
  '分区开放时即使余额不变也重绘解锁外观，不额外播放付款回弹',
  /** 验证 visible 与 available 的区别，并检查仅锁定条件变化不会触发额外费用动画。 */
  async () => {
    const MarkerRenderer = loadRenderer();
    const anchor = new NodeStub('Section 锁定地贴');

    const renderer = new MarkerRenderer(
      {
        datasetRoot: 'mm/big-store1',
        /** 提供原平面几何，门槛变化不应重建或挪动作者锚点。 */
        mesh(geometry) {
          return geometry;
        },
      },
      {
        root: new NodeStub('世界'),
        bindings: {
          /** 将动态地贴绑定到固定作者节点以检查原显隐行为。 */
          getMarkerNode() {
            return anchor;
          },
        },
      },
    );

    await Promise.resolve();

    const pad = {
      id: 'tomato1',
      name: 'Section 条件',
      cost: 20,
      remaining: 20,
      x: 0,
      z: 0,
      visible: true,
      available: false,
      lockedBySection: true,
      sectionGate: { sectionId: 1, expansionId: 3 },
    };

    const game = { unlocks: [pad], jobs: [] };
    const state = { time: 1 };

    renderer.sync(state, game);

    const record = renderer.records.get('tomato1');

    assert(record);
    assert.equal(renderer.source.loadedRoot, 'mm/big-store1');
    assert.equal(record.texture.draws[0][3].lockedBySection, true);
    assert.equal(record.changedAt, -Infinity);
    pad.lockedBySection = false;
    pad.available = true;
    state.time = 2;
    renderer.sync(state, game);
    assert.equal(record.texture.draws.length, 2);
    assert.equal(record.texture.draws[1][3].lockedBySection, false);
    assert.equal(record.changedAt, -Infinity);
    renderer.destroy();
  },
);

/** 用轻量节点替身检查作者锚点、生命周期和纹理销毁，不模拟引擎渲染结果。 */
class NodeStub {
  children = [];
  active = true;
  scale = [2, 3, 4];
  position = [9, 8, 7];
  destroyed = false;

  /** 保留名字以便检查地贴类型不会串用锚点。 */
  constructor(name) {
    this.name = name;
  }

  /** 只记录子节点，父节点变换应完全保留。 */
  addChild(node) {
    this.children.push(node);
  }

  /** 记录实际视觉缩放，验证创建和退出端点。 */
  setScale(...values) {
    this.scale = values;
  }

  /** 只允许新建锚点设置默认位置。 */
  setPosition(...values) {
    this.position = values;
  }

  /** 标记释放，便于检查隐退时长。 */
  destroy() {
    this.destroyed = true;
  }
}

/** 在无图形设备测试中提供与真实异步资源一致的就绪边界。 */
class SourceStub {
  data = original;

  /** 保留异步完成，以发现渲染器提前访问未载入资源的错误。 */
  async load(datasetRoot) {
    this.loadedRoot = datasetRoot;
  }
}

/** 记录按需绘制与释放次数，确保付款不造成逐帧资源重建。 */
class TextureStub {
  material = {};
  draws = [];
  destroyed = false;

  /** 用原参数记录每次纹理更新。 */
  draw(...values) {
    this.draws.push(values);
  }

  /** 标记纹理释放，测试每块地贴都有明确所有权。 */
  destroy() {
    this.destroyed = true;
  }
}

/** 从实际渲染器源码载入模块，仅替换图形设备依赖。 */
function loadRenderer() {
  const source = readFileSync(
    new URL('../cocos-first/assets/scripts/rendering/MarkerRenderer.ts', import.meta.url),
    'utf8',
  );

  const compiled = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
  });

  const exports = {};

  vm.runInNewContext(compiled.outputText, {
    exports,
    console,
    /** 仅为当前模块提供依赖，保持受测业务源码完整。 */
    require(path) {
      if (path === 'cc')
        return {
          Node: NodeStub,
          /** 对齐 Creator 严格检查，释放后或已排队销毁的替身都不得恢复作者节点。 */
          isValid: (value, strict = false) =>
            value != null &&
            value.isValid !== false &&
            (!strict || (!value.destroyed && !value.toDestroy)),
        };

      if (path === './PadPresentation') return presentation;

      if (path === './GroundPadTexture')
        return { GroundPadTextureSource: SourceStub, GroundPadTexture: TextureStub };

      if (path === './RenderPrimitives')
        return {
          /** 创建带有原位置的视觉节点，供锚点保持与释放测试使用。 */
          createShape(name, mesh, material, position) {
            const node = new NodeStub(name);

            node.position = position;

            return node;
          },
        };

      throw new Error(path);
    },
  });

  return exports.MarkerRenderer;
}

test(
  '原锁定视觉只显示锁和 Section 等级，解除门槛后恢复原设施与价格',
  /** 使用真实纹理绘制分支核对内容切换，图形设备仅记录上传，不替代主线程画面核验。 */
  () => {
    const source = readFileSync(
      new URL('../cocos-first/assets/scripts/rendering/GroundPadTexture.ts', import.meta.url),
      'utf8',
    );

    const compiled = ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
    });

    const exports = {};

    vm.runInNewContext(compiled.outputText, {
      exports,
      /** 只加载真实纯表现规则，构造函数与设备资源不在此分支测试中执行。 */
      require(path) {
        return path === './PadPresentation'
          ? presentation
          : path === '../VideoPresentation'
            ? videoPresentation
            : {};
      },
    });

    const big = JSON.parse(
      readFileSync(
        new URL('../cocos-first/assets/resources/mm/big-store1/pad-visuals.json', import.meta.url),
        'utf8',
      ),
    );

    const texture = Object.create(exports.GroundPadTexture.prototype);
    const draws = [];

    texture.source = { data: big };
    texture.canvas = { width: 512, height: 780 };

    texture.context = {
      /** 清理画布本身不承载经营状态，只记录实际内容绘制调用。 */
      clearRect() {},
    };

    texture.texture = {
      /** 记录真正绘制分支在结束时执行一次上传。 */
      uploadData() {
        draws.push('upload');
      },
    };

    texture.drawBackground = /** 记录原九宫格底图的绘制位置。 */ () => draws.push('background');
    texture.drawSprite = /** 记录锁或设施的真实原图键。 */ (key) => draws.push(['sprite', key]);
    texture.drawText = /** 记录原生格式拼接后的文字内容。 */ (text) => draws.push(['text', text]);

    texture.drawAmount = /** 锁定分支不得执行金额绘制。 */ (amount) =>
      draws.push(['amount', amount]);

    const pad = {
      id: 'Mat_Activate_Fridge01_Water',
      cost: 25,
      lockedBySection: true,
      sectionGate: { sectionId: 1, expansionId: 3 },
    };

    texture.draw(pad.id, 25, '原名称', pad);

    assert.deepEqual(draws, [
      'background',
      ['sprite', 'icon-lock'],
      ['text', 'Produce\nLevel 3'],
      'upload',
    ]);

    draws.length = 0;
    texture.draw(pad.id, 25, '原名称', { ...pad, lockedBySection: false });

    assert(
      draws.some(
        /** 解锁后金额重新显示，但未改变其原值。 */ (entry) =>
          entry[0] === 'amount' && entry[1] === '25',
      ),
    );

    assert(
      !draws.some(
        /** 解锁后不应保留锁的图标。 */ (entry) =>
          entry[0] === 'sprite' && entry[1] === 'icon-lock',
      ),
    );

    draws.length = 0;
    texture.source = { data: { ...big, visualMode: 'legacy-amount' } };
    texture.draw(pad.id, 13, '不得显示的新标题', pad);
    assert.deepEqual(draws, [['amount', '13'], 'upload']);
  },
);

test(
  '原生挡地物分支将植株地贴置于木槽之上，普通地贴保持原高度与深度遮挡',
  /** 根据 APK 原布尔字段恢复精确抬升，不隐藏原木槽或把地贴改成全场置顶。 */
  () => {
    assert.equal(original.padDescriptors.tomato1.hasVisualBlockedGround, true);
    const raised = groundPadLocalOffset(original.runtimeLayout, true);
    const normal = groundPadLocalOffset(original.runtimeLayout, false);

    assert(Math.abs(raised[1] + 0.08 - 1.1) < 1e-6);
    assert(Math.abs(normal[1] + 0.08 - 0.1) < 1e-6);
    assert(Math.abs(raised[2] + 0.1) < 1e-6);
    assert(raised[1] + 0.08 > 1.005865, '地贴高于原 plant_Box01 的最高木边');
    assert(Math.abs(raised[1] - normal[1] - 1) < 1e-7, '只增加 native 规定的一单位');
  },
);

test(
  'APK 新地贴采用原九宫格、白设施图标与原始出入场节拍',
  /** 核对关键资源与 native 参数，避免退化成自己绘制的八个立体角。 */
  () => {
    assert.equal(original.runtimeLayout.background.spriteKey, 'bg-levelUp');
    assert(original.runtimeLayout.background.pixelsPerUnit > 0);
    assert(Math.abs(original.runtimeLayout.width - 6.53) < 1e-5);
    assert(Math.abs(original.runtimeLayout.height - 9.95) < 1e-5);
    assert.equal(original.timing.spawnScaleSeconds, 0.25);
    assert(Math.abs(original.timing.completionScaleToZeroSeconds - 0.15) < 1e-6);
    assert.equal(original.runtimeLayout.colorsChangeOnPayment, false);

    for (const key of ['tomatoShelf', 'tomato1', 'eggShelf', 'chicken1', 'tile1', 'job:cashierA']) {
      const descriptor = original.padDescriptors[key];

      assert(descriptor, key);
      assert(original.sprites[descriptor.icon]?.dataUri.startsWith('data:image/png;base64,'), key);
    }
  },
);

test(
  '余额、招聘键及出入场边界不会修改付款状态',
  /** 检查部分付款、无钱状态和短反馈端点，不把余额不足错误转换成锁定。 */
  () => {
    assert.equal(groundPadKey({ id: 'cashierA', kind: 'hire' }), 'job:cashierA');
    assert.equal(groundPadKey({ id: 'cashierA', kind: 'build' }), 'cashierA');
    const pad = { id: 'tomato1', cost: 10, paid: 6, available: true };

    assert.equal(groundPadRemaining(pad), 4);
    assert.equal(pad.paid, 6);
    assert.equal(groundPadRemaining({ ...pad, remaining: 3 }), 3);
    assert.equal(groundPadScale(0, 0, null, original.timing), 0);
    assert.equal(groundPadScale(0.25, 0, null, original.timing), 1);
    assert.equal(groundPadScale(1, 0, 1, original.timing), 1);
    assert.equal(groundPadScale(2, 0, 1, original.timing), 0);
    assert.equal(groundAmountScale(1, 0, 0.15), 1);
    assert(groundAmountScale(0.075, 0, 0.15) > 1);
  },
);

test(
  '平铺地贴保留 Editor 完整变换，按需重绘并在 native 隐退后释放纹理',
  /** 用实际同步器验证付款、缺钱、完成和退出过程不会积累网格或改动作者节点。 */
  async () => {
    const MarkerRenderer = loadRenderer();
    const anchor = new NodeStub('作者地贴');
    const root = new NodeStub('世界');

    const assets = {
      /** 保留原始几何作为共享资源，检查地贴确实只有一个面。 */
      mesh(geometry) {
        return geometry;
      },
    };

    const renderer = new MarkerRenderer(assets, {
      root,
      bindings: {
        /** 返回唯一作者节点，让测试捕捉意外设置父节点位置或缩放。 */
        getMarkerNode() {
          return anchor;
        },
      },
    });

    await Promise.resolve();

    const game = {
      unlocks: [{ id: 'tomato1', name: '番茄田', cost: 10, remaining: 10, x: 16, z: -25 }],
      jobs: [],
    };

    const state = { time: 0, money: 0 };

    renderer.sync(state, game);
    const record = renderer.records.get('tomato1');

    assert.deepEqual(anchor.scale, [2, 3, 4]);
    assert.deepEqual(anchor.position, [9, 8, 7]);
    assert.equal(record.texture.draws.length, 1);
    assert(Math.abs(record.visual.position[1] + 0.08 - 1.1) < 1e-6);
    assert(Math.abs(record.visual.position[2] + 0.1) < 1e-6);
    state.time = 1;
    renderer.sync(state, game);
    assert.equal(record.texture.draws.length, 1);
    game.unlocks[0].remaining = 7;
    state.time = 1.1;
    renderer.sync(state, game);
    assert.equal(record.texture.draws.length, 2);
    assert.equal(record.texture.draws[1][1], 7);
    assert(anchor.active);
    game.unlocks[0].complete = true;
    state.time = 1.2;
    renderer.sync(state, game);
    assert.equal(record.texture.destroyed, false);
    state.time = 1.4;
    renderer.sync(state, game);
    assert.equal(record.texture.destroyed, true);
    assert.equal(anchor.active, false);
    assert.equal(renderer.records.size, 0);
    renderer.destroy();
    assert.deepEqual(anchor.scale, [2, 3, 4]);
  },
);
