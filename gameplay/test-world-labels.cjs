const fs = require('fs'),
  vm = require('vm'),
  assert = require('assert/strict');

const ts = require(
  [
    '/Applications/Cocos/Creator/3.8.6/CocosCreator.app/Contents/Resources/',
    'app.asar.unpacked/node_modules/typescript/lib/typescript.js',
  ].join(''),
);

const source = fs.readFileSync(
  require('path').join(__dirname, '../cocos-first/assets/scripts/MiniMart.ts'),
  'utf8',
);

const compiled = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2020,
    module: ts.ModuleKind.CommonJS,
    experimentalDecorators: true,
  },
  reportDiagnostics: true,
});

assert.equal(compiled.diagnostics.length, 0);

let creates = 0,
  srcWrites = 0,
  textWrites = 0,
  styleWrites = 0,
  events = [];

class El {
  /** 建立可统计分配与写入的 DOM 替身，用于检查标签是否重复创建。 */
  constructor(tag) {
    creates++;
    this.tag = tag;
    this.children = [];
    this.dataset = {};
    this.hidden = false;

    this.style = new Proxy(
      { cssText: '' },
      {
        /** 记录每次样式写入及先后顺序，以发现布局读写交错。 */
        set(o, k, v) {
          styleWrites++;
          events.push('write');
          o[k] = v;

          return true;
        },
      },
    );
  }

  /** 模拟挂载子节点并保留父节点关系，供标签复用与删除断言使用。 */
  appendChild(child) {
    this.children.push(child);
    child.parent = this;

    return child;
  }

  /** 模拟指定位置插入，确保图标和文字节点的顺序可被验证。 */
  insertBefore(child, before) {
    const i = this.children.indexOf(before);

    if (i < 0) return this.appendChild(child);

    this.children.splice(i, 0, child);
    child.parent = this;

    return child;
  }

  /** 从父节点移除当前标签，验证实体消失时不会遗留 DOM。 */
  remove() {
    if (this.parent)
      this.parent.children = this.parent.children.filter(
        /** 保留其他子节点，仅剔除正在删除的标签。 */ (x) => x !== this,
      );
  }

  /** 统计图片地址写入，检测每帧重复设置相同图标的问题。 */
  set src(v) {
    assert(v, '图片src不能写空字符串，否则浏览器可能请求当前HTML作为图片');
    srcWrites++;
    this._src = v;
  }

  /** 返回当前图片地址，供图标切换断言读取。 */
  get src() {
    return this._src;
  }

  /** 移除图片地址不触发src赋值，模拟浏览器不再请求当前文档的语义。 */
  removeAttribute(name) {
    if (name === 'src') delete this._src;
  }
}

class V3 {
  /** 以平移矩阵替身验证局部 MAX 锚点确实转换到世界坐标。 */
  static transformMat4(out, p, m) {
    return out.set(p.x + m.x, p.y + m.y, p.z + m.z);
  }

  /** 初始化测试向量，统一提供投影与锚点计算所需的坐标。 */
  constructor(x = 0, y = 0, z = 0) {
    this.set(x, y, z);
  }

  /** 更新并返回同一向量，模拟引擎复用输出对象的接口。 */
  set(x, y, z) {
    this.x = x;
    this.y = y;
    this.z = z;

    return this;
  }
}

const canvas = {
  width: 1280,
  height: 720,
  /** 记录布局读取并提供固定画布边界，检查读取发生在样式写入之前。 */
  getBoundingClientRect() {
    events.push('read');

    return { left: 0, bottom: 720, width: 1280, height: 720 };
  },
};

const cc = {
  _decorator: {
    ccclass: /** 提供无需引擎运行的类装饰器工厂，使真实组件能在测试中加载。 */ () =>
      /** 原样保留被装饰的类，避免测试装饰器改变组件行为。 */ (x) =>
        x,
  },
  Component: class {},
  Vec3: V3,
};

const products = { PRODUCTS: { tomato: { price: 2 }, milk: { price: 4 } } };
let worldLabelModule;
let customerBubbleModule;
let sceneCatalogModule;
let videoPresentationModule;
let interactionCuePresentationModule;
let restaurantPresentationModule;

/** 组件字段初始化读取真实场景目录，测试不伪造或重定义普通版存档身份。 */
function loadSceneCatalog() {
  if (sceneCatalogModule) return sceneCatalogModule;

  const source = fs.readFileSync(
    require('path').join(__dirname, '../cocos-first/assets/scripts/level/SceneCatalog.ts'),
    'utf8',
  );

  const compiled = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
    reportDiagnostics: true,
  });

  assert.equal(compiled.diagnostics.length, 0);
  const moduleContext = { ...context, exports: {} };

  vm.runInNewContext(compiled.outputText, moduleContext);

  return (sceneCatalogModule = moduleContext.exports);
}

/** 加载真实的手机圆气泡模块，使长期复用检查覆盖背景及双尾点创建。 */
function loadCustomerBubblePresentation() {
  if (customerBubbleModule) return customerBubbleModule;

  const source = fs.readFileSync(
    require('path').join(
      __dirname,
      '../cocos-first/assets/scripts/runtime/CustomerBubblePresentation.ts',
    ),
    'utf8',
  );

  const compiled = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
    reportDiagnostics: true,
  });

  assert.equal(compiled.diagnostics.length, 0);
  const moduleContext = { ...context, exports: {} };

  vm.runInNewContext(compiled.outputText, moduleContext);

  return (customerBubbleModule = moduleContext.exports);
}

/** 加载真实视频货币纯规则，标签切换测试不能用空依赖绕过新关金币分支。 */
function loadVideoPresentation() {
  if (videoPresentationModule) return videoPresentationModule;

  const source = fs.readFileSync(
    require('path').join(__dirname, '../cocos-first/assets/scripts/VideoPresentation.ts'),
    'utf8',
  );

  const compiled = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
    reportDiagnostics: true,
  });

  assert.equal(compiled.diagnostics.length, 0);
  const moduleContext = { exports: {} };

  vm.runInNewContext(compiled.outputText, moduleContext);

  return (videoPresentationModule = moduleContext.exports);
}

/** 加载真实操作提示规则，覆盖新视频关的业务点与持续标牌，不用空依赖跳过提示。 */
function loadInteractionCuePresentation() {
  if (interactionCuePresentationModule) return interactionCuePresentationModule;

  const source = fs.readFileSync(
    require('path').join(__dirname, '../cocos-first/assets/scripts/InteractionCuePresentation.ts'),
    'utf8',
  );

  const compiled = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
    reportDiagnostics: true,
  });

  assert.equal(compiled.diagnostics.length, 0);

  const moduleContext = {
    exports: {},
    /** 只替换模块加载通道，货币与场景隔离仍读取真实纯规则。 */
    require: (id) => (id === './VideoPresentation.ts' ? loadVideoPresentation() : {}),
  };

  vm.runInNewContext(compiled.outputText, moduleContext);

  return (interactionCuePresentationModule = moduleContext.exports);
}

/** 加载真实餐馆操作牌规则，验证原生交货点与入口领币不会被空替身绕过。 */
function loadRestaurantPresentation() {
  if (restaurantPresentationModule) return restaurantPresentationModule;

  const source = fs.readFileSync(
    require('path').join(__dirname, '../cocos-first/assets/scripts/RestaurantPresentation.ts'),
    'utf8',
  );

  const compiled = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
    reportDiagnostics: true,
  });

  assert.equal(compiled.diagnostics.length, 0);

  const moduleContext = {
    exports: {},
    /** 餐馆现金图标继续读取真实视频金币模块，规则本身不作替换。 */
    require: (id) => (id === './VideoPresentation.ts' ? loadVideoPresentation() : {}),
  };

  vm.runInNewContext(compiled.outputText, moduleContext);

  return (restaurantPresentationModule = moduleContext.exports);
}

/** 缓存并加载真实世界标签模块，使回归测试覆盖拆分后的实现。 */
function loadWorldLabelOverlay() {
  if (worldLabelModule) return worldLabelModule;

  const source = fs.readFileSync(
    require('path').join(__dirname, '../cocos-first/assets/scripts/runtime/WorldLabelOverlay.ts'),
    'utf8',
  );

  const compiled = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
    reportDiagnostics: true,
  });

  assert.equal(compiled.diagnostics.length, 0);

  const moduleContext = {
    ...context,
    exports: {},
    require: /** 装配引擎替身、商品配置及真实气泡模块，隔离其他运行依赖。 */ (id) =>
      id === 'cc'
        ? cc
        : id === '../Game'
          ? products
          : id === './CustomerBubblePresentation'
            ? loadCustomerBubblePresentation()
            : id === '../VideoPresentation'
              ? loadVideoPresentation()
              : id === '../InteractionCuePresentation'
                ? loadInteractionCuePresentation()
                : id === '../DynamicActorPresentation'
                  ? require('./helpers/rendering-harness.cjs').loadModule(
                      'DynamicActorPresentation.ts',
                    )
                  : id === '../ClinicPresentation'
                    ? require('./helpers/rendering-harness.cjs').loadModule('ClinicPresentation.ts')
                    : id === '../RestaurantPresentation'
                      ? loadRestaurantPresentation()
                      : {},
  };

  vm.runInNewContext(compiled.outputText, moduleContext);

  return (worldLabelModule = moduleContext.exports);
}

const context = {
  exports: {},
  require: /** 按模块标识装配真实标签实现与测试依赖，供组件转译代码运行。 */ (id) =>
    id === 'cc'
      ? cc
      : id === './Game'
        ? products
        : id === './runtime/WorldLabelOverlay'
          ? loadWorldLabelOverlay()
          : id === './level/SceneCatalog'
            ? loadSceneCatalog()
            : {},
  document: {
    createElement: /** 创建带分配计数的节点替身，检测标签更新是否产生额外节点。 */ (tag) =>
      new El(tag),
    createTextNode: /** 生成可统计文字变更的文本节点，检查数量显示是否按需刷新。 */ (value) => ({
      /** 读取文本节点当前内容，用于数量与状态文案断言。 */
      get nodeValue() {
        return value;
      },
      /** 记录文本内容写入，以识别无变化帧中的冗余更新。 */
      set nodeValue(v) {
        textWrites++;
        value = v;
      },
    }),
    querySelector: /** 将画布查询固定到测试画布，保证投影尺寸稳定。 */ () => canvas,
  },
  window: { innerWidth: 1280, innerHeight: 720 },
  location: { search: '' },
  URLSearchParams,
  innerWidth: 1280,
  innerHeight: 720,
  console,
};

vm.runInNewContext(compiled.outputText, context);
const m = new context.exports.MiniMart();

m.labels = new El('div');
m.cashIcon = 'cash';

m.uiIcons = {
  tomato: 'tomato',
  milk: 'milk',
  angry: 'angry',
  checkout: 'checkout',
  smile: 'smile',
  neutral: 'neutral',
};

m.ready = true;

let updates = 0,
  worldPoints = [];

m.camera = {
  camera: {
    /** 统计相机矩阵更新次数，验证每帧只执行必要的更新。 */
    update() {
      updates++;
    },
  },
  /** 记录投影输入并输出确定性屏幕坐标，验证标签跟随正确世界锚点。 */
  worldToScreen(p, out) {
    events.push('read');
    worldPoints.push([p.x, p.y, p.z]);

    return out.set(p.x + 600, 400 - p.z, 0);
  },
};

const actor = { node: { worldPosition: new V3(2, 0, 3) } };

m.sceneView = { actors: new Map([['c1', actor]]) };

const customer = {
  id: 'c1',
  x: 0,
  z: 0,
  phase: 'shop',
  currentProduct: 'tomato',
  currentCollected: 0,
  currentRequired: 2,
  patienceVisible: true,
  patienceProgress: 0,
};

m.simulation = {
  state: { player: { x: 0, z: 0 }, money: 0, initialCash: [], customers: [customer] },
  unlocks: [{ id: 'a', available: true, cost: 10, x: 0, z: 0 }],
  jobs: [],
};

m.lateUpdate();
assert.equal(m.labelNodes.size, 2);
assert.deepEqual(worldPoints.at(-1), [2, 8, 3]);

const entry = m.labelNodes.get('customer:c1'),
  initialCreates = creates,
  initialSources = srcWrites,
  initialTextWrites = textWrites;

const transforms = new Set();

for (let i = 0; i < 600; i++) {
  actor.node.worldPosition.x += 0.01;
  events = [];
  m.lateUpdate();
  transforms.add(entry.el.style.transform);
  const firstWrite = events.indexOf('write');

  if (firstWrite >= 0)
    assert(!events.slice(firstWrite).includes('read'), 'layout read after DOM write');

  assert.equal(m.labelNodes.get('customer:c1'), entry);
}

assert.equal(transforms.size, 600);
assert.equal(creates, initialCreates);
assert.equal(srcWrites, initialSources);
assert.equal(textWrites, initialTextWrites);
assert.equal(updates, 601);
styleWrites = 0;
m.lateUpdate();
assert.equal(styleWrites, 0, 'unchanged frame should not mutate styles');
customer.currentCollected = 1;
m.lateUpdate();
assert.equal(entry.text.nodeValue, '1/2');
assert.equal(srcWrites, initialSources);
customer.currentProduct = 'milk';
m.lateUpdate();
assert.equal(srcWrites, initialSources + 1);
customer.angry = true;
m.lateUpdate();
assert.equal(entry.icon.src, 'angry');
assert.equal(entry.text.nodeValue, '');
customer.x = 100;
m.lateUpdate();
assert.equal(entry.el.style.display, 'none');
assert.equal(m.labelNodes.get('customer:c1'), entry);
customer.x = 0;
m.lateUpdate();
assert.equal(entry.el.style.display, 'flex');
assert.equal(creates, initialCreates);
customer.angry = false;
customer.phase = 'queue';
m.lateUpdate();
assert.equal(entry.icon.src, 'checkout');
assert.equal(entry.text.nodeValue, '');
customer.phase = 'exit';
m.lateUpdate();
assert.equal(entry.icon.src, 'smile');
assert.equal(entry.text.nodeValue, '');
customer.demandChanged = true;
m.lateUpdate();

assert.equal(
  entry.icon.src,
  'neutral',
  'paid customer with a shortened order uses native SelectNewFace missing-order branch',
);

customer.demandChanged = false;
m.lateUpdate();
assert.equal(entry.icon.src, 'smile', 'fully satisfied paid customer keeps the happy face');

m.worldUiAnchors = {
  inputs: { chicken1: { tomato: { x: 3, y: 8, z: 2 } } },
  maxSlots: { player: { localPosition: [0, 8, 1.35] } },
};

const station = {
  id: 'chicken1',
  active: true,
  recipe: { tomato: 1 },
  inputs: { tomato: 2 },
  inputCapacity: 4,
};

m.simulation.state.stations = [station];
m.lateUpdate();
const input = m.labelNodes.get('input:chicken1:tomato');

assert.equal(input.text.nodeValue, '2/4');
assert.equal(input.icon.src, 'tomato');
station.inputs.tomato = 3;
m.lateUpdate();
assert.equal(input.text.nodeValue, '3/4');
assert.equal(m.labelNodes.get('input:chicken1:tomato'), input);

m.sceneView.actors.set('player', {
  node: { worldPosition: new V3(2, 0, 3), worldMatrix: { x: 2, y: 0, z: 3 } },
});

m.simulation.state.player.inventory = ['tomato', 'tomato', 'tomato'];
m.simulation.state.player.capacity = 3;
m.lateUpdate();
assert.equal(m.labelNodes.get('max:player').text.nodeValue, 'MAX');
assert.deepEqual(worldPoints.at(-1), [2, 8, 4.35]);
m.simulation.state.player.inventory.pop();
m.lateUpdate();
assert(!m.labelNodes.has('max:player'));
station.active = false;
m.lateUpdate();
assert(!m.labelNodes.has('input:chicken1:tomato'));
m.simulation.state.customers = [];
m.lateUpdate();
assert(!m.labelNodes.has('customer:c1'));
assert(!m.labels.children.includes(entry.el));

m.simulation.state.stations = [
  { id: 'tomato1', active: true, x: 0, z: 0, usePoint: { x: 0, z: 0 } },
  { id: 'tomatoShelf', active: true, usePoint: { x: 1, z: 1 } },
  { id: 'cashierA', active: true, usePoint: { x: 2, z: 2 } },
];

m.simulation.state.stats = { stocked: 0 };
m.simulation.state.earned = 0;
m.simulation.state.player.inventory = [];
m.lateUpdate();
assert(m.labelNodes.get('build:guide:harvest').showArrow);
m.simulation.state.player.inventory = ['tomato'];
m.lateUpdate();
assert(m.labelNodes.get('build:guide:stock').showArrow);
assert(!m.labelNodes.has('build:guide:harvest'));
m.simulation.state.player.inventory = [];
m.simulation.state.stats.stocked = 3;
m.lateUpdate();
assert(m.labelNodes.get('build:guide:checkout').showArrow);
m.simulation.state.earned = 1;
m.lateUpdate();
assert(!m.labelNodes.has('build:guide:checkout'));
m.simulation.unlocks = [{ id: 'cashierA', available: true, cost: 4, x: 0, z: 0 }];
m.simulation.jobs = [{ id: 'cashierA', role: 'cashier', available: true, cost: 20, x: 2, z: 0 }];
m.lateUpdate();
assert(m.labelNodes.has('build:cashierA'));

assert(
  m.labelNodes.has('build:job:cashierA'),
  'editable chains can expose matching build/hire IDs together without label collision',
);

m.simulation.levelDefinition = { datasetRoot: 'mm/unity-egypt1201-video' };
m.lateUpdate();
assert.equal(m.labelNodes.get('build:cashierA').icon.src, loadVideoPresentation().VIDEO_COIN_ICON);
assert.equal(m.cashIcon, 'cash', 'video override must not mutate the original shared cash icon');
const previousStations = m.simulation.state.stations;
const previousInventory = m.simulation.state.player.inventory;
const previousPlayerX = m.simulation.state.player.x;

m.simulation.state.player.x = 30;

m.simulation.state.stations = [
  {
    id: 'u140',
    active: true,
    y: 0,
    stock: 7,
    inputPoint: { x: 5, z: 23 },
    outputPoint: { x: 27, z: 15 },
  },
  { id: 'u11', active: true, stock: 0, inputPoint: { x: 40, z: 14.5 } },
  { id: 'u145', active: true, staffPoint: { x: 47, z: 14 }, cashPoint: { x: 60, z: 14.5 } },
];

m.simulation.state.player.inventory = ['cotton', 'cloth'];
m.lateUpdate();
assert.equal(m.labelNodes.get('interaction-cue:loom-cloth-output').text.nodeValue, '取布');
assert.equal(m.labelNodes.get('interaction-cue:loom-cotton-input').text.nodeValue, '投棉');
assert.equal(m.labelNodes.get('interaction-cue:altar-cloth-input').text.nodeValue, '放布');
assert.equal(m.labelNodes.get('interaction-cue:altar-service').text.nodeValue, '祭祀处理');
assert(m.labelNodes.has('interaction-cue:altar-coin-pickup'));
const cueCreates = creates;

m.lateUpdate();
assert.equal(creates, cueCreates, 'unchanged work labels reuse existing DOM');

const previousUnlocks = m.simulation.unlocks;
const previousEarned = m.simulation.state.earned;
const previousRitual = m.simulation.state.ritual;
const previousUnlockedStages = m.simulation.state.unlockedStages;
const previousRitualDefinition = m.simulation.levelDefinition.ritual;

m.simulation.unlocks = [{ id: 'build-142', available: true, cost: 20, x: 31, z: -11 }];
m.simulation.levelDefinition.ritual = { materialPerService: 2 };
m.simulation.state.earned = 0;
m.simulation.state.ritual = { sequence: 0, completed: 0 };
m.simulation.state.unlockedStages = [];
m.simulation.state.player.inventory = [];
m.lateUpdate();
assert(m.labelNodes.get('build:guide:video-opening-take-cloth').showArrow);
assert(!m.labelNodes.get('build:build-142').showArrow, 'opening must not start at the field pad');
m.simulation.state.player.inventory = ['cloth'];
m.lateUpdate();
assert(m.labelNodes.get('build:guide:video-opening-stock-cloth').showArrow);
assert(!m.labelNodes.has('build:guide:video-opening-take-cloth'));
m.simulation.state.player.inventory = [];
m.simulation.state.stations[1].stock = 1;
m.lateUpdate();
assert(m.labelNodes.get('build:guide:video-opening-take-cloth').showArrow);
assert(!m.labelNodes.has('build:guide:video-opening-ritual'));
m.simulation.state.player.inventory = ['cloth'];
m.lateUpdate();
assert(m.labelNodes.get('build:guide:video-opening-stock-cloth').showArrow);
assert(!m.labelNodes.has('build:guide:video-opening-ritual'));
m.simulation.state.player.inventory = [];
m.simulation.state.stations[1].stock = 2;
m.lateUpdate();
assert(m.labelNodes.get('build:guide:video-opening-ritual').showArrow);
m.simulation.state.stations[1].stock = 0;
m.simulation.state.ritual = { sequence: 1, completed: 1 };
m.lateUpdate();
assert(m.labelNodes.get('build:guide:video-opening-collect-revenue').showArrow);
assert(!m.labelNodes.get('build:build-142').showArrow, 'uncollected proceeds cannot open field');
m.simulation.state.earned = 20;
m.lateUpdate();
assert(m.labelNodes.get('build:guide:video-opening-open-field').showArrow);

const fieldOpeningArrow = m.labelNodes.get('build:guide:video-opening-open-field');

m.simulation.unlocks[0].x = 1200;
m.simulation.unlocks[0].z = -900;
m.lateUpdate();
assert.equal(m.labelNodes.get('build:guide:video-opening-open-field'), fieldOpeningArrow);
assert.equal(fieldOpeningArrow.visible, true, 'far/offscreen field target retains a visible arrow');
assert.equal(fieldOpeningArrow.el.dataset.offscreen, 'true');
assert.equal(fieldOpeningArrow.edgeArrow, true);
assert(fieldOpeningArrow.arrow.style.transform.startsWith('rotate('));

assert.equal(
  m.labelNodes.get('build:build-142').visible,
  false,
  'ordinary pads keep distance culling',
);

const edgeCreates = creates;

styleWrites = 0;
m.lateUpdate();
assert.equal(creates, edgeCreates, 'edge guide must reuse its DOM node on every unchanged frame');
assert.equal(styleWrites, 0, 'unchanged edge guide must not rewrite transforms or styles');
m.simulation.unlocks[0].x = 31;
m.simulation.unlocks[0].z = -11;
m.lateUpdate();
assert.equal(m.labelNodes.get('build:guide:video-opening-open-field'), fieldOpeningArrow);
assert.equal(fieldOpeningArrow.el.dataset.offscreen, 'false');
assert.equal(fieldOpeningArrow.arrow.style.transform, '');
assert.equal(fieldOpeningArrow.edgeArrow, false);
m.simulation.state.unlockedStages = ['build-142'];
m.simulation.unlocks[0].complete = true;
m.simulation.state.videoOpeningGuide = { version: 1, loom: 'feed' };
m.simulation.state.player.inventory = ['cotton'];
m.lateUpdate();
assert(m.labelNodes.get('build:guide:video-opening-feed-cotton').showArrow);
assert(!m.labelNodes.get('build:job:cashierA').showArrow, 'loom guide precedes recruiting');
m.simulation.state.videoOpeningGuide.loom = 'waiting';
m.lateUpdate();

assert(
  [...m.labelNodes.keys()].every(
    /** 等待真实出布期间移除操作箭头，但不会提前引导招聘。 */
    (key) => !key.startsWith('build:guide:video-opening-'),
  ),
);

assert(!m.labelNodes.get('build:job:cashierA').showArrow);
m.simulation.state.videoOpeningGuide.loom = 'take';
m.lateUpdate();
assert(m.labelNodes.get('build:guide:video-opening-take-first-woven-cloth').showArrow);
assert(!m.labelNodes.get('build:job:cashierA').showArrow);
m.simulation.state.videoOpeningGuide.loom = 'done';
m.simulation.state.player.inventory = [];
m.lateUpdate();
assert(!m.labelNodes.has('build:guide:video-opening-take-first-woven-cloth'));

assert(
  !m.labelNodes.get('build:job:cashierA').showArrow,
  'finished opening never adds recruiting arrow',
);

delete m.simulation.state.videoOpeningGuide;
m.simulation.unlocks = previousUnlocks;
m.simulation.state.earned = previousEarned;
m.simulation.state.ritual = previousRitual;
m.simulation.state.unlockedStages = previousUnlockedStages;
m.simulation.levelDefinition.ritual = previousRitualDefinition;
m.simulation.state.stations = previousStations;
m.simulation.state.player.inventory = previousInventory;
m.simulation.state.player.x = previousPlayerX;

m.simulation.levelDefinition = { datasetRoot: 'mm/unity-egypt1201' };
m.lateUpdate();

assert(
  !m.labelNodes.has('interaction-cue:loom-cloth-output'),
  'old1201 must not keep video work labels',
);

assert.equal(
  m.labelNodes.get('build:cashierA').icon.src,
  'cash',
  'returning to original1201 restores dollar artwork',
);

m.simulation.deliveryTasks = [
  {
    id: 'milkOffering',
    name: '牛奶提交区',
    product: 'milk',
    x: 8,
    z: 3,
    amount: 5,
    delivered: 2,
    available: true,
    complete: false,
  },
  {
    id: 'locked',
    name: '黄油提交区',
    product: 'milk',
    x: 9,
    z: 3,
    amount: 5,
    delivered: 0,
    available: false,
    complete: false,
  },
];

m.lateUpdate();
const taskEntry = m.labelNodes.get('delivery-task:milkOffering');

assert(taskEntry);
assert.equal(taskEntry.text.nodeValue, '牛奶提交区 2/5');
assert.equal(taskEntry.icon.src, 'milk');
assert(!m.labelNodes.has('delivery-task:locked'));
const taskCreates = creates;

styleWrites = 0;
m.lateUpdate();
assert.equal(creates, taskCreates);
assert.equal(styleWrites, 0, 'task label must preserve unchanged-frame DOM caching');
m.simulation.deliveryTasks[0].delivered = 5;
m.simulation.deliveryTasks[0].complete = true;
m.lateUpdate();
assert.equal(m.labelNodes.get('delivery-task:milkOffering'), taskEntry);
assert.equal(taskEntry.text.nodeValue, '牛奶提交区 5/5 · 完成');
m.simulation.deliveryTasks = [];
m.lateUpdate();
assert(!m.labelNodes.has('delivery-task:milkOffering'));

m.simulation.state.time = 10;

m.simulation.state.workers = [
  {
    id: 'resting-worker',
    x: 2,
    z: 0,
    inventory: [],
    fatigue: { resting: true, wage: 20, paid: 3, speechUntil: 11 },
  },
];

m.simulation.state.thieves = [{ id: 'thief', x: 4, z: 0, phase: 'surprised' }];
m.lateUpdate();
const wageHint = m.labelNodes.get('worker-wage:resting-worker');

assert.equal(wageHint.text.nodeValue, '17');
assert.equal(wageHint.wageSpeech.textContent, '给我金币。。。');
assert.equal(wageHint.wageSpeech.hidden, false);
assert.equal(wageHint.el.dataset.presentation, 'mobile-customer-bubble');
assert.equal(wageHint.el.style.width, '50px');
assert.equal(wageHint.icon.style.width, '28px');
assert.equal(wageHint.tail.hidden, false);
assert.equal(wageHint.icon.src, loadVideoPresentation().VIDEO_COIN_ICON);
assert.equal(m.labelNodes.get('thief-alert:thief').text.nodeValue, '!');
const dynamicCreates = creates;

styleWrites = 0;
m.lateUpdate();
assert.equal(creates, dynamicCreates, 'dynamic actor hints reuse their persistent DOM');
assert.equal(styleWrites, 0, 'unchanged fatigue/thief hints do not rewrite DOM styles');
m.simulation.state.time = 12;
m.simulation.state.thieves[0].phase = 'flee';
m.lateUpdate();
assert.equal(wageHint.text.nodeValue, '17');
assert.equal(wageHint.wageSpeech.hidden, true);
assert(!m.labelNodes.has('thief-alert:thief'));
m.simulation.state.workers[0].fatigue.resting = false;
m.lateUpdate();
assert(!m.labelNodes.has('worker-wage:resting-worker'));

m.simulation.levelDefinition = {
  datasetRoot: 'mm/unity-egypt1201-video',
  restaurant: {
    requiresStage: 'video-expansion',
    kitchenStationId: 'video-kitchen',
    cashStationId: 'video-restaurant-cash',
  },
};

m.simulation.state.unlockedStages = ['video-expansion'];

const restaurantKitchen = {
  id: 'video-kitchen',
  active: true,
  recipe: { tomato: 1, egg: 1 },
  inputs: { tomato: 5, egg: 2 },
  restaurantInputPoints: { tomato: { x: -5, z: 0 }, egg: { x: 5, z: 0 } },
  outputPoint: { x: 0, z: -5 },
  staffPoint: { x: 0, z: 5 },
};

m.simulation.state.stations = [
  restaurantKitchen,
  { id: 'video-restaurant-cash', active: true, cashApproachPoint: { x: -10, z: 2 } },
];

m.worldUiAnchors.inputs['video-kitchen'] = { tomato: { x: 500, y: 500, z: 500 } };
m.lateUpdate();
const restaurantInput = m.labelNodes.get('interaction-cue:restaurant-tomato-input');

assert(restaurantInput.connector);
assert(restaurantInput.endpoint);
assert.match(restaurantInput.connector.style.cssText, /pointer-events:none/);
assert.match(restaurantInput.endpoint.style.cssText, /pointer-events:none/);
assert.equal(restaurantInput.endpointTransform, 'translate3d(595px,320px,0) translate(-50%,-50%)');

assert.equal(restaurantInput.text.nodeValue, '交番茄');

assert.equal(m.labelNodes.get('interaction-cue:restaurant-egg-input').text.nodeValue, '交鸡蛋');

assert.equal(m.labelNodes.get('interaction-cue:restaurant-meal-output').text.nodeValue, '领取大餐');

assert.equal(m.labelNodes.get('interaction-cue:restaurant-cook').text.nodeValue, '加工大餐');

assert.equal(m.labelNodes.get('interaction-cue:restaurant-cash').text.nodeValue, '入口领金币');

restaurantKitchen.inputCapacity = 20;
restaurantKitchen.inputs = { tomato: 20, egg: 20 };
m.lateUpdate();
assert.equal(restaurantInput.text.nodeValue, '交番茄 MAX');
assert.equal(m.labelNodes.get('interaction-cue:restaurant-egg-input').text.nodeValue, '交鸡蛋 MAX');
restaurantKitchen.inputs = { tomato: 19, egg: 21 };
m.lateUpdate();
assert.equal(restaurantInput.text.nodeValue, '交番茄');
assert.equal(m.labelNodes.get('interaction-cue:restaurant-egg-input').text.nodeValue, '交鸡蛋 MAX');
restaurantKitchen.inputs = { tomato: 5, egg: 2 };
m.lateUpdate();

const kitchenFeedback = {
  engaged: false,
  text: '番茄缺2 · 鸡蛋缺4',
  progress: null,
  status: 'missing',
};

m.simulation.restaurantSystem = {
  /** 本专项只替换公开反馈结果，不在覆盖层复制核心库存或触发范围判定。 */
  getKitchenFeedback() {
    return kitchenFeedback;
  },
  /** 厨房反馈专项不展示外带候选，保持顾客业务独立。 */
  getTakeawayOffer() {
    return null;
  },
};

m.lateUpdate();
const cookEntry = m.labelNodes.get('interaction-cue:restaurant-cook');

assert.equal(cookEntry.text.nodeValue, '加工大餐');
kitchenFeedback.engaged = true;
m.lateUpdate();
assert.equal(cookEntry.text.nodeValue, '番茄缺2 · 鸡蛋缺4');
restaurantKitchen.processing = true;
restaurantKitchen.processingProgress = 0.5;
kitchenFeedback.status = 'processing';
kitchenFeedback.text = '加工中 · 50%';
kitchenFeedback.progress = 0.5;
m.lateUpdate();
assert.equal(cookEntry.bar.hidden, false);
assert.equal(cookEntry.bar.style.display, 'block');
assert.equal(cookEntry.fill.style.transform, 'scaleX(0.5)');
assert.equal(cookEntry.bar.title, '加工进度');
assert.equal(cookEntry.fill.style.background, '#218c9e');
kitchenFeedback.status = 'paused';
kitchenFeedback.text = '加工暂停 · 50%';
kitchenFeedback.engaged = false;
m.lateUpdate();
assert.equal(cookEntry.text.nodeValue, '加工暂停 · 50%');
assert.equal(cookEntry.fill.style.transform, 'scaleX(0.5)');
restaurantKitchen.processing = false;
restaurantKitchen.processingProgress = 0;
kitchenFeedback.status = 'missing';
kitchenFeedback.progress = null;
m.lateUpdate();
assert.equal(cookEntry.text.nodeValue, '加工大餐');
assert.equal(cookEntry.bar.style.display, 'none');

assert(!m.labelNodes.has('input:video-kitchen:tomato'));
const restaurantCreates = creates;
const restaurantInputTransform = restaurantInput.el.style.transform;
const restaurantConnector = restaurantInput.connector;
const restaurantEndpoint = restaurantInput.endpoint;

styleWrites = 0;
m.lateUpdate();
assert.equal(creates, restaurantCreates);
assert.equal(styleWrites, 0, 'restaurant labels must keep unchanged-frame DOM caching');
restaurantKitchen.restaurantInputPoints.tomato.x = -7;
m.lateUpdate();
assert.equal(m.labelNodes.get('interaction-cue:restaurant-tomato-input'), restaurantInput);
assert.notEqual(restaurantInput.el.style.transform, restaurantInputTransform);
assert.equal(restaurantInput.connector, restaurantConnector);
assert.equal(restaurantInput.endpoint, restaurantEndpoint);
assert.equal(restaurantInput.endpointTransform, 'translate3d(593px,320px,0) translate(-50%,-50%)');

const originalProjection = m.camera.worldToScreen;

/** 用改变投影的相机夹具模拟转镜，连接线末端应跟随真实地面点而非文字避让位置。 */
m.camera.worldToScreen = function (point, output) {
  const projected = originalProjection.call(this, point, output);

  return projected.set(projected.x + 80, projected.y - 40, 0);
};

m.lateUpdate();
assert.equal(restaurantInput.endpointTransform, 'translate3d(673px,360px,0) translate(-50%,-50%)');
m.camera.worldToScreen = originalProjection;
m.simulation.state.unlockedStages = [];
m.lateUpdate();
assert(!m.labelNodes.has('interaction-cue:restaurant-tomato-input'));
assert(!m.labelNodes.has('interaction-cue:restaurant-cash'));
assert(!m.labels.children.includes(restaurantConnector));
assert(!m.labels.children.includes(restaurantEndpoint));

m.simulation.state.unlockedStages = ['video-expansion'];

const takeawayCustomer = {
  id: 'takeaway-ui',
  x: 1,
  z: 1,
  phase: 'restaurant-wait',
  basket: [],
  wait: 0,
};

m.simulation.state.customers = [takeawayCustomer];

m.simulation.restaurantSystem = {
  /** 唯一可交付候选来自模拟层公开结果，DOM测试不复制半径或遮挡规则。 */
  getTakeawayOffer() {
    return { customerId: 'takeaway-ui', amount: 6 };
  },
};

m.lateUpdate();
const takeawayEntry = m.labelNodes.get('restaurant-customer:takeaway-ui');

assert.equal(takeawayEntry.text.nodeValue, '可外带 · 6币');
styleWrites = 0;
m.lateUpdate();
assert.equal(styleWrites, 0, 'takeaway offer must preserve unchanged-frame DOM caching');
takeawayCustomer.phase = 'restaurant-eat';
takeawayCustomer.eatProgress = 0.5;
m.lateUpdate();
assert.equal(takeawayEntry.text.nodeValue, '用餐');
assert.equal(takeawayEntry.bar.style.display, 'block');
assert.equal(takeawayEntry.fill.style.transform, 'scaleX(0.5)');
assert.equal(takeawayEntry.bar.title, '用餐进度');
assert.equal(takeawayEntry.fill.style.background, '#218c9e');
styleWrites = 0;
m.lateUpdate();
assert.equal(styleWrites, 0, 'unchanged eating progress must reuse DOM and styles');
takeawayCustomer.phase = 'restaurant-pay';
takeawayCustomer.restaurantTakeaway = true;
takeawayCustomer.pendingRestaurantPayment = 6;
takeawayCustomer.basket = ['meal'];
m.lateUpdate();
assert.equal(takeawayEntry.text.nodeValue, '外带 · 6币');
takeawayCustomer.phase = 'restaurant-exit';
m.lateUpdate();
assert.equal(takeawayEntry.text.nodeValue, '外带');
assert.notEqual(takeawayEntry.icon.src, 'smile');
takeawayCustomer.restaurantEscaped = true;
takeawayCustomer.angry = true;
m.lateUpdate();
assert.equal(takeawayEntry.text.nodeValue, '逃单');
assert.equal(takeawayEntry.el.style.color, '#a33325');
assert.notEqual(takeawayEntry.icon.src, 'smile');
assert.notEqual(takeawayEntry.icon.src, 'angry');

const missingIconCustomer = {
  id: 'missing-icon',
  x: 1,
  z: 1,
  phase: 'shop',
  currentProduct: 'tomato',
};

m.simulation.state.customers.push(missingIconCustomer);
m.lateUpdate();
const missingIconEntry = m.labelNodes.get('customer:missing-icon');

assert.equal(missingIconEntry.icon.src, 'tomato');
assert.equal(missingIconEntry.icon.hidden, false);
const beforeMissingSource = srcWrites;

missingIconCustomer.currentProduct = 'missing-product';
m.lateUpdate();
assert.equal(missingIconEntry.icon.src, undefined, '无图标时移除src，不能写空src请求当前页面');
assert.equal(missingIconEntry.icon.hidden, true);
assert.equal(srcWrites, beforeMissingSource, '移除属性不应产生任何图片地址赋值');
m.lateUpdate();
assert.equal(srcWrites, beforeMissingSource, '无图标连续帧不重复写图片地址');
missingIconCustomer.currentProduct = 'milk';
m.lateUpdate();
assert.equal(missingIconEntry.icon.src, 'milk');
assert.equal(missingIconEntry.icon.hidden, false, '资源恢复后同一图片节点重新显示');

// 医馆卧床耐心留在高房态牌，超时客人的生气离开气泡不能被通用退出过滤吞掉。
m.clearLabels();

m.simulation.levelDefinition = {
  clinic: {
    requiresStage: 'clinic-open',
    waitSeconds: 30,
    bedWaitSeconds: 40,
    rooms: [{ id: 'clinic-01', stageId: 'clinic-built', servicePoint: { x: 1, z: 1 } }],
  },
};

const clinicPatient = {
  id: 'clinic-patient',
  x: 1,
  z: 1,
  phase: 'clinic-wait',
  wait: 15,
  clinicBedWait: 10,
};

const clinicRoom = { id: 'clinic-01', phase: 'empty', customerId: null };

m.simulation.state.clinic = { rooms: [clinicRoom] };
m.simulation.state.unlockedStages = ['clinic-open', 'clinic-built'];
m.simulation.state.customers = [clinicPatient];
m.lateUpdate();
const clinicWaitEntry = m.labelNodes.get('clinic-customer:clinic-patient');

assert.equal(clinicWaitEntry.text.nodeValue, '候诊');
assert.equal(clinicWaitEntry.bar.hidden, false);
assert.equal(clinicWaitEntry.bar.style.display, 'block');
assert.equal(clinicWaitEntry.fill.style.transform, 'scaleX(0.5)');
clinicPatient.phase = 'clinic-treat';
clinicRoom.phase = 'healing';
clinicRoom.customerId = clinicPatient.id;
m.lateUpdate();
assert.equal(m.labelNodes.has('clinic-customer:clinic-patient'), false, '床上不能再叠一块客人牌');
const clinicBedEntry = m.labelNodes.get('clinic-room:clinic-room:clinic-01');

assert.equal(clinicBedEntry.fill.style.transform, 'scaleX(0.75)');
assert.equal(clinicBedEntry.bar.hidden, false);
clinicPatient.phase = 'clinic-exit';
clinicPatient.angry = true;
clinicRoom.phase = 'dirty';
clinicRoom.hasTrash = true;
m.lateUpdate();
const clinicAngryEntry = m.labelNodes.get('clinic-customer:clinic-patient');

assert.equal(clinicAngryEntry.text.nodeValue, '生气离开');
assert.equal(clinicAngryEntry.icon.src, 'angry');
assert.equal(clinicAngryEntry.el.style.color, '#a33325');
assert.equal(clinicAngryEntry.bar.style.display, 'none');
clinicPatient.angry = false;
m.lateUpdate();
assert.equal(m.labelNodes.has('clinic-customer:clinic-patient'), false, '正常康复离院不留怒离牌');

m.simulation.levelDefinition.clinic.receptionPoint = { x: -2, z: -3 };
m.simulation.levelDefinition.clinic.rooms[0].cleanPoint = { x: 2, z: 1 };
clinicRoom.built = true;
clinicRoom.therapy = 'acupuncture';
clinicRoom.phase = 'empty';
m.simulation.state.clinic.openingGuide = { phase: 'reception' };
m.lateUpdate();
assert(m.labelNodes.get('build:guide:clinic-opening-reception').showArrow);
m.simulation.state.clinic.openingGuide = { phase: 'treat', roomId: 'clinic-01' };
m.lateUpdate();
assert(!m.labelNodes.has('build:guide:clinic-opening-reception'));
assert(m.labelNodes.get('build:guide:clinic-opening-treat').showArrow);
m.simulation.state.clinic.openingGuide.phase = 'clean';
m.lateUpdate();
assert(!m.labelNodes.has('build:guide:clinic-opening-treat'));
assert(m.labelNodes.get('build:guide:clinic-opening-clean').showArrow);
styleWrites = 0;
m.lateUpdate();
assert.equal(styleWrites, 0, 'unchanged clinic guide must reuse DOM and transforms');
m.simulation.state.clinic.openingGuide.phase = 'done';
m.lateUpdate();
assert(!m.labelNodes.has('build:guide:clinic-opening-clean'));

m.clearLabels();
assert.equal(m.labelNodes.size, 0);
assert.equal(m.labels.children.length, 0);

console.log(
  [
    'PASS: TypeScript transpile; 600 consecutive per-frame positions;',
    ' stable node/image/text identity; no steady-state DOM allocations, ',
    'src/text/style rewrites; batched projections;',
    ' correct visual actor/MAX anchors; checkout/smile/input counts and ',
    'opening harvest-stock-checkout guide; offscreen reuse;',
    ' state/icon changes; entity removal and cache cleanup.',
  ].join(''),
);
