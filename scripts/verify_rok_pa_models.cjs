// 核验导出格式、原始几何数值与依赖覆盖，不修改模型本体。
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

/** 读取命令行路径参数，所有相对路径均以当前工作目录为准。 */
function argument(name, fallback) {
  const index = process.argv.indexOf(name);

  return path.resolve(index < 0 ? fallback : process.argv[index + 1]);
}

/** 按访问器类型读取紧凑 GLB 数据，明确拒绝未实现的分量类型。 */
function readAccessor(document, binary, index) {
  const accessor = document.accessors[index];
  const view = document.bufferViews[accessor.bufferView];
  const widths = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

  const formats = {
    5126: ['readFloatLE', 4],
    5123: ['readUInt16LE', 2],
    5125: ['readUInt32LE', 4],
    5121: ['readUInt8', 1],
  };

  const [reader, size] = formats[accessor.componentType];
  const output = [];
  const offset = (view.byteOffset || 0) + (accessor.byteOffset || 0);

  for (let index = 0; index < accessor.count * widths[accessor.type]; index++) {
    output.push(binary[reader](offset + index * size));
  }

  return output;
}

/** 比较等长数组，任何缺失分量均视为导出错误。 */
function maximumDifference(before, after) {
  if (before.length !== after.length) throw new Error('数值数组长度不一致');

  let maximum = 0;

  for (let index = 0; index < before.length; index++) {
    maximum = Math.max(maximum, Math.abs(before[index] - after[index]));
  }

  return maximum;
}

/** 运行官方格式检查并逐值核对几何、权重、骨骼逆绑定矩阵与网格覆盖。 */
async function main() {
  const library = argument('--library', 'asset-library/rok-refugee-20261110');
  const runtime = argument('--runtime', 'temp/runtime-dump.json');

  const validatorPath = argument('--validator', 'temp/asset-tools/node_modules/gltf-validator');

  const validator = require(validatorPath);
  const catalog = JSON.parse(fs.readFileSync(path.join(library, 'catalog.json')));
  const source = JSON.parse(fs.readFileSync(runtime));
  const assets = new Map();
  const sourceMeshes = new Set();
  const sourceSkeletons = [];

  for (const asset of source.assets) {
    assets.set(asset.uuid, asset);

    if (asset.type === 'cc.Mesh') sourceMeshes.add(asset.uuid);

    if (asset.type === 'cc.Skeleton') sourceSkeletons.push(asset);
  }

  const verificationPath = path.join(library, 'verification.json');

  const report = fs.existsSync(verificationPath)
    ? JSON.parse(fs.readFileSync(verificationPath))
    : {};

  const covered = new Set();
  const comparisons = {};
  const differences = {};
  const validations = [];
  const fingerprints = [];
  let errors = 0;
  let warnings = 0;
  let matrixDifference = 0;

  for (const model of catalog.models) {
    const bytes = fs.readFileSync(path.join(library, model.file));
    const jsonLength = bytes.readUInt32LE(12);
    const document = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString());
    const binary = bytes.subarray(28 + jsonLength);

    const result = await validator.validateBytes(new Uint8Array(bytes), {
      uri: model.file,
    });

    errors += result.issues.numErrors;
    warnings += result.issues.numWarnings;

    validations.push({
      file: model.file,
      errors: result.issues.numErrors,
      warnings: result.issues.numWarnings,
      messages: result.issues.messages,
    });

    fingerprints.push({
      file: model.file,
      sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
      bytes: bytes.length,
    });

    for (const mesh of document.meshes) {
      const uuid = mesh.extras.sourceUuid;
      const original = assets.get(uuid);
      const buffer = Buffer.from(original.dataBase64, 'base64');

      covered.add(uuid);

      const semantics = {
        a_position: 'POSITION',
        a_normal: 'NORMAL',
        a_texCoord: 'TEXCOORD_0',
        a_texCoord1: 'TEXCOORD_1',
        a_tangent: 'TANGENT',
        a_color: 'COLOR_0',
        a_joints: 'JOINTS_0',
        a_weights: 'WEIGHTS_0',
      };

      const formats = {
        21: ['readFloatLE', 4, 2],
        32: ['readFloatLE', 4, 3],
        42: ['readUInt16LE', 2, 4],
        44: ['readFloatLE', 4, 4],
      };

      for (let index = 0; index < original.struct.primitives.length; index++) {
        const primitive = original.struct.primitives[index];

        for (const bundleIndex of primitive.vertexBundelIndices) {
          const bundle = original.struct.vertexBundles[bundleIndex];
          let offset = 0;

          for (const attribute of bundle.attributes) {
            const [reader, size, width] = formats[attribute.format];
            const before = [];

            for (let vertex = 0; vertex < bundle.view.count; vertex++) {
              for (let component = 0; component < width; component++) {
                before.push(
                  buffer[reader](
                    bundle.view.offset + vertex * bundle.view.stride + offset + component * size,
                  ),
                );
              }
            }

            const semantic = semantics[attribute.name];

            const after = readAccessor(
              document,
              binary,
              mesh.primitives[index].attributes[semantic],
            );

            comparisons[semantic] = (comparisons[semantic] || 0) + before.length;

            differences[semantic] = Math.max(
              differences[semantic] || 0,
              maximumDifference(before, after),
            );

            offset += size * width;
          }
        }
      }
    }

    for (const skin of document.skins || []) {
      const matrices = readAccessor(document, binary, skin.inverseBindMatrices);
      let closest = Infinity;

      for (const skeleton of sourceSkeletons) {
        const original = skeleton.bindposes.flat();

        if (original.length === matrices.length) {
          closest = Math.min(closest, maximumDifference(original, matrices));
        }
      }

      matrixDifference = Math.max(matrixDifference, closest);
    }
  }

  const missing = [];

  for (const uuid of sourceMeshes) {
    if (!covered.has(uuid)) missing.push(uuid);
  }

  Object.assign(report, {
    schemaVersion: 1,
    engineVersion: source.engineVersion,
    modelFiles: fingerprints.length,
    sourceMeshes: sourceMeshes.size,
    exportedUniqueMeshes: covered.size,
    missingSourceMeshes: missing.sort(),
    validator: {
      name: 'Khronos glTF Validator',
      errors,
      warnings,
      files: validations,
    },
    numericComparison: {
      comparedScalars: comparisons,
      maximumAbsoluteDifference: differences,
      inverseBindMatrixMaximumAbsoluteDifference: matrixDifference,
    },
    files: fingerprints,
  });

  fs.writeFileSync(verificationPath, JSON.stringify(report, null, 2) + '\n');

  console.log(
    JSON.stringify({
      files: fingerprints.length,
      sourceMeshes: sourceMeshes.size,
      covered: covered.size,
      errors,
      warnings,
      missing,
    }),
  );

  if (errors || warnings || missing.length || matrixDifference !== 0) {
    process.exitCode = 1;
  }

  for (const [semantic, difference] of Object.entries(differences)) {
    if (semantic !== 'TANGENT' && difference !== 0) process.exitCode = 1;
  }
}

/** 明确报告检查工具本身的错误，避免把未执行的验证显示为通过。 */
function handleError(error) {
  console.error(error);
  process.exitCode = 1;
}

main().catch(handleError);
