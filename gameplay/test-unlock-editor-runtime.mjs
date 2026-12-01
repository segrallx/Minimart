import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { createDefaultLevelDefinition } from '../cocos-first/assets/scripts/level/LevelDefaults.ts';
import {
  SCENE_CATALOG,
  reconstructionSaveSlot,
} from '../cocos-first/assets/scripts/level/SceneCatalog.ts';

const require = createRequire(import.meta.url);
const { buildUnlockEditorMetadata } = require('./helpers/unlock-editor-metadata.cjs');

/** 只比较公开序列化数据，排除虚拟机原型差异。 */
function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

test(
  '解锁编排试玩按场景、方案、单次试玩隔离，保持正式与自动回归键不变',
  /** 同时覆盖空参数降级、特殊字符及两店，确保测试入口不会污染正式进度。 */
  () => {
    const keys = new Set();

    for (const scene of SCENE_CATALOG) {
      const regular = reconstructionSaveSlot(scene, '');
      const fullRun = reconstructionSaveSlot(scene, '?qaSlot=full-run');

      assert.equal(regular.saveKey, scene.saveKey);
      assert.equal(regular.automaticRun, false);
      assert.equal(fullRun.saveKey, scene.qaSaveKey);
      // 竖屏和十字原版布局没有通用自动通关驱动，QA 存档仍隔离但不启动错误店型的驱动。
      assert.equal(fullRun.automaticRun, !scene.archiveLayout);
      keys.add(regular.saveKey);
      keys.add(fullRun.saveKey);

      for (const [plan, run] of [
        ['one', 'one'],
        ['one', 'two'],
        ['two', 'one'],
        ['', ''],
      ]) {
        const search = new URLSearchParams({ qaSlot: 'unlock-editor', plan, run }).toString();
        const slot = reconstructionSaveSlot(scene, '?' + search);

        assert.equal(slot.automaticRun, false);
        assert.equal(slot.unlockEditor, true);
        assert.notEqual(slot.qaHistoryKey, scene.qaHistoryKey);
        assert(!keys.has(slot.saveKey));
        keys.add(slot.saveKey);
        assert.deepEqual(reconstructionSaveSlot(scene, '?' + search), slot);
      }

      assert.notEqual(
        reconstructionSaveSlot(scene, '?qaSlot=unlock-editor&plan=a%3Ab&run=c').saveKey,
        reconstructionSaveSlot(scene, '?qaSlot=unlock-editor&plan=a&run=b%3Ac').saveKey,
      );

      assert.equal(reconstructionSaveSlot(scene, '?qaSlot=unknown').saveKey, scene.saveKey);
    }
  },
);

test(
  '编排关联来自真实原版任务和镜头解析器，检查开锁与无镜头节点并保持原定义独立',
  /** 覆盖固定教程、招聘命名空间、并行展示及作者客流覆盖，不复制第二份业务映射。 */
  () => {
    const definition = createDefaultLevelDefinition();
    const before = JSON.stringify(definition);
    const metadata = plain(buildUnlockEditorMetadata(definition, 'mm'));

    assert.equal(metadata.tutorials.length, 15);
    assert.equal(metadata.originalPads.length, 40);

    assert.deepEqual(
      metadata.originalPads.find(
        /** 原版恢复模板不能把收银台与收银员混为一项。 */
        (pad) => pad.key === 'job:cashierA',
      ),
      { key: 'job:cashierA', all: ['blender'], any: [] },
    );

    assert.equal(metadata.tutorials[0].target.id, 'tomato1');

    assert.deepEqual(
      metadata.cameraEvents.find(/** 定位原并行展示事件。 */ (event) => event.key === 'blender')
        .targets,
      [
        { kind: 'pad', id: 'job:cashierA' },
        { kind: 'pad', id: 'tile1' },
      ],
    );

    assert.deepEqual(
      metadata.cameraEvents.find(
        /** 普通建设不能被面板统一补镜头。 */ (event) => event.key === 'tomato1',
      ).targets,
      [],
    );

    assert.equal(metadata.customerSlots[0].stage, 'tomatoShelf');

    const customSlots = [{ id: 'slot', stage: 'chicken1' }];
    const override = plain(buildUnlockEditorMetadata(definition, 'mm', customSlots));

    assert.deepEqual(override.customerSlots, customSlots);
    metadata.facilities[0].product = 'changed';
    metadata.tutorials[0].target.id = 'changed';
    assert.equal(JSON.stringify(definition), before);
    assert.equal(buildUnlockEditorMetadata(definition, 'mm').tutorials[0].target.id, 'tomato1');
  },
);

test(
  '大店关联严格采用本店镜头表，查看面板不创建小店教程或首货架专例',
  /** 以实际大店数据包检查只读检查不会回退普通小店的建设与招聘目标。 */
  () => {
    const definition = JSON.parse(
      readFileSync(
        new URL(
          '../cocos-first/assets/resources/mm/big-store1/level-definition.json',
          import.meta.url,
        ),
      ),
    );

    const metadata = plain(buildUnlockEditorMetadata(definition, 'mm/big-store1'));

    assert.equal(metadata.tutorials.length, 0);

    for (const event of metadata.cameraEvents) {
      const expected = definition.cameraHighlights?.[event.key] || [];

      assert.deepEqual(event.targets, expected);
    }
  },
);
