import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const {
  UnlockEditorPanel,
} = require('../cocos-first/extensions/minimart-unlock-editor/panel/renderer.cjs');

/** 用可控 IPC 边界执行真实请求生命周期，挂起与迟到响应不依赖真实 Creator 启停时机。 */
function fixture() {
  const pending = [];
  const state = { notices: [], controls: 0, inspector: 0 };
  const host = Object.create(UnlockEditorPanel.prototype);

  Object.assign(host, {
    busy: false,
    disposed: false,
    draft: { userDraft: '未应用的编辑' },
    editor: {
      Message: {
        /** 不自动结束 IPC，让测试明确控制响应时点和顺序。 */
        request(channel, message) {
          return new Promise(
            /** 保留每次调用的身份，验证超时不会重发应用或保存。 */
            (resolve, reject) => pending.push({ channel, message, resolve, reject }),
          );
        },
      },
    },
    /** 忙碌与错误只影响面板反馈，不改动已有草稿。 */
    setNotice(message, kind) {
      state.notices.push({ message, kind });
    },
    /** 请求开始和结束必须同时更新按钮。 */
    renderControls() {
      state.controls++;
    },
    /** 属性控件在请求结束后恢复可用。 */
    renderInspector() {
      state.inspector++;
    },
    /** 本组只测试请求，不把假草稿送入真实依赖差异算法。 */
    changes() {
      return [];
    },
  });

  return { host, state, pending };
}

test(
  '禁用扩展造成的只读 IPC 挂起在十秒后恢复按钮，并保留现有草稿',
  /** 使用虚拟时钟覆盖实际十秒期限，不靠短超时改写生产行为。 */
  async (context) => {
    context.mock.timers.enable({ apis: ['setTimeout'] });
    const { host, state, pending } = fixture();
    const before = structuredClone(host.draft);
    const reading = host.request('read-graph', undefined, '正在读取');
    const rejection = assert.rejects(reading, /超过 10 秒.*读取当前场景.*编辑已保留/);

    assert.equal(host.busy, true);
    assert.equal(await host.beforeClose(), false);
    context.mock.timers.tick(9999);
    assert.equal(host.busy, true);
    context.mock.timers.tick(1);
    await rejection;
    assert.equal(host.busy, false);
    assert.equal(await host.beforeClose(), true);
    assert.deepEqual(host.draft, before);
    assert.equal(pending.length, 1);
    assert.equal(state.controls, 2);
    assert.equal(state.inspector, 2);
    assert.equal(state.notices.at(-1).kind, 'error');
  },
);

test(
  '只读超时后可手动重新读取，旧 IPC 迟到不能覆盖新响应或保留的草稿',
  /** 超时只结束当前等待，后续读取具有独立生命周期。 */
  async (context) => {
    context.mock.timers.enable({ apis: ['setTimeout'] });
    const { host, pending } = fixture();
    const oldRead = host.request('read-graph', undefined, '正在读取');
    const rejection = assert.rejects(oldRead, /超过 10 秒/);

    context.mock.timers.tick(10000);
    await rejection;
    const freshRead = host.request('read-graph', undefined, '重新读取');

    pending[1].resolve({ scene: 'fresh' });
    assert.deepEqual(await freshRead, { scene: 'fresh' });
    pending[0].resolve({ scene: 'stale' });
    await Promise.resolve();
    assert.equal(host.busy, false);
    assert.deepEqual(host.draft, { userDraft: '未应用的编辑' });
    assert.equal(pending.length, 2);
  },
);

test(
  '应用和保存超过十秒仍等待唯一原事务，不自动重试或提前解除写入锁',
  /** 写入结果未确认时必须保留忙碌约束，避免用户再次提交产生重复操作。 */
  async (context) => {
    context.mock.timers.enable({ apis: ['setTimeout'] });

    for (const message of ['apply-draft', 'save-scene', 'preview-plan']) {
      const { host, pending } = fixture();
      const operation = host.request(message, { base: {} }, '正在写入');

      context.mock.timers.tick(30000);
      assert.equal(host.busy, true);
      assert.equal(await host.beforeClose(), false);
      assert.equal(pending.length, 1);
      pending[0].resolve('confirmed');
      assert.equal(await operation, 'confirmed');
      assert.equal(host.busy, false);
      assert.equal(pending.length, 1);
    }
  },
);
