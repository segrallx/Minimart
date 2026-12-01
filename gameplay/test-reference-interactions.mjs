import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Game } from './Game.ts';

/** 读取由原 Collider 生成并随源码保留的契约，避免用工作站位重新推测范围。 */
function read(relative) {
  return JSON.parse(readFileSync(new URL(relative, import.meta.url), 'utf8'));
}

/** 每次创建独立的真实模拟器；测试只开放设施，不改原生产资源中的初始库存。 */
function fixture(number, overrides = {}) {
  const definition = read(
    `../cocos-first/assets/resources/mm/store${number}/level-definition.json`,
  );

  const contract = read(
    `../fidelity-audit/reference-stores/store${number}-interaction-contract.json`,
  );

  const game = new Game({
    levelDefinition: { ...definition, interactionAreas: contract.interactionAreas, ...overrides },
    config: { maxCustomers: 0 },
  });

  for (const station of game.state.stations) {
    station.active = true;
    station.stock = 1;
  }

  return { game, contract };
}

/** 原凸盒中心与边中点只用于边界测试，不作为生产环境交互点。 */
function center(mat) {
  const result = { x: 0, z: 0 };

  for (const corner of mat.corners) {
    result.x += corner.x / mat.corners.length;
    result.z += corner.z / mat.corners.length;
  }

  return result;
}

/** 求第一条盒边朝外的单位法向，用于独立验证半径一的真实胶囊接触边界。 */
function outside(mat, offset) {
  const [a, b] = mat.corners;
  const middle = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
  const inside = center(mat);
  const dx = middle.x - inside.x;
  const dz = middle.z - inside.z;
  const length = Math.hypot(dx, dz);

  return { x: middle.x + (offset * dx) / length, z: middle.z + (offset * dz) / length };
}

for (const number of ['03', '13']) {
  test(
    `Store${number} 的每个原 Mat 均使用独立盒、商品及胶囊边界，收银与拾钞不共用提示球`,
    /** 遍历原全部输入、输出、补架、工作及拾钞区，不只抽验一座番茄地。 */
    () => {
      const { game, contract } = fixture(number);
      let count = 0;

      for (const [id, area] of Object.entries(contract.interactionAreas)) {
        const station = game.station(id);

        for (const side of ['input', 'output', 'service', 'cash']) {
          for (const mat of area[side] || []) {
            const position = center(mat);
            const actor = { ...game.state.player, ...position, inventory: [mat.product] };

            assert.equal(game.playerInteractions.nativeContact(actor, station, side), true);

            assert.equal(
              game.playerInteractions.nativeContact(
                { ...actor, ...outside(mat, 0.99) },
                station,
                side,
              ),
              true,
              `${id}/${side} must include the original player's capsule contact`,
            );

            const otherMats = (area[side] || []).filter(
              /** 只在单盒情况下验证外边，重叠的另一个原盒仍可能允许接触。 */
              (candidate) => candidate !== mat,
            );

            if (!otherMats.length)
              assert.equal(
                game.playerInteractions.nativeContact(
                  { ...actor, ...outside(mat, 1.01) },
                  station,
                  side,
                ),
                false,
                `${id}/${side} must not enlarge the original trigger`,
              );

            if (side === 'cash') {
              assert.equal(game._insideCashPickupTrigger(actor, id), true);

              assert.equal(
                game._insideCashPickupTrigger({ ...actor, ...outside(mat, 1.01) }, id),
                false,
              );
            } else {
              const actions = game._actions(actor).filter(
                /** 同时接触别的设施时仍必须保留本设施操作，不按距离抹掉独立 Mat。 */
                (action) => action.s.id === id,
              );

              assert(
                side === 'service'
                  ? actions.some(
                      /** 工作盒只启动收银，不冒充输入或输出。 */ (action) =>
                        action.kind === 'cashier',
                    )
                  : actions.some(
                      /** 双料与三料输入按原 Mat 商品分别接受。 */ (action) =>
                        action.contactId === mat.contactId,
                    ),
                `${id}/${side} must reach the real player interaction dispatcher`,
              );
            }

            count++;
          }
        }
      }

      assert.equal(count, number === '03' ? 33 : 32);

      const cashier = contract.evidence.facilities.find(
        /** 确认服务来源是原根盒，不能把半径20的 PlayerDetector 球当收银工作范围。 */
        (record) => record.side === 'service',
      );

      assert.deepEqual(cashier.collider.data.m_Size, { x: 10, y: 10, z: 6 });
      assert.deepEqual(cashier.collider.data.m_Center, { x: 0, y: 0, z: -4 });
    },
  );
}

test(
  '同名设施的两店触发区隔离，Editor 平移只应用一次且不修改原契约',
  /** 独立店型、渲染差量与源资产都需同时保持正确。 */
  () => {
    const first = fixture('03');
    const second = fixture('13');

    const id = Object.keys(first.contract.interactionAreas).find(
      /** 两店均有番茄设施，刻意选择同名 ID 来防止跨店缓存串用。 */
      (key) =>
        first.contract.interactionAreas[key].output.length &&
        second.contract.interactionAreas[key]?.output.length,
    );

    const source = first.contract.interactionAreas[id];
    const original = JSON.stringify(first.contract);
    const point = center(source.output[0]);
    const matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 31, 0, -27, 1];
    const moved = fixture('03', { facilityTransforms: { [id]: matrix } });
    const station = moved.game.station(id);
    const movedPoint = { ...moved.game.state.player, x: point.x + 31, z: point.z + 27 };

    assert.equal(moved.game.playerInteractions.nativeContact(movedPoint, station, 'output'), true);
    assert.equal(moved.game.playerInteractions.nativeContact(point, station, 'output'), false);
    assert.equal(JSON.stringify(first.contract), original);

    const wrong = fixture('03', { interactionAreas: second.contract.interactionAreas });

    assert.equal(
      wrong.game.playerInteractions.nativeContact(point, wrong.game.station(id), 'output'),
      null,
    );
  },
);

test(
  '十字三料机器在实际 Mat 内按原首间隔接受对应原料，不靠员工或货物槽距离',
  /** 使用正常 Update 推进交接时钟，专用夹具库存不写回生产资源。 */
  () => {
    const base = fixture('13');

    const id = Object.keys(base.contract.interactionAreas).find(
      /** 原三料机器有三个独立 Mat，每个输入分别绑定一种商品。 */
      (key) => base.contract.interactionAreas[key].input.length === 3,
    );

    for (const mat of base.contract.interactionAreas[id].input) {
      const { game } = fixture('13');
      const station = game.station(id);

      for (const candidate of game.state.stations) candidate.active = candidate.id === id;

      station.stock = 0;
      station.processing = true;
      station.duration = Infinity;

      for (const product of Object.keys(station.recipe)) station.inputs[product] = 0;

      Object.assign(game.state.player, center(mat), { inventory: [mat.product] });
      const frames = Math.round(game.config.interactionInterval / 0.01);

      for (let frame = 0; frame < frames - 1; frame++) game.update(0.01);

      assert.equal(station.inputs[mat.product], 0);
      assert.deepEqual(game.state.player.inventory, [mat.product]);
      game.update(0.01);
      assert.equal(station.inputs[mat.product], 1);
      assert.deepEqual(game.state.player.inventory, []);

      assert.equal(
        Object.values(station.inputs).reduce(
          /** 每次交接只改变对应 Mat 的原料数，不能同时给其他输入补料。 */
          (sum, amount) => sum + amount,
          0,
        ),
        1,
      );
    }
  },
);

test(
  '两关门组及玩家 Collider 与已验证共享算法一致，山羊非 Trigger 输入盒仍可被玩家触发',
  /** 玩家本身是 Trigger，不能因山羊输入盒 m_IsTrigger=false 丢掉原有效交互。 */
  () => {
    for (const number of ['03', '13']) {
      const { contract } = fixture(number);

      assert.equal(contract.evidence.doors.length, 1);
      assert.deepEqual(contract.evidence.doors[0].collider.data.m_Size, { x: 30, y: 20, z: 30 });
      assert.equal(contract.evidence.player[0].collider.data.m_Radius, 1);
      assert.equal(contract.evidence.player[0].collider.data.m_IsTrigger, true);
    }

    const { contract } = fixture('13');

    const goat = contract.evidence.facilities.filter(
      /** 两个原山羊输入盒都不是 Trigger，但原玩家胶囊是 Trigger。 */
      (record) => record.side === 'input' && record.path.includes('Animal_Goat_Cheese'),
    );

    assert.equal(goat.length, 2);

    assert(
      goat.every(
        /** 导出保留真实开关，而非为了让测试通过改原 Collider。 */ (record) =>
          record.collider.data.m_IsTrigger === false,
      ),
    );
  },
);
