// 通过可恢复的Creator原生编辑验证纱布桌、货槽、碰撞和运棺路径在真实预览中同步变化。
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const runtime = '/Users/yikangzhuo/.cache/codex-runtimes/codex-primary-runtime/';
const { chromium } = require(path.join(runtime, 'dependencies/node/node_modules/playwright'));

/** 任何请求都确认当前worktree，避免修改另一个会话的同名作者节点。 */
async function call(name, args) {
  const response = await fetch(process.env.MINIMART_IMPORT_MCP || 'http://127.0.0.1:3005/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: Date.now(),
      method: 'tools/call',
      params: { name, arguments: args },
    }),
    signal: AbortSignal.timeout(60000),
  });

  const data = await response.json();

  if (data.error) throw new Error(JSON.stringify(data.error));

  const result = JSON.parse(
    data.result.content.find(
      /** 只提取业务JSON文本，不把图像块当作响应正文。 */ (item) => item.type === 'text',
    ).text,
  );

  if (!result.success || result.project !== path.join(root, 'cocos-first'))
    throw new Error(JSON.stringify(result));

  return result.data;
}

/** 按具名节点递归定位当前打开场景，不沿用旧临时UUID。 */
function find(node, name) {
  if (node.name === name) return node;

  for (const child of node.children || []) {
    const result = find(child, name);

    if (result) return result;
  }

  return null;
}

const tree = await call('cocos_scene', { action: 'hierarchy' });
const author = find(tree, '关卡编辑 · Level');
const supply = find(tree, 'u11 · 祭台布卷供应');
const route = find(tree, '03 运棺路径 03');

assert(author && supply && route);
const info = await call('cocos_node', { action: 'info', node: author.uuid });

const component = await call('cocos_component', {
  action: 'info',
  node: author.uuid,
  componentType: info.components[0].type,
});

const changes = [];

for (const [node, delta] of [
  [supply, 1],
  [route, 1.75],
]) {
  const before = await call('cocos_node', { action: 'info', node: node.uuid });

  changes.push({ node: node.uuid, position: before.position, delta });
}

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-unsafe-swiftshader'],
});

const report = { passed: false, restored: false, checks: {} };

/** 从新浏览器上下文读取真正编译进预览的作者配置，避免独立存档或缓存掩盖位移。 */
async function preview() {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();

  try {
    await page.goto('http://localhost:7457/?scene=47fc49fd-c89c-4ddb-8d07-a415f1a7395e');

    await page.waitForFunction(
      /** 新场景必须真实启动且原生角色已经建立。 */ () =>
        window.__mm?.ready && window.__mm.sceneInfo.id === 'unity-egypt1201-video',
      null,
      { timeout: 90000 },
    );

    return await page.evaluate(
      /** 同时读业务、槽位、碰撞和原生模型位置，不以单个JSON字段替代运行生效。 */ () => {
        const c = window.__mm,
          station = c.simulation.station('u11');

        return {
          x: station.x,
          slotX: station.inputSlots[0].x,
          obstacleX: station.navigationObstacles[0].x1,
          modelX: c.levelAuthoring.getFacilityNode('u11').worldPosition.x,
          routeX: c.simulation.levelDefinition.ritual.route[2].x,
        };
      },
    );
  } finally {
    await context.close();
  }
}

/** 编译会同步保存路径对应的原生轨道，随后由Creator正式保存场景。 */
async function save() {
  await call('cocos_scene', {
    action: 'execute_method',
    uuid: component.properties.uuid.value,
    name: 'compile',
    args: [],
  });

  await call('cocos_scene', { action: 'save' });
}

try {
  const before = await preview();

  await call('cocos_node', {
    action: 'batch_modify',
    nodes: changes.map(
      /** 仅平移指定作者节点，模型、物料槽及碰撞必须自行跟随。 */ (change) => ({
        node: change.node,
        position: { ...change.position, x: change.position.x + change.delta },
      }),
    ),
  });

  await save();
  const after = await preview();

  for (const key of ['x', 'slotX', 'obstacleX', 'modelX'])
    assert(Math.abs(after[key] - before[key] - 1) < 1e-5, key);

  assert(Math.abs(after.routeX - before.routeX - 1.75) < 1e-5);
  report.checks = { before, after };
  report.passed = true;
} finally {
  await call('cocos_node', {
    action: 'batch_modify',
    nodes: changes.map(
      /** 无论验证是否失败，都恢复每个节点的原始本地位置。 */ ({ node, position }) => ({
        node,
        position,
      }),
    ),
  });

  await save();
  const restored = await preview();

  report.restored = Math.abs(restored.x - 40) < 1e-5 && Math.abs(restored.routeX - 66) < 1e-5;
  assert(report.restored, '作者位移夹具必须恢复');
  await browser.close();

  await fs.writeFile(
    path.join(root, 'temp/egypt-video/authoring-verification.json'),
    JSON.stringify(report, null, 2),
  );
}

console.log(JSON.stringify(report));
