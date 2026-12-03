import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { Game } from '../cocos-first/assets/scripts/Game.ts';
import * as levelDefaults from '../cocos-first/assets/scripts/level/LevelDefaults.ts';

import {
  SCENE_CATALOG,
  reconstructionScene,
  reconstructionSaveSlot,
  resolveReconstructionScene,
} from '../cocos-first/assets/scripts/level/SceneCatalog.ts';

const { createDefaultLevelDefinition } = levelDefaults;
const require = createRequire(import.meta.url);
const ts = require('typescript');
const { Node: HarnessNode, Mat4, Quat, Vec3 } = require('./helpers/rendering-harness.cjs');
const progression = require('./helpers/unlock-editor-metadata.cjs');
const scripts = '../cocos-first/assets/scripts/';

const stores = [
  { number: '03', name: 'Store03_Portrait' },
  { number: '13', name: 'Store13_Cross' },
];

test(
  'deleting the last authored delivery point removes its base task and completion gate',
  /** 从真实作者场景添加再删除最后一个任务，验证运行不会恢复基础 JSON 中的隐藏任务。 */
  () => {
    const { author, types, definition } = fixture(stores[0]);
    const Task = types.get(scriptType('DeliveryTaskAuthoring'));
    const taskNode = new Node('可删除的作者提交点');

    author.node.addChild(taskNode);
    const task = new Task();

    task.node = taskNode;
    taskNode.components.push(task);
    task.taskId = 'editable-goal';
    task.label = '可删除目标';
    task.product = 'tomato';
    task.amount = 5;
    task.requiredForCompletion = true;

    author.baseDefinition = {
      json: {
        ...definition,
        deliveryTasks: [JSON.parse(JSON.stringify(task.compile()))],
      },
    };

    const before = new Game({ levelDefinition: JSON.parse(JSON.stringify(author.compile())) });

    assert.equal(before.deliveryTasks.length, 1);
    assert.equal(before.deliveryTaskSystem.hasCompletionTasks, true);

    taskNode.components = [];
    const compiled = JSON.parse(JSON.stringify(author.compile()));
    const after = new Game({ levelDefinition: compiled });

    assert.deepEqual(compiled.deliveryTasks, []);
    assert.equal(after.deliveryTasks.length, 0);
    assert.equal(after.deliveryTaskSystem.hasCompletionTasks, false);
    assert.equal(after.levelDefinition.completionAllPads, definition.completionAllPads);
  },
);

/** 读取工作区实际保存的数据，场景未补地编时直接失败。 */
function read(relative) {
  return readFileSync(new URL(relative, import.meta.url), 'utf8');
}

/** 解码 JSON 资产与场景，不从构建缓存或历史验收报告取值。 */
function json(relative) {
  return JSON.parse(read(relative));
}

/** 在既有变换替身上补齐原生同节点组件查询，真实作者身份仍通过 instanceof 匹配。 */
class Node extends HarnessNode {
  /** 编辑器元数据读取组件索引，必须只返回当前节点的同类实例。 */
  getComponents(Type) {
    return this.components.filter(
      /** 保持与 Creator 相同的组件类型筛选语义。 */ (component) => component instanceof Type,
    );
  }
}

/** 仅替代引擎组件基类，作者编译、设施差量和出生点逻辑均执行真实代码。 */
class Component {}

/** 相机字段由真实场景的序列化值注入，测试不自行创建默认镜头。 */
class Camera {}

/** 保留资源类型身份，运行入口测试用它验证 JSON 加载参数。 */
class JsonAsset {}

/** 将 Creator 的脚本 UUID 转为场景中的压缩类型标识，避免按字段误认组件。 */
function scriptType(name) {
  const hex = json(`${scripts}authoring/${name}.ts.meta`).uuid.replaceAll('-', '');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let encoded = hex.slice(0, 5);

  for (let i = 5; i < hex.length; i += 3) {
    const value = Number.parseInt(hex.slice(i, i + 3), 16);

    encoded += alphabet[value >> 6] + alphabet[value & 63];
  }

  return encoded;
}

/** 装饰器不改变测试中的类和属性，持久字段另外从真实场景恢复。 */
function decorator() {}

/** 只隔离 Cocos 接口，递归加载作者组件以真实计算完整设施变换。 */
function loadAuthoringModules() {
  const cache = new Map();

  /** 递归转译作者模块，复用组件类型以保留场景查询的身份判断。 */
  function load(name, parent = new URL(`${scripts}authoring/`, import.meta.url)) {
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
      /** 纯数据依赖接入现有夹具；作者组件之间保持真实相互引用。 */
      require(path) {
        if (path === 'cc/env') return { EDITOR: true };

        if (path === 'cc')
          return {
            Component,
            Camera,
            JsonAsset,
            Node,
            Mat4,
            Quat,
            Vec3,
            CCString: String,
            /** 枚举注册仅保留原值，不影响作者组件中使用的数字角色。 */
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
  ])
    types.set(scriptType(name), load(name)[name]);

  return types;
}

/** 从 Creator 已保存的节点、父子关系和组件字段恢复可执行作者场景。 */
function fixture(store) {
  const records = json(`../cocos-first/assets/scenes/${store.name}.scene`);
  const root = `../cocos-first/assets/resources/mm/store${store.number}/`;
  const definition = json(root + 'level-definition.json');
  const assetUuid = json(root + 'level-definition.json.meta').uuid;
  const types = loadAuthoringModules();
  const objects = new Map();

  for (const [index, record] of records.entries()) {
    if (record.__type__ === 'cc.Node' || record.__type__ === 'cc.Scene') {
      const node = new Node(record._name);

      node.setPosition(record._lpos);

      node.rotation = new Quat(record._lrot.x, record._lrot.y, record._lrot.z, record._lrot.w);

      node.setScale(record._lscale);
      objects.set(index, node);
    } else if (types.has(record.__type__)) objects.set(index, new (types.get(record.__type__))());
  }

  /** 解析持久字段中的节点引用和向量，不向新关卡注入普通第一店资源。 */
  function value(field) {
    if (Array.isArray(field)) return field.map(value);

    if (!field || typeof field !== 'object') return field;

    if ('__id__' in field) return objects.get(field.__id__);

    if ('__uuid__' in field) {
      assert.equal(field.__uuid__, assetUuid);

      return { json: definition };
    }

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

  const Authoring = types.get(scriptType('LevelAuthoring'));
  const author = objects.get(1).getComponentsInChildren(Authoring)[0];

  assert(author, `${store.name} 必须保存 LevelAuthoring，不能退回空运行入口`);

  return { author, records, types, definition, art: json(root + 'scene.json') };
}

/** 使用小容差核对 Creator 序列化和矩阵编译后的世界坐标。 */
function close(actual, expected) {
  assert(Math.abs(actual - expected) < 1e-5, `${actual} != ${expected}`);
}

for (const store of stores) {
  test(
    `${store.name} 保存完整模型、设施、出生点与镜头，作者修改进入实际交互`,
    /** 核对真实场景的资源身份及完整绑定，再让设施和玩家编辑经过编译进入经营层。 */
    () => {
      const { author, records, types, definition, art } = fixture(store);
      const Facility = types.get(scriptType('FacilityAuthoring'));
      const Source = types.get(scriptType('StaticSourceAuthoring'));
      const Spawn = types.get(scriptType('SpawnMarker'));
      const Obstacle = types.get(scriptType('ObstacleAuthoring'));
      const facilities = author.node.getComponentsInChildren(Facility);
      const sources = author.node.getComponentsInChildren(Source);
      const markers = author.node.getComponentsInChildren(Spawn);

      assert.equal(author.datasetRoot, `mm/store${store.number}`);
      assert.equal(author.levelId, definition.id);
      assert.equal(facilities.length, definition.stations.length);

      for (const [index, source] of art.nodes.entries()) {
        const binding = sources.find(
          /** 每个源模型必须保留唯一索引与完整资源路径，防止只保存设施占位框。 */
          (item) => item.sourceIndex === index && item.sourcePath === source.name,
        );

        assert(binding, source.name);

        const nodeRecord = records.find(
          /** 使用场景节点 UUID 找回原生 MeshRenderer 引用，检查网格确实持久保存。 */
          (record) =>
            record.__type__ === 'cc.Node' &&
            record._name === binding.node.name &&
            record._components.some(
              /** 按组件引用确认源模型身份，允许其他组存在同名模型。 */
              (reference) => records[reference.__id__].sourcePath === source.name,
            ),
        );

        assert(
          nodeRecord?._components.some(
            /** 原生网格和材质必须都已绑定，才能在 Editor 中直接编辑和看见。 */
            (reference) => {
              const renderer = records[reference.__id__];

              return (
                renderer.__type__ === 'cc.MeshRenderer' &&
                renderer._mesh?.__uuid__ &&
                renderer._materials?.length
              );
            },
          ),
          source.name,
        );

        if (source.extras?.facilityId)
          assert.equal(
            binding.node.parent.getComponent(Facility)?.stationId,
            source.extras.facilityId,
          );
      }

      assert.equal(
        sources.filter(
          /** 共享草地可额外保存；原场景节点的数量仍须与独立数据包完全一致。 */
          (source) => source.sourceIndex >= 0,
        ).length,
        art.nodes.length,
      );

      for (const station of definition.stations)
        assert.equal(
          author.getFacilityNode(station.id)?.getComponent(Facility).sourcePath,
          station.sourcePath,
        );

      assert.equal(
        markers.filter(
          /** 玩家出生标记必须唯一，不能只依靠 JSON 的隐藏默认值。 */
          (marker) => marker.role === 0,
        ).length,
        1,
      );

      assert.equal(
        markers.filter(
          /** 首次客流的激活槽须可编辑，不能漏掉原定义中的任何顾客。 */
          (marker) => marker.role === 1,
        ).length,
        definition.customerActivationSlots.length,
      );

      assert.equal(
        markers.filter(
          /** 后续顾客的各个入口均持久保存。 */
          (marker) => marker.role === 2,
        ).length,
        definition.customerSpawns.length,
      );

      assert.equal(
        markers.filter(
          /** 顾客的各个离场位置均持久保存。 */
          (marker) => marker.role === 3,
        ).length,
        definition.customerExits.length,
      );

      assert.equal(
        author.node.getComponentsInChildren(Obstacle).length,
        definition.navigation.obstacles.length,
      );

      assert(
        author.editorOnlyNodes.some(
          /** 碰撞分组始终保留为可编辑入口，不能只在运行时生成。 */
          (node) => node.name.startsWith('06 场景碰撞'),
        ),
      );

      assert(author.getCamera() instanceof Camera);
      assert.equal(author.getCamera().orthoHeight, definition.camera.orthoHeight);
      const baseline = JSON.parse(JSON.stringify(author.compile()));

      assert.deepEqual(baseline.playerSpawn, definition.playerSpawn);
      assert.deepEqual(baseline.customerSpawns, definition.customerSpawns);
      assert.deepEqual(baseline.customerExits, definition.customerExits);
      assert.deepEqual(baseline.navigation, definition.navigation);

      const original = definition.stations.find(
        /** 收银台同时含服务点与队列槽，能验证设施编辑影响真实交互空间。 */
        (station) => station.kind === 'cashier',
      );

      const facility = author.getFacilityNode(original.id);

      facility.setPosition(facility.position.x + 7, facility.position.y, facility.position.z - 5);

      const player = markers.find(
        /** 修改同一场景中的玩家出生位置，检查保存的出生标记也进入模拟。 */
        (marker) => marker.role === 0,
      );

      player.node.setPosition(player.node.position.x + 2, 0, player.node.position.z - 3);
      const compiled = JSON.parse(JSON.stringify(author.compile()));
      const game = new Game({ levelDefinition: compiled });
      const moved = game.station(original.id);

      // 本用例只核对设施编辑后的服务空间，显式开放测试柜台，不改变生产定义的原始锁定。
      moved.active = true;
      moved.unlocked = true;

      assert(compiled.facilityTransforms[original.id]);
      close(moved.x, original.x + 7);
      close(moved.z, original.z + 5);
      close(moved.usePoint.x, original.usePoint.x + 7);
      close(moved.usePoint.z, original.usePoint.z + 5);
      close(moved.queueSlots[0].x, original.queueSlots[0].x + 7);
      close(moved.queueSlots[0].z, original.queueSlots[0].z + 5);
      close(game.state.player.x, definition.playerSpawn.x + 2);
      close(game.state.player.z, definition.playerSpawn.z + 3);
      game.state.player.x = moved.usePoint.x;
      game.state.player.z = moved.usePoint.z;

      const interaction = game._actions(game.state.player).find(
        /** 玩家站到编辑后的服务点时，真实交互系统必须识别这一台收银设施。 */
        (action) => action.s.id === moved.id && action.kind === 'cashier',
      );

      assert(interaction, '移动后的设施服务点应提供真实收银交互');
      close(interaction.point.x, original.usePoint.x + 7);
      close(interaction.point.z, original.usePoint.z + 5);
      assert.equal(JSON.stringify(author.baseDefinition.json), JSON.stringify(definition));
    },
  );
}

test(
  '运行入口优先编译作者场景，archiveLayout 仅在缺少作者入口时回退 JSON',
  /** 执行真实启动方法中的定义表达式，避免新增地编后仍被运行时强制覆盖。 */
  async () => {
    const source = ts.createSourceFile(
      'MiniMart.ts',
      read(scripts + 'MiniMart.ts'),
      ts.ScriptTarget.Latest,
    );

    let expression;

    /** 定位真实的关卡定义初始化表达式，忽略其他启动逻辑和引擎副作用。 */
    function visit(node) {
      if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'levelDefinition')
        expression = node.initializer.getText(source);

      ts.forEachChild(node, visit);
    }

    visit(source);
    assert(expression);
    const exports = {};

    const compiled = ts.transpileModule(
      `exports.resolve = async function () { return ${expression}; };`,
      {
        compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
      },
    );

    const authored = { id: 'editor-authored' };
    const fallback = { id: 'json-fallback' };
    let loads = 0;

    vm.runInNewContext(compiled.outputText, {
      exports,
      JsonAsset,
      /** 记录真实入口是否绕过作者编译，回退时核验对应的独立数据包路径。 */
      async loadResource(path, Type) {
        loads++;
        assert.equal(path, 'mm/store03/level-definition');
        assert.equal(Type, JsonAsset);

        return { json: fallback };
      },
    });

    const context = {
      sceneInfo: { archiveLayout: true, datasetRoot: 'mm/store03' },
      levelAuthoring: {
        /** 用独特返回身份确认定义由真实 compile 分支提供。 */
        compile() {
          return authored;
        },
      },
    };

    assert.equal(await exports.resolve.call(context), authored);
    assert.equal(loads, 0);
    context.levelAuthoring = null;
    assert.equal(await exports.resolve.call(context), fallback);
    assert.equal(loads, 1);
  },
);

test(
  '匿名 Editor 预览按作者数据根识别四张关卡，具名自定义场景保留独立身份',
  /** 执行真实 prepareScene，验证 Creator 匿名场景不会误用首店资源或错误触发切场景。 */
  () => {
    const source = ts.createSourceFile(
      'MiniMart.ts',
      read(scripts + 'MiniMart.ts'),
      ts.ScriptTarget.Latest,
    );

    let body;

    /** 提取实际入口方法的完整函数体，避免测试另写一套场景识别算法。 */
    function visit(node) {
      if (ts.isMethodDeclaration(node) && node.name.getText(source) === 'prepareScene')
        body = node.body.getText(source);

      ts.forEachChild(node, visit);
    }

    visit(source);
    assert(body);

    const compiled = ts.transpileModule(`exports.prepare = function () ${body};`, {
      compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
    });

    /** 建立一次独立预览上下文，只替换场景名称和作者组件查询。 */
    function preview(name, datasetRoot, search = '') {
      const author = { datasetRoot };
      const exports = {};
      const loads = [];

      const node = {
        name,
        /** 在当前入口的子层级返回本关作者组件，覆盖真实 Editor 节点查找路径。 */
        getComponentInChildren(Type) {
          assert.equal(Type, Component);

          return author;
        },
        /** 允许作者组件直接挂在入口自身，兼容已有两关的节点组织方式。 */
        getComponent(Type) {
          assert.equal(Type, Component);

          return author;
        },
      };

      vm.runInNewContext(compiled.outputText, {
        exports,
        LevelAuthoring: Component,
        SCENE_CATALOG,
        reconstructionScene,
        reconstructionSaveSlot,
        resolveReconstructionScene,
        URLSearchParams,
        location: { search },
        director: {
          /** Creator 3.8.6 当前场景预览可返回空名称，保持该实测输入。 */
          getScene() {
            return node;
          },
        },
        /** 路由跳转显示加载提示；测试只关注是否实际调用切场景。 */
        showLoading() {},
        /** 失败回调在本测试不执行，保留依赖以便真实方法完整转译。 */
        failLoading() {},
      });

      const context = {
        node,
        /** 记录请求加载的场景，识别错误会产生多余的切换。 */
        loadSceneWithProgress(sceneName) {
          loads.push(sceneName);
        },
      };

      const accepted = exports.prepare.call(context);

      return { context, loads, accepted };
    }

    for (const expected of SCENE_CATALOG) {
      const direct = preview('', expected.datasetRoot);

      assert.equal(direct.accepted, true);
      assert.equal(direct.context.sceneInfo.id, expected.id);
      assert.equal(direct.context.saveKey, expected.saveKey);
      assert.equal(direct.context.qaHistoryKey, expected.qaHistoryKey);
      assert.equal(!!direct.context.sceneInfo.archiveLayout, !!expected.archiveLayout);
      assert.equal(direct.loads.length, 0);

      const explicit = preview('', expected.datasetRoot, `?scene=${expected.id}`);

      assert.equal(explicit.accepted, true);
      assert.equal(explicit.loads.length, 0, '同一作者场景的显式入口不能重复加载自身');
    }

    const custom = preview('Store02_WorkingCopy', 'mm/store13');

    assert.equal(custom.accepted, true);
    assert.equal(custom.context.sceneInfo.id, 'custom:Store02_WorkingCopy');
    assert.equal(custom.context.saveKey, 'mm-cocos-custom:Store02_WorkingCopy');
    assert.equal(custom.loads.length, 0);

    const switched = preview('', 'mm/store03', '?scene=store13-cross');

    assert.equal(switched.accepted, false);
    assert.deepEqual(switched.loads, ['Store13_Cross']);
  },
);

for (const store of stores) {
  test(
    `${store.name} real balance component compiles build and delivery references into runtime gates`,
    /** 参考店的真实作者数值和 Node 条件必须穿过正式编译与购买校验，不依赖缺组件回退。 */
    () => {
      const { author, types } = fixture(store);
      const Balance = types.get(scriptType('BalanceAuthoring'));
      const Pad = types.get(scriptType('UnlockPadAuthoring'));
      const Task = types.get(scriptType('DeliveryTaskAuthoring'));
      const balance = author.node.getComponent(Balance);

      const pad = author.node.getComponentsInChildren(Pad).find(
        /** 保持建设条件属于当前店，避免小店阶段标识混进参考店。 */
        (candidate) => candidate.kind === 0,
      );

      assert(balance, `${store.name} 必须恢复已保存的经营作者组件`);
      assert.equal(balance.compile(), null);
      assert(author.getBalanceEditorData().balanceAuthoring.componentIndex >= 0);
      const taskNode = new Node('数值升级测试提交点');

      author.node.addChild(taskNode);
      const task = taskNode.addComponent(Task);

      task.taskId = 'balance-authoring-check';
      task.label = '交货后开放升级';
      task.product = 'tomato';
      task.amount = 1;
      balance.overridePlayerBaseSpeed = true;
      balance.playerBaseSpeed = 27;
      balance.capacityTrackMode = 1;

      balance.capacityLevels = [
        {
          value: 7,
          cost: 11,
          prerequisites: [pad.node],
          prerequisitesAny: [task.node],
          minRank: 1,
        },
      ];

      const compiled = JSON.parse(JSON.stringify(author.compile()));

      assert.deepEqual(compiled.balance.player.capacity.levels[0], {
        value: 7,
        cost: 11,
        requires: [pad.key],
        requiresAny: [task.key],
      });

      const game = new Game({ levelDefinition: compiled });

      game.state.money = 100;
      assert.equal(progression.effectivePlayerSpeed(game), 27);
      assert.equal(game.upgrade('capacity'), false);

      if (!game.state.unlockedStages.includes(pad.unlockId))
        game.state.unlockedStages.push(pad.unlockId);

      assert.equal(game.upgrade('capacity'), false);
      game.state.deliveryTaskProgress[task.taskId] = 1;
      assert.equal(game.upgrade('capacity'), true);
      assert.equal(game.state.player.capacity, 7);
      assert.equal(game.state.money, 89);
    },
  );
}
