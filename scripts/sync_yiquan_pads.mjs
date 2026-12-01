// 将本轮确认的全部近贴位置写入一权关原生作者节点，保留设施与交互的人工编辑。
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 每次调用都核对实际工程，拒绝跨项目写入及 Creator 业务错误。 */
async function call(name, args) {
  const response = await fetch('http://127.0.0.1:3000/mcp', {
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

  const rpc = await response.json();

  if (rpc.error) throw new Error(JSON.stringify(rpc.error));

  const result = JSON.parse(
    rpc.result.content.find(/** 只解析承载业务结果的文本。 */ (item) => item.type === 'text').text,
  );

  assert.equal(result.success, true, JSON.stringify(result));
  assert.equal(result.project, path.join(root, 'cocos-first'));

  return result.data;
}

const scene = await call('cocos_scene', { action: 'get_info' });

assert.equal(scene.name, 'Store01_Yiquan');

const graph = await call('cocos_scene', {
  action: 'execute_script',
  name: 'minimart-unlock-editor',
  method: 'readGraph',
  args: [],
});

assert.equal(graph.editable, true);
assert.equal(graph.datasetRoot, 'mm/yiquan1');

const definition = JSON.parse(
  await fs.readFile(
    path.join(root, 'cocos-first/assets/resources/mm/yiquan1/level-definition.json'),
  ),
);

const changes = [];

for (const pad of graph.pads) {
  const target = (pad.kind === 'build' ? definition.stages : definition.jobs).find(
    /** 招聘图键包含 job 前缀，定义中保留原岗位 ID。 */
    (item) => item.id === pad.key.replace(/^job:/, ''),
  );

  assert.ok(target, pad.key);

  changes.push({
    key: pad.key,
    node: pad.nodeUuid,
    before: pad.position,
    position: { x: target.x, y: pad.position.y, z: -target.z },
  });
}

assert.equal(changes.length, definition.stages.length + definition.jobs.length);

await call('cocos_node', {
  action: 'batch_modify',
  nodes: changes.map(
    /** 仅调整原生地贴位置，保留其他作者属性。 */ ({ node, position }) => ({ node, position }),
  ),
});

await call('cocos_scene', { action: 'save' });

const compiled = await call('cocos_scene', {
  action: 'execute_method',
  uuid: graph.authoringUuid,
  name: 'compile',
  args: [],
});

for (const key of ['stages', 'jobs']) {
  for (const target of definition[key]) {
    const saved = compiled[key].find(
      /** 按唯一业务身份确认保存后编译值。 */ (item) => item.id === target.id,
    );

    assert.ok(Math.abs(saved.x - target.x) < 1e-6, target.id);
    assert.ok(Math.abs(saved.z - target.z) < 1e-6, target.id);
  }
}

const compiledShelf = compiled.stations.find(
  /** 核对本关低底座障碍修正随基础资产生效。 */ (item) => item.id === 'PillowShelf',
);

const expectedShelf = definition.stations.find(
  /** 读取同一设施的正式导航边界。 */ (item) => item.id === 'PillowShelf',
);

assert.deepEqual(compiledShelf.navigationObstacles, expectedShelf.navigationObstacles);

await fs.writeFile(
  path.join(root, 'temp/yiquan-plan/final-authored-definition.json'),
  JSON.stringify(compiled, null, 2) + '\n',
);

const report = { capturedAt: new Date().toISOString(), scene: scene.name, changes, saved: true };

await fs.writeFile(
  path.join(root, 'fidelity-audit/yiquan1/pad-authoring-sync.json'),
  JSON.stringify(report, null, 2) + '\n',
);

console.log(JSON.stringify({ saved: true, pads: changes.length }));
