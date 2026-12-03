// 构建本地素材预览器：第三方依赖单独打包，手写交互源码保持可读。
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tools = path.resolve(process.argv[2] || path.join(root, 'temp/asset-tools'));
const template = path.join(root, 'asset-library/rok-refugee-20261110');
const output = path.resolve(process.argv[3] || template);

await fs.mkdir(output, { recursive: true });

if (output !== template) {
  for (const filename of ['preview.html', 'preview.css']) {
    await fs.copyFile(path.join(template, filename), path.join(output, filename));
  }
}

const { build } = await import(pathToFileURL(path.join(tools, 'node_modules/esbuild/lib/main.js')));

await build({
  stdin: {
    contents: [
      "import * as THREE from 'three';",
      "import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';",
      "import { OrbitControls } from 'three/addons/controls/OrbitControls.js';",
      'window.ROKViewerVendor = { THREE, GLTFLoader, OrbitControls };',
    ].join('\n'),
    resolveDir: tools,
  },
  bundle: true,
  minify: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  legalComments: 'eof',
  outfile: path.join(output, 'viewer.vendor.js'),
});

await fs.copyFile(path.join(root, 'scripts/rok_pa_viewer.mjs'), path.join(output, 'viewer.js'));
await fs.mkdir(path.join(output, 'licenses'), { recursive: true });

await fs.copyFile(
  path.join(tools, 'node_modules/three/LICENSE'),
  path.join(output, 'licenses/three-LICENSE.txt'),
);

const metadata = JSON.parse(
  await fs.readFile(path.join(tools, 'node_modules/three/package.json'), 'utf8'),
);

await fs.writeFile(
  path.join(output, 'licenses/vendor.json'),
  JSON.stringify(
    {
      three: metadata.version,
      source: 'https://github.com/mrdoob/three.js',
      generatedBy: 'scripts/build_rok_pa_viewer.mjs',
    },
    null,
    2,
  ) + '\n',
);

console.log(`预览器已写入 ${output}`);
