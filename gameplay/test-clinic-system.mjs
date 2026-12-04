import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from './Game.ts';
import { validateClinicDefinition } from '../cocos-first/assets/scripts/simulation/ClinicSystem.ts';

/** 独立小图只配置医馆及床体碰撞，收入、预约、患者行走均由正式Game推进。 */
function fixture({ region = true, roomCount = 1, maxCustomers = 1, wall = false } = {}) {
  const rooms = Array.from(
    { length: 6 },
    /** 每间房拥有独立床位、床侧站位和付费建设状态。 */ (_, index) => ({
      id: `clinic-room-0${index + 1}`,
      stationId: `clinic-room-0${index + 1}`,
      stageId: `build-clinic-room-0${index + 1}`,
      bedPoint: { x: index * 14, y: 2.35, z: 20 },
      servicePoint: { x: index * 14 + 5.5, y: 0, z: 20 },
      cleanPoint: { x: index * 14 + 5.5, y: 0, z: 20 },
      doorPoint: { x: index * 14 + 5.5, z: 10 },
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

/** 未解锁区域和未建首房都不能免费生成患者或占用床位。 */
test('锁区或没有已建房间时不生成医馆顾客', () => {
  for (const options of [{ region: false }, { roomCount: 0 }]) {
    const { game } = fixture(options);

    tick(game, 20);

    assert.equal(
      game.state.customers.filter(/** 仅数医馆患者。 */ (customer) => customer.clinic).length,
      0,
    );

    assert.equal(game.state.clinic.served, 0);
  }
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

/** 墙内外距离再近也必须通过真实清晰路径判定，不能隔墙触发疗养。 */
test('薄墙隔开的近距离玩家不能推进床侧疗养', () => {
  const { game } = fixture({ wall: true });

  admitFirst(game);
  stand(game, { x: 7.0, z: 20 });
  tick(game, 2);
  assert.equal(game.state.clinic.rooms[0].healingProgress, 0);
  assert.equal(game.state.clinic.rooms[0].healingActive, false);
});

/** 医馆账单在离房后实际到付款点才出币，并与外章收入、客数严格分开。 */
test('康复后到独立付款点结算一次，不污染外章统计', () => {
  const { game, rooms, events } = fixture();
  const patient = admitFirst(game);

  stand(game, rooms[0].servicePoint);
  tick(game, 4);
  assert.equal(game.state.cashPickups.length, 0);
  assert.equal(game.state.clinic.served, 0);
  assert.equal(game.state.clinic.revenue, 0);
  tick(game, 0.5);
  assert.equal(game.state.clinic.revenue, 0);
  stand(game, game.levelDefinition.clinic.paymentPoint);
  until(game, /** 实际到账是唯一付款完成条件。 */ () => patient.clinicPaymentCreated);
  assert.equal(game.state.clinic.served, 1);
  assert.equal(game.state.clinic.revenue, 30);
  assert.equal(game.state.served, 0);
  assert.equal(game.state.checkoutRevenue, 0);

  assert.equal(
    events.filter(/** 幂等付款只允许一个业务事件。 */ (event) => event.type === 'clinic-paid')
      .length,
    1,
  );

  assert(
    game.state.cashPickups.every(
      /** 所有钱币都归医馆现金台。 */
      (cash) => cash.cashierId === 'clinic-cash',
    ),
  );

  const restored = fixture().game;

  assert.equal(restored.load(game.serialize()), true);
  tick(restored, 8);
  assert.equal(restored.state.clinic.served, 1);
  assert.equal(restored.state.clinic.revenue, 30);
});

/** 第二房必须等同一客人的收费和清洁均完成，二者先后顺序不影响一次性周转。 */
test('先清洁后付款也只完成一次首轮，随后开放第二房地贴', () => {
  const { game, rooms } = fixture();

  admitFirst(game);

  assert.equal(
    game.expansions.find(/** 第二房真实建设项。 */ (stage) => stage.id === rooms[1].stageId)
      .visible,
    false,
  );

  stand(game, rooms[0].servicePoint);
  tick(game, 4);
  tick(game, 2);
  assert.equal(game.state.clinic.rooms[0].phase, 'empty');
  assert.equal(game.state.clinic.firstTurnover, false);
  assert.equal(game.clinicSystem.canUnlockStage(rooms[1].stageId), false);
  stand(game, game.levelDefinition.clinic.paymentPoint);
  until(game, /** 收费和清洁都已真实提交。 */ () => game.state.clinic.firstTurnover);
  assert.equal(game.state.clinic.turnovers, 1);
  assert.equal(game.state.clinic.rooms[0].completedTurnovers, 1);

  assert.equal(
    game.expansions.find(
      /** 首轮事实真实开放下一块地贴。 */
      (stage) => stage.id === rooms[1].stageId,
    ).visible,
    true,
  );

  tick(game, 2);
  assert.equal(game.state.clinic.turnovers, 1);
});

/** 底层逐枚出币时允许事件回调立即存档，重载后不能丢掉尚未生成的二十九枚。 */
test('第一枚医馆金币事件内存档仍能恢复整单三十金币', () => {
  const { game, rooms } = fixture();

  admitFirst(game);
  stand(game, rooms[0].servicePoint);
  tick(game, 4);
  let snapshot;

  game.onEvent =
    /** 只保存首枚金币事务边界的正式状态，不修改患者或其它业务进度。 */
    (event) => {
      if (event.type === 'coin-spawn' && !snapshot) snapshot = game.serialize();
    };

  stand(game, game.levelDefinition.clinic.paymentPoint);

  until(game, /** 患者真实到台并触发第一枚现金事件。 */ () => !!snapshot);

  const saved = JSON.parse(snapshot);

  assert.equal(saved.state.clinic.cashDeposits[0].remaining, 29);
  assert.equal(saved.state.clinic.revenue, 30);
  const restored = fixture().game;

  assert.equal(restored.load(snapshot), true);
  tick(restored, 1);
  assert.equal(restored.state.clinic.cashDeposits.length, 0);
  assert.equal(restored.state.clinic.served, 1);
  assert.equal(restored.state.clinic.revenue, 30);

  assert.equal(
    restored.state.money +
      restored.state.cashPickups.reduce(
        /** 已取走和仍在台上的金币都属于同一笔真实医馆收入。 */
        (sum, cash) => sum + cash.value,
        0,
      ),
    30,
  );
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

/** 调整作者收费点后读档，不能用旧的到位布尔值在员工帧中提前收钱。 */
test('付款点编辑后读档清到位标记，保留部分收费进度并重新走到队首', () => {
  const { game, rooms, definition } = fixture();

  game._applyHire('clinic-receptionist');
  const patient = admitFirst(game);

  stand(game, rooms[0].servicePoint);
  tick(game, 4);
  stand(game, { x: 90, z: -60 });

  until(
    game,
    /** 取真实已到旧收费点、只差最后一点手续的账单，不注入进度。 */
    () => patient.phase === 'clinic-pay' && patient.clinicPaymentProgress >= 0.9,
  );

  const progress = patient.clinicPaymentProgress;
  const edited = structuredClone(definition);

  edited.clinic.depositPoint.z += 8;
  edited.clinic.paymentWaitingPoints[0].z += 8;
  const restored = new Game({ levelDefinition: edited });

  assert.equal(restored.load(game.serialize()), true);

  const recovered = restored.state.customers.find(
    /** 继续同一账单，不生成替代顾客或清空已办手续。 */ (customer) => customer.id === patient.id,
  );

  assert.equal(recovered.clinicAtPayment, false);
  assert.equal(recovered.clinicPaymentProgress, progress);
  restored.update(0.1);
  assert.equal(recovered.phase, 'clinic-pay');
  assert.equal(recovered.clinicPaymentProgress, progress);
  assert.equal(restored.state.clinic.revenue, 0);

  until(
    restored,
    /** 到新作者队首后才允许接诊员继续剩下的收费进度。 */
    () => recovered.clinicPaymentCreated,
  );

  assert.equal(restored.state.clinic.revenue, 30);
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

/** 护理员完成五位真实患者后，使用共享疲劳原地停止，工资最后到账才复工。 */
test('新增护理员按五次完整疗养接共享疲劳', () => {
  const { game, rooms } = fixture();

  game._applyHire('clinic-nurse');

  const nurse = game.state.workers.find(
    /** 直接使用招聘生成的唯一员工对象。 */
    (worker) => worker.jobId === 'clinic-nurse',
  );

  assert(nurse);

  for (let cycle = 0; cycle < 5; cycle++) {
    stand(game, game.levelDefinition.clinic.receptionPoint);

    until(
      game,
      /** 护士实际完成本轮疗养，不能手工增加疲劳计数。 */
      () => game.workerFatigueSystem.state(nurse).totalCycles >= cycle + 1,
    );

    stand(game, rooms[0].cleanPoint);
    tick(game, 2);
    stand(game, game.levelDefinition.clinic.paymentPoint);

    until(
      game,
      /** 每轮都经过医馆独立结账和清洁。 */
      () => game.state.clinic.turnovers >= cycle + 1,
    );
  }

  assert.equal(game.workerFatigueSystem.state(nurse).resting, true);
  assert.equal(game.workerFatigueSystem.state(nurse).totalCycles, 5);
  const position = { x: nurse.x, z: nurse.z };

  stand(game, { x: 90, z: -60 });
  tick(game, 2);
  assert.equal(nurse.x, position.x);
  assert.equal(nurse.z, position.z);
  assert.equal(game.workerFatigueSystem.state(nurse).totalCycles, 5);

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
});

/** 接诊和清洁员工使用独立职责，但任务完成后都计入同一个疲劳实现。 */
test('接诊员与清洁员各自提交真实完整任务', () => {
  const { game, rooms } = fixture();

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
    /** 康复收费与翻房均由已经雇佣的对应员工独立完成。 */
    () => game.state.clinic.turnovers === 1,
  );

  const receptionist = game.state.workers.find(
    /** 接诊和收费都归同一接诊岗位。 */ (worker) => worker.role === 'clinic-receptionist',
  );

  const housekeeper = game.state.workers.find(
    /** 清洁与治疗岗位的疲劳不能互相累计。 */ (worker) => worker.role === 'clinic-housekeeper',
  );

  assert.equal(game.workerFatigueSystem.state(receptionist).totalCycles, 2);
  assert.equal(game.workerFatigueSystem.state(housekeeper).totalCycles, 1);
});

/** 多房康复后使用医馆专属收费队列，只有实际到队首的一人可以结账。 */
test('多房康复顾客在独立离院队列分别等候和结算', () => {
  const { game, rooms } = fixture({ roomCount: 2, maxCustomers: 2 });

  admitFirst(game);

  until(
    game,
    /** 接诊真实分配两个独立床位，不直接注入患者。 */
    () =>
      game.state.customers.filter(
        /** 两床都入房之后才分别治疗。 */ (customer) => customer.phase === 'clinic-treat',
      ).length === 2,
  );

  for (const room of rooms.slice(0, 2)) {
    stand(game, room.servicePoint);
    tick(game, 4);
  }

  tick(game, 5);

  const paying = game.state.customers.filter(
    /** 康复客只有医馆付款阶段，不进入普通店或餐馆收银。 */
    (customer) => customer.phase === 'clinic-pay',
  );

  assert.equal(paying.length, 2);

  assert.equal(
    paying.filter(
      /** 只有第一个真实队首可以被接诊员收款。 */ (customer) => customer.clinicAtPayment,
    ).length,
    1,
  );

  assert(Math.hypot(paying[0].x - paying[1].x, paying[0].z - paying[1].z) > 3);
  stand(game, game.levelDefinition.clinic.paymentPoint);

  until(game, /** 两人依次到队首后形成两笔独立收入。 */ () => game.state.clinic.served === 2);

  assert.equal(game.state.clinic.revenue, 60);
  assert.equal(game.state.checkoutRevenue, 0);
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
