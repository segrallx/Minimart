// 在真实浏览器中逐个加载导出的 GLB，并验证动画采样、控件和窄屏布局。
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const [
  url = 'http://127.0.0.1:18941/preview.html',
  tools = 'temp/asset-tools',
  output = 'asset-library/rok-refugee-20261110',
] = process.argv.slice(2);

const runtimeRequire = createRequire(path.resolve(tools, 'package.json'));
const { chromium } = runtimeRequire('playwright');

/** 完整读取网格位置与骨骼采样，证明输出片段在 glTF 播放器中能够驱动模型。 */
async function verifyPage() {
  const results = [];

  for (const model of state.models) {
    await loadModel(model);

    if (!elements.status.hidden) throw new Error(elements.status.textContent);

    const record = { file: model.file, name: model.name, animations: [] };

    for (let index = 0; index < state.clips.length; index++) {
      elements.animation.value = String(index);
      selectAnimation();
      state.playing = false;
      const clip = state.clips[index];
      const poses = [];

      for (const fraction of [0, 0.27, 0.61]) {
        state.mixer.setTime(clip.duration * fraction);
        state.root.updateMatrixWorld(true);
        const vertices = [];

        state.root.traverse(
          /** 采样变形后的顶点和骨骼矩阵，不以时间轴数字替代动画验证。 */ (node) => {
            if (node.isBone) vertices.push(...node.matrixWorld.elements);

            if (!node.isSkinnedMesh) return;

            node.skeleton.update();
            const positions = node.geometry.attributes.position;

            for (
              let vertex = 0;
              vertex < positions.count;
              vertex += Math.max(1, Math.floor(positions.count / 32))
            ) {
              const value = new THREE.Vector3().fromBufferAttribute(positions, vertex);

              node.applyBoneTransform(vertex, value);
              vertices.push(...value.toArray());
            }
          },
        );

        poses.push(vertices);
      }

      let maximumPoseDelta = 0;

      for (const pose of poses) {
        for (let value = 0; value < pose.length; value++) {
          if (!Number.isFinite(pose[value]))
            throw new Error(`非有限姿态：${model.name}/${clip.name}`);

          maximumPoseDelta = Math.max(maximumPoseDelta, Math.abs(pose[value] - poses[0][value]));
        }
      }

      record.animations.push({ name: clip.name, duration: clip.duration, maximumPoseDelta });
    }

    if (!model.animations.length && (!elements.play.disabled || !elements.timeline.disabled))
      throw new Error(`静态模型播放控件未禁用：${model.name}`);

    results.push(record);
  }

  return results;
}

/** 运行浏览器验收并写入可复核记录，任何加载或页面错误均使命令失败。 */
async function main() {
  const browser = await chromium.launch({
    executablePath:
      process.env.ROK_ASSET_CHROME ||
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    headless: true,
    args: ['--no-sandbox', '--use-angle=swiftshader'],
  });

  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];

    page.on(
      'pageerror',
      /** 保存页面运行错误供最终验收判断。 */ (error) => errors.push(error.message),
    );

    await page.goto(url);

    await page.waitForFunction(
      /** 等待默认角色和动作均可用。 */ () =>
        typeof state !== 'undefined' && state.root && state.models.length > 0,
    );

    const models = await page.evaluate(verifyPage);

    const movingClips = models.flatMap(
      /** 收集有实际采样变化的动作。 */ (model) =>
        model.animations.filter(
          /** 区分静止片段和实际运动。 */ (clip) => clip.maximumPoseDelta > 1e-7,
        ),
    );

    if (errors.length) throw new Error(errors.join('\n'));

    await page.evaluate(
      /** 恢复用户打开时最有用的主角预览。 */ async () => {
        await loadModel(
          state.models.find(
            /** 优先定位主角，无主角的素材库使用第一项。 */ (model) => model.name === 'player',
          ) || state.models[0],
        );

        state.playing = false;

        if (state.action) state.mixer.setTime(0.25);
      },
    );

    await page.screenshot({ path: path.join(output, 'preview.png') });
    await page.setViewportSize({ width: 375, height: 850 });

    const noHorizontalOverflow = await page.evaluate(
      /** 验证窄屏不会把控件挤出视口。 */ () =>
        document.documentElement.scrollWidth <= window.innerWidth,
    );

    if (!noHorizontalOverflow) throw new Error('375px 窄屏布局横向溢出');

    const report = {
      modelCount: models.length,
      movingClipInstances: movingClips.length,
      pageErrors: errors,
      noHorizontalOverflow,
      models,
    };

    fs.writeFileSync(
      path.join(output, 'browser-verification.json'),
      JSON.stringify(report, null, 2) + '\n',
    );

    console.log(JSON.stringify({ models: models.length, movingClips: movingClips.length, errors }));
  } finally {
    await browser.close();
  }
}

main().catch(
  /** 将浏览器失败传递给调用者，避免误报交付通过。 */ (error) => {
    console.error(error);
    process.exitCode = 1;
  },
);
