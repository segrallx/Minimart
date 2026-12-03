// 将已有MiniMart番茄商品几何与原产品调色板导为持久源资产，元信息完全由Creator导入生成。
import fs from 'node:fs/promises';

const root = new URL('../cocos-first/assets/', import.meta.url);

/** 幂等生成原番茄GLB，不改形状或贴图质量，也不读取或手写Creator元信息。 */
export async function generateChapter2Tomato() {
  const source = JSON.parse(await fs.readFile(new URL('resources/mm/products.json', root), 'utf8'));
  const product = source.products.tomato;
  const chunks = [];
  const views = [];
  const accessors = [];
  let byteLength = 0;

  /** 二进制段统一四字节对齐，保持纹理和顶点原字节可由Creator稳定导入。 */
  function buffer(bytes) {
    const padding = (4 - (byteLength % 4)) % 4;

    if (padding) chunks.push(Buffer.alloc(padding));

    byteLength += padding;
    const index = views.length;

    views.push({ buffer: 0, byteOffset: byteLength, byteLength: bytes.length });
    chunks.push(bytes);
    byteLength += bytes.length;

    return index;
  }

  /** 访问器直接编码原顶点数组，位置边界供导入器建立正确包围盒。 */
  function accessor(values, type, width, integer = false) {
    const bytes = integer ? new Uint32Array(values) : new Float32Array(values);

    const value = {
      bufferView: buffer(Buffer.from(bytes.buffer)),
      componentType: integer ? 5125 : 5126,
      count: values.length / width,
      type,
    };

    if (type === 'VEC3') {
      value.min = [0, 1, 2].map(
        /** 每轴使用原几何的实际最小值。 */
        (axis) =>
          Math.min(
            ...values.filter(
              /** 仅取当前轴的分量。 */
              (_, index) => index % 3 === axis,
            ),
          ),
      );

      value.max = [0, 1, 2].map(
        /** 每轴使用原几何的实际最大值。 */
        (axis) =>
          Math.max(
            ...values.filter(
              /** 仅取当前轴的分量。 */
              (_, index) => index % 3 === axis,
            ),
          ),
      );
    }

    accessors.push(value);

    return accessors.length - 1;
  }

  const primitive = {
    attributes: {
      POSITION: accessor(product.positions, 'VEC3', 3),
      NORMAL: accessor(product.normals, 'VEC3', 3),
      TEXCOORD_0: accessor(product.uvs, 'VEC2', 2),
    },
    indices: accessor(product.indices, 'SCALAR', 1, true),
    material: 0,
  };

  const imageView = buffer(await fs.readFile(new URL('resources/mm/products-palette.png', root)));

  const gltf = {
    asset: { version: '2.0', generator: 'MiniMart existing tomato product' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'OriginalMiniMartTomato', mesh: 0 }],
    meshes: [{ name: 'OriginalMiniMartTomato', primitives: [primitive] }],
    materials: [
      {
        name: 'OriginalTomatoPalette',
        extensions: { KHR_materials_unlit: {} },
        pbrMetallicRoughness: {
          baseColorTexture: { index: 0 },
          metallicFactor: 0,
          roughnessFactor: 1,
        },
      },
    ],
    textures: [{ source: 0, sampler: 0 }],
    samplers: [{ magFilter: 9729, minFilter: 9729, wrapS: 10497, wrapT: 10497 }],
    images: [{ bufferView: imageView, mimeType: 'image/png' }],
    extensionsUsed: ['KHR_materials_unlit'],
    accessors,
    bufferViews: views,
    buffers: [{ byteLength }],
  };

  const text = Buffer.from(JSON.stringify(gltf));
  const jsonChunk = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 32)]);
  const binary = Buffer.concat([...chunks, Buffer.alloc((4 - (byteLength % 4)) % 4)]);
  const header = Buffer.alloc(12);
  const jsonHeader = Buffer.alloc(8);
  const binHeader = Buffer.alloc(8);

  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(28 + jsonChunk.length + binary.length, 8);
  jsonHeader.writeUInt32LE(jsonChunk.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  binHeader.writeUInt32LE(binary.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);
  const output = new URL('editor-models-unity1201/Chapter2Tomato.glb', root);

  await fs.writeFile(output, Buffer.concat([header, jsonHeader, jsonChunk, binHeader, binary]));

  return output;
}
