import assert from 'node:assert/strict';
import test from 'node:test';
import { Game } from './Game.ts';
import {
  buildUpgradeOptions,
  applyUpgradeToOwner,
  normalizeOwnerUpgrades,
  apkUpgradePrice,
} from '../cocos-first/assets/scripts/UpgradeRules.ts';

/** 提供充足资金并按依赖开放全部设施与员工，让升级测试只关注所有者升级规则。 */
function open() {
  const g = new Game();

  g.state.money = 100000;

  for (let i = 0; i < 40; i++) {
    for (const p of g.unlocks.filter(
      /** 仅建设当前开放且尚未完成的地贴，逐轮推进完整解锁链。 */
      (p) => p.available && !p.complete,
    ))
      g.unlock(p.id);

    for (const j of g.jobs.filter(
      /** 仅雇用已开放且尚未入职的岗位，为员工升级提供真实所有者。 */
      (j) => j.available && !j.hired,
    ))
      g.hire(j.id);
  }

  return g;
}

/** 查找指定升级并立即断言存在，使缺少选项的回归在使用前明确失败。 */
function option(g, id) {
  const o = buildUpgradeOptions(g).find(
    /** 按稳定升级编号匹配选项，避免菜单排序改变影响测试。 */
    (o) => o.id === id,
  );

  assert(o, id);

  return o;
}

test(
  'all APK upgrade owners exist while locked and player keeps the original capacity ID',
  /** 验证锁定的所有者仍列出全部升级，同时开局仅允许购买原始玩家容量选项。 */
  () => {
    const g = new Game(),
      list = buildUpgradeOptions(g);

    assert.equal(list.length, 21);

    assert.equal(
      new Set(
        list.map(
          /** 提取升级所有者编号并去重，核对完整所有者数量。 */
          (o) => o.ownerId,
        ),
      ).size,
      11,
    );

    assert.deepEqual(
      list
        .filter(
          /** 只保留当前可购买的升级，核对锁定所有者不会提前开放。 */
          (o) => o.available,
        )
        .map(
          /** 提取可购买升级编号，与开局唯一容量选项比较。 */
          (o) => o.id,
        ),
      ['capacity'],
    );

    assert.equal(option(g, 'capacity').cost, 15);

    assert.deepEqual(
      [
        ...new Set(
          list
            .filter(
              /** 筛出机器升级，独立核对三台机器的升级覆盖。 */
              (o) => o.category === 'machines',
            )
            .map(
              /** 提取机器所有者编号，合并同一机器的速度与容量选项。 */
              (o) => o.ownerId,
            ),
        ),
      ],
      ['blender', 'mill', 'oven'],
    );

    assert.deepEqual(
      [
        ...new Set(
          list
            .filter(
              /** 筛出动物设施升级，独立核对两处鸡舍与奶牛的覆盖。 */
              (o) => o.category === 'animals',
            )
            .map(
              /** 提取动物设施所有者编号，排除多种升级造成的重复统计。 */
              (o) => o.ownerId,
            ),
        ),
      ],
      ['chicken1', 'chicken2', 'cow'],
    );
  },
);

test(
  [
    'prices follow ARM64 float32 multiply and ceiling, including values one ',
    'above decimal arithmetic',
  ].join(''),

  /** 验证 ARM64 单精度乘法后向上取整的价格，覆盖比十进制计算多一元的边界。 */
  () => {
    assert.equal(apkUpgradePrice(25, 2.4), 61);
    assert.equal(apkUpgradePrice(750, 1.2), 901);
    assert.equal(apkUpgradePrice(30, 1.2), 36);
    const g = open();

    assert.deepEqual(
      ['stack', 'speed'].map(
        /** 依次取员工容量与速度价格，核对两条升级链各自的基础费用。 */
        (t) => option(g, 'worker:shelfA:' + t).cost,
      ),
      [36, 42],
    );

    assert.deepEqual(
      ['stack', 'speed'].map(
        /** 依次取磨坊容量与速度价格，核对机器升级的原始费用。 */
        (t) => option(g, 'factory:mill:' + t).cost,
      ),
      [256, 288],
    );
  },
);

test(
  'worker options alternate speed then stack and apply native speed and carrying limits',
  /** 验证员工速度与容量交替开放、各级实际参数和满级后的拒绝行为。 */
  () => {
    const g = open(),
      w = g.state.workers.find(
        /** 定位上货员，检查购买员工升级后实际移动与搬运能力的变化。 */
        (w) => w.jobId === 'shelfA',
      );

    for (let level = 0; level < 3; level++) {
      let next = buildUpgradeOptions(g).find(
        /** 查找该员工当前可推进的升级，验证每轮先开放速度。 */
        (o) => o.ownerId === 'shelfA' && o.nextForOwner,
      );

      assert.equal(next.type, 'speed');
      assert(applyUpgradeToOwner(g, next));
      assert.equal(w.speed, [11, 13, 15][level]);

      next = buildUpgradeOptions(g).find(
        /** 重新查找购买速度后的下一项，验证容量随交替顺序开放。 */
        (o) => o.ownerId === 'shelfA' && o.nextForOwner,
      );

      assert.equal(next.type, 'stack');
      assert(applyUpgradeToOwner(g, next));
      assert.equal(w.capacity, 4 + level);
    }

    assert(
      !buildUpgradeOptions(g).some(
        /** 检测该员工是否仍有下一项，确保满级不会继续暴露可购买升级。 */
        (o) => o.ownerId === 'shelfA' && o.nextForOwner,
      ),
    );

    assert(!applyUpgradeToOwner(g, option(g, 'worker:shelfA:speed')));
  },
);

test(
  [
    'factory stack affects each input/output capacity and speed preserves ',
    'elapsed processing seconds',
  ].join(''),

  /** 验证机器升级同步调整输入输出上限，提速保留已耗时间且满级不再增长。 */
  () => {
    const g = open(),
      s = g.station('oven');

    s.processing = true;
    s.processingProgress = 0.4;
    assert(applyUpgradeToOwner(g, option(g, 'factory:oven:speed')));
    assert.equal(s.currentFactorySpeedLevel, 1);
    assert.equal(s.duration, Math.fround(5 / Math.fround(1.2)));
    assert(Math.abs(s.processingProgress * s.duration - 2) < 1e-6);
    assert(applyUpgradeToOwner(g, option(g, 'factory:oven:stack')));
    assert.equal(s.capacity, 6);
    assert.equal(s.inputCapacity, 6);
    assert.deepEqual(s.recipe, { flour: 1, egg: 1 });
    assert(applyUpgradeToOwner(g, option(g, 'factory:oven:stack')));
    assert.equal(s.capacity, 8);
    assert.equal(s.inputCapacity, 8);
    assert(!applyUpgradeToOwner(g, option(g, 'factory:oven:stack')));

    for (let i = 0; i < 3; i++) assert(applyUpgradeToOwner(g, option(g, 'factory:oven:speed')));

    assert.equal(s.animationSpeed, Math.fround(1.8));
    assert.equal(s.duration, Math.fround(5 / Math.fround(1.8)));
    assert(!applyUpgradeToOwner(g, option(g, 'factory:oven:speed')));
  },
);

test(
  'factory upgrade level restoration derives valid limits and never deletes owned stock',
  /** 验证读档按升级等级重建正确能力，同时保留超过新容量的既有库存与背包。 */
  () => {
    const g = open(),
      s = g.station('cow'),
      w = g.state.workers.find(
        /** 定位厨师并写入最高员工等级，核对能力归一化不丢失手持物品。 */
        (w) => w.jobId === 'chefA',
      );

    s.currentFactoryLevel = 2;
    s.currentFactorySpeedLevel = 4;
    s.stock = 9;
    s.inputs.wheat = 9;
    w.currentStackLevel = 3;
    w.currentSpeedLevel = 3;
    w.inventory = ['tomato', 'tomato', 'tomato', 'tomato', 'tomato', 'tomato', 'tomato'];
    normalizeOwnerUpgrades(g);
    assert.equal(s.capacity, 8);
    assert.equal(s.stock, 9);
    assert.equal(s.inputs.wheat, 9);
    assert.equal(w.capacity, 6);
    assert.equal(w.inventory.length, 7);
    assert.equal(w.speed, 15);
    const save = JSON.parse(g.serialize());
    const loaded = new Game();

    assert(loaded.load(save));
    normalizeOwnerUpgrades(loaded);
    assert.equal(loaded.station('cow').currentFactoryLevel, 2);
    assert.equal(loaded.station('cow').inputCapacity, 8);
    assert.equal(loaded.station('cow').duration, Math.fround(3 / Math.fround(1.8)));

    assert.equal(
      loaded.state.workers.find(
        /** 定位读档后的同一厨师，确认员工速度依据保存等级恢复。 */
        (w) => w.jobId === 'chefA',
      ).speed,
      15,
    );
  },
);

test(
  [
    'Game purchases charge exactly once, reject locked owners, and serialize ',
    'upgraded production',
  ].join(''),

  /** 验证购买拒绝锁定所有者、只扣一次费用，并把升级后的生产参数带入存档。 */
  () => {
    const locked = new Game();

    locked.state.money = 1000;
    assert.equal(locked.upgrade('worker:shelfA:speed'), false);
    assert.equal(locked.state.money, 1000);

    const g = open(),
      before = g.state.money,
      spent = g.state.stats.upgradeSpent;

    assert(g.upgrade('factory:blender:speed'));
    assert.equal(g.state.money, before - 45);
    assert.equal(g.state.stats.upgradeSpent, spent + 45);
    assert.equal(g.station('blender').currentFactorySpeedLevel, 1);
    const restored = new Game();

    assert(restored.load(g.serialize()));
    assert.equal(restored.station('blender').duration, Math.fround(4 / Math.fround(1.2)));
    assert.equal(restored.station('blender').animationSpeed, Math.fround(1.2));
    assert.equal(option(restored, 'factory:blender:stack').nextForOwner, true);
  },
);
