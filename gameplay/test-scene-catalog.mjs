import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SCENE_CATALOG,
  reconstructionScene,
  reconstructionSceneUrl,
  resolveReconstructionScene,
} from '../cocos-first/assets/scripts/level/SceneCatalog.ts';

test(
  'classic rename keeps original save while big scene and QA traces remain independent',
  /** 对照现有存档键，确保只重命名场景不会清空原进度，两个版本也不会互读 QA 轨迹。 */
  () => {
    const classic = reconstructionScene('store01-classic');
    const big = reconstructionScene('store01-big');

    assert.equal(classic.saveKey, 'mm-cocos-first-v2-apk');
    assert.equal(classic.qaSaveKey, 'mm-cocos-first-qa-full-run');
    assert.equal(classic.sceneName, 'Store01_Classic');
    assert.equal(big.sceneName, 'Store01_Big');
    assert.notEqual(big.datasetRoot, classic.datasetRoot);

    assert.equal(
      new Set(
        SCENE_CATALOG.flatMap(
          /** 检查正式存档、测试存档与轨迹键均不会交叉覆盖。 */
          (scene) => [scene.saveKey, scene.qaSaveKey, scene.qaHistoryKey],
        ),
      ).size,
      SCENE_CATALOG.length * 3,
    );
  },
);

test(
  'scene selection respects explicit route and direct Editor scene preview',
  /** 明确入口可切换版本，Editor 无参数预览不被跳走，未知参数不能加载任意资源。 */
  () => {
    assert.equal(resolveReconstructionScene('').id, 'store01-classic');
    assert.equal(resolveReconstructionScene('', 'MiniMart').id, 'store01-classic');
    assert.equal(resolveReconstructionScene('', 'Store01_Big').id, 'store01-big');

    assert.equal(
      resolveReconstructionScene('?scene=store01-big', 'Store01_Classic').id,
      'store01-big',
    );

    assert.equal(resolveReconstructionScene('?scene=foreign', 'Store01_Big').id, 'store01-big');
    assert.equal(reconstructionScene('foreign'), undefined);

    assert.notEqual(
      resolveReconstructionScene('', 'Store02_WorkingCopy').saveKey,
      reconstructionScene('store01-classic').saveKey,
    );

    assert.throws(
      /** 未注册入口必须明确拒绝，不能退回另一个场景并误写存档。 */
      () => reconstructionSceneUrl('foreign', 'http://localhost:8768/'),
    );
  },
);

test(
  'scene URLs keep mobile preview host and QA options without encoding scene filenames',
  /** 让同一 Wi-Fi 的正式入口和独立 QA 入口在切场景后继续可访问。 */
  () => {
    const url = new URL(
      reconstructionSceneUrl(
        'store01-big',
        'http://192.168.0.36:8768/?qaSlot=full-run&qaSpeed=64#play',
      ),
    );

    assert.equal(url.origin, 'http://192.168.0.36:8768');
    assert.equal(url.searchParams.get('scene'), 'store01-big');
    assert.equal(url.searchParams.get('qaSlot'), 'full-run');
    assert.equal(url.searchParams.get('qaSpeed'), '64');
    assert.equal(url.hash, '#play');
  },
);
