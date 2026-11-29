'use strict';

const { createHash, randomUUID } = require('node:crypto');
const model = require('./model.cjs');
const { assertEditable, assertValid } = require('./transaction.cjs');
let busy = false;

/** 所有引擎读写均通过官方 Editor 消息，主进程不解析或重写场景文件。 */
function request(...args) {
  return Editor.Message.request(...args);
}

/** 从场景脚本读取实时作者组件，不把上次面板快照当作当前数据。 */
async function readGraph() {
  return request('scene', 'execute-scene-script', {
    name: 'minimart-unlock-editor',
    method: 'readGraph',
    args: [],
  });
}

/** 串行化应用、保存和试玩，避免用户连续点击导致事务及存档方案交叉。 */
async function exclusive(action) {
  if (busy) throw new Error('上一项解锁编排操作尚未结束，请稍候。');

  busy = true;

  try {
    return await action();
  } finally {
    busy = false;
  }
}

/** 保存前核对完整关卡快照，避免草稿或其他窗口的新修改被误认为已确认内容。 */
async function saveChecked(base) {
  assertEditable(base);
  const fresh = await readGraph();

  model.assertUnchanged(base, fresh);
  assertValid(fresh);

  // 消息包装可能不返回保存结果，因此仍须查询原生脏状态，不能把空返回直接视为成功。
  if ((await request('scene', 'save-scene')) === false)
    throw new Error('Creator 未完成场景保存，已取消后续操作。');

  if ((await request('scene', 'query-dirty')) !== false)
    throw new Error('Creator 场景仍有未保存修改或无法确认保存状态，已取消后续操作。');

  const saved = await readGraph();

  model.assertUnchanged(fresh, saved);

  return saved;
}

exports.methods = {
  /** 打开项目专用停靠面板，不更改当前场景或任何地贴。 */
  openPanel() {
    return Editor.Panel.open('minimart-unlock-editor');
  },

  readGraph,

  /** 应用前验证基线、字段白名单和依赖图，保持全部地贴为一次原生撤销。 */
  async applyDraft({ base, draft } = {}) {
    return exclusive(
      /** 单次场景脚本调用直达原生事务接口，手动录制选项不经过消息包装。 */
      () =>
        request('scene', 'execute-scene-script', {
          name: 'minimart-unlock-editor',
          method: 'applyGraph',
          args: [{ base, draft }],
        }),
    );
  },

  /** 显式保存已经应用的方案，草稿状态由面板禁用且主进程仍核对实际基线。 */
  async saveScene({ base } = {}) {
    return exclusive(/** 保存锁覆盖完整核对和读回过程。 */ () => saveChecked(base));
  },

  /** 定位前确认场景未切换，防止旧面板选择另一个关卡的同名地贴。 */
  async locatePad({ base, key } = {}) {
    const fresh = await readGraph();

    model.assertUnchanged(base, fresh);
    const pad = fresh.pads.find(/** 选择稳定键对应的真实地贴节点。 */ (item) => item.key === key);

    if (!pad) throw new Error('地贴已不存在，请重新读取关卡。');

    Editor.Selection.clear('node');
    Editor.Selection.select('node', pad.nodeUuid);
    await request('scene', 'focus-camera', [pad.nodeUuid]);
  },

  /** 保存当前方案后打开独立测试新档；方案哈希稳定，每次试玩另分配运行身份。 */
  async previewPlan({ base } = {}) {
    return exclusive(
      /** URL 只携带受控测试身份，预览服务地址由 Creator 查询，禁止手拼服务端口。 */
      async () => {
        const saved = await saveChecked(base);

        const generated = await request('preview', 'generate-settings', {
          type: 'browser',
          startScene: saved.scene.uuid,
          platform: 'web-desktop',
        });

        if (generated?.settings?.launch?.launchScene !== saved.scene.uuid)
          throw new Error('Creator 未能为当前场景生成浏览器预览设置，已取消试玩。');

        const baseUrl = await request('preview', 'query-preview-url');
        const url = new URL(baseUrl);

        if (!['http:', 'https:'].includes(url.protocol))
          throw new Error('Creator 未提供可用预览地址，请先启动浏览器预览。');

        const planId = createHash('sha256')
          .update(model.fingerprint(saved))
          .digest('hex')
          .slice(0, 20);

        const runId = randomUUID();

        url.searchParams.set('qaSlot', 'unlock-editor');
        url.searchParams.set('plan', planId);
        url.searchParams.set('run', runId);
        // Creator 预览服务把 scene 参数用作资源 UUID，不能写入项目构建包使用的场景路由名。
        url.searchParams.set('scene', saved.scene.uuid);
        url.searchParams.set('autoReload', 'false');
        await require('electron').shell.openExternal(url.href);

        return { url: url.href, planId, runId };
      },
    );
  },
};
