// 为当前 Creator 场景补齐可编辑的设施点位和区域；所有资源、节点及保存均经过 Editor API。
const colors = ['00d8ff', 'ffd23f', 'd27aff', '42ef86', '4e9aff', '00e6b0', 'ff824a'];

/** 拒绝协议及业务失败，避免将残缺作者场景误报为完成。 */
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
    rpc.result.content.find(
      /** 只解析工具承载的业务文字，不读取图片等其他内容。 */
      (item) => item.type === 'text',
    ).text,
  );

  if (!result.success) throw new Error(JSON.stringify(result));

  return result.data;
}

/** 遍历当前真实作者层级，不依赖历史运行的临时 UUID。 */
function findAuthor(node) {
  if (node.name === '关卡编辑 · Level') return node;

  for (const child of node.children || []) {
    const found = findAuthor(child);

    if (found) return found;
  }

  return null;
}

const palette = {};

for (const color of colors) {
  const url = `db://assets/editor-models/interaction-${color}.mtl`;
  let asset;

  try {
    asset = await call('cocos_asset', { action: 'query_info', url });
  } catch {
    const rgb = [0, 2, 4].map(
      /** 从十六进制颜色生成 Creator 原生颜色通道。 */
      (offset) => Number.parseInt(color.slice(offset, offset + 2), 16),
    );

    await call('cocos_asset', {
      action: 'create',
      url,
      content: JSON.stringify(
        {
          __type__: 'cc.Material',
          _name: `interaction-${color}`,
          _objFlags: 0,
          __editorExtras__: {},
          _native: '',
          _effectAsset: {
            __uuid__: 'a3cd009f-0ab0-420d-9278-b9fdab939bbc',
            __expectedType__: 'cc.EffectAsset',
          },
          _techIdx: 0,
          _defines: [{ USE_TEXTURE: false, USE_VERTEX_COLOR: false }],
          _states: [
            {
              rasterizerState: { cullMode: 0 },
              depthStencilState: { depthTest: false, depthWrite: false },
            },
          ],
          _props: [
            {
              mainColor: { __type__: 'cc.Color', r: rgb[0], g: rgb[1], b: rgb[2], a: 255 },
              colorScale: { __type__: 'cc.Vec3', x: 1, y: 1, z: 1 },
            },
          ],
        },
        null,
        2,
      ),
    });

    asset = await call('cocos_asset', { action: 'query_info', url });
  }

  palette[`#${color}`] = asset.uuid;
}

const scene = await call('cocos_scene', { action: 'get_info' });
const author = findAuthor(await call('cocos_scene', { action: 'hierarchy' }));

if (!author) throw new Error('当前场景没有关卡作者入口');

const node = await call('cocos_node', { action: 'info', node: author.uuid });

const component = await call('cocos_component', {
  action: 'info',
  node: author.uuid,
  componentType: node.components[0].type,
});

const result = await call('cocos_scene', {
  action: 'execute_method',
  uuid: component.properties.uuid.value,
  name: 'buildInteractionLayout',
  args: [JSON.stringify(palette)],
});

await call('cocos_scene', { action: 'save' });
console.log(JSON.stringify({ scene: scene.name, ...result }));
