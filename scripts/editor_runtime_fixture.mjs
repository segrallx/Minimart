#!/usr/bin/env node
// 通过 MCP 对当前打开的真实 Creator 场景做可恢复的编辑，验证运行时是否读取编辑器数据。
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const snapshotFile = path.join(root, 'fidelity-audit/editor/runtime-fixture-snapshot.json');
const mode = process.argv[2];

if (!['apply', 'restore'].includes(mode)) throw new Error('Use apply or restore.');

/** 调用本机 Creator 工具并提取业务数据，超时、协议错误及业务失败均中止验证。 */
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
    signal: AbortSignal.timeout(30000),
  });

  const rpc = await response.json();

  if (rpc.error) throw new Error(JSON.stringify(rpc.error));

  // MCP 可能包含多种内容，只将承载工具结果的首个文本块解析为 JSON。
  const result = JSON.parse(rpc.result.content.find((item) => item.type === 'text').text);

  if (result.success === false) throw new Error(JSON.stringify(result));

  return result.data;
}

const project = await call('cocos_editor', { action: 'project_info' });

if (project.path !== path.join(root, 'cocos-first'))
  throw new Error('Creator is showing a different project.');

const scene = await call('cocos_scene', { action: 'get_info' });

if (scene.name !== 'Store01_Classic') throw new Error('Open Store01_Classic.scene first.');

if (mode === 'apply') {
  try {
    const old = JSON.parse(await fs.readFile(snapshotFile, 'utf8'));

    if (!old.restored) throw new Error('Restore the existing fixture before applying another.');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const tree = await call('cocos_scene', { action: 'hierarchy' });
  const nodes = [];

  /** 递归收集场景层级中的命名节点，以当前 UUID 定位节点，避免依赖旧构建的标识。 */
  function visit(item) {
    if (!item || typeof item !== 'object') return;

    if (item.name && item.uuid) nodes.push(item);

    for (const value of Object.values(item)) {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object') visit(value);
    }
  }

  visit(tree);

  /** 按编辑器节点名前缀解析 UUID；缺少预期节点时停止，避免改动其他场景对象。 */
  const find = (prefix) => {
    // 使用保留业务含义的名称前缀匹配，允许节点名附带展示参数。
    const result = nodes.find((node) => node.name.startsWith(prefix));

    if (!result) throw new Error('Missing authored node: ' + prefix);

    return result.uuid;
  };

  const ids = {
    facility: find('tomato1 ·'),
    player: find('玩家出生点'),
    camera: find('07 游玩镜头'),
    pad: find('建造 · chicken1 ·'),
  };

  const info = {};

  for (const key of ['facility', 'player'])
    info[key] = await call('cocos_node', { action: 'info', node: ids[key] });

  const camera = await call('cocos_component', {
    action: 'info',
    node: ids.camera,
    componentType: 'cc.Camera',
  });

  const padNode = await call('cocos_node', { action: 'info', node: ids.pad });
  const padComponentType = padNode.components[0].type;

  const pad = await call('cocos_component', {
    action: 'info',
    node: ids.pad,
    componentType: padComponentType,
  });

  const snapshot = {
    createdAt: new Date().toISOString(),
    restored: false,
    ids,
    info,
    cameraHeight: camera.properties._orthoHeight.value,
    padCost: pad.properties.cost.value,
    padComponentType,
  };

  await fs.writeFile(snapshotFile, JSON.stringify(snapshot, null, 2));
  const p = info.facility.position;

  await call('cocos_node', {
    action: 'batch_modify',
    nodes: [
      {
        node: ids.facility,
        position: { x: p.x + 3, y: p.y, z: p.z + 2 },
        rotation: { x: 0, y: 20, z: 0 },
      },
      { node: ids.player, position: { ...info.player.position, x: info.player.position.x + 2 } },
    ],
  });

  await call('cocos_component', {
    action: 'set_property',
    node: ids.camera,
    componentType: 'cc.Camera',
    property: '_orthoHeight',
    propertyType: 'number',
    value: 30,
  });

  await call('cocos_component', {
    action: 'set_property',
    node: ids.pad,
    componentType: padComponentType,
    property: 'cost',
    propertyType: 'number',
    value: snapshot.padCost + 1,
  });

  await call('cocos_scene', { action: 'save' });

  console.log(
    JSON.stringify({
      applied: true,
      facilityDelta: [3, 0, 2],
      facilityRotationY: 20,
      playerX: info.player.position.x + 2,
      cameraHeight: 30,
      padCost: snapshot.padCost + 1,
    }),
  );
} else {
  const snapshot = JSON.parse(await fs.readFile(snapshotFile, 'utf8'));

  for (const key of ['facility', 'player']) {
    await call('cocos_node', {
      action: 'modify',
      node: snapshot.ids[key],
      position: snapshot.info[key].position,
      rotation: snapshot.info[key].rotation,
      scale: snapshot.info[key].scale,
    });
  }

  await call('cocos_component', {
    action: 'set_property',
    node: snapshot.ids.camera,
    componentType: 'cc.Camera',
    property: '_orthoHeight',
    propertyType: 'number',
    value: snapshot.cameraHeight,
  });

  await call('cocos_component', {
    action: 'set_property',
    node: snapshot.ids.pad,
    componentType: snapshot.padComponentType,
    property: 'cost',
    propertyType: 'number',
    value: snapshot.padCost,
  });

  await call('cocos_scene', { action: 'save' });
  snapshot.restored = true;
  snapshot.restoredAt = new Date().toISOString();
  await fs.writeFile(snapshotFile, JSON.stringify(snapshot, null, 2));

  console.log(
    JSON.stringify({
      restored: true,
      cameraHeight: snapshot.cameraHeight,
      padCost: snapshot.padCost,
    }),
  );
}
