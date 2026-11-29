const assert = require('node:assert/strict');
const test = require('node:test');
const { loadModule, Node, MeshRenderer, makeMesh } = require('./helpers/rendering-harness.cjs');

const { StaticSceneRenderer } = loadModule('rendering/StaticSceneRenderer.ts');
const { MarkerRenderer } = loadModule('rendering/MarkerRenderer.ts');
const { CashRenderer } = loadModule('rendering/CashRenderer.ts');
const { ActorRenderer } = loadModule('rendering/ActorRenderer.ts');

/** 按真实 initialize 流程绑定作者网格和地面，后续只模拟 Creator 的销毁先后顺序。 */
function staticFixture() {
  const root = new Node('runtime');
  const authored = new Node('authored static mesh');
  const nativeRenderer = authored.addComponent(MeshRenderer);
  const originalMaterial = { name: 'original' };
  const ground = new Node('authored ground');
  const groundRenderer = ground.addComponent(MeshRenderer);
  const groundMaterial = { name: 'original ground' };

  nativeRenderer.mesh = makeMesh({});
  nativeRenderer.sharedMaterials = [originalMaterial];
  nativeRenderer.enabled = false;
  groundRenderer.sharedMaterials = [groundMaterial];
  const runtimeMaterial = { name: 'runtime' };

  const assets = {
    sceneData: { nodes: [{ name: 'source', mesh: 0 }] },
    sceneMeshes: [[{ mesh: makeMesh({}), mat: runtimeMaterial }]],
    groundMaterial: runtimeMaterial,
  };

  const space = {
    root,
    /** 单项来源映射足以执行真实静态渲染初始化，不复写受测销毁逻辑。 */
    registerSources() {},
    bindings: {
      /** 通过原路径绑定两个真实作者节点，以覆盖地面独立恢复分支。 */
      getSourceNode: (name) => (name === 'source' ? authored : ground),
    },
  };

  const renderer = new StaticSceneRenderer(assets, space);

  renderer.initialize();
  const owned = new Node('runtime owned mesh');

  renderer.ownedNodes.push(owned);

  return {
    renderer,
    authored,
    nativeRenderer,
    originalMaterial,
    groundRenderer,
    groundMaterial,
    owned,
  };
}

/** 复现 CCObject 清空 _materials 后 setter 访问 null[index]，待销毁对象仍报告普通 isValid。 */
function poisonRenderer(renderer, pending = false) {
  renderer.isValid = pending;
  renderer.toDestroy = pending;
  renderer._materials = null;

  Object.defineProperty(renderer, 'sharedMaterials', {
    /** 复现引擎销毁后清空的材质数组，而非用测试自身吞掉无效写入。 */
    get() {
      return this._materials;
    },
    /** 保留原 setter 的关键访问，让未受保护的真实模块稳定复现浏览器异常。 */
    set(materials) {
      for (let index = 0; index < materials.length; index++)
        this._materials[index] = materials[index];
    },
  });
}

/** 已销毁作者节点的 active 写入应直接失败，迫使真实模块在操作前做严格有效性检查。 */
function poisonNode(node, pending = false) {
  node.isValid = pending;
  node.toDestroy = pending;

  Object.defineProperty(node, 'active', {
    /** 仅读取旧显隐不产生副作用，销毁清理不应依赖该值。 */
    get() {
      return false;
    },
    /** 任何销毁后的显隐恢复都会中断原场景卸载，必须由受测代码阻止。 */
    set() {
      throw new Error('已销毁作者节点不能恢复显隐');
    },
  });
}

for (const status of ['alive', 'dead', 'pending']) {
  test(
    `角色节点 ${status} 时按有效性清理，身体和帽子网格均释放`,
    /** 角色本体已被父场景清除时不能再写 active，但独立动画网格仍归本渲染器所有。 */ () => {
      const renderer = new ActorRenderer({}, {}, {}, {});
      const node = new Node('actor');
      let bodyReleased = 0;
      let hatReleased = 0;

      const actor = {
        node,
        renderers: [
          {
            part: {
              /** 记录身体网格释放，验证失效节点不会导致自有资源清理提前返回。 */
              destroy() {
                bodyReleased++;
              },
            },
          },
        ],
        hatMeshes: [
          {
            dynamic: {
              /** 帽子动态网格由独立部件拥有，销毁角色时必须继续释放。 */
              destroy() {
                hatReleased++;
              },
            },
          },
        ],
      };

      if (status !== 'alive') poisonNode(node, status === 'pending');

      renderer.actors.set('actor', actor);

      assert.doesNotThrow(
        /** 真实 ActorRenderer.destroy 不得触碰已失效角色显隐。 */ () => renderer.destroy(),
      );

      renderer.destroy();
      assert.equal(bodyReleased, 1);
      assert.equal(hatReleased, 1);

      if (status === 'alive') {
        assert.equal(node.active, false);
        assert.equal(node.destroyed, true);
      }
    },
  );
}

test(
  '编辑器节点存活时恢复原材质、显隐和 renderer 开关，重复销毁安全',
  /** 手动卸载运行时展示仍须恢复 Editor，不能靠一律不恢复来规避场景切换错误。 */ () => {
    const fixture = staticFixture();

    fixture.authored.active = false;
    fixture.nativeRenderer.enabled = true;
    fixture.renderer.destroy();
    assert.equal(fixture.authored.active, true);
    assert.equal(fixture.nativeRenderer.enabled, false);
    assert.strictEqual(fixture.nativeRenderer.sharedMaterials[0], fixture.originalMaterial);
    assert.strictEqual(fixture.groundRenderer.sharedMaterials[0], fixture.groundMaterial);
    assert.equal(fixture.owned.destroyed, true);

    assert.doesNotThrow(
      /** 重复清理已释放索引不再触碰作者节点或运行时资源。 */ () => fixture.renderer.destroy(),
    );
  },
);

for (const pending of [false, true]) {
  test(
    `场景子节点${pending ? '待销毁' : '已销毁'}时跳过作者恢复，仍清理自有节点`,
    /** 覆盖已析构组件和严格检查才会识别的待销毁对象，复现父组件较晚 onDestroy 的情形。 */ () => {
      const fixture = staticFixture();

      poisonNode(fixture.authored, pending);
      poisonRenderer(fixture.nativeRenderer, pending);
      poisonRenderer(fixture.groundRenderer, pending);

      assert.doesNotThrow(
        /** 真实销毁入口不能再调用已失效的 sharedMaterials setter。 */ () =>
          fixture.renderer.destroy(),
      );

      assert.equal(fixture.owned.destroyed, true);

      assert.doesNotThrow(
        /** 第二次销毁仍为空操作，不会重新恢复原材质。 */ () => fixture.renderer.destroy(),
      );
    },
  );
}

/** 通过真实纸币合批同步建立动态网格，保留原组件和资源以核对解绑及释放顺序。 */
function cashFixture() {
  const root = new Node('cash runtime');

  const renderer = new CashRenderer(
    {
      accessories: {
        assets: {
          cash: {
            positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
            normals: [0, 1, 0, 0, 1, 0, 0, 1, 0],
            uvs: [0, 0, 1, 0, 0, 1],
            submeshes: [{ indices: [0, 1, 2], material: 'cash' }],
          },
        },
      },
      accessoryMaterials: { cash: {} },
      outlineMat: {},
    },
    {
      /** 固定设施差量版本，使测试只覆盖正常合批创建与销毁生命周期。 */
      revision: () => 0,
      /** 初始纸币没有额外 Editor 差量，不需要逆变换世界位置。 */
      isIdentity: () => true,
      /** 返回真实节点替身作为批次父级，组件销毁标记仍由测试明确控制。 */
      facilityRoot: () => root,
    },
  );

  renderer.sync([{ id: 'cash1', x: 0, z: 0 }]);
  const batch = renderer.cashBatches.get('initial');
  const part = batch.parts[0];
  const mesh = part.mesh;
  const outline = part.outline;
  let released = 0;

  mesh.destroy = /** 真实合批基础网格只能释放一次，即使批次被重复销毁。 */ () => {
    released++;
    mesh.isValid = false;
  };

  outline.destroy = /** 轮廓网格独立释放，不能因渲染组件先失效而泄漏。 */ () => {
    released++;
    outline.isValid = false;
  };

  return {
    renderer,
    batch,
    part,
    mesh,
    outline,
    /** 公开基础网格与轮廓的释放计数，检测销毁幂等性。 */
    get released() {
      return released;
    },
  };
}

/** 使已销毁 MeshRenderer 的 mesh setter 像引擎形变权重更新一样立即抛错。 */
function poisonMeshRenderer(renderer, pending) {
  renderer.isValid = pending;
  renderer.toDestroy = pending;

  Object.defineProperty(renderer, 'mesh', {
    /** 旧网格读取与销毁入口无关，只用于保持完整属性接口。 */
    get() {
      return null;
    },
    /** 已析构组件的 setter 会访问空的模型状态，真实销毁代码必须跳过该调用。 */
    set() {
      throw new TypeError('Cannot read properties of null (reading 0)');
    },
  });
}

test(
  '纸币批次存活时先解绑组件再释放动态网格，重复销毁恰好释放一次',
  /** 活跃经营中的纸币清空继续正常解绑，不能仅针对场景卸载修复。 */ () => {
    const fixture = cashFixture();

    fixture.renderer.destroyBatch(fixture.batch);
    assert.equal(fixture.part.mr.mesh, null);
    assert.equal(fixture.part.omr.mesh, null);
    assert.equal(fixture.mesh.isValid, false);
    assert.equal(fixture.outline.isValid, false);
    assert.equal(fixture.batch.node.destroyed, true);
    fixture.renderer.destroyBatch(fixture.batch);
    fixture.renderer.destroy();
    fixture.renderer.destroy();
    assert.equal(fixture.released, 2);
  },
);

for (const pending of [false, true]) {
  test(
    `纸币组件${pending ? '待销毁' : '已销毁'}时跳过 mesh setter，动态资源仍释放`,
    /** 精确复现 Classic 到 Big 切场景时子 MeshRenderer 早于父组件析构的原报错。 */ () => {
      const fixture = cashFixture();

      poisonNode(fixture.batch.node, pending);
      poisonMeshRenderer(fixture.part.mr, pending);
      poisonMeshRenderer(fixture.part.omr, pending);

      assert.doesNotThrow(
        /** 真实 destroyBatch 不得再给已析构的网格组件赋空值。 */ () =>
          fixture.renderer.destroyBatch(fixture.batch),
      );

      fixture.renderer.destroy();
      fixture.renderer.destroy();
      assert.equal(fixture.released, 2);
      assert.equal(fixture.mesh.isValid, false);
      assert.equal(fixture.outline.isValid, false);
    },
  );
}

/** 等待真实地贴图集与字体 Promise 完成，再通过 sync 建立正常活动地贴。 */
async function markerFixture() {
  const anchor = new Node('authored pad');

  anchor.active = false;

  const renderer = new MarkerRenderer(
    { datasetRoot: 'mm', mesh: makeMesh },
    {
      root: new Node('runtime'),
      bindings: {
        /** 将唯一建设地贴映射到作者锚点，捕获其原始显隐以供卸载时恢复。 */
        getMarkerNode: () => anchor,
      },
    },
  );

  await new Promise(/** 让图集与字体完成原模块的异步就绪链。 */ (resolve) => setImmediate(resolve));

  renderer.sync(
    { time: 0, upgradePads: [] },
    { unlocks: [{ id: 'cashierA', x: 0, z: 0, cost: 4, available: true }], jobs: [] },
  );

  const record = renderer.records.get('cashierA');

  assert(record, '真实地贴初始化和 sync 必须先成功，才进行生命周期断言');
  let released = 0;
  const release = record.texture.destroy.bind(record.texture);

  record.texture.destroy = /** 统计资源释放次数，重复 destroy 不得重复释放自有贴图。 */ () => {
    released++;
    release();
  };

  return {
    renderer,
    anchor,
    record,
    /** 从闭包读取真实释放计数，避免测试只检查最终布尔标记而漏掉重复调用。 */
    get released() {
      return released;
    },
  };
}

test(
  '地贴作者锚点存活时还原显隐，并且恰好释放一次独立材质与纹理',
  /** 销毁真实地贴显示模块，确认显示恢复与自有 GPU 资源清理同时成立。 */ async () => {
    const fixture = await markerFixture();

    assert.equal(fixture.anchor.active, true);
    fixture.renderer.destroy();
    fixture.renderer.destroy();
    assert.equal(fixture.anchor.active, false);
    assert.equal(fixture.anchor.isValid, true);
    assert.equal(fixture.record.visual.destroyed, true);
    assert.equal(fixture.record.texture.texture.destroyed, true);
    assert.equal(fixture.record.texture.material.destroyed, true);
    assert.equal(fixture.released, 1);
  },
);

for (const pending of [false, true]) {
  test(
    `地贴作者节点${pending ? '待销毁' : '已销毁'}仍释放自有纹理，不恢复失效锚点`,
    /** 父场景先销毁地贴子节点时，贴图所有权仍由本模块负责且重复释放安全。 */ async () => {
      const fixture = await markerFixture();

      poisonNode(fixture.anchor, pending);
      poisonNode(fixture.record.visual, pending);

      assert.doesNotThrow(
        /** 清理入口必须跳过失效作者节点而继续释放自有材质与纹理。 */ () =>
          fixture.renderer.destroy(),
      );

      fixture.renderer.destroy();
      assert.equal(fixture.record.texture.texture.destroyed, true);
      assert.equal(fixture.record.texture.material.destroyed, true);
      assert.equal(fixture.released, 1);
    },
  );
}
