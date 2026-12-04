import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from './Game.ts';
import { validateClinicDefinition } from '../cocos-first/assets/scripts/simulation/ClinicSystem.ts';

/** 独立小图只配置医馆及床体碰撞，收入、预约、患者行走均由正式Game推进。 */
function fixture({
  region = true,
  roomCount = 1,
  maxCustomers = 1,
  wall = false,
  completedOpeningGuide = false,
} = {}) {
  const rooms = Array.from(
    { length: 6 },
    /** 每间房拥有独立床位、床侧站位和付费建设状态。 */ (_, index) => ({
      id: `clinic-room-0${index + 1}`,
      stationId: `clinic-room-0${index + 1}`,
      stageId: `build-clinic-room-0${index + 1}`,
      bedPoint: { x: index * 14, y: 2.35, z: 20 },
      servicePoint: { x: index * 14 + 5.5, y: 0, z: 20 },
      cleanPoint: { x: index * 14 + 5.5, y: 0, z: 26 },
      doorPoint: { x: index * 14 + 5.5, z: 10 },
      doorCashPoint: { x: index * 14 + 5.5, y: 0, z: 10 },
    }),
  );

  const stations = [
    station('clinic-cash', -40, -5, {
      usePoint: { x: -35, z: -5 },
      customerSlots: [{ x: -40, z: -10 }],
      cashOutputSlots: [{ x: -40, y: 1, z: -4 }],
      cashApproachPoint: { x: -44, z: -5 },
    }),
    ...rooms.map(
      /** 真实床体阻挡中心寻路，顾客必须走床侧再切换躺姿。 */
      (room) =>
        station(room.stationId, room.bedPoint.x, room.bedPoint.z, {
          usePoint: room.servicePoint,
          cashPoint: { ...room.doorCashPoint, y: 0.5 },
          cashApproachPoint: { x: room.doorCashPoint.x + 3, y: 0, z: room.doorCashPoint.z },
          cashOutputSlots: [{ ...room.doorCashPoint, y: 0.5 }],
          cashPickupArea: [
            { x: room.doorCashPoint.x + 2, z: 9 },
            { x: room.doorCashPoint.x + 4, z: 9 },
            { x: room.doorCashPoint.x + 4, z: 11 },
            { x: room.doorCashPoint.x + 2, z: 11 },
          ],
          navigationObstacles: [
            {
              id: `${room.id}-bed`,
              x1: room.bedPoint.x - 2.75,
              x2: room.bedPoint.x + 2.75,
              z1: 15,
              z2: 25,
            },
          ],
        }),
    ),
  ];

  const stages = [
    {
      id: 'clinic-expansion',
      name: '医馆区域',
      cost: 1,
      x: -75,
      z: 70,
      requires: [],
      stations: ['clinic-cash'],
    },
    ...rooms.map(
      /** 房间逐个建造，第二房的首轮教学由医馆可用性门槛处理。 */
      (room, index) => ({
        id: room.stageId,
        name: room.id,
        cost: 1,
        x: 90,
        z: 70 - index * 7,
        stations: [room.stationId],
        requires: [index ? rooms[index - 1].stageId : 'clinic-expansion'],
      }),
    ),
  ];

  const definition = {
    id: 'clinic-system-test',
    datasetRoot: 'clinic-unit',
    continuousOperation: true,
    startingMoney: 0,
    initialCash: [],
    playerSpawn: { x: 90, z: -60 },
    initialUnlockedStages: region
      ? [
          'clinic-expansion',
          ...rooms
            .slice(0, roomCount)
            .map(/** 夹具只预开正在验证的房间，未来床位仍保持锁定。 */ (room) => room.stageId),
        ]
      : [],
    stations,
    stages,
    jobs: ['clinic-receptionist', 'clinic-nurse', 'clinic-housekeeper'].map(
      /** 夹具提供全部新增岗位，各自采用统一疲劳系统。 */ (role, index) => ({
        id: role,
        role,
        name: role,
        x: 90,
        z: 5 + index * 10,
        cost: 1,
        spawnPoint: { x: -35, z: -5 },
        requires: ['clinic-expansion'],
      }),
    ),
    customerSpawns: [{ x: 70, z: -40 }],
    customerExits: [{ x: 70, z: -45 }],
    customerActivationSlots: [],
    productCatalog: { tomato: { name: '番茄', color: '#ff6655', price: 1 } },
    facilityTransforms: {},
    simulation: { maxCustomers: 0, capacity: 60, radius: 0.5, customerSpeed: 16 },
    workerFatigue: {},
    navigation: {
      bounds: { minX: -85, maxX: 110, minZ: -70, maxZ: 85 },
      obstacles: wall ? [{ id: 'test-wall', x1: 6.3, x2: 6.6, z1: 17, z2: 23 }] : [],
    },
    clinic: {
      requiresStage: 'clinic-expansion',
      rooms,
      cashStationId: 'clinic-cash',
      spawnPoint: { x: -70, z: -25 },
      exitPoint: { x: -75, z: -15 },
      receptionPoint: { x: -35, z: -5 },
      paymentPoint: { x: -35, z: -5 },
      nurseIdlePoint: { x: -25, z: -15 },
      housekeeperIdlePoint: { x: -25, z: 40 },
      depositPoint: { x: -40, z: -10 },
      paymentWaitingPoints: [
        { x: -40, z: -10 },
        { x: -46, z: -4 },
        { x: -52, z: -4 },
        { x: -58, z: -4 },
        { x: -64, z: -4 },
        { x: -70, z: -4 },
      ],
      waitingPoints: [
        { x: -48, z: -10 },
        { x: -54, z: -10 },
        { x: -60, z: -10 },
      ],
      laundryPoint: { x: -20, z: 65 },
      linenPoint: { x: -10, z: 65 },
      treatmentSeconds: 4,
      cleanSeconds: 2,
      receptionSeconds: 2,
      paymentSeconds: 1,
      spawnSeconds: 6,
      waitSeconds: 30,
      price: 30,
      maxCustomers,
      bounds: { minX: -85, maxX: 110, minZ: -70, maxZ: 85 },
    },
  };

  const events = [];

  const game = new Game({
    levelDefinition: definition,
    /** 事件只用于核对实际事务，回调不修改库存、资金或业务阶段。 */
    onEvent: (event) => events.push(event),
  });

  // 员工专项把已完成教学作为明确前置，只隔离验证后续岗位；首轮专项必须真实操作完成。
  if (completedOpeningGuide) game.clinicSystem.state.openingGuide = { phase: 'done' };

  return { game, rooms, definition, events };
}

/** 设施夹具保留通用模拟需要的字段，医馆业务不借用普通售货流程。 */
function station(id, x, z, overrides = {}) {
  return {
    id,
    name: id,
    kind: 'shelf',
    product: null,
    x,
    z,
    width: 2,
    depth: 2,
    stock: 0,
    capacity: 0,
    active: true,
    unlocked: true,
    usePoint: { x, z },
    navigationObstacles: [],
    ...overrides,
  };
}

/** 以正式Game时钟小步推进，模拟帧顺序与浏览器一致。 */
function tick(game, seconds, input = {}) {
  for (let elapsed = 0; elapsed < seconds - 1e-8; elapsed += 0.05) game.update(0.05, input);
}

/** 不修改患者或房间业务状态，等到真实寻路或服务完成后再断言。 */
function until(game, predicate, limit = 50) {
  for (let elapsed = 0; elapsed < limit && !predicate(); elapsed += 0.05) game.update(0.05);

  assert(
    predicate(),
    JSON.stringify({ clinic: game.state.clinic, customers: game.state.customers }),
  );
}

/** 定位只用于站位边界单测，不用定位结果宣称自然经营或完整路径验收。 */
function stand(game, point) {
  game.teleport(point.x, point.z);
}

/** 首位患者真实到候诊点、完成接诊并沿床侧路径入床。 */
function admitFirst(game) {
  stand(game, game.levelDefinition.clinic.receptionPoint);

  until(
    game,
    /** 业务系统必须真正进入躺床疗养阶段。 */ () =>
      game.state.customers.some(
        /** 医馆身份避免误认其它关卡顾客。 */
        (customer) => customer.clinic && customer.phase === 'clinic-treat',
      ),
  );

  return game.state.customers.find(
    /** 当前夹具初始只建一房。 */
    (customer) => customer.phase === 'clinic-treat',
  );
}

/** 未开放医馆仍不能提前出现患者，不把其它章节顾客误当作首名病人。 */
test('锁区时不生成医馆顾客', () => {
  const { game } = fixture({ region: false });

  tick(game, 20);

  assert.equal(
    game.state.customers.filter(/** 仅数医馆患者。 */ (customer) => customer.clinic).length,
    0,
  );

  assert.equal(game.state.clinic.served, 0);
});

/** 支付真实区域费用后首客立即从医馆入口出发，尚未建房时只占候诊位且不办理入房。 */
test('解锁医馆即来首客，未建首房仍按正常节奏候诊且不会进锁房', () => {
  const { definition } = fixture({ region: false, roomCount: 0, maxCustomers: 9 });

  definition.startingMoney = 1;
  const events = [];

  const game = new Game({
    levelDefinition: definition,
    /** 仅记录真实到院和接诊事件，不向患者写入候诊或入房进度。 */
    onEvent: (event) => events.push(event),
  });

  tick(game, 1);
  assert.equal(game.state.customers.length, 0);
  assert(game.unlock('clinic-expansion'));
  assert.equal(game.state.money, 0);
  tick(game, 0.05);
  const patient = game.state.customers[0];

  assert.equal(patient.clinic, true);
  assert.equal(patient.phase, 'clinic-wait');

  assert.deepEqual(
    [patient.x, patient.z],
    [definition.clinic.spawnPoint.x, definition.clinic.spawnPoint.z],
  );

  assert.equal(patient.clinicRoomId, null);
  stand(game, definition.clinic.receptionPoint);
  tick(game, 5.8);
  assert.equal(game.state.customers.length, 1, '首客之后仍遵循六秒正常客流节奏');
  assert.equal(patient.clinicAtReception, true);
  assert.equal(patient.clinicReceptionProgress, 0);
  tick(game, 8);
  assert.equal(game.state.customers.length, definition.clinic.waitingPoints.length);

  assert(
    game.state.customers.every(
      /** 所有患者都只候诊，不提前占用锁定诊室。 */ (entry) =>
        entry.phase === 'clinic-wait' && entry.clinicRoomId === null,
    ),
  );

  assert(
    game.state.clinic.rooms.every(
      /** 未付款诊室保持空房，不凭候诊者自动建设。 */ (room) => !room.built && !room.customerId,
    ),
  );

  assert.equal(
    events.filter(/** 只有真实到院才产生事件。 */ (event) => event.type === 'clinic-arrival')
      .length,
    3,
  );

  assert.equal(
    events.filter(
      /** 无可用诊室时前台不能提前办入住。 */ (event) => event.type === 'clinic-admitted',
    ).length,
    0,
  );

  assert.equal(game.state.clinic.served, 0);
});

/** 旧档尚无首客可立即接续；首客到院后保存计数与节拍，不因反复载入重复生成。 */
test('旧档解锁无客人能恢复首客，重复读档不重刷首客或打断正常节奏', () => {
  const { game, definition } = fixture({ roomCount: 0, maxCustomers: 9 });

  game.clinicSystem.state.spawnClock = 0;
  const loaded = new Game({ levelDefinition: definition });

  assert(loaded.load(game.serialize()));
  tick(loaded, 0.05);
  assert.equal(loaded.state.customers.length, 1);
  const id = loaded.state.customers[0].id;
  const save = loaded.serialize();

  for (let reload = 0; reload < 3; reload++) {
    assert(loaded.load(save));
    tick(loaded, 0.05);
    assert.equal(loaded.state.customers.length, 1);
    assert.equal(loaded.state.customers[0].id, id);
    assert.equal(loaded.state.clinic.nextCustomer, 2);
  }

  tick(loaded, 5.8);
  assert.equal(loaded.state.customers.length, 1);
  tick(loaded, 0.2);
  assert.equal(loaded.state.customers.length, 2);

  assert.equal(
    new Set(
      loaded.state.customers.map(/** 到院身份单调增长，不覆盖旧患者。 */ (patient) => patient.id),
    ).size,
    2,
  );
});

/** 教学只根据成功动作推进，部分接诊、部分治疗及部分清扫均保持当前步骤。 */
test('首轮教学实际接诊、治好和打扫后逐步推进，存档及旧档恢复后不重播', () => {
  const { game, definition, rooms } = fixture();

  /** 缺教学字段的旧档按真实预约与清扫证据恢复，而不是看背包或累计收入猜阶段。 */
  const legacyPhase = (phase) => {
    const save = JSON.parse(game.serialize());

    delete save.state.clinic.openingGuide;
    const loaded = new Game({ levelDefinition: definition });

    assert(loaded.load(save));
    assert.equal(loaded.clinicSystem.state.openingGuide.phase, phase);
  };

  tick(game, 0.05);
  assert.equal(game.state.clinic.openingGuide.phase, 'reception');
  legacyPhase('reception');
  const patient = game.state.customers[0];

  until(game, /** 接诊只从病人实际到达候诊点后开始。 */ () => patient.clinicAtReception);
  stand(game, definition.clinic.receptionPoint);
  tick(game, 1);
  assert.equal(game.state.clinic.openingGuide.phase, 'reception');

  until(
    game,
    /** 接诊手续完整成功后才切换治疗目标。 */ () =>
      patient.phase === 'clinic-room' || patient.phase === 'clinic-treat',
  );

  assert.equal(game.state.clinic.openingGuide.phase, 'treat');
  assert.equal(game.state.clinic.openingGuide.customerId, patient.id);
  assert.equal(game.state.clinic.openingGuide.roomId, rooms[0].id);
  legacyPhase('treat');
  game._applyHire('clinic-housekeeper');

  until(
    game,
    /** 患者沿路径真正入床，不能用接诊结束冒充已经治疗。 */ () => patient.phase === 'clinic-treat',
  );

  stand(game, rooms[0].servicePoint);
  tick(game, 2);
  assert.equal(game.state.clinic.openingGuide.phase, 'treat');
  tick(game, 2);
  assert.equal(game.state.clinic.openingGuide.phase, 'clean');
  legacyPhase('clean');
  stand(game, { x: 90, z: -60 });
  tick(game, 3);
  assert.equal(game.state.clinic.rooms[0].cleanProgress, 0, '已聘清洁员不能跳过首次手动清扫');
  assert.equal(game.state.clinic.openingGuide.phase, 'clean');
  stand(game, rooms[0].cleanPoint);
  tick(game, 1);
  assert.equal(game.state.clinic.openingGuide.phase, 'clean');
  tick(game, 1);
  assert.equal(game.state.clinic.openingGuide.phase, 'done');
  legacyPhase('done');
  const loaded = new Game({ levelDefinition: definition });

  assert(loaded.load(game.serialize()));
  tick(loaded, 0.5);
  assert.equal(loaded.state.clinic.openingGuide.phase, 'done');
});

/** 首次未成功疗养的患者离院后允许重试，清扫失败床不能冒充首次成功教学闭环。 */
test('首轮病人怒离后引导重试，打扫失败床不提前完成教学', () => {
  const { game, rooms } = fixture();
  const patient = admitFirst(game);

  game.levelDefinition.clinic.bedWaitSeconds = 0.5;
  assert.equal(game.state.clinic.openingGuide.phase, 'treat');
  stand(game, { x: 90, z: -60 });
  tick(game, 0.55);
  assert.equal(patient.clinicAbandoned, true);
  assert.equal(game.state.clinic.openingGuide.phase, 'reception');
  assert.equal(game.state.clinic.rooms[0].phase, 'dirty');
  stand(game, rooms[0].cleanPoint);
  tick(game, 2);
  assert.equal(game.state.clinic.openingGuide.phase, 'reception');
  assert.equal(game.state.clinic.rooms[0].phase, 'empty');
  assert.equal(game.state.clinic.turnovers, 0);
  assert.equal(game.state.clinic.revenue, 0);
});

/** 进度条只在真实床侧停留时推进，离开、镜头锁控和暂停都不能自动治好。 */
test('近身治疗累计四秒，离开隐藏并暂停原有进度', () => {
  const { game, rooms } = fixture();
  const patient = admitFirst(game);
  const room = game.state.clinic.rooms[0];

  assert.equal(patient.y, rooms[0].bedPoint.y);
  tick(game, 5);
  assert.equal(room.healingProgress, 0);
  stand(game, rooms[0].servicePoint);
  tick(game, 1);
  assert(Math.abs(room.healingProgress - 0.25) < 1e-6);
  assert.equal(room.healingActive, true);
  stand(game, { x: 90, z: -60 });
  tick(game, 5);
  assert.equal(room.healingActive, false);
  assert(Math.abs(room.healingProgress - 0.25) < 1e-6);
  stand(game, rooms[0].servicePoint);
  tick(game, 2, { controlsLocked: true });
  assert(Math.abs(room.healingProgress - 0.25) < 1e-6);
  tick(game, 3);
  assert.equal(patient.phase, 'clinic-pay');
  assert.equal(room.phase, 'dirty');
  assert.equal(game.state.clinic.revenue, 0);
});

/** 付费建房后必须先选名称，非法选项、锁房和重复选择都不能改变经营资金。 */
test('新付费房等待疗法选择，选完才分房且不能重复或选择锁房', () => {
  const { definition, rooms } = fixture({ roomCount: 0 });
  const events = [];

  const game = new Game({
    levelDefinition: { ...definition, startingMoney: 5 },
    /** 选择事件只记录通知，不能回调修改房间或金钱。 */
    onEvent: (event) => events.push(event),
  });

  assert.equal(game.unlock(rooms[0].stageId), true);
  tick(game, 0.05);
  const room = game.state.clinic.rooms[0];
  const wallet = game.state.money;

  assert.equal(wallet, 4);
  assert.equal(room.built, true);
  assert.equal(room.therapy, null);
  assert.equal(room.therapyChoicePending, true);
  assert.equal(game.clinicSystem.pendingTherapyChoice.id, rooms[0].id);
  stand(game, definition.clinic.receptionPoint);
  tick(game, 5);
  assert.equal(game.state.customers.length, 1);
  assert.equal(game.state.customers[0].phase, 'clinic-wait');
  assert.equal(game.state.customers[0].clinicReceptionProgress, 0);
  assert.equal(game.state.clinic.angryLeft, 0);
  assert.equal(room.customerId, null);
  assert.equal(room.cycleNumber, 0);
  assert.equal(game.clinicSystem.chooseTherapy(rooms[1].id, 'mummy'), false);
  assert.equal(game.clinicSystem.chooseTherapy(rooms[0].id, 'unknown'), false);
  assert.equal(game.clinicSystem.chooseTherapy('unknown-room', 'acupuncture'), false);
  assert.equal(game.clinicSystem.chooseTherapy(rooms[0].id, 'acupuncture'), true);
  assert.equal(room.therapy, 'acupuncture');
  assert.equal(room.therapyChoicePending, false);
  assert.equal(game.clinicSystem.pendingTherapyChoice, null);
  assert.equal(game.clinicSystem.chooseTherapy(rooms[0].id, 'mummy'), false);
  assert.equal(room.therapy, 'acupuncture');
  assert.equal(game.state.money, wallet);
  assert.equal(game.state.clinic.revenue, 0);
  assert.equal(game.levelDefinition.clinic.treatmentSeconds, 4);

  assert.equal(
    events.filter(
      /** 只有成功选择一次才发送一次事件。 */ (event) => event.type === 'clinic-therapy-chosen',
    ).length,
    1,
  );

  until(
    game,
    /** 真正选择后才允许接诊员或玩家把患者分配进本房。 */
    () =>
      game.state.customers.some(
        /** 仍由正式接诊与导航进入床位。 */ (customer) => customer.phase === 'clinic-treat',
      ),
  );
});

/** 两种疗法只改变持久名称，完整疗养、放币和清洁流程的时间与收益一致。 */
test('针灸和木乃伊疗法的四秒疗养及三十金币收益完全等价', () => {
  const outcomes = [];

  for (const therapy of ['acupuncture', 'mummy']) {
    const { definition, rooms } = fixture({ roomCount: 0 });
    const game = new Game({ levelDefinition: { ...definition, startingMoney: 5 } });

    assert.equal(game.unlock(rooms[0].stageId), true);
    tick(game, 0.05);
    const wallet = game.state.money;

    assert.equal(game.clinicSystem.chooseTherapy(rooms[0].id, therapy), true);
    assert.equal(game.state.money, wallet);
    const patient = admitFirst(game);

    stand(game, rooms[0].servicePoint);
    tick(game, 2);
    assert(Math.abs(game.state.clinic.rooms[0].healingProgress - 0.5) < 1e-6);
    tick(game, 2);
    assert.equal(patient.phase, 'clinic-pay');
    assert.equal(game.state.clinic.rooms[0].hasTrash, true);
    stand(game, { x: 90, z: -60 });

    until(
      game,
      /** 两个名称都由患者实际到房门放下相同金额，不另加疗法费。 */
      () => patient.clinicPaymentCreated,
    );

    stand(game, rooms[0].cleanPoint);
    tick(game, 2);

    outcomes.push({
      served: game.state.clinic.served,
      revenue: game.state.clinic.revenue,
      turnovers: game.state.clinic.turnovers,
      treatmentSeconds: game.levelDefinition.clinic.treatmentSeconds,
      remainingMoney: game.state.money,
    });

    assert.equal(game.state.clinic.rooms[0].therapy, therapy);
  }

  assert.deepEqual(outcomes[0], outcomes[1]);
  assert.equal(outcomes[0].revenue, 30);
  assert.equal(outcomes[0].treatmentSeconds, 4);
});

/** 在付清房费的事件边界刷新也必须保留待选，选完后再次刷新保留原选择。 */
test('付费房待选和已选状态独立保存，刷新不能绕过或重选', () => {
  const { definition, rooms } = fixture({ roomCount: 0 });
  const configured = { ...definition, startingMoney: 5 };
  const game = new Game({ levelDefinition: configured });

  assert.equal(game.unlock(rooms[0].stageId), true);
  const restored = new Game({ levelDefinition: configured });

  assert.equal(restored.load(game.serialize()), true);
  tick(restored, 0.05);
  assert.equal(restored.clinicSystem.pendingTherapyChoice.id, rooms[0].id);
  assert.equal(restored.state.clinic.rooms[0].therapy, null);
  assert.equal(restored.state.clinic.rooms[0].therapyChoicePending, true);
  const pendingAgain = new Game({ levelDefinition: configured });

  assert.equal(pendingAgain.load(restored.serialize()), true);
  stand(pendingAgain, definition.clinic.receptionPoint);
  tick(pendingAgain, 5);
  assert.equal(pendingAgain.clinicSystem.pendingTherapyChoice.id, rooms[0].id);
  assert.equal(pendingAgain.state.clinic.rooms[0].customerId, null);
  assert.equal(pendingAgain.clinicSystem.chooseTherapy(rooms[0].id, 'mummy'), true);
  const selected = new Game({ levelDefinition: configured });

  assert.equal(selected.load(pendingAgain.serialize()), true);
  assert.equal(selected.state.clinic.rooms[0].therapy, 'mummy');
  assert.equal(selected.state.clinic.rooms[0].therapyChoicePending, false);
  assert.equal(selected.clinicSystem.pendingTherapyChoice, null);
  assert.equal(selected.clinicSystem.chooseTherapy(rooms[0].id, 'acupuncture'), false);
  assert.equal(selected.state.money, 4);
});

/** 初始预开与旧存档的已建房默认针灸，不能突然弹出六个历史房间的补选。 */
test('初始开放及旧已建六房默认针灸，不补弹历史选择或重置进度', () => {
  const { game, definition } = fixture({ roomCount: 6, maxCustomers: 0 });

  tick(game, 0.05);
  assert.equal(game.clinicSystem.pendingTherapyChoice, null);

  assert(
    game.state.clinic.rooms.every(
      /** 初始化床位拥有兼容名称，但没有新增待选任务。 */
      (room) => room.therapy === 'acupuncture' && !room.therapyChoicePending,
    ),
  );

  const legacy = JSON.parse(game.serialize());

  for (const room of legacy.state.clinic.rooms) {
    delete room.therapy;
    delete room.therapyChoicePending;
  }

  const restored = new Game({ levelDefinition: definition });

  assert.equal(restored.load(legacy), true);
  assert.equal(restored.clinicSystem.pendingTherapyChoice, null);

  assert(
    restored.state.clinic.rooms.every(
      /** 历史已建房不因加入显示名称而被暂停或要求再付款。 */
      (room) => room.built && room.therapy === 'acupuncture' && !room.therapyChoicePending,
    ),
  );

  assert.equal(restored.state.money, legacy.state.money);
  assert.equal(restored.state.clinic.revenue, legacy.state.clinic.revenue);
});

/** 入章提示按真实地贴门槛与距离出现，未完成餐厅或仍在远处时保留原章目标。 */
test('第3章地贴可用且三十单位内才提示整区解锁', () => {
  const { definition } = fixture({ region: false });
  const configured = structuredClone(definition);

  const expansion = configured.stages.find(
    /** 找到真实整区建设阶段，沿用它的作者坐标。 */
    (stage) => stage.id === configured.clinic.requiresStage,
  );

  configured.stages.unshift({
    id: 'fixture-restaurant-complete',
    name: '餐厅完成',
    cost: 1,
    x: 100,
    z: 80,
    requires: [],
    stations: [],
  });

  expansion.requires = ['fixture-restaurant-complete'];
  const blocked = new Game({ levelDefinition: configured });

  stand(blocked, expansion);
  blocked.state.objective = '继续发展餐厅';
  blocked.clinicSystem.updateObjective();
  assert.equal(blocked.state.objective, '继续发展餐厅');
  configured.initialUnlockedStages = ['fixture-restaurant-complete'];
  const ready = new Game({ levelDefinition: configured });

  stand(ready, { x: expansion.x + 30, z: expansion.z });
  ready.state.objective = '祭台使用布料完成包裹';
  ready.clinicSystem.updateObjective();
  assert.equal(ready.state.objective, '踩下第3章地贴，开放疗养区域');
  stand(ready, { x: expansion.x + 31, z: expansion.z });
  ready.state.objective = '继续发展餐厅';
  ready.clinicSystem.updateObjective();
  assert.equal(ready.state.objective, '继续发展餐厅');
  assert.equal(ready.clinicSystem.active, false);
});

/** 区域已经开放后仍使用房间目标，不能再次提示购买整区或覆盖区外章节目标。 */
test('区域解锁后继续采用医馆内部目标及范围隔离', () => {
  const { game, definition } = fixture({ roomCount: 0 });

  stand(game, definition.clinic.receptionPoint);
  game.clinicSystem.updateObjective();
  assert.equal(game.state.objective, '建设01疗愈房，开始接待顾客');
  game.state.player.z = definition.clinic.bounds.maxZ + 1;
  game.state.objective = '继续发展餐厅';
  game.clinicSystem.updateObjective();
  assert.equal(game.state.objective, '继续发展餐厅');
});

/** 墙内外距离再近也必须通过真实清晰路径判定，不能隔墙触发疗养。 */
test('薄墙隔开的近距离玩家不能推进床侧疗养', () => {
  const { game } = fixture({ wall: true });

  admitFirst(game);
  stand(game, { x: 7.0, z: 20 });
  tick(game, 2);
  assert.equal(game.state.clinic.rooms[0].healingProgress, 0);
  assert.equal(game.state.clinic.rooms[0].healingActive, false);
});

/** 门口自动出钱不依赖任何前台操作，收入与其它两章保持独立。 */
test('康复后实际走到本房门口自动放三十金币，再独立离院', () => {
  const { game, rooms, events } = fixture();
  const patient = admitFirst(game);

  stand(game, rooms[0].servicePoint);
  tick(game, 4);
  assert.equal(game.state.cashPickups.length, 0);
  assert.equal(game.state.clinic.served, 0);
  assert.equal(game.state.clinic.revenue, 0);
  stand(game, game.levelDefinition.clinic.paymentPoint);
  tick(game, 0.1);
  assert.equal(game.state.clinic.revenue, 0);
  stand(game, { x: 90, z: -60 });

  until(
    game,
    /** 无需玩家或员工到前台，患者自己实际走到房门放钱。 */
    () => patient.clinicPaymentCreated,
  );

  assert.equal(game.state.clinic.served, 1);
  assert.equal(game.state.clinic.revenue, 30);
  assert.equal(game.state.served, 0);
  assert.equal(game.state.checkoutRevenue, 0);

  const payments = events.filter(
    /** 一单只允许一个门口放币事务。 */
    (event) => event.type === 'clinic-paid',
  );

  assert.equal(payments.length, 1);
  assert.equal(payments[0].cashSource, rooms[0].stationId);

  assert(
    Math.hypot(
      payments[0].from.x - rooms[0].doorCashPoint.x,
      payments[0].from.z - rooms[0].doorCashPoint.z,
    ) <= 0.4,
  );

  assert(
    game.state.cashPickups.every(
      /** 本房门口现金归属与前台完全分离。 */
      (cash) => cash.cashierId === rooms[0].stationId,
    ),
  );

  assert(
    events
      .filter(
        /** 金币出场表现也必须从房门开始，不能从床中心穿墙飞出。 */
        (event) => event.type === 'coin-spawn',
      )
      .every(
        /** 出场源坐标使用当前房门点，而不移动房间永久中心。 */
        (event) =>
          event.from.x === rooms[0].doorCashPoint.x && event.from.z === rooms[0].doorCashPoint.z,
      ),
  );

  assert.equal(game.station(rooms[0].stationId).x, rooms[0].bedPoint.x);

  assert.equal(
    game.state.cashPickups.reduce(
      /** 真实生成三十金币，不是仅记收入。 */
      (sum, cash) => sum + cash.value,
      0,
    ),
    30,
  );

  until(
    game,
    /** 放币后沿医馆独立出口真正离场。 */
    () =>
      !game.state.customers.some(
        /** 唯一患者已经走出本章。 */
        (customer) => customer.id === patient.id,
      ),
  );

  const restored = fixture().game;

  assert.equal(restored.load(game.serialize()), true);
  tick(restored, 3);
  assert.equal(restored.state.clinic.revenue, 30);

  assert.equal(
    restored.state.cashPickups.reduce(
      /** 已离院患者读档不得重复出钱。 */
      (sum, cash) => sum + cash.value,
      0,
    ),
    30,
  );
});

/** 留在治疗点不会顺手打扫，垃圾必须在分离的清洁位处理后房间才能复用。 */
test('门口已付款但不打扫垃圾不能接人或开放第二房', () => {
  const { game, rooms } = fixture({ maxCustomers: 4 });

  admitFirst(game);
  stand(game, rooms[0].servicePoint);
  tick(game, 4);
  const room = game.state.clinic.rooms[0];

  assert.equal(room.phase, 'dirty');
  assert.equal(room.hasTrash, true);
  tick(game, 4);
  assert.equal(game.state.clinic.revenue, 30);
  assert.equal(room.phase, 'dirty');
  assert.equal(room.hasTrash, true);
  assert.equal(room.cleanProgress, 0);
  assert.equal(game.clinicSystem.canUnlockStage(rooms[1].stageId), false);
  stand(game, game.levelDefinition.clinic.receptionPoint);
  tick(game, 5);
  assert.equal(room.customerId, null);
  assert.equal(room.phase, 'dirty');
  stand(game, rooms[0].cleanPoint);
  tick(game, 1);
  assert.equal(room.phase, 'dirty');
  assert.equal(room.hasTrash, true);
  tick(game, 1);
  assert.equal(room.phase, 'empty');
  assert.equal(room.hasTrash, false);
  assert.equal(game.state.clinic.turnovers, 1);
  assert.equal(room.completedTurnovers, 1);

  assert.equal(
    game.expansions.find(
      /** 首客付钱并清理后下一间才可建设。 */
      (stage) => stage.id === rooms[1].stageId,
    ).visible,
    true,
  );
});

/** 底层首枚出币事件内存档，剩余二十九枚仍从同一房门现金池恢复。 */
test('第一枚门口金币事件内存档仍能恢复整单及本房归属', () => {
  const { game, rooms } = fixture();

  admitFirst(game);
  stand(game, rooms[0].servicePoint);
  tick(game, 4);
  let snapshot;

  game.onEvent =
    /** 首枚金币的正式事务边界只保存，不修改业务进度。 */
    (event) => {
      if (event.type === 'coin-spawn' && !snapshot) snapshot = game.serialize();
    };

  stand(game, { x: 90, z: -60 });
  until(game, /** 患者真实走到门口后自动出现第一枚金币。 */ () => !!snapshot);
  const saved = JSON.parse(snapshot);

  assert.equal(saved.state.clinic.cashDeposits[0].remaining, 29);
  assert.equal(saved.state.clinic.cashDeposits[0].sourceStationId, rooms[0].stationId);
  const restored = fixture().game;

  assert.equal(restored.load(snapshot), true);
  tick(restored, 1);
  assert.equal(restored.state.clinic.cashDeposits.length, 0);
  assert.equal(restored.state.clinic.served, 1);
  assert.equal(restored.state.clinic.revenue, 30);

  assert.equal(
    restored.state.cashPickups.reduce(
      /** 恢复的是完整原账单，不重记收入。 */
      (sum, cash) => sum + cash.value,
      0,
    ),
    30,
  );

  assert(
    restored.state.cashPickups.every(
      /** 恢复余款继续属于原房间。 */
      (cash) => cash.cashierId === rooms[0].stationId,
    ),
  );
});

/** 玩家清扫有自己的实时动作标记，离开和读档只隐藏进度显示，不丢失已完成时长。 */
test('玩家清扫半程离开暂停，返回继续，读档先隐藏直到再次真实清扫', () => {
  const { game, rooms } = fixture();

  admitFirst(game);
  stand(game, rooms[0].servicePoint);
  tick(game, 4);
  stand(game, rooms[0].cleanPoint);
  tick(game, 1);
  const room = game.state.clinic.rooms[0];

  assert.equal(room.cleaningActive, true);
  assert.equal(room.cleanerId, 'player');
  assert.equal(room.cleaningUpdatedAt, game.state.time);
  assert(Math.abs(room.cleanProgress - 0.5) < 1e-6);
  stand(game, rooms[0].servicePoint);
  tick(game, 2);
  assert.equal(room.cleaningActive, false);
  assert(Math.abs(room.cleanProgress - 0.5) < 1e-6);
  stand(game, rooms[0].cleanPoint);
  tick(game, 0.2);
  assert.equal(room.cleaningActive, true);
  assert(Math.abs(room.cleanProgress - 0.6) < 1e-6);
  const restored = fixture().game;

  assert.equal(restored.load(game.serialize()), true);
  const recovered = restored.state.clinic.rooms[0];

  assert.equal(recovered.cleaningActive, false);
  assert.equal(recovered.cleaningUpdatedAt, -1);
  assert(Math.abs(recovered.cleanProgress - 0.6) < 1e-6);
  stand(restored, rooms[0].servicePoint);
  tick(restored, 1);
  assert.equal(recovered.cleaningActive, false);
  assert(Math.abs(recovered.cleanProgress - 0.6) < 1e-6);
  stand(restored, rooms[0].cleanPoint);
  tick(restored, 0.1);
  assert.equal(recovered.cleaningActive, true);
  const beforeReset = recovered.cleanProgress;

  restored.clinicSystem.resetInteraction();
  assert.equal(recovered.cleaningActive, false);
  assert.equal(recovered.cleanProgress, beforeReset);
  tick(restored, 0.7);
  assert.equal(recovered.phase, 'empty');
  assert.equal(recovered.cleaningActive, false);
  assert.equal(recovered.cleanerId, null);
  assert.equal(recovered.cleanProgress, 0);
  assert.equal(recovered.hasTrash, false);
});

/** 保洁只有走到清洁位才显示自己的清扫进度，离开工作位时使用相同暂停规则。 */
test('保洁头顶清扫状态绑定员工，走开暂停且返回完成后隐藏', () => {
  const { game, rooms } = fixture({ completedOpeningGuide: true });

  admitFirst(game);
  stand(game, rooms[0].servicePoint);
  tick(game, 4);
  stand(game, { x: 90, z: -60 });
  game._applyHire('clinic-housekeeper');

  const housekeeper = game.state.workers.find(
    /** 使用真实招聘角色验证工作帧，而不注入清扫进度。 */
    (worker) => worker.role === 'clinic-housekeeper',
  );

  const room = game.state.clinic.rooms[0];

  tick(game, 0.1);
  assert.equal(room.cleaningActive, false);
  assert.equal(room.cleanProgress, 0);

  until(
    game,
    /** 保洁到位后通过正式工作入口产生可见的部分进度。 */
    () => room.cleaningActive && room.cleanProgress >= 0.2,
  );

  assert.equal(room.cleanerId, housekeeper.id);
  assert.equal(room.cleaningUpdatedAt, game.state.time);
  const progress = room.cleanProgress;

  // 定位只用于中断接触的站位单测，保留正式进度和任务以验证重新行走。
  Object.assign(housekeeper, game.levelDefinition.clinic.housekeeperIdlePoint, {
    path: [],
    target: null,
  });

  tick(game, 0.1);
  assert.equal(room.cleaningActive, false);
  assert.equal(room.cleanProgress, progress);

  until(
    game,
    /** 保洁重新走回真实工作点后才恢复本人的清扫动作。 */
    () => room.cleaningActive,
  );

  assert.equal(room.cleanerId, housekeeper.id);

  until(
    game,
    /** 余下清扫时长由同一保洁实际完成，不能在路上倒计时。 */
    () => room.phase === 'empty',
  );

  assert.equal(room.cleaningActive, false);
  assert.equal(room.cleanerId, null);
  assert.equal(game.workerFatigueSystem.state(housekeeper).totalCycles, 1);
});

/** 玩家和保洁同帧位于同一操作框时仍只推进一次，头顶归属锁定实际首个操作者。 */
test('玩家与保洁同帧清扫不重复推进，完成只记一次保洁疲劳', () => {
  const { game, rooms } = fixture({ completedOpeningGuide: true });

  admitFirst(game);
  stand(game, rooms[0].servicePoint);
  tick(game, 4);
  game._applyHire('clinic-housekeeper');

  const housekeeper = game.state.workers.find(
    /** 将正式招聘员工定位到操作框验证同帧争用，不修改其疲劳状态。 */
    (worker) => worker.role === 'clinic-housekeeper',
  );

  Object.assign(housekeeper, rooms[0].cleanPoint, { path: [], target: null });
  stand(game, rooms[0].cleanPoint);
  tick(game, 1);
  const room = game.state.clinic.rooms[0];

  assert.equal(room.cleaningActive, true);
  assert.equal(room.cleanerId, housekeeper.id);
  assert(Math.abs(room.cleanProgress - 0.5) < 1e-6);
  stand(game, rooms[0].servicePoint);
  tick(game, 1);
  assert.equal(room.phase, 'empty');
  assert.equal(room.cleaningActive, false);
  assert.equal(game.workerFatigueSystem.state(housekeeper).totalCycles, 1);
});

/** 治疗中途存档保留进度，恢复后远离床侧不会偷偷完成，也不会重新生成患者。 */
test('中途读档继续同一床患者的疗养进度', () => {
  const { game, rooms } = fixture();
  const patient = admitFirst(game);

  stand(game, rooms[0].servicePoint);
  tick(game, 1.5);
  stand(game, { x: 90, z: -60 });
  const savedProgress = game.state.clinic.rooms[0].healingProgress;
  const restored = fixture().game;

  assert.equal(restored.load(game.serialize()), true);
  tick(restored, 4);
  assert.equal(restored.state.clinic.rooms[0].healingProgress, savedProgress);
  assert.equal(restored.state.clinic.rooms[0].customerId, patient.id);
  assert.equal(restored.state.clinic.rooms[0].healingActive, false);

  assert.equal(
    restored.state.customers.filter(
      /** 同一预约在读档后仍只对应一名患者。 */
      (customer) => customer.id === patient.id,
    ).length,
    1,
  );
});

/** 候诊人数按实际排队点封顶，同一张床不会被多个已办手续的顾客重复预订。 */
test('独立排队不溢出，锁定房间不接客', () => {
  const { game } = fixture({ maxCustomers: 9 });

  admitFirst(game);
  tick(game, 20);

  const patients = game.state.customers.filter(
    /** 只有医馆标记患者参与本章统计。 */
    (customer) => customer.clinic,
  );

  assert(
    patients.filter(/** 候诊位最多三处。 */ (patient) => patient.phase === 'clinic-wait').length <=
      3,
  );

  assert.equal(
    patients.filter(/** 只有首房真实建成。 */ (patient) => patient.phase === 'clinic-treat').length,
    1,
  );

  assert.equal(
    game.state.clinic.rooms.filter(/** 锁房不能被预约。 */ (room) => room.customerId).length,
    1,
  );
});

/** 旧版未付前台账单继续按同一患者身份去本房门口，已付标记绝不能重复生钱。 */
test('旧前台未付账迁往本房门口，已付旧账读档不重复生成', () => {
  const { game, rooms } = fixture();
  const patient = admitFirst(game);

  stand(game, rooms[0].servicePoint);
  tick(game, 4);
  stand(game, { x: 90, z: -60 });
  const legacy = JSON.parse(game.serialize());

  const savedPatient = legacy.state.customers.find(
    /** 构造旧版本前台付款途中存档。 */
    (customer) => customer.id === patient.id,
  );

  savedPatient.x = -40;
  savedPatient.z = -10;
  savedPatient.clinicAtPayment = true;
  savedPatient.clinicPaymentProgress = 0.95;
  savedPatient.target = { x: -40, z: -10 };
  const restored = fixture().game;

  assert.equal(restored.load(legacy), true);

  const recovered = restored.state.customers.find(
    /** 旧顾客身份与账单保持原样。 */
    (customer) => customer.id === patient.id,
  );

  assert.equal(recovered.clinicAtPayment, false);
  restored.update(0.1);
  assert.equal(restored.state.clinic.revenue, 0);
  assert.equal(recovered.phase, 'clinic-pay');

  until(
    restored,
    /** 顾客自己走到本房门口后才结算旧未付账。 */
    () => recovered.clinicPaymentCreated,
  );

  assert.equal(restored.state.clinic.revenue, 30);
  const paidLegacy = JSON.parse(restored.serialize());

  const paidPatient = paidLegacy.state.customers.find(
    /** 模拟更早版本留下的已付旧阶段标记。 */
    (customer) => customer.id === patient.id,
  );

  paidPatient.phase = 'clinic-pay';
  const resumed = fixture().game;

  assert.equal(resumed.load(paidLegacy), true);
  tick(resumed, 2);
  assert.equal(resumed.state.clinic.served, 1);
  assert.equal(resumed.state.clinic.revenue, 30);

  assert.equal(
    resumed.state.cashPickups.reduce(
      /** 已付旧账不能再生成第二份门口现金。 */
      (sum, cash) => sum + cash.value,
      0,
    ),
    30,
  );
});

/** 旧trial前台未领的钱与待出币余款迁移到房门，金额、身份、年龄和收入统计都保留。 */
test('旧前台现金和余款迁移保留资金与脏房垃圾，不清除玩家进度', () => {
  const { game, rooms } = fixture();
  const patient = admitFirst(game);

  stand(game, rooms[0].servicePoint);
  tick(game, 4);
  stand(game, { x: 90, z: -60 });
  until(game, /** 先由正式系统产生原有三十金币收入。 */ () => patient.clinicPaymentCreated);
  const legacy = JSON.parse(game.serialize());

  const originalCoins = legacy.state.cashPickups.slice(0, 9).map(
    /** 模拟旧前台池已经落地的九枚，剩余二十一枚仍在旧出币账本。 */
    (coin, index) => ({ ...coin, cashierId: 'clinic-cash', age: index + 0.25 }),
  );

  legacy.state.cashPickups = originalCoins;

  legacy.state.clinic.cashDeposits = [
    { customerId: patient.id, remaining: 21, sourceStationId: 'clinic-cash' },
  ];

  delete legacy.state.clinic.rooms[0].hasTrash;
  const restored = fixture().game;
  const wallet = legacy.state.money;

  assert.equal(restored.load(legacy), true);
  assert.equal(restored.state.money, wallet);
  assert.equal(restored.state.clinic.revenue, 30);
  assert.equal(restored.state.clinic.served, 1);
  assert.equal(restored.state.clinic.rooms[0].phase, 'dirty');
  assert.equal(restored.state.clinic.rooms[0].hasTrash, true);

  for (const coin of originalCoins) {
    const migrated = restored.state.cashPickups.find(
      /** 每枚币保留原编号。 */
      (entry) => entry.id === coin.id,
    );

    assert.equal(migrated.value, coin.value);
    assert.equal(migrated.age, coin.age);
    assert.equal(migrated.cashierId, rooms[0].stationId);
    assert.equal(migrated.clinicLegacyCash, true);
  }

  assert.equal(restored.state.clinic.cashDeposits[0].sourceStationId, rooms[0].stationId);
  tick(restored, 0.1);
  assert.equal(restored.state.clinic.cashDeposits.length, 0);

  assert.equal(
    restored.state.cashPickups.reduce(
      /** 九枚旧钱和二十一枚余款仍恰好三十。 */
      (sum, coin) => sum + coin.value,
      0,
    ),
    30,
  );

  assert.equal(restored.state.clinic.revenue, 30);
  assert.equal(restored.state.money, wallet);
});

/** 调整作者候诊点后读档，接诊员必须等患者重新到位才能继续分房手续。 */
test('候诊点编辑后读档清到位标记且不丢已完成的接诊进度', () => {
  const { game, definition } = fixture();

  game._applyHire('clinic-receptionist');

  until(
    game,
    /** 等待真实接诊完成前的进度边界，禁止直接修改顾客阶段。 */
    () =>
      game.state.customers.some(
        /** 取尚未分房、只差最后一点手续的首位顾客。 */
        (customer) => customer.phase === 'clinic-wait' && customer.clinicReceptionProgress >= 1.9,
      ),
  );

  const patient = game.state.customers[0];
  const progress = patient.clinicReceptionProgress;
  const edited = structuredClone(definition);

  edited.clinic.waitingPoints[0].x += 8;
  const restored = new Game({ levelDefinition: edited });

  assert.equal(restored.load(game.serialize()), true);

  const recovered = restored.state.customers.find(
    /** 接诊继续使用原患者身份与已完成时长。 */ (customer) => customer.id === patient.id,
  );

  assert.equal(recovered.clinicAtReception, false);
  assert.equal(recovered.clinicReceptionProgress, progress);
  restored.update(0.1);
  assert.equal(recovered.phase, 'clinic-wait');
  assert.equal(recovered.clinicReceptionProgress, progress);
  assert.equal(restored.state.clinic.rooms[0].customerId, null);

  until(
    restored,
    /** 患者沿真实路径走到新候诊点后才恢复办理手续。 */
    () => recovered.phase === 'clinic-room' || recovered.phase === 'clinic-treat',
  );

  assert.equal(restored.state.clinic.rooms[0].customerId, patient.id);
});

/** 第五轮仍正常工作，第十轮共享疲劳停工，付清二十金币并到账后才能继续服务。 */
test('新增护理员按十次完整疗养休息，工资到账后复工', () => {
  const { game, rooms } = fixture();

  game._applyHire('clinic-nurse');

  const nurse = game.state.workers.find(
    /** 直接使用招聘生成的唯一员工对象。 */
    (worker) => worker.jobId === 'clinic-nurse',
  );

  assert(nurse);

  for (let cycle = 0; cycle < 10; cycle++) {
    stand(game, game.levelDefinition.clinic.receptionPoint);

    until(
      game,
      /** 护士实际完成本轮疗养，不能手工增加疲劳计数。 */
      () => game.workerFatigueSystem.state(nurse).totalCycles >= cycle + 1,
    );

    stand(game, rooms[0].cleanPoint);
    tick(game, 2);
    stand(game, game.station(rooms[0].stationId).cashApproachPoint);
    tick(game, 2);

    until(
      game,
      /** 每轮顾客自己门口付款，玩家只打扫并领取真实金币。 */
      () => game.state.clinic.turnovers >= cycle + 1,
    );

    if (cycle === 4) {
      assert.equal(game.workerFatigueSystem.state(nurse).totalCycles, 5);
      assert.equal(game.workerFatigueSystem.state(nurse).cycles, 5);
      assert.equal(game.workerFatigueSystem.state(nurse).resting, false);
    }
  }

  assert.equal(game.workerFatigueSystem.state(nurse).resting, true);
  assert.equal(game.workerFatigueSystem.state(nurse).totalCycles, 10);
  const position = { x: nurse.x, z: nurse.z };

  stand(game, { x: 90, z: -60 });
  tick(game, 2);
  assert.equal(nurse.x, position.x);
  assert.equal(nurse.z, position.z);
  assert.equal(game.workerFatigueSystem.state(nurse).totalCycles, 10);

  const moneyBeforeWage = game.state.money;
  const alreadyPaid = game.workerFatigueSystem.state(nurse).paid;

  stand(game, nurse);
  tick(game, 0.1);
  assert.equal(game.workerFatigueSystem.state(nurse).resting, true);

  until(
    game,
    /** 只有全部二十枚工资实际抵达后才解除休息。 */
    () => !game.workerFatigueSystem.state(nurse).resting,
  );

  assert.equal(moneyBeforeWage - game.state.money, 20 - alreadyPaid);
  assert.equal(game.state.stats.workerWages, 20);
  assert.equal(game.workerFatigueSystem.state(nurse).cycles, 0);
  stand(game, game.levelDefinition.clinic.receptionPoint);

  until(
    game,
    /** 实际再完成一名患者，证明工资到账后员工继续工作且新周期从一开始。 */
    () => game.workerFatigueSystem.state(nurse).totalCycles === 11,
  );

  assert.equal(game.workerFatigueSystem.state(nurse).cycles, 1);
  assert.equal(game.workerFatigueSystem.state(nurse).resting, false);
});

/** 接诊和清洁员工使用独立职责，但任务完成后都计入同一个疲劳实现。 */
test('接诊员与清洁员各自提交真实完整任务', () => {
  const { game, rooms } = fixture({ completedOpeningGuide: true });

  game._applyHire('clinic-receptionist');
  game._applyHire('clinic-housekeeper');

  until(
    game,
    /** 玩家不站接诊台，由正式接诊员完成手续并让顾客入床。 */
    () =>
      game.state.customers.some(
        /** 真实入床后才开始玩家疗养工作。 */ (customer) => customer.phase === 'clinic-treat',
      ),
  );

  stand(game, rooms[0].servicePoint);
  tick(game, 4);
  stand(game, { x: 90, z: -60 });

  until(
    game,
    /** 自动门口付款与独立清扫完成后形成一次周转。 */
    () => game.state.clinic.turnovers === 1,
  );

  const receptionist = game.state.workers.find(
    /** 接诊员只计分房，不因自动门口付款额外增加工资轮次。 */ (worker) =>
      worker.role === 'clinic-receptionist',
  );

  const housekeeper = game.state.workers.find(
    /** 清洁与治疗岗位的疲劳不能互相累计。 */ (worker) => worker.role === 'clinic-housekeeper',
  );

  assert.equal(game.workerFatigueSystem.state(receptionist).totalCycles, 1);
  assert.equal(game.workerFatigueSystem.state(housekeeper).totalCycles, 1);
});

/** 不同患者从各自房门出钱，玩家领取一房现金不能消耗另一房的现金池。 */
test('两房门口现金分别生成和领取，跨房及读档保持总量守恒', () => {
  const { game, rooms, events } = fixture({ roomCount: 2, maxCustomers: 2 });

  admitFirst(game);

  until(
    game,
    /** 正式接诊让两个房间各有一名患者，不直接写入房况。 */
    () =>
      game.state.customers.filter(
        /** 等两人都真实入床后再分别治疗。 */
        (customer) => customer.phase === 'clinic-treat',
      ).length === 2,
  );

  for (const room of rooms.slice(0, 2)) {
    stand(game, room.servicePoint);
    tick(game, 4);
  }

  stand(game, { x: 90, z: -60 });

  until(
    game,
    /** 两人分别走到本房门口放钱，无需前台服务。 */
    () => game.state.clinic.served === 2,
  );

  for (const room of rooms.slice(0, 2))
    assert.equal(
      game.state.cashPickups
        .filter(/** 核对六房现金源中当前房间的金额。 */ (coin) => coin.cashierId === room.stationId)
        .reduce(/** 每位顾客实际留下三十金币。 */ (sum, coin) => sum + coin.value, 0),
      30,
    );

  assert(
    events
      .filter(/** 所有付款都标记稳定所属房间。 */ (event) => event.type === 'clinic-paid')
      .every(
        /** 顾客确实位于对应门口才产生事件。 */
        (event) => {
          const room = rooms.find(
            /** 现金源与房间编号一一对应。 */
            (entry) => entry.stationId === event.cashSource,
          );

          return (
            Math.hypot(event.from.x - room.doorCashPoint.x, event.from.z - room.doorCashPoint.z) <=
            0.4
          );
        },
      ),
  );

  stand(game, game.station(rooms[0].stationId).cashApproachPoint);
  tick(game, 3);
  assert.equal(game.state.money, 30);

  assert.equal(
    game.state.cashPickups.reduce(
      /** 第二房的现金仍然留在门口。 */
      (sum, coin) => sum + coin.value,
      0,
    ),
    30,
  );

  const restored = fixture({ roomCount: 2, maxCustomers: 2 }).game;

  assert.equal(restored.load(game.serialize()), true);

  assert.equal(
    restored.state.money +
      restored.state.cashPickups.reduce(
        /** 保存后两房资金仍是六十，不重记收入或丢未领金币。 */ (sum, coin) => sum + coin.value,
        0,
      ),
    60,
  );

  assert.equal(restored.state.clinic.revenue, 60);
  assert.equal(restored.state.checkoutRevenue, 0);
});

/** 房间配置错误应开局拒绝，不能留下永远填不满的进度条或重复房号。 */
test('拒绝重复房号、无限时长和无效床侧坐标', () => {
  const { definition } = fixture();
  const config = definition.clinic;

  assert.throws(
    /** 无穷计时不能进入正式存档。 */
    () => validateClinicDefinition({ ...config, treatmentSeconds: Infinity }),
    /有限正数/,
  );

  assert.throws(
    /** 两个房号相同会破坏预约隔离。 */
    () => validateClinicDefinition({ ...config, rooms: [config.rooms[0], config.rooms[0]] }),
    /唯一/,
  );

  assert.throws(
    /** 非有限床侧位置不能进入导航。 */
    () =>
      validateClinicDefinition({
        ...config,
        rooms: [{ ...config.rooms[0], servicePoint: { x: NaN, z: 0 } }],
      }),
    /有限坐标/,
  );
});

/** 护理员没有患者时真实离开床侧，脏房只留给独立清洁工作位。 */
test('护理员完成后返待命点，不留在脏床旁或代替清洁员打扫', () => {
  const { game, rooms } = fixture();

  game._applyHire('clinic-receptionist');
  game._applyHire('clinic-nurse');

  const nurse = game.state.workers.find(
    /** 找正式招聘创建的独立护理角色。 */
    (worker) => worker.role === 'clinic-nurse',
  );

  const receptionist = game.state.workers.find(
    /** 接诊员始终只在前台。 */
    (worker) => worker.role === 'clinic-receptionist',
  );

  until(
    game,
    /** 不安排玩家治疗，由护理员真实完成本房疗养。 */
    () => game.state.clinic.rooms[0].phase === 'dirty',
  );

  until(
    game,
    /** 没有下一位治疗任务时沿导航走回护理员自己的待命点。 */
    () =>
      Math.hypot(
        nurse.x - game.levelDefinition.clinic.nurseIdlePoint.x,
        nurse.z - game.levelDefinition.clinic.nurseIdlePoint.z,
      ) <= 0.4,
  );

  assert.equal(game.state.clinic.rooms[0].phase, 'dirty');
  assert.equal(game.state.clinic.rooms[0].hasTrash, true);
  assert.equal(game.state.clinic.rooms[0].cleanProgress, 0);
  assert(Math.hypot(nurse.x - rooms[0].cleanPoint.x, nurse.z - rooms[0].cleanPoint.z) > 3);

  assert(
    Math.hypot(
      receptionist.x - game.levelDefinition.clinic.receptionPoint.x,
      receptionist.z - game.levelDefinition.clinic.receptionPoint.z,
    ) <= 0.4,
  );

  assert.equal(game.workerFatigueSystem.state(receptionist).totalCycles, 1);
  assert.equal(game.workerFatigueSystem.state(nurse).totalCycles, 1);
});

/** 有另一间正在疗养时，护理员转去该房的治疗位，不能在第一间脏房占位清理。 */
test('护理员转接下一间疗养，接诊员和护理员都不抢清洁位', () => {
  const { game } = fixture({ roomCount: 2, maxCustomers: 2 });

  game._applyHire('clinic-receptionist');
  game._applyHire('clinic-nurse');

  const nurse = game.state.workers.find(
    /** 唯一护理员负责两房疗养。 */
    (worker) => worker.role === 'clinic-nurse',
  );

  until(
    game,
    /** 玩家远离两床，两次疗养只能由护理员分别完成。 */
    () =>
      game.state.clinic.rooms
        .slice(0, 2)
        .every(/** 两个已建房都治疗完成且留下垃圾。 */ (room) => room.phase === 'dirty'),
  );

  assert.equal(game.workerFatigueSystem.state(nurse).totalCycles, 2);

  assert(
    game.state.clinic.rooms.slice(0, 2).every(
      /** 护理员不会执行任何一房的垃圾清理。 */
      (room) => room.hasTrash && room.cleanProgress === 0,
    ),
  );
});

/** 清洁员只走清洁位，完成后也返回独立待命区，不在治疗工作位继续占床。 */
test('清洁员在独立清扫点整理，完成后返回自己的待命点', () => {
  const { game, rooms } = fixture({ completedOpeningGuide: true });

  admitFirst(game);
  game._applyHire('clinic-housekeeper');

  const housekeeper = game.state.workers.find(
    /** 只雇清洁员，疗养由玩家完成。 */
    (worker) => worker.role === 'clinic-housekeeper',
  );

  stand(game, rooms[0].servicePoint);
  tick(game, 4);
  stand(game, { x: 90, z: -60 });

  until(
    game,
    /** 清洁员走到不同工作点后实际完成两秒清理。 */
    () => game.state.clinic.rooms[0].phase === 'empty',
  );

  assert(
    Math.hypot(housekeeper.x - rooms[0].cleanPoint.x, housekeeper.z - rooms[0].cleanPoint.z) <= 0.4,
  );

  assert(
    Math.hypot(housekeeper.x - rooms[0].servicePoint.x, housekeeper.z - rooms[0].servicePoint.z) >
      3,
  );

  assert.equal(game.state.clinic.rooms[0].hasTrash, false);
  assert.equal(game.workerFatigueSystem.state(housekeeper).totalCycles, 1);

  until(
    game,
    /** 无新垃圾后走回自己的待命位。 */
    () =>
      Math.hypot(
        housekeeper.x - game.levelDefinition.clinic.housekeeperIdlePoint.x,
        housekeeper.z - game.levelDefinition.clinic.housekeeperIdlePoint.z,
      ) <= 0.4,
  );
});

/** 原生接诊框内角点距离超过旧半径也应能工作，但高差和框外必须拒绝。 */
test('接诊按作者多边形含边界判断，仍保留高度约束', () => {
  const { definition } = fixture();
  const center = definition.clinic.receptionPoint;

  definition.clinic.receptionArea = [
    { x: center.x - 2, z: center.z - 2 },
    { x: center.x + 2, z: center.z - 2 },
    { x: center.x + 2, z: center.z + 2 },
    { x: center.x - 2, z: center.z + 2 },
  ];

  const game = new Game({ levelDefinition: definition });

  until(
    game,
    /** 玩家仍远离前台，先让顾客真实进入候诊点。 */
    () =>
      game.state.customers.some(
        /** 只有真实到点才允许开始接诊。 */
        (customer) => customer.clinicAtReception,
      ),
  );

  stand(game, { x: center.x + 2.1, z: center.z + 2 });
  tick(game, 1);
  assert.equal(game.state.customers[0].clinicReceptionProgress, 0);
  stand(game, { x: center.x + 2, z: center.z + 2 });
  game.state.player.y = 4;
  assert.equal(game.clinicSystem.interact(1), false);
  assert.equal(game.state.customers[0].clinicReceptionProgress, 0);
  game.state.player.y = 0;

  until(
    game,
    /** 框内角点虽然超过旧圆半径，仍按实际操作框完成接诊。 */
    () =>
      game.state.customers[0].phase === 'clinic-room' ||
      game.state.customers[0].phase === 'clinic-treat',
  );
});

/** 候诊三十秒未办手续要显示生气并自己走出医馆，不凭空消失或产生收入。 */
test('候诊超时生气沿独立出口离开且不收费', () => {
  const { game, events } = fixture();

  until(
    game,
    /** 使用正式系统到院的第一位患者，不写入业务阶段或等待时长。 */
    () => game.state.customers.length > 0,
  );

  const patient = game.state.customers[0];

  until(
    game,
    /** 玩家始终远离接诊台，等待达到默认三十秒门槛。 */
    () => patient.angry,
  );

  assert.equal(patient.phase, 'clinic-exit');
  assert.equal(patient.clinicAbandoned, true);
  assert(patient.wait >= 30 - 1e-6);
  assert.equal(game.state.clinic.angryLeft, 1);
  assert.equal(game.state.clinic.served, 0);
  assert.equal(game.state.clinic.revenue, 0);
  assert.equal(game.state.cashPickups.length, 0);
  assert.equal(game.state.clinic.rooms[0].phase, 'empty');
  assert.equal(game.state.clinic.rooms[0].hasTrash, false);

  assert(
    game.state.customers.some(
      /** 触发愤怒时角色仍存在，随后必须真实走到独立出口。 */
      (entry) => entry.id === patient.id,
    ),
  );

  until(
    game,
    /** 只有走完离院路径后，系统才从本章移除该患者。 */
    () =>
      !game.state.customers.some(
        /** 按原身份核对离院，后来的新客不影响结果。 */
        (entry) => entry.id === patient.id,
      ),
  );

  assert.equal(
    events.filter(
      /** 同一候诊超时只反馈一次。 */
      (event) =>
        event.type === 'clinic-angry' &&
        event.customerId === patient.id &&
        event.reason === 'waiting-timeout',
    ).length,
    1,
  );
});

/** 部分治疗暂停扣耐心但不重置已等时间，累计断疗超时后留下垃圾且不能算首周转。 */
test('卧床断疗耐心累计，实际治疗暂停扣除，超时起身留垃圾且不付钱', () => {
  const { definition, rooms } = fixture();

  definition.clinic.bedWaitSeconds = 3;
  const events = [];

  const game = new Game({
    levelDefinition: definition,
    /** 只观察正式超时事件，不通过回调替患者推进。 */
    onEvent: (event) => events.push(event),
  });

  const patient = admitFirst(game);

  tick(game, 1);
  assert(Math.abs(patient.clinicBedWait - 1) < 1e-6);
  stand(game, rooms[0].servicePoint);
  tick(game, 1);
  assert(Math.abs(patient.clinicBedWait - 1) < 1e-6);
  assert(Math.abs(game.state.clinic.rooms[0].healingProgress - 0.25) < 1e-6);
  stand(game, { x: 90, z: -60 });
  tick(game, 1);
  assert(Math.abs(patient.clinicBedWait - 2) < 1e-6);
  stand(game, rooms[0].servicePoint);
  tick(game, 0.5);
  assert(Math.abs(patient.clinicBedWait - 2) < 1e-6);
  stand(game, { x: 90, z: -60 });
  tick(game, 1);
  const room = game.state.clinic.rooms[0];

  assert.equal(patient.angry, true);
  assert.equal(patient.phase, 'clinic-exit');
  assert.equal(patient.y, 0);
  assert.equal(patient.clinicPaymentCreated, false);
  assert.equal(room.customerId, null);
  assert.equal(room.phase, 'dirty');
  assert.equal(room.hasTrash, true);
  assert.equal(room.healingActive, false);
  assert.equal(room.cleaningActive, false);
  assert.equal(game.state.clinic.revenue, 0);
  assert.equal(game.state.clinic.served, 0);
  assert.equal(game.state.cashPickups.length, 0);
  assert.equal(game.state.clinic.records[0].abandoned, true);

  assert.equal(
    events.filter(
      /** 卧床断疗触发独立原因，前台等待的怒离不混入本断言。 */
      (event) =>
        event.type === 'clinic-angry' &&
        event.customerId === patient.id &&
        event.reason === 'bed-timeout',
    ).length,
    1,
  );

  until(
    game,
    /** 愤怒起身后仍沿医馆真实路径离开，不直接删除患者。 */
    () =>
      !game.state.customers.some(
        /** 确认原患者已经到达出口。 */ (entry) => entry.id === patient.id,
      ),
  );

  stand(game, rooms[0].cleanPoint);
  tick(game, 2);
  assert.equal(room.phase, 'empty');
  assert.equal(room.hasTrash, false);
  assert.equal(game.state.clinic.turnovers, 0);
  assert.equal(game.state.clinic.firstTurnover, false);
});

/** 床上最大耐心即使短于治疗时长，持续接受玩家或护士治疗也不能扣耐心怒离。 */
test('玩家与护士实际持续治疗时不扣卧床耐心，治好去门口后也不再超时', () => {
  for (const operator of ['player', 'nurse']) {
    const { definition, rooms } = fixture();

    definition.clinic.bedWaitSeconds = 1;
    const game = new Game({ levelDefinition: definition });
    const patient = admitFirst(game);

    if (operator === 'player') stand(game, rooms[0].servicePoint);
    else {
      game._applyHire('clinic-nurse');

      const nurse = game.state.workers.find(
        /** 正式招聘员工仅定位到工作点以验证实际治疗帧，不注入治疗或耐心进度。 */
        (worker) => worker.role === 'clinic-nurse',
      );

      Object.assign(nurse, rooms[0].servicePoint, { path: [], target: null });
      stand(game, { x: 90, z: -60 });
    }

    tick(game, 3);
    assert.equal(patient.phase, 'clinic-treat');
    assert.equal(patient.angry, undefined);
    assert.equal(patient.clinicBedWait, 0);
    tick(game, 1);
    assert.equal(patient.phase, 'clinic-pay');
    stand(game, { x: 90, z: -60 });
    tick(game, 2);
    assert.equal(patient.clinicPaymentCreated, true);
    assert.equal(patient.angry, undefined);
    assert.equal(game.state.clinic.angryLeft, 0);
    assert.equal(game.state.clinic.revenue, 30);
  }
});

/** 卧床累计耐心随档保存，缺失字段的旧档从零补齐，怒离后的重载不能补发金币。 */
test('卧床断疗累计读档续计，旧字段缺失补零，怒离重载不收费', () => {
  const { definition, rooms } = fixture();

  definition.clinic.bedWaitSeconds = 3;
  const game = new Game({ levelDefinition: definition });
  const patient = admitFirst(game);

  tick(game, 1.5);
  stand(game, rooms[0].servicePoint);
  tick(game, 0.5);
  const save = game.serialize();
  const restored = new Game({ levelDefinition: definition });

  assert.equal(restored.load(save), true);

  const recovered = restored.state.customers.find(
    /** 同一患者继续原有断疗时长，不能通过刷新获得全新耐心。 */
    (entry) => entry.id === patient.id,
  );

  assert(Math.abs(recovered.clinicBedWait - 1.5) < 1e-6);
  stand(restored, { x: 90, z: -60 });
  tick(restored, 1);
  assert.equal(recovered.angry, undefined);
  tick(restored, 0.5);
  assert.equal(recovered.angry, true);
  const angryRestored = new Game({ levelDefinition: definition });

  assert.equal(angryRestored.load(restored.serialize()), true);
  tick(angryRestored, 2);
  assert.equal(angryRestored.state.clinic.revenue, 0);
  assert.equal(angryRestored.state.clinic.served, 0);
  assert.equal(angryRestored.state.cashPickups.length, 0);
  assert.equal(angryRestored.state.clinic.angryLeft, 1);
  const legacy = JSON.parse(save);

  const oldPatient = legacy.state.customers.find(
    /** 模拟加入床上耐心之前的实际卧床存档。 */ (entry) => entry.id === patient.id,
  );

  delete oldPatient.clinicBedWait;
  const oldRestored = new Game({ levelDefinition: definition });

  assert.equal(oldRestored.load(legacy), true);

  const restoredOldPatient = oldRestored.state.customers.find(
    /** 缺字段只补零，不重建另一位病人或重置已有治疗进度。 */
    (entry) => entry.id === patient.id,
  );

  assert.equal(restoredOldPatient.clinicBedWait, 0);
  stand(oldRestored, { x: 90, z: -60 });
  tick(oldRestored, 1);
  assert.equal(restoredOldPatient.angry, undefined);
  assert(Math.abs(restoredOldPatient.clinicBedWait - 1) < 1e-6);
});
