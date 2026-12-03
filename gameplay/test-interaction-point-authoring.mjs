import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { Game } from '../cocos-first/assets/scripts/Game.ts';
import * as levelDefaults from '../cocos-first/assets/scripts/level/LevelDefaults.ts';

const { createDefaultLevelDefinition } = levelDefaults;

const require = createRequire(import.meta.url);
const ts = require('typescript');
const engine = require('./helpers/rendering-harness.cjs');
const progression = require('./helpers/unlock-editor-metadata.cjs');
const { Node: HarnessNode, Mat4, Quat, Vec3 } = engine;
const scriptRoot = '../cocos-first/assets/scripts/authoring/';
const dataRoot = '../cocos-first/assets/resources/mm/wenxiong1/';

const pointKinds = [
  'customerSlots',
  'queueSlots',
  'lookAtPoints',
  'usePoint',
  'customerPoint',
  'inputPoint',
  'outputPoint',
  'queueEntryPoint',
];

/** 直接读取工作区资产，防止构建缓存掩盖作者场景未保存的问题。 */
function read(relative) {
  return readFileSync(new URL(relative, import.meta.url), 'utf8');
}

/** 解码真实 JSON 记录，所有断言均基于当前保存的数据。 */
function json(relative) {
  return JSON.parse(read(relative));
}

/** 计算 Creator 序列化组件类型，避免仅凭相似字段误识别作者组件。 */
function scriptType(name) {
  const hex = json(scriptRoot + name + '.ts.meta').uuid.replaceAll('-', '');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let result = hex.slice(0, 5);

  for (let i = 5; i < hex.length; i += 3) {
    const value = Number.parseInt(hex.slice(i, i + 3), 16);

    result += alphabet[value >> 6] + alphabet[value & 63];
  }

  return result;
}

/** 在既有变换替身上补齐原生同节点组件查询，真实作者身份仍通过 instanceof 匹配。 */
class Node extends HarnessNode {
  /** 将世界位置逆变换到当前父节点局部空间，覆盖作者方法真实迁移独立工作点的调用。 */
  setWorldPosition(...coordinates) {
    const world = new Vec3().set(...coordinates);

    this.setPosition(
      this.parent
        ? Vec3.transformMat4(new Vec3(), world, Mat4.invert(new Mat4(), this.parent.worldMatrix))
        : world,
    );
  }

  /** 编辑器元数据读取组件索引，必须只返回当前节点的同类实例。 */
  getComponents(Type) {
    return this.components.filter(
      /** 保持与 Creator 相同的组件类型筛选语义。 */ (component) => component instanceof Type,
    );
  }
}

/** 用最小组件基类隔离引擎生命周期，编译逻辑仍运行真实源码。 */
class Component {}

/** 相机仅承载作者场景保存的字段，测试不启动渲染线程。 */
class Camera {}

/** 维持 JSON 资源类型身份，实际数据由场景引用恢复。 */
class JsonAsset {}

/** 装饰器不影响测试类，持久字段另外从真实场景记录恢复。 */
function decorator() {}

/** 递归加载真实作者组件，并复用同一类身份供节点查询。 */
function modules() {
  const cache = new Map();

  /** 只替代引擎与既有测试夹具，作者模块之间保持真实调用。 */
  function load(name, parent = new URL(scriptRoot, import.meta.url)) {
    const filename = new URL(name.endsWith('.ts') ? name : `${name}.ts`, parent);
    const cacheKey = filename.href;

    if (cache.has(cacheKey)) return cache.get(cacheKey);

    const exports = {};

    cache.set(cacheKey, exports);

    const compiled = ts.transpileModule(readFileSync(filename, 'utf8'), {
      compilerOptions: {
        target: ts.ScriptTarget.ES2020,
        module: ts.ModuleKind.CommonJS,
        experimentalDecorators: true,
      },
    });

    vm.runInNewContext(compiled.outputText, {
      exports,
      /** 作者模块使用同一引擎替身，纯数据和元信息沿用正式测试依赖。 */
      require(path) {
        if (path === 'cc/env') return { EDITOR: true };

        if (path === 'cc')
          return {
            ...engine,
            Node,
            Component,
            Camera,
            JsonAsset,
            CCString: String,
            /** 枚举注册保持数字与字符串原值。 */
            Enum(value) {
              return value;
            },
            _decorator: {
              ccclass: decorator,
              menu: decorator,
              property: decorator,
              executeInEditMode: decorator,
            },
          };

        if (path.includes('LevelDefaults')) return levelDefaults;

        if (
          path.includes('ProgressionPlan') ||
          path.includes('BalanceRules') ||
          path.includes('PadFocusRules') ||
          path === './UnlockEditorMetadata'
        )
          return progression;

        if (path === './LevelEditorBuilder') return {};

        return load(path, filename);
      },
    });

    return exports;
  }

  return load;
}

/** 恢复已保存的文兄关节点、组件与引用，验证独立点位确实是场景资产的一部分。 */
function fixture() {
  const records = json('../cocos-first/assets/scenes/Store01_Wenxiong.scene');
  const definition = json(dataRoot + 'level-definition.json');
  const assetUuid = json(dataRoot + 'level-definition.json.meta').uuid;
  const load = modules();
  const types = new Map([['cc.Camera', Camera]]);

  for (const name of [
    'LevelAuthoring',
    'BalanceAuthoring',
    'FacilityAuthoring',
    'StaticSourceAuthoring',
    'SpawnMarker',
    'ObstacleAuthoring',
    'UnlockPadAuthoring',
    'DeliveryTaskAuthoring',
    'InteractionPointAuthoring',
    'InteractionAreaAuthoring',
  ])
    types.set(scriptType(name), load(name)[name]);

  const objects = new Map();

  for (const [index, record] of records.entries()) {
    if (record.__type__ === 'cc.Node' || record.__type__ === 'cc.Scene') {
      const node = new Node(record._name);

      node.setPosition(record._lpos);
      node.setRotation(new Quat(record._lrot.x, record._lrot.y, record._lrot.z, record._lrot.w));
      node.setScale(record._lscale);
      node.active = record._active;
      objects.set(index, node);
    } else if (types.has(record.__type__)) objects.set(index, new (types.get(record.__type__))());
  }

  /** 恢复节点引用与矩阵字段，只将基础定义资源解码为可编译 JSON。 */
  function value(field) {
    if (Array.isArray(field)) return field.map(value);

    if (!field || typeof field !== 'object') return field;

    if ('__id__' in field) return objects.get(field.__id__);

    if ('__uuid__' in field) return field.__uuid__ === assetUuid ? { json: definition } : field;

    if (field.__type__ === 'cc.Vec3') return new Vec3(field.x, field.y, field.z);

    if (field.__type__ === 'cc.Quat') return new Quat(field.x, field.y, field.z, field.w);

    return field;
  }

  for (const [index, object] of objects) {
    const record = records[index];

    if (object instanceof Node) {
      if (record._parent) objects.get(record._parent.__id__).addChild(object);

      continue;
    }

    object.node = objects.get(record.node.__id__);
    object.node.components.push(object);

    for (const [key, field] of Object.entries(record))
      if (!key.startsWith('_') && key !== 'node') object[key] = value(field);

    if (object instanceof Camera) object.orthoHeight = record._orthoHeight;
  }

  const author = objects.get(1).getComponentsInChildren(load('LevelAuthoring').LevelAuthoring)[0];

  assert(author, '文兄关必须保存可编译的作者入口');

  return { author, definition, load, records, objects };
}

/** 以小容差比较逻辑平面点，允许 Creator 保存浮点数带来的舍入。 */
function closePoint(actual, expected) {
  assert(Math.hypot(actual.x - expected.x, actual.z - expected.z) < 1e-4);
}

/** 编译结果经过正式经营层解析，避免只验证中间覆盖数据而漏掉重复变换。 */
function gameFrom(author) {
  return new Game({ levelDefinition: JSON.parse(JSON.stringify(author.compile())) });
}

/** 按业务字段及数组序号取得作者点，不依赖节点显示名称。 */
function marker(facility, Point, kind, index = 0) {
  const result = facility.getComponentsInChildren(Point).find(
    /** 同一设施可以保存多类点，数组顺序必须由显式序号确定。 */
    (point) => point.kind === kind && point.index === index,
  );

  assert(result, `${facility.name} 缺少 ${kind}[${index}] 作者点`);

  return result;
}

test(
  'Wenxiong persists visible individual interaction points and editable interaction regions',
  /** 检查每个正式点位与触发区域均保存为可见原生节点，不能只有运行时生成记录。 */
  () => {
    const { author, definition, load, records, objects } = fixture();
    const Point = load('InteractionPointAuthoring').InteractionPointAuthoring;
    const Area = load('InteractionAreaAuthoring').InteractionAreaAuthoring;

    for (const station of definition.stations) {
      const facility = author.getFacilityNode(station.id);

      for (const kind of pointKinds) {
        if (!station[kind]) continue;

        if (
          kind === 'customerPoint' &&
          (station.customerSlots?.length || station.queueSlots?.length)
        )
          continue;

        const source = Array.isArray(station[kind]) ? station[kind] : [station[kind]];

        for (const [index, original] of source.entries()) {
          const point = marker(facility, Point, kind, index);

          assert(point.visual instanceof Node, `${station.id} ${kind}[${index}] 缺少可见标记`);
          assert.equal(JSON.parse(point.sourceJson).id, original.id);

          closePoint({ x: point.node.worldPosition.x, z: -point.node.worldPosition.z }, original);

          const recordIndex = [...objects].find(
            /** 定位实际保存的标记模型，验证资源引用在场景中持久存在。 */
            ([, object]) => object === point.visual,
          )[0];

          assert(
            records[recordIndex]._components.some(
              /** 使用原生网格渲染标记，避免只有空节点导致 Editor 仍然看不见。 */
              (reference) => records[reference.__id__].__type__ === 'cc.MeshRenderer',
            ),
          );
        }
      }

      const sourceArea = definition.interactionAreas?.[station.id];

      for (const side of ['input', 'output', 'service', 'cash']) {
        for (const [index, original] of (sourceArea?.[side] || []).entries()) {
          const area = facility.getComponentsInChildren(Area).find(
            /** 区域按输入输出职责和序号对应原始交互合同。 */
            (item) => item.side === side && item.index === index,
          );

          assert(area, `${station.id} 缺少 ${side}[${index}] 区域`);
          assert(area.visual instanceof Node);
          assert.equal(area.vertices.length, original.corners.length);
        }
      }
    }
  },
);

test(
  'every colored editor marker keeps a saved material asset with its intended color',
  /** 核对所有点、区域顶点及边线的材质引用与真实资源，防止保存后退化成缺材质粉色。 */
  () => {
    const root = '../cocos-first/assets/editor-models/';
    const materialAssets = new Map();

    for (const name of readdirSync(new URL(root, import.meta.url))) {
      if (!/^interaction-[\da-f]{6}\.mtl$/.test(name)) continue;

      const material = json(root + name);
      const color = material._props[0].mainColor;
      const expected = name.slice('interaction-'.length, -'.mtl'.length);

      assert.equal(color.__type__, 'cc.Vec4', '无光颜色保存为归一化向量，防止编辑器过曝成白色');
      assert.equal(color.w, 1);

      const actual = [color.x, color.y, color.z]
        .map(
          /** 将持久颜色按资源名格式展开，确保各用途颜色没有保存为同一种默认值。 */
          (channel) =>
            Math.round(channel * 255)
              .toString(16)
              .padStart(2, '0'),
        )
        .join('');

      assert.equal(material.__type__, 'cc.Material');
      assert(material._effectAsset?.__uuid__, `${name} 缺少原生效果引用`);
      assert.equal(actual, expected);
      const blend = material._states[0].blendState.targets[0];

      assert.equal(blend.blend, true, '标记应在实体之后绘制，避免取货点被设施挡住');
      assert.equal(blend.blendSrc, 2, 'Creator 的 SRC_ALPHA 枚举为 2');
      assert.equal(blend.blendDst, 4, 'Creator 的 ONE_MINUS_SRC_ALPHA 枚举为 4');
      materialAssets.set(json(root + name + '.meta').uuid, material);
    }

    const records = json('../cocos-first/assets/scenes/Store01_Wenxiong.scene');
    let markerCount = 0;

    for (const node of records) {
      if (node.__type__ !== 'cc.Node' || !node._name.startsWith('仅编辑器可见 ·')) continue;

      for (const reference of node._components) {
        const renderer = records[reference.__id__];

        if (renderer.__type__ !== 'cc.MeshRenderer') continue;

        const uuid = renderer._materials?.[0]?.__uuid__;

        assert(uuid, `${node._name} 缺少持久材质引用`);
        assert(materialAssets.has(uuid), `${node._name} 的材质必须指向实际 interaction .mtl 资源`);
        markerCount++;
      }
    }

    assert(markerCount > 0, '文兄关必须保存带颜色的点位与区域标记');
  },
);

test(
  'editing one shelf pickup marker changes the real shopping target without moving its model',
  /** 单独移动第一取货点，核对经营层目标变化、其他点不变且基础 JSON 未被改写。 */
  () => {
    const { author, definition, load } = fixture();
    const Point = load('InteractionPointAuthoring').InteractionPointAuthoring;
    const facility = author.getFacilityNode('Shelf02_Tomato');
    const point = marker(facility, Point, 'customerSlots');
    const baseline = gameFrom(author).station('Shelf02_Tomato');

    point.node.setPosition(
      point.node.position.x + 0.4,
      point.node.position.y,
      point.node.position.z,
    );

    const game = gameFrom(author);
    const shelf = game.station('Shelf02_Tomato');

    closePoint(shelf, baseline);

    closePoint(shelf.customerSlots[0], {
      x: baseline.customerSlots[0].x + 0.4,
      z: baseline.customerSlots[0].z,
    });

    closePoint(shelf.customerSlots[1], baseline.customerSlots[1]);
    shelf.active = true;
    shelf.unlocked = true;
    shelf.stock = 5;

    const customer = {
      id: 'author-pickup',
      x: shelf.customerSlots[0].x,
      z: shelf.customerSlots[0].z,
      customerGroupId: 'left',
      demand: [{ product: shelf.product, quantity: 1 }],
      basket: [],
      path: [],
      wait: 0,
    };

    game.state.customers.push(customer);
    game._selectShelf(customer);
    assert.equal(customer.shelf, shelf.id);
    closePoint(customer.shelfRequestedPoint, shelf.customerSlots[0]);
    assert.equal(JSON.stringify(author.baseDefinition.json), JSON.stringify(definition));
  },
);

test(
  'edited queue order and queue entrance are used by the actual customer queue planner',
  /** 改第二排队槽与队尾入口，核对先走入口再走自身槽且队首未被联动移动。 */
  () => {
    const { author, load } = fixture();
    const Point = load('InteractionPointAuthoring').InteractionPointAuthoring;
    const facility = author.getFacilityNode('CashierDesk2');
    const baseline = gameFrom(author).station('CashierDesk2');
    const second = marker(facility, Point, 'queueSlots', 1);
    const entry = marker(facility, Point, 'queueEntryPoint');

    second.node.setPosition(
      second.node.position.x + 1,
      second.node.position.y,
      second.node.position.z - 1,
    );

    entry.node.setPosition(entry.node.position.x + 1, entry.node.position.y, entry.node.position.z);
    const game = gameFrom(author);
    const cashier = game.station('CashierDesk2');

    closePoint(cashier.queueSlots[0], baseline.queueSlots[0]);

    closePoint(cashier.queueSlots[1], {
      x: baseline.queueSlots[1].x + 1,
      z: baseline.queueSlots[1].z + 1,
    });

    closePoint(cashier.queueEntryPoint, {
      x: baseline.queueEntryPoint.x + 1,
      z: baseline.queueEntryPoint.z,
    });

    const customer = { id: 'author-queue', x: cashier.x, z: cashier.z, path: [] };

    cashier.queue = ['first-customer', customer.id];
    game._queueTarget(customer, cashier);
    closePoint(customer.target, cashier.queueEntryPoint);
    customer.x = cashier.queueEntryPoint.x;
    customer.z = cashier.queueEntryPoint.z;
    game._queueTarget(customer, cashier);
    assert.equal(customer.queueSlot, 1);
    assert.equal(customer.queueSlotId, cashier.queueSlots[1].id);
    closePoint(customer.target, cashier.queueSlots[1]);
  },
);

test(
  'parent rotation and independent point edits reach simulation exactly once',
  /** 设施整体旋转平移后再改独立点位，所有运行坐标应等于作者节点当前世界位置。 */
  () => {
    const { author, load } = fixture();
    const Point = load('InteractionPointAuthoring').InteractionPointAuthoring;
    const facility = author.getFacilityNode('CashierDesk2');
    const point = marker(facility, Point, 'queueSlots', 1);

    facility.setPosition(facility.position.x + 3, facility.position.y, facility.position.z - 2);
    facility.setRotationFromEuler(0, 35, 0);
    point.node.setPosition(point.node.position.x + 1, point.node.position.y, point.node.position.z);
    const station = gameFrom(author).station('CashierDesk2');

    for (const kind of ['queueSlots', 'lookAtPoints', 'usePoint', 'queueEntryPoint']) {
      const items = facility.getComponentsInChildren(Point).filter(
        /** 每类点都应随设施整体变换，仍以各自当前节点坐标作为最终结果。 */
        (item) => item.kind === kind,
      );

      for (const item of items) {
        const actual = Array.isArray(station[kind]) ? station[kind][item.index] : station[kind];

        closePoint(actual, { x: item.node.worldPosition.x, z: -item.node.worldPosition.z });
      }
    }
  },
);

test(
  'legacy scenes without point components retain the original JSON slots and regions',
  /** 模拟尚未补点位的旧场景，编译仍保留原始交互数据且不影响其他关卡。 */
  () => {
    const { author, definition, load } = fixture();
    const Point = load('InteractionPointAuthoring').InteractionPointAuthoring;
    const Area = load('InteractionAreaAuthoring').InteractionAreaAuthoring;

    for (const component of [
      ...author.node.getComponentsInChildren(Point),
      ...author.node.getComponentsInChildren(Area),
    ])
      component.node.components = component.node.components.filter(
        /** 只移除新作者组件，不触碰设施根、模型与其他作者配置。 */
        (item) => item !== component,
      );

    const game = gameFrom(author);

    for (const station of definition.stations) {
      const result = game.station(station.id);

      for (const kind of pointKinds) {
        if (!station[kind]) continue;

        const expected = Array.isArray(station[kind]) ? station[kind] : [station[kind]];
        const actual = Array.isArray(result[kind]) ? result[kind] : [result[kind]];

        assert.equal(actual.length, expected.length);

        for (const [index, point] of expected.entries()) closePoint(actual[index], point);
      }
    }

    assert.equal(JSON.stringify(author.baseDefinition.json), JSON.stringify(definition));
  },
);

test(
  'editing an interaction polygon changes its real compiled contact corners',
  /** 区域整体移动与单顶点修改都进入实际交互合同，并随设施父节点只变换一次。 */
  () => {
    const { author, load } = fixture();
    const Area = load('InteractionAreaAuthoring').InteractionAreaAuthoring;
    const facility = author.getFacilityNode('Shelf02_Tomato');

    const area = facility.getComponentsInChildren(Area).find(
      /** 货架补货面必须有可编辑的输入触发区域。 */
      (item) => item.side === 'input' && item.index === 0,
    );

    assert(area);
    area.node.setPosition(area.node.position.x + 1, area.node.position.y, area.node.position.z - 1);
    const first = area.vertices[0];

    first.setPosition(first.position.x + 0.3, first.position.y, first.position.z);
    facility.setPosition(facility.position.x + 2, facility.position.y, facility.position.z);
    const game = gameFrom(author);

    const result = game.playerInteractions.interactionAreas(
      game.station('Shelf02_Tomato'),
      'input',
    )[0];

    assert.equal(result.contactId, JSON.parse(area.sourceJson).contactId);

    for (const [index, vertex] of area.vertices.entries())
      closePoint(result.corners[index], { x: vertex.worldPosition.x, z: -vertex.worldPosition.z });
  },
);

test(
  'real balance authoring shares component identity and compiles native node conditions',
  /** 真实新模块必须进入已有场景夹具；有效节点被编译，跨作者节点则由正式校验拒绝。 */
  () => {
    const { author, load } = fixture();
    const Balance = load('BalanceAuthoring').BalanceAuthoring;
    const { BalanceUpgradeStep } = load('./BalanceAuthoring');
    const Pad = load('UnlockPadAuthoring').UnlockPadAuthoring;
    const balance = author.node.getComponent(Balance);

    const pad = author.node.getComponentsInChildren(Pad).find(
      /** 选择当前关卡的真实建设节点，不伪造稳定前置身份。 */
      (candidate) => candidate.kind === 0,
    );

    assert(balance, '已保存的经营作者组件必须实际反序列化');
    assert.equal(load('./BalanceAuthoring').BalanceAuthoring, Balance);
    assert.equal(balance.compile(), null);
    assert(author.getBalanceEditorData().balanceAuthoring.componentIndex >= 0);
    const step = new BalanceUpgradeStep();

    step.value = 7;
    step.cost = 19;
    step.prerequisites = [pad.node];
    balance.overridePlayerBaseSpeed = true;
    balance.playerBaseSpeed = 29;
    balance.capacityTrackMode = 1;
    balance.capacityLevels = [step];
    const compiled = JSON.parse(JSON.stringify(author.compile()));

    assert.equal(compiled.balance.player.baseSpeed, 29);

    assert.deepEqual(compiled.balance.player.capacity.levels[0], {
      value: 7,
      cost: 19,
      requires: [pad.key],
    });

    assert.equal(progression.effectivePlayerSpeed(new Game({ levelDefinition: compiled })), 29);
    const foreign = new Node('不属于当前作者的前置节点');

    foreign.addComponent(Pad).unlockId = pad.unlockId;
    step.prerequisites = [foreign];

    assert.throws(
      /** 同名的外部节点不能冒充当前场景内的原生引用。 */
      () => author.compile(),
      /__missing|不存在|引用/,
    );
  },
);

/** 独立现金高度由可保存的原生区域根取得，移除设施增量后只会由运行层应用一次。 */
test('native interaction contact height follows its authored root without changing old mats', () => {
  const load = modules();
  const Area = load('InteractionAreaAuthoring').InteractionAreaAuthoring;
  const node = new Node('台前地面领金币范围');
  const area = node.addComponent(Area);

  node.setPosition(63, 1, -6);
  area.sourceJson = JSON.stringify({ contactId: 'video:altar-cash-ground', product: 'cash' });
  const delta = Mat4.fromRTS(new Mat4(), new Quat(), new Vec3(3, 1, 2), new Vec3(1, 1, 1));
  const inverse = Mat4.invert(new Mat4(), delta);

  assert.equal(area.compile(inverse).contactHeight, undefined, '旧Mat没有独立高度声明');
  area.useContactHeight = true;
  assert.equal(area.compile(inverse).contactHeight, 0, '独立高度在设施基准空间保存');
  assert.equal(area.compile(new Mat4()).contactHeight, 1, '真实作者根高度改变会参与编译');
});

/** 地面迁移只重用原输入框和工作点，台上桌体、库存槽与后续作者调整必须保留。 */
test('地面供布迁移复用输入与员工站位，并保留台上库存槽', () => {
  const load = modules();
  const Ritual = load('RitualAuthoring').RitualAuthoring;
  const Facility = load('FacilityAuthoring').FacilityAuthoring;
  const Area = load('InteractionAreaAuthoring').InteractionAreaAuthoring;
  const Point = load('InteractionPointAuthoring').InteractionPointAuthoring;
  const scene = new Node('视频场景');
  const ritualNode = new Node('祭祀作者');
  const facilityNode = new Node('纱布桌原生设施');

  scene.addChild(ritualNode);
  scene.addChild(facilityNode);
  const ritual = ritualNode.addComponent(Ritual);
  const facility = facilityNode.addComponent(Facility);

  facility.stationId = 'u11';
  const table = new Node('台上纱布桌模型');

  facilityNode.addChild(table);
  table.setWorldPosition(40, 2.5, -25);
  const stock = [];

  for (let index = 0; index < 96; index++) {
    const node = new Node(`库存槽 ${index}`);

    facilityNode.addChild(node);
    node.setWorldPosition(39.25 + (index % 2) * 1.5, 4.8 + Math.floor(index / 6) * 1.05, -22.7);
    const slot = node.addComponent(Point);

    slot.kind = 'inputSlots';
    slot.index = index;
    stock.push(node);
  }

  for (const kind of ['inputPoint', 'usePoint']) {
    const node = new Node(kind);

    facilityNode.addChild(node);
    node.setWorldPosition(40, 2.5, -19.5);
    const point = node.addComponent(Point);

    point.kind = kind;
  }

  const areaNode = new Node('原台上输入区域');

  facilityNode.addChild(areaNode);
  areaNode.setWorldPosition(40, 2.5, -19.5);
  const area = areaNode.addComponent(Area);

  area.sourceJson = JSON.stringify({ contactId: 'u11:input:0', product: 'cloth' });
  area.product = 'cloth';

  area.vertices = [0, 1, 2, 3].map(
    /** 初始四角故意位于台上，必须由实际迁移方法替换其世界坐标。 */
    (index) => {
      const node = new Node(`输入角点 ${index}`);

      areaNode.addChild(node);
      node.setPosition(index % 2, 0, Math.floor(index / 2));

      return node;
    },
  );

  ritual.shortageMarker = new Node('缺布红叉');
  ritualNode.addChild(ritual.shortageMarker);
  const tableBefore = table.worldPosition;

  const stockBefore = stock.map(
    /** 保存全部库存槽，不能只检验第一个槽。 */ (node) => node.worldPosition,
  );

  const result = ritual.ensureGroundSupplyArea();

  assert.equal(result.migrated, true);
  assert.deepEqual({ ...result.inputPoint }, { x: 39.094, y: 0, z: 11.977 });
  assert.equal(result.contactHeight, 0);
  assert.equal(result.contactId, 'video:altar-cloth-ground');
  assert.equal(facilityNode.getComponentsInChildren(Area).length, 1);
  const compiled = area.compile(new Mat4());

  assert.equal(compiled.contactHeight, 0);

  assert.deepEqual(
    Array.from(
      compiled.corners,
      /** 验证真实触发框已移到台阶左下方而非只扩大旧框。 */ (point) => [point.x, point.y, point.z],
    ),
    [
      [37.094, 0, 9.977],
      [41.094, 0, 9.977],
      [41.094, 0, 13.977],
      [37.094, 0, 13.977],
    ],
  );

  assert.deepEqual(table.worldPosition, tableBefore);

  assert.deepEqual(
    stock.map(/** 所有96个库存槽仍位于原台上位置。 */ (node) => node.worldPosition),
    stockBefore,
  );

  const usePoint = facilityNode.getComponentsInChildren(Point).find(
    /** 员工既有usePoint入口也须移至同一输入位置，不能继续跑台上。 */
    (point) => point.kind === 'usePoint',
  );

  assert.deepEqual(usePoint.node.worldPosition, new Vec3(39.094, 0, -11.977));
  assert.deepEqual(ritual.shortageMarker.worldPosition, new Vec3(39.094, 4, -11.977));
  area.vertices[0].setWorldPosition(37, 0, -8.5);
  assert.equal(ritual.ensureGroundSupplyArea().migrated, false);
  assert.equal(area.vertices[0].worldPosition.x, 37, '幂等重跑不得覆盖作者手动调整的角点');
  assert.deepEqual(ritual.ensureGroundSupplyArea().inputPoint, result.inputPoint);
  assert.deepEqual(ritual.ensureGroundSupplyArea().inputPoint, result.inputPoint);
});
