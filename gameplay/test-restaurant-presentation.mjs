import {
  visibleCustomerItems,
  holdsCheckoutPackage,
} from '../cocos-first/assets/scripts/CheckoutPresentation.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  restaurantSeated,
  restaurantSeatedPositions,
  restaurantInteractionHints,
  restaurantCustomerPresentation,
  separateRestaurantCustomerLabels,
  RESTAURANT_MEAL_ICON,
  RESTAURANT_ESCAPE_ICON,
} from '../cocos-first/assets/scripts/RestaurantPresentation.ts';
import {
  characterRole,
  characterAction,
} from '../cocos-first/assets/scripts/CharacterPresentation.ts';

/** 只有玩家实际进入加工区才显示缺料差值，已经开工后则始终显示真实保留进度。 */
test('厨房缺料按交互显露，加工暂停仍显示真实进度', () => {
  const kitchen = {
    id: 'kitchen',
    active: true,
    recipe: { tomato: 4, egg: 4 },
    inputs: { tomato: 2, egg: 0 },
    stock: 0,
    staffPoint: { x: 0, z: 0 },
  };

  const state = { stations: [kitchen] };
  const definition = { kitchenStationId: 'kitchen' };
  const feedback = { engaged: false, text: '番茄缺2 · 鸡蛋缺4', progress: null, status: 'missing' };

  assert.equal(restaurantInteractionHints(state, definition, feedback)[0].text, '加工大餐');
  feedback.engaged = true;
  assert.equal(restaurantInteractionHints(state, definition, feedback)[0].text, feedback.text);
  kitchen.processing = true;
  kitchen.processingProgress = 0.5;
  feedback.engaged = false;
  feedback.progress = 0.5;
  feedback.status = 'paused';
  feedback.text = '加工暂停 · 50%';
  const hint = restaurantInteractionHints(state, definition, feedback)[0];

  assert.equal(hint.text, '加工暂停 · 50%');
  assert.equal(hint.patience, 0.5);
  assert.equal(hint.progressKind, 'cooking');
  kitchen.processing = false;
  feedback.status = 'full';
  feedback.text = '餐台已满 · 先取餐';
  feedback.progress = null;
  assert.equal(restaurantInteractionHints(state, definition, feedback)[0].text, feedback.text);
});

/** 入座姿态必须仅用于已到桌的本关顾客，等位、走位和普通超市不弯腿。 */
test('餐馆入座状态与普通购物、等位和离店隔离', () => {
  for (const phase of ['restaurant-food', 'restaurant-eat']) assert(restaurantSeated(phase));

  for (const phase of [
    'restaurant-wait',
    'restaurant-seat',
    'restaurant-exit',
    'queue',
    'checkout',
  ])
    assert.equal(restaurantSeated(phase), false);
});

/** 程序姿态保留共享动画源，只改变本角色临时腿部和上身高度。 */
test('餐馆弯腿不改共享顶点并保持脚落地', () => {
  const source = new Float32Array([0, 0, 0, 0, 0.7, 0, 0, 2, 0]);
  const original = new Float32Array(source);
  const seated = restaurantSeatedPositions(source);

  assert.deepEqual(source, original);
  assert.notEqual(seated, source);
  assert.equal(seated[1], 0);
  assert(seated[5] > 0.8);
  assert(seated[4] > 1.5);
  assert(seated[7] > source[7]);
  const thigh = restaurantSeatedPositions(new Float32Array([0, 0.72, 0, 0, 1.45, 0]));

  assert(Math.abs(thigh[1] - thigh[4]) < 0.25);
  assert(thigh[2] - thigh[5] > 0.9);
});

/** 新岗位有独立外观和工作动作，旧首店岗位仍保留原角色映射。 */
test('厨师与服务员使用已存在的员工角色和工作片段', () => {
  assert.equal(characterRole({ role: 'worker', jobRole: 'chef' }), 'worker3');
  assert.equal(characterRole({ role: 'worker', jobRole: 'waiter' }), 'worker1');
  assert.equal(characterRole({ role: 'worker', jobRole: 'cashier' }), 'worker2');

  assert.equal(
    characterAction({ role: 'worker', jobRole: 'chef', working: true }, false),
    'Work_Cashier',
  );

  assert.match(decodeURIComponent(RESTAURANT_MEAL_ICON), /<svg/);
});

/** 满料提示使用每种独立上限，常态只保留动作，超额旧档也不能假装尚有空间。 */
test('厨房原料各自满二十显示MAX，未满不显示库存数，旧超额仍为MAX', () => {
  const kitchen = {
    id: 'kitchen',
    active: true,
    inputs: { tomato: 20, egg: 19 },
    inputCapacity: 20,
    restaurantInputPoints: { tomato: { x: -1, z: 0 }, egg: { x: 1, z: 0 } },
  };

  const hints = /** 每次从正式提示生成器读取实际动作牌。 */ () =>
    restaurantInteractionHints({ stations: [kitchen] }, { kitchenStationId: 'kitchen' });

  assert.deepEqual(
    hints().map(/** 只检查实际存在的两处原料动作牌。 */ (hint) => hint.text),
    ['交番茄 MAX', '交鸡蛋'],
  );

  kitchen.inputs = { tomato: 24, egg: 20 };

  assert.deepEqual(
    hints().map(/** 超额旧货物只影响满状态，不显示常驻库存数量。 */ (hint) => hint.text),
    ['交番茄 MAX', '交鸡蛋 MAX'],
  );

  kitchen.inputs.tomato = 16;
  assert.equal(hints()[0].text, '交番茄');
});

/** 操作牌必须绑定实际投料、取餐和加工站位，不能随库存展示槽移动。 */
test('餐馆五处操作提示读取保存后的独立作者点并只有入口领币', () => {
  const kitchen = {
    id: 'video-kitchen',
    active: true,
    restaurantInputPoints: {
      tomato: { x: -54.5, y: 0, z: 12 },
      egg: { x: -41.5, y: 0, z: 12 },
    },
    restaurantInputSlots: { tomato: [{ x: 500, z: 500 }] },
    inputs: { tomato: 7, egg: 4 },
    recipe: { tomato: 4, egg: 4 },
    inputCapacity: 12,
    stock: 2,
    outputPoint: { x: -48, y: 0, z: 7 },
    staffPoint: { x: -48, y: 0, z: 16 },
  };

  const state = {
    unlockedStages: ['video-expansion'],
    stations: [
      kitchen,
      { id: 'video-table-1', active: true, cashPoint: { x: 999, z: 999 } },
      {
        id: 'video-restaurant-cash',
        active: true,
        cashApproachPoint: { x: -66.5, y: 0, z: 9 },
      },
    ],
  };

  const definition = {
    requiresStage: 'video-expansion',
    kitchenStationId: 'video-kitchen',
    cashStationId: 'video-restaurant-cash',
  };

  const snapshot = JSON.stringify(state);
  const hints = restaurantInteractionHints(state, definition);

  assert.deepEqual(
    hints.map(
      /** 五个短牌各自说明真实用途，不把成品取餐当成原料库存。 */
      (hint) => hint.text,
    ),
    ['交番茄', '交鸡蛋', '领取大餐', '加工大餐', '入口领金币'],
  );

  assert.deepEqual(
    hints.map(
      /** 固定比较世界平面，排除库存堆上方或已废弃桌边现金点。 */
      (hint) => [hint.x, hint.z],
    ),
    [
      [-54.5, 12],
      [-41.5, 12],
      [-48, 7],
      [-48, 16],
      [-66.5, 9],
    ],
  );

  assert.equal(JSON.stringify(state), snapshot);
  kitchen.restaurantInputPoints.tomato.x = -57;
  assert.equal(restaurantInteractionHints(state, definition)[0].x, -57);
  assert.equal(restaurantInteractionHints({ ...state, unlockedStages: [] }, definition).length, 0);
});

/** 收入、钱包和追贼散币变化不会把具体金额重新塞回入口操作提示。 */
test('餐馆入口只显示领币动作且不展示各来源金额', () => {
  const state = {
    stations: [{ id: 'restaurant-cash', active: true, cashApproachPoint: { x: -5, z: 2 } }],
    cashPickups: [
      { cashierId: 'restaurant-cash', value: 12 },
      { cashierId: 'restaurant-cash', value: 8 },
      { cashierId: 'altar-cash', value: 100 },
      { cashierId: 'restaurant-cash', value: 7, source: 'thief-drop' },
    ],
    money: 900,
    customers: [{ pendingRestaurantPayment: 20 }],
  };

  const definition = { kitchenStationId: 'kitchen', cashStationId: 'restaurant-cash' };

  assert.equal(restaurantInteractionHints(state, definition)[0].text, '入口领金币');
  state.cashPickups.splice(0, 2);
  assert.equal(restaurantInteractionHints(state, definition)[0].text, '入口领金币');
});

/** 缺少独立原生投料点时不回退到共用入口，以免画出不存在的交货区域。 */
test('未保存的餐馆交货点不会伪装成共用工作点提示', () => {
  const hints = restaurantInteractionHints(
    {
      stations: [
        {
          id: 'video-kitchen',
          active: true,
          usePoint: { x: 0, z: 0 },
          restaurantInputPoints: { tomato: { x: -5, z: 0 } },
          outputPoint: { x: 0, z: -5 },
        },
      ],
    },
    { kitchenStationId: 'video-kitchen' },
  );

  assert(
    !hints.some(
      /** 鸡蛋交货框未保存时，不借番茄或加工站位冒充。 */
      (hint) => hint.id === 'restaurant-egg-input',
    ),
  );

  assert.equal(
    hints.filter(
      /** 取餐和加工仍能分别来自已经保存的设施业务点。 */
      (hint) => ['restaurant-meal-output', 'restaurant-cook'].includes(hint.id),
    ).length,
    2,
  );
});

/** 垃圾桶与原料交货和入口领币分离，短牌明确货币不在丢弃范围内。 */
test('垃圾桶提示采用保存后的独立站位并遵循餐馆扩张显隐', () => {
  const definition = {
    requiresStage: 'video-expansion',
    kitchenStationId: 'video-kitchen',
    trashBin: { point: { x: -65.5, y: 0, z: 30 } },
  };

  const hints = restaurantInteractionHints(
    { stations: [], unlockedStages: ['video-expansion'] },
    definition,
  );

  assert.equal(hints.length, 1);
  assert.equal(hints[0].text, '丢弃物品（不含金币）');
  assert.equal(hints[0].product, 'restaurant-clean');
  assert.equal(hints[0].x, -65.5);
  assert.equal(hints[0].z, 30);

  assert.equal(
    restaurantInteractionHints({ stations: [], unlockedStages: [] }, definition).length,
    0,
  );
});

/** 价格和唯一可交付对象由模拟层提供，表现只提示那个候位客，不另算资格。 */
test('外带候选显示真实6币报价并保留已接餐顾客的端餐身份', () => {
  const waiting = { id: 'waiting-1', phase: 'restaurant-wait' };
  const offer = { customerId: 'waiting-1', amount: 6 };
  const label = restaurantCustomerPresentation(waiting, offer);

  assert.equal(label.text, '可外带 · 6币');
  assert.equal(label.icon, RESTAURANT_MEAL_ICON);
  assert.equal(restaurantCustomerPresentation(waiting, null).text, '等位');
  assert.equal(restaurantCustomerPresentation({ ...waiting, id: 'other' }, offer).text, '等位');

  const takeaway = {
    ...waiting,
    phase: 'restaurant-pay',
    restaurantTakeaway: true,
    pendingRestaurantPayment: 6,
  };

  assert.equal(restaurantCustomerPresentation(takeaway).text, '外带 · 6币');

  assert.equal(
    restaurantCustomerPresentation({ ...takeaway, phase: 'restaurant-exit' }).text,
    '外带',
  );

  assert.equal(
    restaurantCustomerPresentation({ ...takeaway, phase: 'restaurant-exit' }).icon,
    RESTAURANT_MEAL_ICON,
  );
});

/** 逃单不能沿用正常离场或外带图标，哪怕旧档同时带有其他状态也必须清楚标红。 */
test('逃单标签优先于普通付款笑脸及外带餐盘', () => {
  const escaped = restaurantCustomerPresentation({
    id: 'escaped',
    phase: 'restaurant-exit',
    restaurantTakeaway: true,
    restaurantEscaped: true,
    pendingRestaurantPayment: 20,
  });

  assert.equal(escaped.text, '逃单');
  assert.equal(escaped.icon, RESTAURANT_ESCAPE_ICON);
  assert.equal(escaped.tone, 'escape');
  assert.notEqual(escaped.icon, RESTAURANT_MEAL_ICON);

  assert.equal(
    restaurantCustomerPresentation({ id: 'paid', phase: 'restaurant-pay' }).text,
    '去付款',
  );
});

/** 外带客付钱和离场都继续端着真实餐盘，不被普通超市封箱规则替换。 */
test('外带顾客付款及离店仍显示餐盘并使用端物行走动作', () => {
  for (const phase of ['restaurant-pay', 'restaurant-exit']) {
    const customer = {
      role: 'customer',
      restaurantTakeaway: true,
      basket: ['meal'],
      phase,
      desired: 1,
    };

    assert.deepEqual(visibleCustomerItems(customer), ['meal']);
    assert.equal(holdsCheckoutPackage(customer), false);
    assert.equal(characterAction(customer, true), 'Run_Carry');
  }
});

/** 候位和外带气泡不得盖住入口领币牌，避让也不能移动真实操作牌或世界站位。 */
test('餐馆候位气泡避开入口领币操作牌并彼此错开', () => {
  const cash = {
    id: 'restaurant-cash',
    kind: 'interaction-cue',
    visible: true,
    screenX: 200,
    screenY: 250,
    text: '入口领金币',
    product: 'cash',
    x: -66.5,
    z: 9,
  };

  const first = {
    id: 'waiting-a',
    kind: 'restaurant-customer',
    visible: true,
    screenX: 190,
    screenY: 250,
    text: '等位',
    x: -68,
    z: 6,
  };

  const second = { ...first, id: 'waiting-b', restaurantTone: 'takeaway', text: '外带 · 6币' };
  const labels = [cash, first, second];

  separateRestaurantCustomerLabels(labels, 1);
  assert.equal(cash.screenY, 250);
  assert.equal(cash.screenX, 200);
  assert(first.screenY + 18.5 < cash.screenY - 23);
  assert(second.screenY + 18.5 < cash.screenY - 23);
  assert(Math.abs(first.screenY - second.screenY) > 37);
  assert.equal(first.x, -68);
  assert.equal(first.z, 6);
});

/** 首章桶操作牌从开局显示，餐馆桶和后续章节桶仍各自遵守保存的开放阶段。 */
test('附加垃圾桶提示独立于餐馆阶段，保留真实地面高度与稳定ID', () => {
  const definition = {
    requiresStage: 'video-expansion',
    kitchenStationId: 'video-kitchen',
    trashBin: { point: { x: -65.5, y: 0, z: 30 } },
    trashBins: [
      { id: 'opening', point: { x: 0, y: 0, z: 36 } },
      { id: 'upper', requiresStage: 'upper-open', point: { x: 5, y: 2.5, z: 10 } },
    ],
  };

  const initial = restaurantInteractionHints({ stations: [], unlockedStages: [] }, definition);

  assert.deepEqual(
    initial.map(/** 开局只有第一章自己的桶。 */ (hint) => hint.id),
    ['opening'],
  );

  assert.equal(initial[0].groundY, 0);

  const later = restaurantInteractionHints(
    { stations: [], unlockedStages: ['upper-open'] },
    definition,
  );

  assert.deepEqual(
    later.map(/** 额外章节独立开放，不需西扩餐馆。 */ (hint) => hint.id),
    ['opening', 'upper'],
  );

  assert.equal(later[1].groundY, 2.5);
});
