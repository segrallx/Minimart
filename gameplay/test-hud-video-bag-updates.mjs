import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { loadModule } = require('./helpers/rendering-harness.cjs');
const { Hud } = loadModule('Hud.ts');

/** 保留实际背篓同步方法，用可计数的DOM属性观察是否重写而非仅比较最终文字。 */
function fixture(inventory = []) {
  const hud = Object.create(Hud.prototype);
  const writes = { text: 0, hidden: 0 };
  let value = '';
  let invisible = false;

  const label = {
    /** 暴露实际文本，保证同步方法比较当前DOM而不是另建的旁路缓存。 */
    get textContent() {
      return value;
    },
    /** 同值赋值也记一次真实DOM写入，避免把无效重建误判为没有改动。 */
    set textContent(text) {
      writes.text++;
      value = text;
    },
    /** 读取当前显隐，模拟浏览器布尔hidden属性。 */
    get hidden() {
      return invisible;
    },
    /** 即使显隐值不变也记入次数，以检测逐帧重复属性赋值。 */
    set hidden(hidden) {
      writes.hidden++;
      invisible = hidden;
    },
  };

  hud.videoEconomy = true;
  hud.state = { player: { inventory } };

  hud.root = {
    querySelector:
      /** 只提供既有背篓节点，错误选择器立即失败，节点创建流程保持正式实现。 */
      (selector) => {
        assert.equal(selector, '.mm-video-bag');

        return label;
      },
  };

  const products = { cotton: { name: '棉花' }, cloth: { name: '布卷' }, meal: { name: '大餐' } };

  hud.game = {
    product:
      /** 以真实商品ID查中文名，未知旧档物料保留原ID回退显示。 */
      (id) => products[id],
  };

  return { hud, label, writes };
}

test(
  'unchanged video inventories perform no repeated text or visibility writes',
  /** 连续静止帧只首次显示一次文本，现有节点被外部改动时下一次仍即时恢复真实库存。 */
  () => {
    const { hud, label, writes } = fixture(['cotton', 'cloth', 'cotton']);

    hud.updateVideoBag();
    assert.equal(label.textContent, '背篓 棉花 2 · 布卷 1');
    assert.equal(label.hidden, false);
    assert.deepEqual(writes, { text: 1, hidden: 0 });

    for (let frame = 0; frame < 120; frame++) hud.updateVideoBag();

    assert.deepEqual(writes, { text: 1, hidden: 0 });
    label.textContent = '旧文字';
    label.hidden = true;
    hud.updateVideoBag();
    assert.equal(label.textContent, '背篓 棉花 2 · 布卷 1');
    assert.equal(label.hidden, false);
    assert.deepEqual(writes, { text: 3, hidden: 2 });
  },
);

test(
  'taking delivering and discarding goods update video bag immediately',
  /** 收取、交付和整堆清空在当次调用更新数量，空包只改变一次显隐，重新收货立即显示。 */
  () => {
    const { hud, label, writes } = fixture();

    hud.updateVideoBag();
    assert.equal(label.hidden, true);
    assert.equal(label.textContent, '背篓 ');
    assert.deepEqual(writes, { text: 1, hidden: 1 });
    hud.state.player.inventory.push('meal');
    hud.updateVideoBag();
    assert.equal(label.hidden, false);
    assert.equal(label.textContent, '背篓 大餐 1');
    hud.state.player.inventory.push('cloth', 'cloth');
    hud.updateVideoBag();
    assert.equal(label.textContent, '背篓 大餐 1 · 布卷 2');
    hud.state.player.inventory.shift();
    hud.updateVideoBag();
    assert.equal(label.textContent, '背篓 布卷 2');
    hud.state.player.inventory = [];
    hud.updateVideoBag();
    assert.equal(label.hidden, true);
    assert.equal(label.textContent, '背篓 ');
    const atEmpty = { ...writes };

    hud.updateVideoBag();
    assert.deepEqual(writes, atEmpty);
    hud.state.player.inventory = ['cotton'];
    hud.updateVideoBag();
    assert.equal(label.hidden, false);
    assert.equal(label.textContent, '背篓 棉花 1');
  },
);

test(
  'restored oversized inventories display every item without mutating saved state',
  /** 读档整体替换状态后按完整库存计数，超出视觉背堆上限也不截断或延迟显示。 */
  () => {
    const { hud, label, writes } = fixture(['meal']);

    hud.updateVideoBag();

    hud.state = JSON.parse(
      JSON.stringify({
        player: {
          inventory: [...Array(80).fill('cotton'), ...Array(24).fill('cloth'), 'old-item'],
        },
      }),
    );

    const before = JSON.stringify(hud.state);

    hud.updateVideoBag();
    assert.equal(label.textContent, '背篓 棉花 80 · 布卷 24 · old-item 1');
    assert.equal(label.hidden, false);
    assert.equal(JSON.stringify(hud.state), before);
    assert.deepEqual(writes, { text: 2, hidden: 0 });
    hud.state = {};
    hud.updateVideoBag();
    assert.equal(label.textContent, '背篓 ');
    assert.equal(label.hidden, true);
  },
);

test(
  'ordinary store HUD never writes the video bag',
  /** 旧店没有视频背篓，不因共享HUD性能修改而创建节点或改变既有文案。 */
  () => {
    const { hud, label, writes } = fixture(['cotton']);

    hud.videoEconomy = false;
    hud.updateVideoBag();
    assert.equal(label.textContent, '');
    assert.deepEqual(writes, { text: 0, hidden: 0 });
  },
);
