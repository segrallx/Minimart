import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { Game } from '../gameplay/Game.ts';
import { EgyptClinicFlowDriver } from '../gameplay/egypt-clinic-flow-driver.ts';

const output = new URL('../temp/egypt-clinic/', import.meta.url);

const definition = JSON.parse(
  await fs.readFile(
    process.argv[2] || new URL('../temp/egypt-chapter3/compiled.json', import.meta.url),
    'utf8',
  ),
);

const game = new Game({ levelDefinition: definition });
const driver = new EgyptClinicFlowDriver();
const report = { passed: false, failure: null, naturalCommandsOnly: true };

/** 保存读档应保留的医馆经营资产，临时路径和本帧高亮不当作经济状态。 */
function snapshot(current) {
  return {
    money: current.state.money,
    earned: current.state.earned,
    clinicRevenue: current.state.clinic.revenue,
    clinicServed: current.state.clinic.served,
    turnovers: current.state.clinic.turnovers,
    records: structuredClone(current.state.clinic.records),
    patients: current.state.customers
      .filter(
        /** 医馆在途患者与餐馆顾客分开核对，账单不能在读档时改成普通购物。 */
        (customer) => customer.clinic,
      )
      .map(
        /** 路径可重规划，所属房间、付费状态和真实应付金额必须保持。 */
        (customer) => ({
          id: customer.id,
          phase: customer.phase,
          roomId: customer.clinicRoomId,
          bill: customer.clinicBill,
          paid: customer.clinicPaymentCreated,
          bedWait: customer.clinicBedWait,
          abandoned: customer.clinicAbandoned,
          abandonReason: customer.clinicAbandonReason,
        }),
      ),
    rooms: current.state.clinic.rooms.map(
      /** 清洁和治疗的部分进度必须保留，房号不随数组位置改变。 */
      (room) => ({
        id: room.id,
        phase: room.phase,
        customerId: room.customerId,
        healingProgress: room.healingProgress,
        cleanProgress: room.cleanProgress,
        hasTrash: room.hasTrash,
        therapy: room.therapy,
        therapyChoicePending: room.therapyChoicePending,
        completedTurnovers: room.completedTurnovers,
      }),
    ),
    cash: current.state.cashPickups.map(
      /** 现金所属台和钞票编号用于发现跨章领钱或读档重复出钞。 */
      (coin) => ({ id: coin.id, cashierId: coin.cashierId, value: coin.value }),
    ),
    stages: [...current.state.unlockedStages],
  };
}

/** 首次治疗中普通走离床侧并驻留，验证进度保留且远离不会自行完成。 */
function verifyHealingPause(room) {
  const authored = definition.clinic.rooms.find(
    /** 根据同一房号取得实际作者工作点，不从运行中患者位置猜床侧。 */
    (entry) => entry.id === room.id,
  );

  const away = [
    { x: authored.servicePoint.x, z: authored.servicePoint.z + 7 },
    { x: authored.servicePoint.x, z: authored.servicePoint.z - 7 },
  ].find(
    /** 暂离目标仍必须真实可达，不传送到墙外制造暂停条件。 */
    (point) => game.isWalkable(point.x, point.z) && game.findPath(game.state.player, point).length,
  );

  assert(away && game.moveTo(away.x, away.z), '首次疗养应能从床侧正常走到房内空地');

  for (let frame = 0; frame < 300; frame++) {
    game.update(0.05);

    if (Math.hypot(game.state.player.x - away.x, game.state.player.z - away.z) < 0.35) break;
  }

  assert(Math.hypot(game.state.player.x - away.x, game.state.player.z - away.z) < 0.35);
  const before = room.healingProgress;

  for (let frame = 0; frame < 40; frame++) game.update(0.05);

  assert.equal(room.healingProgress, before, '远离床侧后疗养进度必须暂停');
  assert(!room.healingActive && before > 0 && before < 1, '暂停时保留部分进度且关闭进行中高亮');
  report.healingPause = { roomId: room.id, before, after: room.healingProgress, away };
  driver.mission = null;
}

try {
  for (let frame = 0; frame < 120000 && !driver.done; frame++) {
    driver.update(game, 0.05);
    game.update(0.05);

    if (!report.healingPause) {
      const partial = game.state.clinic?.rooms.find(
        /** 只有真实患者入床且玩家已近身推进时，才开始暂离验证。 */
        (room) => room.healingActive && room.healingProgress >= 0.2 && room.healingProgress < 0.6,
      );

      if (partial) verifyHealingPause(partial);
    }
  }

  assert(driver.done, '自然经营应从第一章走到六房疗养目标完成');
  assert(driver.restaurantReady, '进入医馆前必须真实建齐餐厅设施');
  assert(game.state.clinic.completed, '必须达到正式医馆章节完成条件');
  assert(game.state.clinic.turnovers >= 12, '必须实际完成十二次收费和清洁周转');
  assert.equal(driver.completedRooms.size, 6, '每间房都必须真实完成至少一次疗养周转');
  assert(report.healingPause, '自然流程必须实际观察近身进度和离开暂停');
  assert.equal(driver.therapyChoices.length, 6, '六间新房都必须通过正式接口选择一次疗法');

  for (const [index, room] of game.state.clinic.rooms.entries()) {
    assert.equal(room.therapy, index % 2 === 0 ? 'acupuncture' : 'mummy');
    assert.equal(room.therapyChoicePending, false);
    assert.deepEqual(driver.therapyChoices[index].before, driver.therapyChoices[index].after);
  }

  report.therapyChoices = driver.therapyChoices;

  assert.equal(
    game.state.clinic.revenue,
    game.state.clinic.served * (definition.clinic.price ?? 30),
    '医馆收入只按本章实际付款账单累计',
  );

  const payments = driver.events.filter(
    /** 本章患者自己走到房门口放钱，不能通过前台人工收费推进。 */
    (event) => event.type === 'clinic-paid',
  );

  assert.equal(payments.length, game.state.clinic.served);

  for (const payment of payments) {
    const room = definition.clinic.rooms.find(
      /** 同一患者只给自己刚离开的房间付款，不将别房或前台当作现金归属。 */
      (entry) => entry.id === payment.roomId,
    );

    const door = room.doorCashPoint || room.doorPoint;

    assert.equal(payment.cashSource, room.stationId, '现金归属必须是患者实际使用的房间');

    assert(
      payment.position &&
        Math.hypot(payment.position.x - door.x, payment.position.z - door.z) <= 0.45,
      '患者必须真实到达所属房门口后才生成收入',
    );
  }

  assert(
    !driver.history.some(
      /** 自然驱动不再有去前台办理离院结算的人工任务。 */
      (entry) => entry.kind === 'clinic-pay',
    ),
  );

  report.doorPayments = payments;

  const angryPatients = new Set(
    driver.events
      .filter(
        /** 候诊或卧床怒离都属于失败接待，不能混进任何付费账单。 */
        (event) => event.type === 'clinic-angry',
      )
      .map(/** 按患者稳定编号核对，不能只靠总人数抵消错误付费。 */ (event) => event.customerId),
  );

  assert(
    payments.every(
      /** 每条门口收入都必须属于正常完成疗养的患者。 */
      (payment) => !angryPatients.has(payment.customerId),
    ),
    '怒离的患者不能产生任何疗养收入',
  );

  assert(
    game.state.customers
      .filter(
        /** 即使前两章仍在营业，疗养患者不能携带餐馆身份。 */
        (customer) => customer.clinic,
      )
      .every(/** 单个实体不会同时属于两个经营系统。 */ (customer) => !customer.restaurant),
  );

  const saved = snapshot(game);
  const restored = new Game({ levelDefinition: definition });

  assert(restored.load(JSON.parse(game.serialize())), '六房医馆独立状态应可正常读档');
  assert.deepEqual(snapshot(restored), saved, '读档不改变部分进度、房间周转、钱包或未领取现金');
  report.persistence = saved;
  report.passed = true;
} catch (error) {
  report.failure = error.stack || String(error);
  process.exitCode = 1;
}

await fs.mkdir(output, { recursive: true });

await fs.writeFile(
  new URL('natural-flow.json', output),
  JSON.stringify(
    {
      ...report,
      simulatedSeconds: game.state.time,
      milestones: driver.milestones,
      firstChapter: driver.firstChapter.milestones,
      events: driver.events,
      history: driver.history,
      mission: driver.mission,
      state: game.state,
    },
    null,
    2,
  ),
);

if (report.passed) await fs.writeFile(new URL('natural-save.json', output), game.serialize());

console.log(
  JSON.stringify({
    passed: report.passed,
    failure: report.failure,
    simulatedSeconds: game.state.time,
    milestones: driver.milestones,
    served: game.state.clinic?.served,
    turnovers: game.state.clinic?.turnovers,
  }),
);
