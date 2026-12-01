import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import {
  SCENE_CATALOG,
  reconstructionSaveSlot,
  reconstructionScene,
  reconstructionSceneUrl,
  resolveReconstructionScene,
} from '../cocos-first/assets/scripts/level/SceneCatalog.ts';

const require = createRequire(import.meta.url);
const model = require('../cocos-first/extensions/minimart-unlock-editor/model.cjs');
const transaction = require('../cocos-first/extensions/minimart-unlock-editor/transaction.cjs');
const { buildUnlockEditorMetadata } = require('./helpers/unlock-editor-metadata.cjs');

/** 用最小引擎查询边界运行真实场景读取器，独立验证其权限判断而非重复生产白名单。 */
function readScene(sceneName, datasetRoot) {
  const author = {
    uuid: 'yiquan-author',
    levelId: 'yiquan1',
    datasetRoot,
    initialUnlockedStages: [],
    node: {
      uuid: 'yiquan-level',
      /** 保留作者组件序号，让真实读取器走完整身份提取路径。 */
      getComponents() {
        return [author];
      },
      /** 当前夹具不挂设施，权限判断不能依赖地贴名称或数量。 */
      getComponentsInChildren() {
        return [];
      },
    },
    /** 数据根配对的测试只隔离配置内容，不替换真实权限判断。 */
    getDefaultDefinition() {
      return {};
    },
    /** 策划关不启用普通首店教程方案。 */
    getProgressionPlan() {
      return null;
    },
    /** 图布局不影响场景与数据根的身份约束。 */
    getEditorLayout() {
      return { positions: {} };
    },
    /** 读取器只需确认接口存在，关联元数据另由生产函数检查。 */
    getUnlockEditorMetadata() {
      return {};
    },
  };

  const exports = {};

  vm.runInNewContext(
    readFileSync(
      new URL('../cocos-first/extensions/minimart-unlock-editor/scene.cjs', import.meta.url),
      'utf8',
    ),
    {
      exports,
      /** 场景脚本照常执行，仅替换引擎入口，避免读取真实 Creator 或其它关卡。 */
      require(name) {
        if (name === './transaction.cjs') return transaction;

        if (name !== 'cc') throw new Error(name);

        return {
          Component: Object,
          director: {
            /** 参数只替换当前场景身份，生产场景读取逻辑保持原样。 */
            getScene() {
              return {
                name: sceneName,
                uuid: 'yiquan-scene',
                /** 真实引擎约束要求恰有一个作者入口。 */
                getComponentsInChildren() {
                  return [author];
                },
              };
            },
          },
          js: {
            /** 返回稳定类型供作者节点查询，不注入任何地贴字段。 */
            getClassByName(name) {
              return name;
            },
          },
        };
      },
    },
  );

  return structuredClone(exports.methods.readGraph());
}

test(
  '一权关入口支持显式路由和 Creator 直开，正式与编排存档不串其它关卡',
  /** 新场景必须有稳定身份和独立存档，不能回退普通店默认数据。 */
  () => {
    const yiquan = reconstructionScene('yiquan1');

    assert(yiquan);
    assert.equal(yiquan.sceneName, 'Store01_Yiquan');
    assert.equal(yiquan.datasetRoot, 'mm/yiquan1');
    assert.equal(resolveReconstructionScene('', 'Store01_Yiquan'), yiquan);
    assert.equal(resolveReconstructionScene('?scene=yiquan1', 'Store01_Wenxiong'), yiquan);

    const url = new URL(
      reconstructionSceneUrl('yiquan1', 'http://localhost:8768/?qaSlot=unlock-editor&run=one'),
    );

    assert.equal(url.searchParams.get('scene'), 'yiquan1');
    assert.equal(url.searchParams.get('run'), 'one');

    const editorSlot = reconstructionSaveSlot(yiquan, url.search);

    assert.equal(editorSlot.unlockEditor, true);
    assert.equal(editorSlot.automaticRun, false);
    assert.notEqual(editorSlot.saveKey, yiquan.saveKey);

    for (const other of SCENE_CATALOG) {
      if (other.id === yiquan.id) continue;

      const keys = new Set([other.saveKey, other.qaSaveKey, other.qaHistoryKey]);

      for (const key of [yiquan.saveKey, yiquan.qaSaveKey, yiquan.qaHistoryKey])
        assert.equal(keys.has(key), false);

      assert.notEqual(reconstructionSaveSlot(other, url.search).saveKey, editorSlot.saveKey);
    }
  },
);

test(
  '一权场景读取与写入授权一致，错配文兄或普通店数据根不能伪造可写',
  /** 同时覆盖场景端与事务端，防止只改面板白名单而真实场景仍只读。 */
  () => {
    const snapshot = readScene('Store01_Yiquan', 'mm/yiquan1');

    assert.equal(snapshot.editable, true);
    assert.equal(model.supportsEditing(snapshot), true);
    transaction.assertEditable(snapshot);

    for (const [name, root] of [
      ['Store01_Yiquan', 'mm/wenxiong1'],
      ['Store01_Yiquan', 'mm'],
      ['Store01_Wenxiong', 'mm/yiquan1'],
      ['Store01_Classic', 'mm/yiquan1'],
      ['Store01_Big', 'mm/yiquan1'],
    ]) {
      const mismatched = readScene(name, root);

      assert.equal(mismatched.editable, false);
      assert.equal(model.supportsEditing({ ...mismatched, editable: true }), false);

      assert.throws(
        /** 即使客户端伪造布尔标记，事务仍必须重新检查实际场景数据根组合。 */
        () => transaction.assertEditable({ ...mismatched, editable: true }),
        /只读/,
      );
    }
  },
);

test(
  '一权元数据开放地贴编排说明但不继承普通首店教程',
  /** 生产元数据应表述真实编辑范围，不能把新关误标为只读或复制首店任务。 */
  () => {
    const metadata = buildUnlockEditorMetadata(
      { stages: [], jobs: [], stations: [], customerActivationSlots: [] },
      'mm/yiquan1',
    );

    assert.equal(metadata.originalPlan, null);
    assert.equal(metadata.tutorials.length, 0);

    assert(
      metadata.notes.some(/** 本关已有真实地贴编辑能力。 */ (note) => note.includes('可编辑')),
    );

    assert.equal(
      metadata.notes.some(/** 本关不应继续显示旧版只读限制。 */ (note) => note.includes('只读')),
      false,
    );
  },
);
