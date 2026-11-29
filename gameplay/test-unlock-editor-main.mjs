import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import {
  SCENE_CATALOG,
  reconstructionSaveSlot,
  resolveReconstructionScene,
} from '../cocos-first/assets/scripts/level/SceneCatalog.ts';

const source = new URL(
  '../cocos-first/extensions/minimart-unlock-editor/main.cjs',
  import.meta.url,
);

const require = createRequire(source);

/** 用真实消息入口与图校验，只替换 Editor IPC 和浏览器启动边界。 */
function fixture() {
  const snapshot = {
    version: 1,
    scene: { uuid: 'classic', name: 'Store01_Classic' },
    authoringUuid: 'author',
    levelId: 'level',
    datasetRoot: 'mm',
    editable: true,
    pads: [
      {
        key: 'root',
        nodeUuid: 'node',
        componentUuid: 'component',
        componentIndex: 0,
        kind: 'build',
        label: '开局',
        cost: 4,
        all: [],
        any: [],
        stationIds: [],
      },
    ],
    initialUnlockedStages: [],
    sectionTiles: [],
    metadata: {},
  };

  const state = {
    current: snapshot,
    saved: true,
    dirty: false,
    calls: [],
    urls: [],
    selections: [],
  };

  const module = { exports: {} };

  const Editor = {
    Message: {
      /** 模拟原生查询和保存响应，不替换入口内的过期校验、URL与方案标识逻辑。 */
      async request(channel, message, ...args) {
        state.calls.push({ channel, message, args });

        if (message === 'execute-scene-script') return structuredClone(state.current);

        if (message === 'save-scene') return state.saved;

        if (message === 'query-dirty') return state.dirty;

        if (message === 'generate-settings') {
          if (state.generateError) throw new Error('模拟预览设置生成失败');

          return (
            state.generated ?? { settings: { launch: { launchScene: state.current.scene.uuid } } }
          );
        }

        if (message === 'query-preview-url') return 'http://127.0.0.1:7456/?keep=one';

        if (message === 'focus-camera') return;

        throw new Error('Unexpected Editor request: ' + message);
      },
    },
    Selection: {
      /** 记录定位是否只影响选择，不修改地贴或场景文件。 */
      clear(type) {
        state.selections.push(['clear', type]);
      },
      /** 保存真实场景 UUID，便于检查旧快照不能定位另一会话替换的节点。 */
      select(type, uuid) {
        state.selections.push(['select', type, uuid]);
      },
    },
  };

  vm.runInNewContext(readFileSync(source, 'utf8'), {
    module,
    exports: module.exports,
    Editor,
    URL,
    require: /** Electron 仅记录所打开地址，其余模块使用实际扩展实现。 */ (specifier) =>
      specifier === 'electron'
        ? {
            shell: {
              /** 不真正打开测试浏览器，记录开启时点以核对设置准备顺序。 */
              async openExternal(url) {
                state.calls.push({ channel: 'electron', message: 'open-external', args: [url] });
                state.urls.push(url);
              },
            },
          }
        : require(specifier),
  });

  return { state, methods: module.exports.methods, base: structuredClone(snapshot) };
}

test(
  '真实主进程试玩入口先保存，再生成稳定方案及独立单次运行地址',
  /** 将生成地址交给实际运行时存档解析，验证完整按钮链不会误用正式档或自动回归。 */
  async () => {
    const { state, methods, base } = fixture();
    const first = await methods.previewPlan({ base });
    const second = await methods.previewPlan({ base });
    const firstUrl = new URL(first.url);
    const secondUrl = new URL(second.url);

    assert.equal(first.planId, second.planId);
    assert.notEqual(first.runId, second.runId);
    assert.equal(firstUrl.origin, 'http://127.0.0.1:7456');
    assert.equal(firstUrl.searchParams.get('keep'), 'one');
    assert.equal(firstUrl.searchParams.get('scene'), base.scene.uuid);

    assert.equal(
      resolveReconstructionScene(firstUrl.search, 'Store01_Classic').id,
      'store01-classic',
    );

    assert.equal(firstUrl.searchParams.get('autoReload'), 'false');

    const one = reconstructionSaveSlot(SCENE_CATALOG[0], firstUrl.search);
    const two = reconstructionSaveSlot(SCENE_CATALOG[0], secondUrl.search);

    assert.equal(one.automaticRun, false);
    assert.equal(one.unlockEditor, true);
    assert.notEqual(one.saveKey, two.saveKey);
    assert.notEqual(one.saveKey, SCENE_CATALOG[0].saveKey);
    assert.notEqual(one.saveKey, SCENE_CATALOG[0].qaSaveKey);
    assert.equal(state.urls.length, 2);

    const firstMessages = state.calls.slice(0, 7).map(
      /** 首次试玩须在保存确认、生成设置、读取地址之后才打开隔离页。 */
      (call) => call.message,
    );

    assert.deepEqual(firstMessages, [
      'execute-scene-script',
      'save-scene',
      'query-dirty',
      'execute-scene-script',
      'generate-settings',
      'query-preview-url',
      'open-external',
    ]);

    const generation = state.calls.find(
      /** 核对明确指定当前资源 UUID 和浏览器平台，不能依赖上次预览状态。 */
      (call) => call.message === 'generate-settings',
    );

    assert.deepEqual(structuredClone(generation.args[0]), {
      type: 'browser',
      startScene: base.scene.uuid,
      platform: 'web-desktop',
    });

    assert(
      state.calls.findIndex(/** 确认先保存当前场景。 */ (call) => call.message === 'save-scene') <
        state.calls.findIndex(
          /** 保存成功后才查询试玩地址。 */ (call) => call.message === 'query-preview-url',
        ),
    );
  },
);

test(
  '预览设置生成失败或返回其他场景时，不查询地址也不打开浏览器',
  /** 防止只打开可访问的引擎空页，或误用另一场景留下的设置。 */
  async () => {
    for (const failed of [
      { generateError: true },
      { generated: { settings: { launch: { launchScene: 'other-scene' } } } },
      { generated: false },
    ]) {
      const { state, methods, base } = fixture();

      Object.assign(state, failed);
      await assert.rejects(methods.previewPlan({ base }), /预览设置|预览设置生成失败/);
      assert.equal(state.urls.length, 0);

      assert.equal(
        state.calls.some(
          /** 设置未就绪时不继续读取试玩地址。 */ (call) => call.message === 'query-preview-url',
        ),
        false,
      );
    }
  },
);

test(
  '保存消息空返回且脏状态明确为 false 时，读回核对后允许保存及试玩',
  /** 覆盖真实 Creator 的空消息包装，必须通过额外脏状态检查而非猜测保存成功。 */
  async () => {
    const { state, methods, base } = fixture();

    state.saved = undefined;
    assert.deepEqual(await methods.saveScene({ base }), base);
    const first = await methods.previewPlan({ base });

    assert.equal(state.urls.length, 1);
    assert.equal(state.urls[0], first.url);

    const messages = state.calls.map(
      /** 只比较调用次序，避免 URL 随机运行身份影响检查。 */ (call) => call.message,
    );

    assert.deepEqual(messages.slice(0, 4), [
      'execute-scene-script',
      'save-scene',
      'query-dirty',
      'execute-scene-script',
    ]);

    assert(
      messages.lastIndexOf('query-dirty') < messages.indexOf('query-preview-url'),
      '确认未保存修改为空后才允许获取试玩地址',
    );
  },
);

test(
  '保存消息空返回但场景仍脏或脏状态不明确时，拒绝打开浏览器',
  /** 必须得到严格 false 的官方脏状态，true 或 undefined 均不能宣称已保存。 */
  async () => {
    for (const dirty of [true, undefined]) {
      const { state, methods, base } = fixture();

      state.saved = undefined;
      state.dirty = dirty;
      await assert.rejects(methods.previewPlan({ base }), /未保存修改或无法确认保存状态/);
      assert.equal(state.urls.length, 0);

      assert.equal(
        state.calls.some(
          /** 保存未确认时不能继续查询试玩地址。 */ (call) => call.message === 'query-preview-url',
        ),
        false,
      );
    }
  },
);

test(
  '保存失败或旧草稿不会打开试玩页，定位也拒绝替换后的场景',
  /** 检查失败路径没有浏览器或选择副作用，防止以为测到的是刚编辑的方案。 */
  async () => {
    const { state, methods, base } = fixture();

    state.saved = false;
    await assert.rejects(methods.previewPlan({ base }), /未完成场景保存/);
    assert.equal(state.urls.length, 0);
    state.saved = true;
    state.current.pads[0].cost += 1;
    await assert.rejects(methods.previewPlan({ base }), /场景已变化/);
    await assert.rejects(methods.locatePad({ base, key: 'root' }), /场景已变化/);
    assert.equal(state.urls.length, 0);
    assert.equal(state.selections.length, 0);
  },
);
