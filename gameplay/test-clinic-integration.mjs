import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { Game } from './Game.ts';
import { appendClinicDefinition } from '../scripts/egypt_chapter3_definition.mjs';

/** 从真实视频关复制前两章定义，兼容资源生成前后执行同一旧档迁移测试。 */
function previousDefinition() {
  const definition = JSON.parse(
    readFileSync(
      new URL(
        '../cocos-first/assets/resources/mm/unity-egypt1201-video/level-definition.json',
        import.meta.url,
      ),
      'utf8',
    ),
  );

  delete definition.clinic;
  definition.completionStageId = 'video-expansion';

  definition.stations = definition.stations.filter(
    /** 旧版本没有医馆设施，但完整保留前两章真实生产链。 */ (station) =>
      !station.id.startsWith('clinic-'),
  );

  definition.stages = definition.stages.filter(
    /** 按本章稳定命名剔除新阶段，不修改前两章的历史前置。 */ (stage) =>
      stage.id !== 'clinic-expansion' &&
      stage.id !== 'video-finale' &&
      !stage.id.startsWith('build-clinic-'),
  );

  definition.jobs = definition.jobs.filter(
    /** 新岗位独立于原有员工，不通过招聘迁移给旧存档赠送员工。 */ (job) =>
      !job.id.startsWith('clinic-'),
  );

  for (const id of Object.keys(definition.interactionAreas || {}))
    if (id.startsWith('clinic-')) delete definition.interactionAreas[id];

  for (const id of Object.keys(definition.padFocus || {}))
    if (id.includes('clinic-')) delete definition.padFocus[id];

  return definition;
}

test(
  'chapter two save adds locked clinic facilities without changing existing cash or customers',
  /** 验证真正跨版本存档补设施，不能重置钱包、修改旧顾客、免费建设或生成患者。 */ () => {
    const original = new Game({ levelDefinition: previousDefinition() });
    const originalCash = original.state.money;

    const originalStock = original.state.stations.map(
      /** 用旧档真实初始库存作独立预期，迁移不得补货或清掉库存。 */ (station) => [
        station.id,
        station.stock,
      ],
    );

    const definition = previousDefinition();

    appendClinicDefinition(definition);
    const current = new Game({ levelDefinition: definition });

    assert.equal(current.load(original.serialize()), true);
    assert.equal(current.state.money, originalCash);
    assert.deepEqual(current.state.unlockedStages, original.state.unlockedStages);
    assert.deepEqual(current.state.hired, original.state.hired);
    assert.deepEqual(current.state.customers, original.state.customers);

    for (const [id, stock] of originalStock) assert.equal(current.station(id).stock, stock);

    assert.equal(current.clinicSystem.active, false);
    assert.equal(current.state.clinic.rooms.length, 6);

    assert(
      current.state.clinic.rooms.every(
        /** 加入章节不等于已建设病床，旧档仍须真实付款发展。 */ (room) => !room.built,
      ),
    );

    for (let frame = 0; frame < 200; frame++) current.update(0.05);

    assert.equal(
      current.state.customers.filter(
        /** 医馆锁定期间绝不能有患者借用餐馆入场。 */ (customer) => customer.clinic,
      ).length,
      0,
    );

    assert.equal(current.state.clinic.revenue, 0);
  },
);

test(
  'clinic migration rejects a save missing an existing chapter facility',
  /** 迁移只补本章新增设施，不能用新版发布掩盖旧档中已缺失的核心设施。 */ () => {
    const original = new Game({ levelDefinition: previousDefinition() });
    const save = JSON.parse(original.serialize());

    save.state.stations = save.state.stations.filter(
      /** 删除旧织布／祭祀链实际设施，验证白名单不接受无关缺损。 */ (station, index) => index !== 0,
    );

    const definition = previousDefinition();

    appendClinicDefinition(definition);
    const current = new Game({ levelDefinition: definition });

    assert.equal(current.load(JSON.stringify(save)), false);
  },
);

test(
  'clinic patients never consume restaurant population slots',
  /** 独立客流夹具塞满医馆候诊者，餐馆仍须使用自己空桌生成首客。 */ () => {
    const definition = previousDefinition();

    appendClinicDefinition(definition);

    definition.initialUnlockedStages = definition.stages
      .filter(
        /** 夹具只开放前两章设施，避免医馆实际入床影响餐馆名额断言。 */
        (stage) => stage.id !== 'clinic-expansion' && !stage.id.startsWith('build-clinic-'),
      )
      .map(
        /** 使用真实阶段标识形成隔离测试开局，不通过运行夹具宣称自然解锁。 */
        (stage) => stage.id,
      );

    const game = new Game({ levelDefinition: definition });

    for (let index = 0; index < 9; index++)
      game.state.customers.push({
        id: 'clinic-isolation-' + index,
        clinic: true,
        phase: 'clinic-wait',
        x: -70,
        z: -74 - index,
        yaw: 0,
        basket: [],
        desired: 0,
        demand: null,
        path: [],
        target: null,
      });

    game.restaurantSystem.update(6);

    assert.equal(
      game.state.customers.filter(
        /** 医馆实体保持完整，餐馆不得删除或接走外章患者。 */ (customer) => customer.clinic,
      ).length,
      9,
    );

    assert.equal(
      game.state.customers.filter(
        /** 有空桌时餐馆自己的新顾客应能正常生成。 */ (customer) => customer.restaurant,
      ).length,
      1,
    );
  },
);

test(
  'legacy table cash save upgrades restaurant cash and locked clinic in the same load',
  /** 早期餐馆存档可同时补入口现金台及医馆，桌上已赚现金仍归属餐馆。 */ () => {
    const legacy = previousDefinition();
    const cashId = legacy.restaurant.cashStationId;

    delete legacy.restaurant.cashStationId;

    legacy.stations = legacy.stations.filter(
      /** 夹具精确模拟尚未增加统一现金台的旧餐馆版本。 */ (station) => station.id !== cashId,
    );

    for (const stage of legacy.stages)
      stage.stations = stage.stations.filter(
        /** 旧定义不引用当时尚不存在的统一现金台。 */ (id) => id !== cashId,
      );

    delete legacy.interactionAreas[cashId];
    const original = new Game({ levelDefinition: legacy });

    original.state.cashPickups.push({
      id: 'coin17',
      x: legacy.restaurant.tables[0].cashPoint.x,
      y: 1,
      z: legacy.restaurant.tables[0].cashPoint.z,
      age: 2,
      value: 3,
      cashierId: legacy.restaurant.tables[0].stationId,
    });

    const definition = previousDefinition();

    appendClinicDefinition(definition);
    const current = new Game({ levelDefinition: definition });

    assert.equal(current.load(original.serialize()), true);
    assert.equal(current.state.money, original.state.money);

    const cash = current.state.cashPickups.find(
      /** 同一张现金保留编号和面额，只把所属台迁往餐馆自己的新入口。 */
      (coin) => coin.id === 'coin17',
    );

    assert.equal(cash.value, 3);
    assert.equal(cash.cashierId, cashId);
    assert.equal(current.state.clinic.revenue, 0);
    assert.equal(current.clinicSystem.active, false);
  },
);
