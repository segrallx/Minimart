import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const { loadModule, cc } = require('./helpers/rendering-harness.cjs');

const engine =
  '/Applications/Cocos/Creator/3.8.6/CocosCreator.app/Contents/Resources/resources/3d/engine/';

/** 执行本机Creator的正式网格构造算法，GPU上传边界替身只保存算法生成的真实struct和bytes。 */
function engineCreateMesh() {
  const source = ts.createSourceFile(
    'create-mesh.ts',
    readFileSync(engine + 'cocos/3d/misc/create-mesh.ts', 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );

  const selected = source.statements.filter(
    /** 只执行目标函数及其常量，不导入整套引擎或复制另一份包围盒算法。 */ (node) =>
      (ts.isFunctionDeclaration(node) && node.name?.text === 'createMesh') ||
      (ts.isVariableStatement(node) &&
        node.declarationList.declarations.some(
          /** 原函数引用的格式表和复用向量来自同一真实引擎文件。 */
          (entry) => ['_defAttrs', 'v3_1'].includes(entry.name.getText(source)),
        )),
  );

  const blob = {};

  vm.runInNewContext(
    ts.transpileModule(readFileSync(engine + 'cocos/3d/misc/buffer-blob.ts', 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText,
    { exports: blob },
  );

  class Vector {
    /** 网格边界为三个独立分量，不借用资源中的旧bounds数组。 */
    constructor(x = 0, y = 0, z = 0) {
      Object.assign(this, { x, y, z });
    }

    /** 为引擎逐顶点扫描提供可复用向量。 */
    static set(out, x, y, z) {
      return Object.assign(out, { x, y, z });
    }

    /** 与引擎向量操作一致地累积每轴最小值。 */
    static min(out, a, b) {
      return Vector.set(out, Math.min(a.x, b.x), Math.min(a.y, b.y), Math.min(a.z, b.z));
    }

    /** 与引擎向量操作一致地累积每轴最大值。 */
    static max(out, a, b) {
      return Vector.set(out, Math.max(a.x, b.x), Math.max(a.y, b.y), Math.max(a.z, b.z));
    }
  }

  class Mesh {
    /** GPU设备不参与此专项，保留正式算法提交的所有结构和二进制数据。 */
    reset({ struct, data }) {
      this.struct = struct;
      this.data = data;
    }
  }

  class Attribute {
    /** 保留真实顶点通道名称和格式，用于原算法计算步长与顶点数量。 */
    constructor(name, format) {
      Object.assign(this, { name, format });
    }
  }

  const exports = {};
  const formats = { RGB32F: 'RGB32F', RG32F: 'RG32F', RGBA32F: 'RGBA32F', R16UI: 'R16UI' };

  const infos = {
    RGB32F: { count: 3, size: 12 },
    RG32F: { count: 2, size: 8 },
    RGBA32F: { count: 4, size: 16 },
    R16UI: { count: 1, size: 2 },
  };

  vm.runInNewContext(
    ts.transpileModule(
      selected
        .map(
          /** 转译正式源码原节点，不在测试中重写createMesh的条件或计算流程。 */
          (node) => node.getText(source),
        )
        .join('\n'),
      {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
      },
    ).outputText,
    {
      exports,
      Mesh,
      Attribute,
      Format: formats,
      FormatInfos: infos,
      PrimitiveMode: { TRIANGLE_LIST: 4 },
      AttributeName: {},
      Vec3: Vector,
      BufferBlob: blob.BufferBlob,
      /** 写入真实通道数据，使网格struct的范围不是脱离实际顶点的空壳断言。 */
      writeBuffer(view, values, format, offset = 0, stride = infos[format].size) {
        const count = infos[format].count;
        const size = format === formats.R16UI ? 2 : 4;

        for (const [index, value] of values.entries()) {
          const position = offset + Math.floor(index / count) * stride + (index % count) * size;

          if (size === 2) view.setUint16(position, value, true);
          else view.setFloat32(position, value, true);
        }
      },
    },
  );

  return exports.createMesh;
}

/** 正式原鸡蛋只有bounds元数据，必须通过实际引擎选项写出MeshRenderer使用的min/maxPosition。 */
test('运行时原鸡蛋基础面及外扩轮廓都有真实网格包围盒，显式动画范围仍保留', () => {
  const createMesh = engineCreateMesh();
  const customCC = { ...cc, utils: { ...cc.utils, createMesh } };
  const { RenderAssets } = loadModule('rendering/RenderAssets.ts', customCC);
  const { shadedGeometry, expandedGeometry } = loadModule('rendering/RenderPrimitives.ts');

  const products = JSON.parse(
    readFileSync(new URL('../cocos-first/assets/resources/mm/products.json', import.meta.url)),
  );

  const egg = products.products.egg;
  const before = JSON.stringify(egg);
  const old = createMesh(shadedGeometry(egg));

  assert.equal(old.struct.minPosition, undefined, '真实引擎默认不会从bounds元数据计算AABB');
  assert.equal(old.struct.maxPosition, undefined);
  const assets = Object.create(RenderAssets.prototype);

  assets.ownedMeshes = new Set();
  const base = assets.mesh(shadedGeometry(egg));
  const outline = assets.mesh(expandedGeometry(egg, 0.035));

  assert.equal(base.struct.vertexBundles[0].view.count, egg.positions.length / 3);
  assert.equal(base.struct.primitives[0].indexView.count, egg.indices.length);
  assert(base.data.byteLength > 0);

  for (const [index, axis] of ['x', 'y', 'z'].entries()) {
    assert(Math.abs(base.struct.minPosition[axis] - egg.bounds[0][index]) < 1e-6);
    assert(Math.abs(base.struct.maxPosition[axis] - egg.bounds[1][index]) < 1e-6);
    assert(outline.struct.minPosition[axis] < base.struct.minPosition[axis]);
    assert(outline.struct.maxPosition[axis] > base.struct.maxPosition[axis]);
  }

  const authored = assets.mesh({
    ...egg,
    minPos: { x: -9, y: -8, z: -7 },
    maxPos: { x: 9, y: 8, z: 7 },
  });

  assert.equal(authored.struct.minPosition.y, -8);
  assert.equal(authored.struct.maxPosition.y, 8);
  assert.equal(JSON.stringify(egg), before, '不能为修复包围盒改写共享商品几何');
});
