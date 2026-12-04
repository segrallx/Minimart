import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import {
  clinicCustomerPresentation,
  clinicInteractionHints,
  clinicLying,
  clinicRoomText,
  clinicWaitingPatience,
  clinicOpeningGuide,
} from '../cocos-first/assets/scripts/ClinicPresentation.ts';

const require = createRequire(import.meta.url);
const { loadModule, Node, Vec3 } = require('./helpers/rendering-harness.cjs');
const { ClinicRenderer } = loadModule('rendering/ClinicRenderer.ts');
const { ActorRenderer } = loadModule('rendering/ActorRenderer.ts');

/** 黄色箭头只投向真实已启用业务点，未建房时沿原建设地贴，完成后永不重播。 */
test('医馆首轮箭头按建设、接诊、治疗、打扫切换并读取作者点', () => {
  const room = {
    id: 'room',
    stageId: 'build-room',
    servicePoint: { x: 10, z: 20 },
    cleanPoint: { x: 12, z: 20 },
  };

  const definition = { requiresStage: 'open', receptionPoint: { x: -10, z: 0 }, rooms: [room] };

  const savedRoom = {
    id: 'room',
    built: false,
    therapy: null,
    phase: 'empty',
    therapyChoicePending: false,
  };

  const state = {
    unlockedStages: [],
    clinic: { rooms: [savedRoom], openingGuide: { phase: 'reception' } },
  };

  const unlocks = [{ id: 'build-room', available: true, x: 5, z: 9 }];

  const guide = /** 每次渲染都重新读取当前真实作者点和持久阶段，不累计本地计时。 */ () =>
    clinicOpeningGuide(state, definition, unlocks);

  assert.equal(guide(), null);
  state.unlockedStages.push('open');
  assert.equal(guide().id, 'guide:clinic-opening-build-room');
  assert.deepEqual([guide().x, guide().z], [5, 9]);
  savedRoom.built = true;
  savedRoom.therapyChoicePending = true;
  assert.equal(guide(), null);
  savedRoom.therapyChoicePending = false;
  savedRoom.therapy = 'acupuncture';
  assert.equal(guide().id, 'guide:clinic-opening-reception');
  assert.deepEqual([guide().x, guide().z], [-10, 0]);
  state.clinic.openingGuide = { phase: 'treat', roomId: 'room', customerId: 'first' };
  assert.equal(guide().id, 'guide:clinic-opening-treat');
  assert.deepEqual([guide().x, guide().z], [10, 20]);
  room.servicePoint.x = 11;
  assert.equal(guide().x, 11);
  state.clinic.openingGuide.phase = 'clean';
  assert.equal(guide().id, 'guide:clinic-opening-clean');
  assert.deepEqual([guide().x, guide().z], [12, 20]);
  const before = JSON.stringify(state);

  guide();
  assert.equal(JSON.stringify(state), before);
  state.clinic.openingGuide.phase = 'done';
  assert.equal(guide(), null);
  const jobs = [{ id: 'clinic-housekeeper', available: true, x: 4, z: 3 }];

  assert.equal(
    clinicOpeningGuide(state, definition, unlocks, jobs).id,
    'guide:clinic-opening-hire-cleaner',
  );

  jobs[0].hired = true;
  assert.equal(clinicOpeningGuide(state, definition, unlocks, jobs), null);
  delete state.clinic.openingGuide;
  assert.equal(guide(), null);
});

/** 原生床侧进度条只在已建房真实治疗时出现，离开暂停后隐藏，恢复不重置或重复缩放。 */
test('医馆床侧三维进度条以左端为锚且重返后延续持久进度', () => {
  const root = new Node('床侧进度');
  const fill = new Node('满量填充');
  const dirty = new Node('脏布草标记');
  const linen = new Node('床上干净布草');

  root.addChild(fill);
  fill.setScale(5, 0.3, 0.2);
  fill.setPosition(0, 0.1, 0);

  const author = {
    roomIds: ['clinic-room-01'],
    progressRoots: [root],
    progressFills: [fill],
    dirtyNodes: [dirty],
    cleanLinenNodes: [linen],
    /** 测试只读取作者业务引用，显隐总入口仍由正式渲染器调用。 */
    updateVisibility() {},
  };

  const renderer = new ClinicRenderer(author);

  const room = {
    id: 'clinic-room-01',
    phase: 'healing',
    healingProgress: 0.25,
    healingActive: true,
    linen: 'clean',
  };

  const state = {
    unlockedStages: ['clinic-expansion', 'build-clinic-room-01'],
    clinic: { rooms: [room] },
  };

  const game = {
    levelDefinition: {
      clinic: {
        requiresStage: 'clinic-expansion',
        rooms: [{ id: room.id, stageId: 'build-clinic-room-01' }],
      },
    },
  };

  const immutableState = JSON.stringify(state);

  renderer.sync(state, game);
  assert(root.active);
  assert(fill.active);
  assert.equal(fill.scale.x, 1.25);
  assert.equal(fill.position.x, -1.875);
  assert.equal(fill.position.x - fill.scale.x / 2, -2.5);
  assert.equal(dirty.active, false);
  assert.equal(linen.active, true);
  assert.equal(JSON.stringify(state), immutableState);

  room.healingActive = false;
  renderer.sync(state, game);
  assert.equal(root.active, false);
  assert.equal(fill.active, false);
  assert.equal(room.healingProgress, 0.25);

  room.healingActive = true;
  room.healingProgress = 0.75;
  renderer.sync(state, game);
  assert(root.active);
  assert.equal(fill.scale.x, 3.75);
  assert.equal(fill.position.x - fill.scale.x / 2, -2.5);

  room.phase = 'dirty';
  room.linen = 'dirty';
  room.hasTrash = true;
  renderer.sync(state, game);
  assert.equal(root.active, false);
  assert.equal(dirty.active, true);
  assert.equal(linen.active, false);

  room.hasTrash = false;
  renderer.sync(state, game);
  assert.equal(dirty.active, false, '真实垃圾清完后不得仅凭旧dirty阶段继续显示');

  state.unlockedStages = [];
  renderer.sync(state, game);
  assert.equal(root.active, false);
  assert.equal(dirty.active, false);
});

/** 清扫条跟随当帧真实操作者，高背币与作者父变换不遮条，离开只隐藏并保留持久进度。 */
test('清扫原生头顶条支持玩家高币柱、保洁换人和暂停续扫', () => {
  const parent = new Node('作者房间');
  const root = new Node('清扫条');
  const fill = new Node('清扫满条');
  const playerNode = new Node('玩家');
  const walletCoins = new Node('背币');
  const highestCoin = new Node('最高金币');
  const workerNode = new Node('保洁');

  parent.setPosition(20, 0, -10);
  parent.addChild(root);
  root.addChild(fill);
  fill.setScale(5, 0.45, 0.08);
  playerNode.setPosition(12, 0, 75);
  playerNode.addChild(walletCoins);
  walletCoins.addChild(highestCoin);
  highestCoin.setPosition(0, 12, -1.45);
  workerNode.setPosition(16, 0, 73);

  const renderer = new ClinicRenderer(
    {
      roomIds: ['room'],
      progressRoots: [],
      progressFills: [],
      cleanProgressRoots: [root],
      cleanProgressFills: [fill],
      dirtyNodes: [],
      /** 作者总显隐由实际渲染器管理，此处保留业务数据不做额外造景。 */
      updateVisibility() {},
    },
    new Map([
      ['player', { node: playerNode, clinicHeadHeight: 6, walletCoins }],
      ['housekeeper', { node: workerNode, clinicHeadHeight: 7 }],
    ]),
  );

  const room = {
    id: 'room',
    phase: 'dirty',
    cleanerId: 'player',
    cleaningActive: true,
    cleanProgress: 0.25,
  };

  const state = { clinic: { rooms: [room] }, unlockedStages: ['built'] };
  const game = { levelDefinition: { clinic: { rooms: [{ id: 'room', stageId: 'built' }] } } };

  renderer.sync(state, game);
  assert.equal(root.active, true);
  assert.equal(root.worldPosition.x, playerNode.worldPosition.x);
  assert.equal(root.worldPosition.z, playerNode.worldPosition.z);
  assert(root.worldPosition.y > highestCoin.worldPosition.y + 3);
  assert.equal(fill.scale.x, 1.25);
  assert.equal(fill.position.x - fill.scale.x / 2, -2.5);

  room.cleaningActive = false;
  renderer.sync(state, game);
  assert.equal(root.active, false);
  assert.equal(fill.active, false);
  assert.equal(room.cleanProgress, 0.25);

  room.cleaningActive = true;
  room.cleanerId = 'housekeeper';
  room.cleanProgress = 0.75;
  renderer.sync(state, game);
  assert.equal(root.active, true);
  assert.equal(root.worldPosition.x, workerNode.worldPosition.x);
  assert.equal(root.worldPosition.z, workerNode.worldPosition.z);
  assert.equal(root.worldPosition.y, 9.5);
  assert.equal(fill.scale.x, 3.75);
  assert.equal(fill.position.x - fill.scale.x / 2, -2.5);

  room.phase = 'empty';
  room.cleaningActive = false;
  room.cleanProgress = 0;
  renderer.sync(state, game);
  assert.equal(root.active, false);
  assert.equal(fill.active, false);

  room.phase = 'dirty';
  room.cleaningActive = true;
  room.cleanProgress = 0.5;
  room.cleanerId = '离场员工';
  renderer.sync(state, game);
  assert.equal(root.active, false, '缺少真实操作者时不得把清扫条挂回床或原清扫位置');
});

/** 未开放区或未建房不泄露操作，房号按稳定ID显示，不受作者数组排列影响。 */
test('医馆房态只读取已建房作者点且不会混入购物需求或餐费', () => {
  const room = {
    id: 'clinic-room-06',
    phase: 'healing',
    healingProgress: 0.4,
    healingActive: true,
  };

  const definition = {
    requiresStage: 'clinic-expansion',
    receptionPoint: { x: 10, y: 0, z: -60 },
    paymentPoint: { x: 11, y: 0, z: -61 },
    cashStationId: 'clinic-cash',
    rooms: [
      {
        id: room.id,
        stationId: room.id,
        cashStationId: room.id,
        stageId: 'build-clinic-room-06',
        servicePoint: { x: 33, y: 0, z: -90 },
        cleanPoint: { x: 33, y: 0, z: -96 },
      },
    ],
  };

  const state = {
    clinic: { rooms: [room] },
    unlockedStages: ['clinic-expansion', 'build-clinic-room-06'],
    stations: [
      { id: 'restaurant-cash', active: true, cashApproachPoint: { x: 999, z: 999 } },
      { id: 'clinic-cash', active: true, cashApproachPoint: { x: 14, z: -60 } },
      { id: room.id, active: true, cashApproachPoint: { x: 30, z: -84 } },
    ],
    cashPickups: [{ cashierId: room.id, value: 30 }],
  };

  const hints = clinicInteractionHints(state, definition);

  const hint = hints.find(
    /** 只检查该房自己的护理站位。 */ (entry) => entry.kind === 'clinic-room',
  );

  assert.equal(hint.text, '06房 · 疗养 40%');
  assert.equal(hint.x, 33);
  assert.equal(hint.z, -90);
  assert.equal(hint.y, 10, '疗养中的房态牌高于高度5的原生条，避免文字遮挡真实填充');
  assert.equal(hint.patience, null);
  assert.equal(hints[1].text, '领取金币');
  assert.equal(hints[1].x, 30);
  assert.equal(hints[1].z, -84);
  assert.equal(hints.length, 3, '前台只接诊，没有旧的收费或领币提示');

  assert.equal(
    clinicInteractionHints({ ...state, cashPickups: [] }, definition).length,
    2,
    '本房没有实际金币时不提前显示领取提示',
  );

  room.healingActive = false;
  assert.equal(clinicRoomText(room, '06房'), '06房 · 靠近疗养 40%');

  assert.equal(
    clinicInteractionHints({ ...state, unlockedStages: ['clinic-expansion'] }, definition).length,
    1,
  );

  room.phase = 'dirty';
  room.hasTrash = true;

  const dirtyHints = clinicInteractionHints(state, definition);

  const clean = dirtyHints.find(
    /** 清扫位独立于疗养站位和门口金币。 */ (entry) => entry.text === '打扫垃圾',
  );

  assert.equal(clean.x, 33);
  assert.equal(clean.z, -96);
  assert.equal(dirtyHints.length, 3, '脏房只显示清扫与有币的门口，不叠加房态百分比牌');

  assert(
    !dirtyHints.some(/** 脏房不再同时显示另一块房态牌。 */ (entry) => entry.kind === 'clinic-room'),
  );

  room.cleaningActive = true;

  assert(
    !clinicInteractionHints(state, definition).some(
      /** 实际工作时让头顶原生条独占反馈，操作牌不能盖住填充。 */
      (entry) => entry.text === '打扫垃圾',
    ),
  );

  room.cleaningActive = false;
  assert.equal(clinicInteractionHints({ ...state, unlockedStages: [] }, definition).length, 0);
  assert.equal(clinicInteractionHints(state).length, 0);
  assert.equal(clinicCustomerPresentation({ phase: 'clinic-wait' }).text, '候诊');
  assert.equal(clinicCustomerPresentation({ phase: 'clinic-pay' }).text, '康复 · 离院');
  assert.equal(clinicCustomerPresentation({ phase: 'clinic-exit' }).text, '');
  assert.equal(clinicCustomerPresentation({ phase: 'clinic-exit', angry: true }).text, '生气离开');
  assert.equal(clinicCustomerPresentation({ phase: 'clinic-exit', angry: true }).icon, '');
});

/** 疗法名称使用短房态文字，选择仅展示正式持久值，不在呈现层改变接诊或疗养行为。 */
test('针灸与木乃伊房态读持久选项且待选房明确等待选择', () => {
  const room = {
    id: 'room',
    phase: 'healing',
    therapy: 'acupuncture',
    healingProgress: 0.25,
    healingActive: true,
  };

  assert.equal(clinicRoomText(room, '01房'), '01房 · 针灸 25%');
  room.therapy = 'mummy';
  assert.equal(clinicRoomText(room, '01房'), '01房 · 木乃伊 25%');
  room.healingActive = false;
  assert.equal(clinicRoomText(room, '01房'), '01房 · 靠近木乃伊 25%');
  room.phase = 'empty';
  assert.equal(clinicRoomText(room, '01房'), '01房 · 木乃伊空闲');
  room.therapyChoicePending = true;
  assert.equal(clinicRoomText(room, '01房'), '01房 · 待选疗法');
});

/** 候诊和卧床等待使用各自持久时钟，冻结、读档及怒离均不由表现层计时或发放收入。 */
test('医馆耐心条区分候诊与卧床并沿用真实暂停的累计秒数', () => {
  const definition = { waitSeconds: 30, bedWaitSeconds: 40 };
  const patient = { id: 'patient', phase: 'clinic-wait', wait: 15, clinicBedWait: 10 };

  assert.equal(clinicWaitingPatience(patient, definition), 0.5);
  patient.phase = 'clinic-treat';
  assert.equal(clinicWaitingPatience(patient, definition), 0.75);
  assert.equal(clinicWaitingPatience(patient, definition), 0.75, '重绘不会偷走治疗暂停期间的耐心');
  assert.equal(clinicWaitingPatience({ phase: 'clinic-treat' }), 1, '缺失旧字段以零秒等待兼容');
  assert.equal(clinicWaitingPatience({ phase: 'clinic-treat', clinicBedWait: 30 }), 0);

  assert.equal(
    clinicWaitingPatience({ phase: 'clinic-exit', clinicBedWait: 40 }, definition),
    null,
  );

  const hints = clinicInteractionHints(
    {
      unlockedStages: ['built'],
      clinic: { rooms: [{ id: 'room', phase: 'healing', customerId: patient.id }] },
      customers: [patient],
    },
    { ...definition, rooms: [{ id: 'room', stageId: 'built', servicePoint: { x: 1, z: 2 } }] },
  );

  assert.equal(hints[0].patience, 0.75, '卧床耐心留在既有高房态牌，避免另造床上叠牌');
});

/** 顾客仅在实际治疗阶段躺到床面，康复付款和普通餐馆顾客都恢复既有直立角色变换。 */
test('疗养客身体中心对准床位且离床后恢复站姿和地面影子', () => {
  const root = new Node('医馆世界');

  const assets = {
    datasetRoot: 'mm/unity-egypt1201-video',
    sceneData: { characterScale: 1 },
    characterData: {
      customer: {
        clips: { Idle_Happy: { frames: [[[0, 0, 0, 0, 6, 0]]], duration: 1 } },
        topology: [],
        bounds: [],
      },
    },
    presentation: { ordinaryCustomerHats: [{ key: null }] },
  };

  const actors = new ActorRenderer(
    assets,
    { root },
    {},
    { /** 空拓扑测试不检查脚步烟尘，只保留正式运动调用接口。 */ emitPuff() {} },
  );

  const patient = {
    id: 'clinic-patient-1',
    role: 'customer',
    phase: 'clinic-treat',
    x: 12,
    y: 2.35,
    z: -75,
    yaw: 0,
    desired: 1,
    basket: [],
  };

  actors.syncActor(patient, 0, 0.05);
  const actor = actors.actors.get(patient.id);
  const midpoint = Vec3.transformMat4(new Vec3(), new Vec3(0, 3, 0), actor.node.worldMatrix);
  const head = Vec3.transformMat4(new Vec3(), new Vec3(0, 6, 0), actor.node.worldMatrix);

  assert.equal(midpoint.x, patient.x);
  assert(Math.abs(midpoint.y - patient.y) < 1e-6);
  assert(Math.abs(midpoint.z + patient.z) < 1e-6);
  assert(head.z < midpoint.z, '头部沿逻辑正Z，床和人体长轴一致');
  assert.equal(actor.shadow.active, false);
  assert.equal(actor.carry.active, false);

  actors.syncActor({ ...patient, phase: 'clinic-pay', y: 0 }, 0.1, 0.05);
  const up = Vec3.transformMat4(new Vec3(), new Vec3(0, 1, 0), actor.node.worldMatrix);

  assert.equal(actor.clinicLying, false);
  assert.equal(actor.shadow.active, true);
  assert.equal(actor.node.position.y, 0);
  assert(Math.abs(up.y - 1) < 1e-6);
  actors.syncActor(patient, 0.2, 0.05);
  assert.equal(actor.clinicLying, true);
  actors.syncActor({ ...patient, phase: 'clinic-exit', angry: true, y: 0 }, 0.3, 0.05);
  assert.equal(actor.clinicLying, false, '床上超时怒离须恢复直立，而不是躺着滑出房间');
  assert.equal(actor.node.position.y, 0);
  assert.equal(actor.shadow.active, true);
  assert.equal(clinicLying('restaurant-food'), false);
  assert.equal(clinicLying('clinic-room'), false);
});
