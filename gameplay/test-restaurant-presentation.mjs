import test from 'node:test';
import assert from 'node:assert/strict';
import {
  restaurantSeated,
  restaurantSeatedPositions,
  RESTAURANT_MEAL_ICON,
} from '../cocos-first/assets/scripts/RestaurantPresentation.ts';
import {
  characterRole,
  characterAction,
} from '../cocos-first/assets/scripts/CharacterPresentation.ts';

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
