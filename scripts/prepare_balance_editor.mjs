// 显式为已有作者场景补齐原生数值组件，所有场景读写都通过当前工程的 Creator API。
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const portIndex = args.indexOf('--port');

const marker = JSON.parse(
  await fs.readFile(path.join(root, 'cocos-first/settings/.mcp-port.json'), 'utf8'),
);

const port = portIndex >= 0 ? Number(args[portIndex + 1]) : marker.port;
const endpoint = `http://127.0.0.1:${port}/mcp`;

/** 协议或业务失败均立即停止，禁止对另一个 Creator 工程继续建场或保存。 */
async function call(name, arguments_) {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: Date.now(),
      method: 'tools/call',
      params: { name, arguments: arguments_ },
    }),
    signal: AbortSignal.timeout(60000),
  });

  const rpc = await response.json();

  if (rpc.error) throw new Error(JSON.stringify(rpc.error));

  const result = JSON.parse(
    rpc.result.content.find(/** 只解析工具业务文本。 */ (item) => item.type === 'text').text,
  );

  if (result.success === false) throw new Error(JSON.stringify(result));

  return result.data || result;
}

/** 打开场景是异步过程，仅在场景身份和作者脚本都就绪后继续。 */
async function graphFor(name) {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const graph = await call('cocos_scene', {
        action: 'execute_script',
        name: 'minimart-unlock-editor',
        method: 'readGraph',
      });

      if (graph.scene.name === name) return graph;
    } catch (error) {
      if (attempt === 59) throw error;
    }

    await new Promise(
      /** 等待 Creator 完成本次场景加载，不启动额外预览。 */ (resolve) => setTimeout(resolve, 200),
    );
  }

  throw new Error(`Creator 未完成场景加载：${name}`);
}

const project = await call('cocos_editor', { action: 'project_info' });

if (project.path !== path.join(root, 'cocos-first'))
  throw new Error('Creator 实际工程路径与当前 worktree 不匹配');

if ((await call('cocos_scene', { action: 'is_dirty' })).isDirty !== false)
  throw new Error('请先保存当前场景，再准备数值组件');

const current = await call('cocos_scene', { action: 'get_info' });

const names = args.includes('--all-scenes')
  ? [
      'Store01_Classic',
      'Store01_Big',
      'Store03_Portrait',
      'Store13_Cross',
      'Store01_Wenxiong',
      'Store01_Yiquan',
    ]
  : [current.name];

for (const name of names) {
  if (name !== (await call('cocos_scene', { action: 'get_info' })).name)
    await call('cocos_scene', { action: 'open', scenePath: `db://assets/scenes/${name}.scene` });

  const graph = await graphFor(name);

  const before = await call('cocos_scene', {
    action: 'execute_method',
    uuid: graph.authoringUuid,
    name: 'compile',
  });

  const prepared = await call('cocos_scene', {
    action: 'execute_method',
    uuid: graph.authoringUuid,
    name: 'prepareBalanceAuthoring',
  });

  const after = await call('cocos_scene', {
    action: 'execute_method',
    uuid: graph.authoringUuid,
    name: 'compile',
  });

  if (JSON.stringify(before) !== JSON.stringify(after))
    throw new Error(`准备组件意外改变经营定义，已停止保存：${name}`);

  await call('cocos_scene', { action: 'save' });

  console.log(
    JSON.stringify({
      scene: name,
      balanceAuthoring: prepared.balanceAuthoring,
      existingRulesPreserved: true,
    }),
  );
}

if (args.includes('--all-scenes') && names.includes(current.name))
  await call('cocos_scene', {
    action: 'open',
    scenePath: `db://assets/scenes/${current.name}.scene`,
  });
