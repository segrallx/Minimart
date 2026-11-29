import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  CUSTOMER_ACTIVATION_SLOTS,
  activeCustomerSlotIds,
  customerTargetCount,
  activeCustomerCount,
  customerReplacementCount,
  isCustomerExiting,
} from '../cocos-first/assets/scripts/CustomerSpawnRules.ts';

test(
  'APK construction activations grow ordinary population from zero to seven',
  /** 验证建设激活将普通顾客目标数从零依次增长到七，额外设施不再增加数量。 */ () => {
    const state = { unlockedStages: [], stations: [], customers: [] };

    assert.equal(customerTargetCount(state), 0);

    for (const slot of CUSTOMER_ACTIVATION_SLOTS) {
      state.unlockedStages.push(slot.stage);
      assert.equal(customerTargetCount(state), state.unlockedStages.length);
      assert(activeCustomerSlotIds(state).includes(slot.id));
    }

    state.unlockedStages.push('oven', 'nextMart', 'wheat12', 'tomato4');
    assert.equal(customerTargetCount(state), 7);
  },
);

test(
  'checkout and turnback release the slot while the old customer is still visibly leaving',
  /** 验证付款或折返顾客离场时立即释放槽位，允许离场角色与补员同时存在。 */ () => {
    const state = {
      unlockedStages: ['tomatoShelf', 'tomato1'],
      customers: [
        { id: 'a', phase: 'queue' },
        { id: 'b', phase: 'browse' },
      ],
    };

    assert.equal(customerReplacementCount(state), 0);
    state.customers[0].phase = 'exit';
    assert.equal(activeCustomerCount(state), 1);
    assert.equal(customerReplacementCount(state), 1);
    state.customers.push({ id: 'c', phase: 'browse' });
    assert.equal(customerReplacementCount(state), 0);
    assert.equal(state.customers.length, 3, 'leaving actors are not a global hard limit');
    assert.equal(isCustomerExiting({ phase: 'packing' }), false);
    assert.equal(isCustomerExiting({ phase: 'queue' }), false);
  },
);

test(
  'legacy over-population is preserved and test-only caps do not create a default cap',
  /** 验证旧存档超额顾客不会被删除，且测试数量上限不会成为默认全局限制。 */ () => {
    const customers = Array.from(
      { length: 11 },
      /** 构造超过常规人口的旧存档顾客，检查其商品和角色是否保留。 */ (_, i) => ({
        id: String(i),
        phase: 'browse',
        basket: ['tomato'],
      }),
    );

    const state = { unlockedStages: ['tomatoShelf'], customers };

    assert.equal(customerReplacementCount(state), 0);
    assert.equal(customers.length, 11);
    assert.equal(customers[10].basket[0], 'tomato');

    const empty = {
      unlockedStages: CUSTOMER_ACTIVATION_SLOTS.map(
        /** 提取所有激活阶段，构造七个槽位均可补员的空场状态。 */ (s) => s.stage,
      ),
      customers: [],
    };

    assert.equal(customerReplacementCount(empty), 7);
    assert.equal(customerReplacementCount(empty, 0), 0);
    assert.equal(customerReplacementCount(empty, 3), 3);
  },
);

test(
  [
    'runtime slot mapping matches independently extracted APK activation ',
    'references and positions',
  ].join(''),
  /** 逐项对照独立 APK 提取证据，验证运行时激活引用、坐标与速度。 */ () => {
    const evidence = JSON.parse(
      readFileSync(
        new URL('../fidelity-audit/full-run/customer-spawn-evidence.json', import.meta.url),
        'utf8',
      ),
    );

    assert.equal(evidence.normalPopulationActivations.length, 7);

    for (const slot of CUSTOMER_ACTIVATION_SLOTS) {
      const source = evidence.normalPopulationActivations.find(
        /** 按建设阶段找到证据条目，确保运行时槽位对应正确的原始顾客。 */ (s) =>
          s.stageId === slot.stage,
      );

      assert(source);
      assert.equal(source.customerComponentId, slot.componentId);
      assert.equal(source.customerName, slot.originalName);
      assert.equal(source.customerInitiallyActive, false);
      assert.equal(source.initialWorldPosition.x, slot.initialPosition.x);
      assert.equal(source.initialWorldPosition.z, slot.initialPosition.z);
      assert.equal(source.navMesh.m_Speed, 10);
    }
  },
);
