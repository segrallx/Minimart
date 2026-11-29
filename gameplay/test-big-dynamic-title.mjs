import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { groundPadDescriptor } from '../cocos-first/assets/scripts/rendering/PadPresentation.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const cachedPath = 'fidelity-audit/mobile-first-level/mumu-cached-mart-order.json';
const defaultPath = 'fidelity-audit/mobile-first-level/apk-default-mart-order.json';
const componentsPath = 'fidelity-audit/mobile-first-level/scene21-business-components.json';
const evidencePath = 'fidelity-audit/big-store-acceptance/next-mart-title-evidence.json';
const evidence = JSON.parse(readFileSync(path.join(root, evidencePath), 'utf8'));

/** 通过导出脚本的公开命令行核对标题，测试无需 Unity 或任何浏览器。 */
function resolve(...args) {
  const result = spawnSync(
    'python3',
    ['scripts/export_big_store_pad_visuals.py', '--print-next-mart-title', ...args],
    { cwd: root, encoding: 'utf8' },
  );

  assert.equal(result.status, 0, result.stderr);

  return JSON.parse(result.stdout);
}

test(
  'Big dynamic title defaults to the same cached RC that selects its effective next store',
  /** 独立缓存选关和原 GameManager 数组共同确定 Cafe Mart，导出不能暗用 APK 默认大店开关。 */ () => {
    const orders = JSON.parse(readFileSync(path.join(root, cachedPath), 'utf8'));

    const manager = JSON.parse(readFileSync(path.join(root, componentsPath), 'utf8')).find(
      /** 只读取 scene21 的真实管理器，不从建设节点技术名字推导商店名称。 */ (row) =>
        row.class === 'GameManager',
    );

    assert.equal(orders.martOrders[0].sceneType, 1);
    assert.equal(orders.martOrders[1].sceneType, 2);
    assert.equal(orders.martOrders[1].isBigMartEnabled, false);
    assert.equal(manager.componentId, 38260);
    assert.equal(manager.data.martNameList[2], 'Cafe Mart');
    const result = resolve();

    assert.equal(result.title, manager.data.martNameList[2]);
    assert.equal(result.currentSceneType, 1);
    assert.equal(result.nextSceneType, 2);
    assert.equal(result.bigVersionSelected, false);
    assert.equal(result.martOrder, cachedPath);
    assert.equal(result.gameManagerComponents, componentsPath);
    assert.equal(result.nameSource, 'GameManager.martNameList[2]');

    assert.equal(
      result.martOrderSHA256,
      createHash('sha256')
        .update(readFileSync(path.join(root, cachedPath)))
        .digest('hex'),
    );
  },
);

test(
  'explicit APK-default order follows the native Big type2 literal instead of the ordinary name array',
  /** APK 默认启用 Big_Store_2 时按 GetMartName 原生分支显示 Asian Mart，不混用缓存普通第二店。 */ () => {
    const original = JSON.parse(readFileSync(path.join(root, defaultPath), 'utf8'));
    const next = original.data._martOrderList.martOrders[1];

    assert.equal(next.sceneType, 2);
    assert.equal(next.isBigMartEnabled, true);
    assert.equal(next.bigVersionSceneName, 'Big_Store_2');
    assert.equal(evidence.bigVersionLiteral.value, 'Asian Mart');
    assert.equal(evidence.bigVersionLiteral.literalSlot, '0x48d1ca8');

    assert.equal(
      (parseInt(evidence.bigVersionLiteral.encodedLiteral, 16) & 0x1fffffff) >> 1,
      evidence.bigVersionLiteral.stringLiteralIndex,
    );

    const result = resolve('--mart-order', defaultPath);

    assert.equal(result.title, 'Asian Mart');
    assert.equal(result.bigVersionSelected, true);
    assert.equal(result.martOrder, defaultPath);
    assert.equal(result.nameSource, 'GameManager.GetMartName literal');
    assert.equal(result.nativeEvidence, evidencePath);
  },
);

test(
  'native GetBigVersion master toggle and empty version names keep the ordinary title',
  /** 即使单店开关为真，总开关关闭或版本字符串为空时仍走原空值分支，不显示技术名称。 */ () => {
    const temporary = mkdtempSync(path.join(tmpdir(), 'minimart-next-title-'));

    try {
      for (const mode of ['master-disabled', 'empty-version']) {
        const order = JSON.parse(readFileSync(path.join(root, defaultPath), 'utf8')).data
          ._martOrderList;

        if (mode === 'master-disabled') order.enableBigMarts = false;
        else order.martOrders[1].bigVersionSceneName = '';

        const source = path.join(temporary, mode + '.json');

        writeFileSync(source, JSON.stringify(order));
        const result = resolve('--mart-order', source);

        assert.equal(result.title, 'Cafe Mart', mode);
        assert.equal(result.bigVersionSelected, false, mode);
      }
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  },
);

test(
  'shipped NextMart descriptors carry a nonempty original title and trace the selected RC',
  /** 实际地贴主键及原节点别名均显示原名称，避免 GroundPadTexture 再回退到内部 Mat ID。 */ () => {
    const visuals = JSON.parse(
      readFileSync(
        path.join(root, 'cocos-first/assets/resources/mm/big-store1/pad-visuals.json'),
        'utf8',
      ),
    );

    const key = 'Mat_Activate_Mat_NextMart';
    const selected = resolve();

    for (const descriptor of [
      visuals.padDescriptors[key],
      visuals.padNodeDescriptors[key],
      groundPadDescriptor(visuals, 'runtime-next-mart', `/BigMart01/${key}`),
    ]) {
      assert(descriptor);
      assert.equal(descriptor.title, 'Cafe Mart');
      assert.equal(descriptor.dynamicTitle, true);
      assert.equal(descriptor.sourceClass, 'MatNextStore');
      assert.equal(descriptor.sourceComponentId, 39514);
      assert.equal(descriptor.icon, 'Map_Blue');
      assert.deepEqual(descriptor.dynamicTitleSource, selected);
      assert(!descriptor.title.includes('Mat_'));
    }
  },
);

test(
  'unsupported next types fail instead of inventing a title or exposing the node ID',
  /** 原生证据目前只覆盖下一 type2，配置改变时明确拒绝，不能把任意店型硬写成 Cafe Mart。 */ () => {
    const temporary = mkdtempSync(path.join(tmpdir(), 'minimart-title-unknown-'));

    try {
      const source = path.join(temporary, 'order.json');
      const order = JSON.parse(readFileSync(path.join(root, cachedPath), 'utf8'));

      order.martOrders[1].sceneType = 3;
      writeFileSync(source, JSON.stringify(order));

      const result = spawnSync(
        'python3',
        [
          'scripts/export_big_store_pad_visuals.py',
          '--print-next-mart-title',
          '--mart-order',
          source,
        ],
        { cwd: root, encoding: 'utf8' },
      );

      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /尚无 GetMartName 原生名称证据/);
      assert.equal(result.stdout, '');
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  },
);
