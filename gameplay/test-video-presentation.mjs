import test from 'node:test';
import assert from 'node:assert/strict';
import {
  usesVideoPresentation,
  videoCoinGeometry,
  videoCarryPlacement,
  videoWalletPlacement,
  videoWalletValues,
  VIDEO_COIN_ICON,
} from '../cocos-first/assets/scripts/VideoPresentation.ts';

/** 新视频关采用后背高堆，六十份棉花必须能读成三列二十层而不是手前单列。 */
test('视频背棉外观保存六十个不同的后背槽位', () => {
  const placements = Array.from(
    { length: 60 },
    /** 用完整背包数量验证最高层，不只检查第一片棉花。 */ (_, index) =>
      videoCarryPlacement(index).position,
  );

  assert.equal(
    new Set(placements.map(/** 槽位不得重叠成同一团。 */ (position) => position.join(','))).size,
    60,
  );

  assert.equal(new Set(placements.map(/** 检查横向三列。 */ (position) => position[0])).size, 3);
  assert.equal(new Set(placements.map(/** 检查垂直二十层。 */ (position) => position[1])).size, 20);
  assert(placements.every(/** 全部物料都在角色局部后方。 */ (position) => position[2] < 0));
  assert(placements[59][1] > 11);
});

/** 超大库存不无限制造更高节点，实际数量由状态与背篓标签保留。 */
test('视频显示上限不会把后背外观继续堆到无限高', () => {
  assert.deepEqual(videoCarryPlacement(600), videoCarryPlacement(59));
});

/** 钱包每个可见币都有整数代表金额，显示封顶不影响经济守恒。 */
test('金币可见面额合计始终等于钱包真实整数余额', () => {
  for (const amount of [0, 1, 20, 47, 48, 49, 100, 127, 10000]) {
    const values = videoWalletValues(amount);

    assert(values.length <= 48);

    assert.equal(
      values.reduce(/** 累计可见币代表的精确金额。 */ (sum, value) => sum + value, 0),
      amount,
    );

    assert(
      values.every(/** 每片都代表正整数金币。 */ (value) => Number.isInteger(value) && value > 0),
    );
  }
});

/** 首轮二十币表现为单竖柱，付款十币后竖柱明显缩短。 */
test('二十金币背柱随真实付款减少且不占棉花槽位', () => {
  assert.equal(videoWalletValues(20).length, 20);
  assert.equal(videoWalletValues(10).length, 10);
  assert.equal(videoWalletPlacement(19).position[0], videoWalletPlacement(0).position[0]);
  assert(videoWalletPlacement(19).position[1] > videoWalletPlacement(9).position[1]);
  assert(videoWalletPlacement(19, true).position[0] > videoCarryPlacement(2).position[0]);
});

/** 独立入口和图标不修改旧1201或普通店的货币表现。 */
test('只有视频资源根启用金币与背负表现', () => {
  assert(usesVideoPresentation('mm/unity-egypt1201-video'));
  assert(usesVideoPresentation('mm/unity-egypt1201-video-chapter2'));
  assert(!usesVideoPresentation('mm/unity-egypt1201-videographer'));
  assert(!usesVideoPresentation('mm/unity-egypt1201'));
  assert(!usesVideoPresentation('mm'));
  assert(VIDEO_COIN_ICON.startsWith('data:image/svg+xml'));
  assert(!decodeURIComponent(VIDEO_COIN_ICON).includes('$'));
});

/** 真硬币的厚度大于原层距时会合成黄柱；压薄副本必须留出缝且不污染旧1201。 */
test('视频硬币压薄后比背柱层距小，旧缓存顶点保持不变', () => {
  const original = { positions: [0, -0.14093798398971558, 0, 1, 0.13751834630966187, 1] };
  const before = structuredClone(original);
  const coin = videoCoinGeometry(original);
  const thickness = coin.positions[4] - coin.positions[1];
  const spacing = videoWalletPlacement(1).position[1] - videoWalletPlacement(0).position[1];

  assert(thickness > 0.14 && thickness < 0.16);
  assert(spacing - thickness > 0.07);
  assert.notEqual(coin.positions, original.positions);
  assert.deepEqual(original, before);
  assert.equal(coin.positions[0], original.positions[0] * 1.25);
  assert.equal(coin.positions[3], original.positions[3] * 1.25);
  assert.equal(coin.positions[5], original.positions[5] * 1.25);
});
