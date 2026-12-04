import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  characterRole,
  customerUVs,
  usesTrolley,
  characterAction,
  characterClipRate,
  characterTransitionDuration,
  characterRootPosition,
  carriedPlacement,
  customerHat,
} from '../cocos-first/assets/scripts/CharacterPresentation.ts';

const presentation = JSON.parse(
  readFileSync(
    new URL('../cocos-first/assets/resources/mm/characters/presentation.json', import.meta.url),
  ),
);

const workers = JSON.parse(
  readFileSync(
    new URL('../fidelity-audit/camera-state/worker-serialized-decoded.json', import.meta.url),
  ),
);

const exportedAnimator = { worker1: 19384, worker2: 19434, worker3: 19441, worker4: 19378 };

/** 统一员工身份覆盖现有及未来岗位，部分支付和途中到币不能绕过正式resting标志。 */
test('所有岗位的罢工优先选择坐姿，最终到账后恢复各自原工作动作', () => {
  for (const jobRole of ['cashier', 'mower', 'shelf', 'porter', 'chef', 'waiter', 'future-role']) {
    for (const [paid, arrived] of [
      [0, 0],
      [10, 7],
      [20, 19],
    ]) {
      const entity = {
        role: 'worker',
        jobRole,
        working: true,
        inventory: ['cloth'],
        fatigue: { resting: true, paid, arrived },
      };

      assert.equal(characterAction(entity, true), 'Sit_Caught');
    }

    const resumed = {
      role: 'worker',
      jobRole,
      working: true,
      inventory: [],
      fatigue: { resting: false },
    };

    assert.equal(
      characterAction(resumed, false),
      ['cashier', 'chef', 'waiter'].includes(jobRole) ? 'Work_Cashier' : 'Idle_Happy',
    );
  }

  assert.equal(
    characterAction({ role: 'player', fatigue: { resting: true } }, false),
    'Idle_Happy',
  );
});

test(
  'customer visual origin restores the original model-parent offset without resizing attachments',
  /** 用原推车世界矩阵反推导航根，再对照模型根世界矩阵，防止整组附件前移半单位。 */ () => {
    const source = JSON.parse(
      readFileSync(
        new URL('../fidelity-audit/full-run/carry-geometry-evidence.json', import.meta.url),
      ),
    ).trolley;

    // 原顾客导航根 Y180°，推车本地 z=3；模型共同父层本地 z=-0.5。
    const trolley = source.sourceTransform.worldMatrixUnity;
    const originalModel = source.customerModelRoot.worldMatrixUnity;

    const entity = {
      role: 'customer',
      x: trolley[0][3],
      z: trolley[2][3] + source.sourceTransform.position[2],
      yaw: Math.PI,
    };

    assert.deepEqual(characterRootPosition(entity), [
      originalModel[0][3],
      originalModel[1][3],
      -originalModel[2][3],
    ]);

    for (const yaw of [0, Math.PI / 2, Math.PI, (Math.PI * 3) / 2]) {
      const origin = characterRootPosition({ role: 'customer', x: 12, y: 2, z: -7 }, yaw);
      const dx = origin[0] - 12;
      const dz = origin[2] - 7;

      assert(Math.abs(Math.hypot(dx, dz) - 0.5) < 1e-9);
      assert(Math.abs(dx * Math.sin(yaw) - dz * Math.cos(yaw) + 0.5) < 1e-9);
      assert.equal(origin[1], 2);
    }

    for (const role of ['player', 'worker'])
      assert.deepEqual(characterRootPosition({ role, x: 12, z: -7, yaw: 1 }), [12, 0, 7]);
  },
);

test(
  'normal carry/locomotion and cashier blends preserve original fixed transition durations',
  /** 验证普通移动搬运与收银动作各自保留原始固定过渡时长。 */ () => {
    for (const clip of ['Idle_Happy', 'Run', 'Idle_Happy_Carry', 'Run_Carry'])
      assert.equal(characterTransitionDuration(clip), 0.1);

    assert.equal(characterTransitionDuration('Work_Cashier'), 0.25);
  },
);

test(
  [
    'job outfits match original controller Animator references, including ',
    'cashier/shelver distinction',
  ].join(''),
  /** 按原始控制器的动画引用核对各岗位服装，防止收银与补货角色混用。 */ () => {
    for (const [job, original] of [
      ['cashierA', '_Worker_CashierA'],
      ['shelfA', '_Worker_ShelfA'],
      ['chefA', '_Worker_ChefA'],
      ['farmerA', '_Worker_FarmerA'],
    ]) {
      const controller = workers.find(
        /** 查找对应岗位的原始控制器，取得其动画器资源引用。 */ (w) => w.go === original,
      );

      assert.equal(
        exportedAnimator[characterRole({ role: 'worker', jobId: job })],
        controller.data.animator.m_PathID,
      );
    }
  },
);

test(
  'all nine customer skins use exact original mesh UV coordinates without material tint',
  /** 验证九种顾客皮肤复用原始贴图坐标，并按变体索引循环选择。 */ () => {
    assert.equal(presentation.customerVariants.length, 9);

    const base = JSON.parse(
      readFileSync(
        new URL(
          '../cocos-first/assets/resources/mm/characters/customer-play.json',
          import.meta.url,
        ),
      ),
    ).topology[0].uv;

    const points = new Set();

    presentation.customerVariants.forEach(
      /** 逐个核对变体的全部顶点贴图坐标，并收集颜色槽检查是否重复。 */ (v, color) => {
        const uv = customerUVs(base, presentation.customerVariants, color);

        assert.equal(uv.length, base.length);

        for (let i = 0; i < uv.length; i += 2) assert.deepEqual(uv.slice(i, i + 2), v.uv);

        points.add(v.uv.join(','));
      },
    );

    assert.equal(points.size, 9);

    assert.deepEqual(
      customerUVs(base, presentation.customerVariants, 9),
      customerUVs(base, presentation.customerVariants, 0),
    );
  },
);

test(
  [
    'walking cadence preserves the same APK stride distance for player, ',
    'customer and upgraded workers',
  ].join(''),
  /** 验证不同角色及升级后的速度都保持原始步幅，待机速度不受影响。 */ () => {
    const runDuration = 0.3333333432674408;

    for (const e of [
      { role: 'player' },
      { role: 'customer' },
      { role: 'worker', speed: 9 },
      { role: 'worker', speed: 11 },
      { role: 'worker', speed: 19 },
    ]) {
      const speed = e.speed ?? (e.role === 'customer' ? 10 : 23),
        rate = characterClipRate(e, 'Run');

      assert(Math.abs((speed * runDuration) / rate - 23 * runDuration) < 1e-9);
      assert.equal(characterClipRate(e, 'Idle_Happy'), 1);
    }
  },
);

test(
  'cart users push even an empty trolley; cashier hands animate only during actual checkout',
  /** 验证空车仍采用推车动作，且收银员只有真实工作时才播放收银动作。 */ () => {
    const emptyCart = { role: 'customer', phase: 'browse', desired: 6, basket: [] };

    assert(usesTrolley(emptyCart));
    assert.equal(characterAction(emptyCart, true), 'Run_Carry');
    assert.equal(characterAction(emptyCart, false), 'Idle_Happy_Carry');

    assert.equal(
      characterAction({ ...emptyCart, desired: 2 }, true, true),
      'Run_Carry',
      'existing cart remains a cart if patience reduces order',
    );

    assert.equal(characterAction({ ...emptyCart, desired: 2 }, true, false), 'Run');
    const cashier = { role: 'worker', jobId: 'cashierA', inventory: [] };

    assert.equal(characterAction(cashier, false), 'Idle_Happy');
    assert.equal(characterAction({ ...cashier, working: true }, false), 'Work_Cashier');
  },
);

test(
  [
    'cargo sits at the original hand and four cart slots instead of floating ',
    'at a common hand stack',
  ].join(''),
  /** 验证手持与四个推车槽位各用原始位置，并按商品高度正确叠层。 */ () => {
    assert.deepEqual(carriedPlacement(presentation, 'player', 0).position, [0, 2.3, 1.35]);

    assert.deepEqual(
      carriedPlacement(presentation, 'customer', 0, false).position,
      [0, 2.36, 1.45],
    );

    const cart = Array.from(
      { length: 4 },
      /** 生成推车第一层四个槽位，供唯一性及高度范围断言使用。 */ (_, i) =>
        carriedPlacement(presentation, 'customer', i, true).position,
    );

    assert.equal(
      new Set(
        cart.map(/** 将槽位坐标编码为可去重的键，检查四个位置互不重叠。 */ (p) => p.join(',')),
      ).size,
      4,
    );

    assert(
      cart.every(
        /** 检查各槽位均在原始车篮高度及前后范围内。 */ (p) =>
          p[1] === 1.64 && p[2] > 2.6 && p[2] < 4.2,
      ),
    );

    assert.equal(presentation.stackHeight, 1.2999999523162842);
    assert.equal(presentation.customerStackHeight, 1.5);

    assert.deepEqual(carriedPlacement(presentation, 'customer', 4, true).position, [
      cart[0][0],
      cart[0][1] + 1.5,
      cart[0][2],
    ]);

    assert.deepEqual(carriedPlacement(presentation, 'customer', 4, true, 1.2).position, [
      cart[0][0],
      cart[0][1] + 1.2,
      cart[0][2],
    ]);
  },
);

test(
  [
    'ordinary customer hats include the original bare head and persist ',
    'selection across render/save boundaries',
  ].join(''),
  /** 验证帽子列表包含光头，显式选择与旧存档回退在渲染和保存后保持稳定。 */ () => {
    const expected = [
      null,
      'hat_beanie',
      'hat_winter',
      'hat_cap',
      'hat_fedora',
      'hat_headphones',
      'hat_ribbon',
      'hat_straw',
    ];

    assert.deepEqual(
      presentation.ordinaryCustomerHats.map(
        /** 提取帽子资源键，按原始顺序比较全部可选外观。 */ (h) => h.key,
      ),
      expected,
    );

    for (let i = 0; i < 8; i++)
      assert.equal(customerHat({ id: 'customer1', hatVariant: i }, presentation), expected[i]);

    const legacy = { id: 'customer1' };

    assert.equal(
      customerHat(legacy, presentation),
      customerHat(JSON.parse(JSON.stringify(legacy)), presentation),
    );

    assert.equal(
      customerHat({ id: 'customer2', hatVariant: 7 }, presentation),
      'hat_straw',
      'the first two customers have no fixed bare-head override',
    );
  },
);
