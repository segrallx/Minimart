// 使用隔离浏览器读取原包引擎反序列化结果，所有外部请求均阻断。
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { createRequire } = require('node:module');

const [source, destination, playwrightRoot] = process.argv.slice(2);

if (!source || !destination)
  throw new Error('用法：node scripts/capture_rok_pa_runtime.cjs 源HTML 输出JSON [工具安装目录]');

const runtimeRequire = playwrightRoot
  ? createRequire(path.resolve(playwrightRoot, 'package.json'))
  : require;

const { chromium } = runtimeRequire('playwright');
const html = fs.readFileSync(source);

/** 只向隔离浏览器提供指定 HTML，不开放本机其他文件。 */
const server = http.createServer((request, response) => {
  if (request.url !== '/source.html') {
    response.writeHead(404).end();

    return;
  }

  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
});

/** 完整关闭浏览器与临时服务，失败时不保留后台广告页面。 */
async function main() {
  await new Promise(
    /** 等待操作系统分配回环端口。 */ (resolve) => server.listen(0, '127.0.0.1', resolve),
  );

  const origin = `http://127.0.0.1:${server.address().port}`;

  const browser = await chromium.launch({
    executablePath:
      process.env.ROK_ASSET_CHROME ||
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    headless: true,
    args: ['--no-sandbox', '--use-angle=swiftshader'],
  });

  try {
    const page = await browser.newPage({ viewport: { width: 600, height: 900 } });

    // 广告商店跳转和统计端点均不属于素材读取范围。
    await page.route(
      '**/*',
      /** 仅允许本次临时服务的请求。 */ (route) => {
        return route
          .request()
          .url()
          .startsWith(origin + '/')
          ? route.continue()
          : route.abort();
      },
    );

    await page.goto(origin + '/source.html');

    await page.waitForFunction(
      /** 资源装载完成后立刻暂停场景，固定导出时机。 */ () => window.cc?.director?.getScene(),
      { timeout: 60000 },
    );

    const dump = await page.evaluate(capture);

    fs.mkdirSync(path.dirname(path.resolve(destination)), { recursive: true });
    fs.writeFileSync(destination, JSON.stringify(dump, null, 2) + '\n');
    console.log(JSON.stringify({ assets: dump.assets.length, prefabs: dump.prefabs.length }));
  } finally {
    await browser.close();
    server.close();
  }
}

/** 提取可移植资源字段；保留骨架局部变换及引用，不复制广告逻辑。 */
const capture = () => {
  cc.director.pause();
  /** 将局部位置和缩放转为 glTF 顺序。 */
  const vec = (v) => [v.x, v.y, v.z];
  /** 保留四元数 xyzw 顺序。 */
  const quat = (v) => [v.x, v.y, v.z, v.w];

  /** 按列主序保留骨骼逆绑定矩阵。 */
  const matrix = (m) =>
    Array.from(
      { length: 16 },
      /** 读取矩阵对应元素。 */ (_, i) => m['m' + String(i).padStart(2, '0')],
    );

  /** 将材质中的资源依赖转为 UUID，避免循环引用。 */
  const plain = (v) => {
    if (v === null || typeof v !== 'object') return v;

    if (v instanceof cc.Asset) return { __uuid__: v._uuid };

    if (Array.isArray(v)) return v.map(plain);

    if (ArrayBuffer.isView(v)) return Array.from(v);

    const out = {};

    for (const k of Object.keys(v)) if (typeof v[k] !== 'function') out[k] = plain(v[k]);

    return out;
  };

  const assets = [];
  const prefabs = [];

  /** 遍历原生节点层级并保留模型、材质、骨架与动画引用。 */
  const snapshot = (root, uuid, name) => {
    const ns = []; /** 深度优先固定父子索引。 */

    const visit = (n) => {
      ns.push(n);

      for (const c of n.children) visit(c);
    };

    visit(root);

    const nodes = ns.map(
      /** 保存每个节点局部变换及组件引用。 */ (n) => {
        const r = n.components.find(
          /** 通过实际组件类型识别渲染器，兼容构建别名。 */ (c) =>
            /MeshRenderer$/.test(cc.js.getClassName(c)),
        );

        const a = n.getComponent(cc.SkeletalAnimation) || n.getComponent(cc.Animation);

        return {
          name: n.name,
          parent: ns.indexOf(n.parent),
          position: vec(n.position),
          rotation: quat(n.rotation),
          scale: vec(n.scale),
          active: n.active,
          rendererEnabled: r?.enabled ?? r?._enabled ?? true,
          meshUuid: (r?.mesh || r?._mesh)?._uuid,
          skeletonUuid: (r?.skeleton || r?._skeleton)?._uuid,
          materialUuids:
            (r?.sharedMaterials || r?._materials)?.map(/** 保存共享材质引用。 */ (m) => m?._uuid) ||
            [],
          animationUuids: a?.clips?.map(/** 保存原模型支持的动画。 */ (c) => c?._uuid) || [],
          defaultClipUuid: a?.defaultClip?._uuid,
          rootBone:
            r?.skinningRoot || r?._skinningRoot
              ? ns.indexOf(r.skinningRoot || r._skinningRoot)
              : -1,
          components: n.components.map(
            /** 标记原生组件种类供复用判断。 */ (c) => cc.js.getClassName(c),
          ),
        };
      },
    );

    prefabs.push({ uuid, name, nodes });
  };

  cc.assetManager.assets.forEach(
    /** 仅读取复用所需资源，忽略广告执行逻辑。 */ (a) => {
      const type = cc.js.getClassName(a);
      const d = { uuid: a._uuid, type, name: a.name };

      if (type === 'cc.Mesh') {
        d.struct = plain(a.struct);
        const bytes = a.data;
        let str = '';

        for (let i = 0; i < bytes.length; i += 32768)
          str += String.fromCharCode(...bytes.subarray(i, i + 32768));

        d.dataBase64 = btoa(str);
      } else if (type === 'cc.Skeleton') {
        d.joints = a.joints;
        d.bindposes = a.bindposes.map(matrix);
      } else if (type === 'cc.Material') {
        d.props = plain(a._props);
        d.defines = plain(a._defines);
        d.states = plain(a._states);
        d.effectUuid = a.effectAsset?._uuid;
        d.effectName = a.effectAsset?.name;
      } else if (type === 'cc.Texture2D') {
        d.imageUuid = a.image?._uuid;
        d.wrapS = a._wrapS;
        d.wrapT = a._wrapT;
        d.minFilter = a._minFilter;
        d.magFilter = a._magFilter;
      } else if (type === 'cc.ImageAsset') {
        d.width = a.width;
        d.height = a.height;
        d.nativeUrl = a.nativeUrl;
      } else if (type === 'cc.AnimationClip') {
        d.duration = a.duration;
        d.sample = a.sample;
        d.speed = a.speed;
        d.wrapMode = a.wrapMode;
      } else if (type === 'cc.Prefab') {
        snapshot(a.data, a._uuid, a.name);
      } else return;

      assets.push(d);
    },
  );

  snapshot(cc.director.getScene(), 'runtime-scene', cc.director.getScene().name);

  return { assets, prefabs, engineVersion: cc.ENGINE_VERSION };
};

main().catch(
  /** 将失败报告给命令行，避免生成不完整交付。 */ (error) => {
    console.error(error);
    server.close();
    process.exitCode = 1;
  },
);
