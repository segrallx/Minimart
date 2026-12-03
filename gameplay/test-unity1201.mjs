import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { Game } from './Game.ts';
import { Unity1201FlowDriver } from './unity1201-flow-driver.ts';

const definition = JSON.parse(
  fs.readFileSync(
    new URL(
      '../cocos-first/assets/resources/mm/unity-egypt1201/level-definition.json',
      import.meta.url,
    ),
  ),
);

const slots = JSON.parse(
  fs.readFileSync(
    new URL(
      '../cocos-first/assets/resources/mm/unity-egypt1201/interaction-slots.json',
      import.meta.url,
    ),
  ),
);

test(
  'Unity import keeps rotated descendants under nonuniform parent scale',
  /** 独立手算墙体、碰撞角点与交互中心，覆盖曾丢失的环境根缩放。 */ () => {
    execFileSync(
      'python3',
      [new URL('../scripts/test_unity_import_transforms.py', import.meta.url).pathname],
      { stdio: 'pipe' },
    );
  },
);

test(
  'Egypt1201 starts with source cash and every machine has usable native input and output',
  /** 真实接触与导航必须同时成立，不以扩大 Mat 或注入库存绕开机器。 */ () => {
    const initial = new Game({ levelDefinition: definition });

    assert.deepEqual(initial.state.unlockedStages, ['build-145']);
    initial.update(0.05);
    assert.equal(initial.state.money, 10);

    const all = new Game({
      levelDefinition: {
        ...definition,
        initialUnlockedStages: definition.stages.map(
          /** 仅该诊断副本开放设施以检查最终导航。 */ (s) => s.id,
        ),
      },
    });

    const driver = new Unity1201FlowDriver();

    for (const station of all.state.stations) {
      if (!station.recipe) continue;

      for (const side of ['input', 'output']) {
        const p = driver.contactPoint(all, station, side);

        assert.equal(all.isWalkable(p.x, p.z), true);
        assert.equal(all.playerInteractions.nativeContact(p, station, side), true);
      }

      for (const group of slots[station.id].inputGroups)
        for (const slot of group.slots) assert(slot.position.every(Number.isFinite));
    }
  },
);

test(
  'Egypt1201 blocks every shelf body and keeps checkout anchors reachable',
  /** 全开放夹具只检查最终占地和业务点，不代表自然经营流程。 */ () => {
    const d = {
      ...definition,
      initialUnlockedStages: definition.stages.map(
        /** 开放所有设施，暴露队列和货架之间的最终冲突。 */ (s) => s.id,
      ),
    };

    const g = new Game({ levelDefinition: d });

    const shelves = g.state.stations.filter(
      /** 所有货架必须使用完整模型占地。 */ (s) => s.kind === 'shelf',
    );

    assert.equal(shelves.length, 5);

    for (const s of shelves) {
      assert.equal(s.preserveNavigationObstacles, true);

      for (const r of s.navigationObstacles) {
        const x = (r.x1 + r.x2) / 2,
          z = (r.z1 + r.z2) / 2;

        assert.equal(g.isWalkable(x, z), false, s.id);
        assert.equal(g.isWalkable(r.x1 + 0.05, z), false, s.id + ' edge');
      }
    }

    for (const s of g.state.stations.filter(
      /** 两个柜台独立检查员工、顾客和现金位置。 */ (s) => s.kind === 'cashier',
    )) {
      for (const p of [s.staffPoint, ...s.queueSlots])
        assert(g.isWalkable(p.x, p.z), s.id + ' unreachable');

      for (const p of s.cashOutputSlots)
        assert(g.playerInteractions.nativeContact(p, s, 'cash'), s.id + ' invisible pickup');

      const p = s.cashPoint;

      g.teleport(p.x, p.z);
      g._spawnCash(4, s);

      for (const coin of g.state.cashPickups) coin.age = 10;

      const before = g.state.money;

      for (let i = 0; i < 10; i++) g.update(0.05);

      assert.equal(g.state.money - before, 4, s.id + ' small cash responsiveness');
    }
  },
);

test(
  'Egypt1201 front restock works and shelf back or side cannot interact through the model',
  /** 全建设加单件货物的诊断夹具，验证普通移动与自动补货的正反面约束。 */ () => {
    const g = new Game({
      levelDefinition: {
        ...definition,
        initialCash: [],
        simulation: { ...definition.simulation, maxCustomers: 0 },
        initialUnlockedStages: definition.stages.map(/** 仅用来检查最终货架占地。 */ (s) => s.id),
      },
    });

    const driver = new Unity1201FlowDriver();

    for (const s of g.state.stations.filter(
      /** 对所有货架逐件供货，不能只覆盖第一架。 */ (s) => s.kind === 'shelf',
    )) {
      const p = driver.contactPoint(g, s, 'input'),
        r = s.navigationObstacles[0];

      g.teleport(p.x, p.z);
      g.state.player.inventory = [s.product];
      const count = g.state.stats.stocked;

      for (let i = 0; i < 30; i++) g.update(0.05);

      assert.equal(g.state.stats.stocked, count + 1, s.id + ' front restock');

      for (const q of [
        { x: (r.x1 + r.x2) / 2, z: r.z2 + 2 },
        { x: r.x2 + 2, z: r.z1 - 2 },
      ]) {
        const actor = { ...g.state.player, ...q, inventory: [s.product] };

        assert.equal(
          g.playerInteractions.nativeContact(actor, s, 'input'),
          false,
          s.id + ' blocked face',
        );

        assert(
          !g.playerInteractions
            .actions(actor)
            .some(/** 反向不能给同一架提供可执行动作。 */ (a) => a.s.id === s.id && a.can),
        );
      }
    }
  },
);

test(
  'Egypt1201 cash is ignored outside the painted area and clears on a single normal approach',
  /** 现金夹具仅用于边界和重复到账检查；角色从外侧正常寻路进入区域。 */ () => {
    const g = new Game({
      levelDefinition: {
        ...definition,
        initialCash: [],
        simulation: { ...definition.simulation, maxCustomers: 0 },
        initialUnlockedStages: definition.stages.map(/** 两个柜台独立开放验收。 */ (s) => s.id),
      },
    });

    for (const s of g.state.stations.filter(
      /** 两个收款区域都必须与画框一致。 */ (s) => s.kind === 'cashier',
    )) {
      const corners = definition.interactionAreas[s.id].cash[0].corners;

      const outside = {
        x: s.cashPoint.x,
        z: Math.min(...corners.map(/** 选择画框外的店内过道。 */ (p) => p.z)) - 2,
      };

      assert(g.isWalkable(outside.x, outside.z));
      g.teleport(outside.x, outside.z);
      const before = g.state.money;

      g._spawnCash(4, s);

      for (const coin of g.state.cashPickups) coin.age = 10;

      for (let i = 0; i < 10; i++) g.update(0.05);

      assert.equal(g.state.money, before, s.id + ' outside must not collect');
      assert(g.moveTo(s.cashPoint.x, s.cashPoint.z));

      for (let i = 0; i < 200; i++) g.update(0.05);

      assert.equal(g.state.money, before + 4, s.id + ' single approach');

      assert.equal(
        g.state.cashPickups.filter(/** 对应柜台钱堆必须清空。 */ (c) => c.cashierId === s.id)
          .length,
        0,
      );

      for (let i = 0; i < 20; i++) g.update(0.05);

      assert.equal(g.state.money, before + 4, s.id + ' no duplicate');
    }
  },
);

test(
  'Egypt1201 sickle hit feeds only built looms evenly without using bag space',
  /** 满包夹具检查收割时序、均分、库存守恒和未建设机器排除。 */ () => {
    const events = [];

    const g = new Game({
      levelDefinition: {
        ...definition,
        initialCash: [],
        simulation: { ...definition.simulation, maxCustomers: 0 },
        initialUnlockedStages: definition.stages.map(/** 检查双机均分需要两台已建。 */ (s) => s.id),
      },
      onEvent: /** 保留实际命中事件，用于检查没有动画重复提交。 */ (e) => events.push(e),
    });

    const field = g.station('u142'),
      looms = [g.station('u140'), g.station('u141')];

    for (const s of looms) {
      s.duration = 100000;
      s.inputs.cotton = 0;
      s.processing = true;
    }

    field.regrowDuration = 0.01;
    const point = new Unity1201FlowDriver().contactPoint(g, field, 'output');

    g.teleport(point.x, point.z);
    g.state.player.inventory = ['cloth', 'cloth', 'cloth'];

    for (let i = 0; i < 200; i++) g.update(0.05);

    const delivered = events.filter(
      /** 一次刀刃命中只对应一件棉花。 */ (e) => e.type === 'mow-transfer',
    );

    assert(delivered.length >= 10);
    assert.deepEqual(g.state.player.inventory, ['cloth', 'cloth', 'cloth']);
    assert(Math.abs(looms[0].inputs.cotton - looms[1].inputs.cotton) <= 1);
    assert.equal(looms[0].inputs.cotton + looms[1].inputs.cotton, delivered.length);

    assert(
      looms.every(
        /** 不再受旧四格入口和少量成品容量限制。 */ (s) =>
          s.inputCapacity >= 1000 && s.capacity >= 1000,
      ),
    );

    const old = looms[1].inputs.cotton;

    looms[1].active = false;

    for (let i = 0; i < 80; i++) g.update(0.05);

    assert.equal(looms[1].inputs.cotton, old);
    assert(looms[0].inputs.cotton > old);
    g.state.player.mowing = null;
    g.playerInteractions.mowing.start(g.state.player, field);
    const count = events.length;

    g.teleport(definition.playerSpawn.x, definition.playerSpawn.z);

    for (let i = 0; i < 20; i++) g.update(0.05);

    assert.equal(
      events
        .slice(count)
        .filter(/** 离田取消未命中的挥割，不生成幽灵棉花。 */ (e) => e.type === 'mow-transfer')
        .length,
      0,
    );
  },
);

test(
  'Egypt1201 fast swing hides one cotton patch until its own regrowth deadline',
  /** 命中前不扣料，命中后只割一次，离田等待后原片恢复并可再次收割。 */ () => {
    const g = new Game({
      levelDefinition: {
        ...definition,
        initialCash: [],
        simulation: { ...definition.simulation, maxCustomers: 0 },
        initialUnlockedStages: definition.stages.map(
          /** 成熟棉片测试只需已建采集设施。 */ (s) => s.id,
        ),
      },
    });

    const field = g.station('u142'),
      p = field.cropPatches[12];

    g.teleport(p.x, p.z);
    const before = field.stock;

    g.playerInteractions.mowing.start(g.state.player, field);
    const swing = g.state.player.mowing;

    assert.equal(swing.endAt - swing.startedAt, 0.325);

    for (let i = 0; i < 2; i++) g.update(0.05);

    assert.equal(field.stock, before);
    g.update(0.05);
    assert.equal(field.stock, before - 3);

    assert.equal(
      field.cropPatches.filter(
        /** 同一刀必须同时割掉三片，不能拆成三个慢动作。 */ (p) => p.readyAt > g.state.time,
      ).length,
      3,
    );

    const cut = field.cropPatches.find(
      /** 锁定本次已经割掉的片，不能用全田总量代替再生。 */ (p) => p.id === swing.patchId,
    );

    assert(cut.readyAt > g.state.time);
    const deadline = cut.readyAt;

    g.teleport(definition.playerSpawn.x, definition.playerSpawn.z);

    while (g.state.time + 0.05 < deadline) g.update(0.05);

    assert(cut.readyAt > g.state.time);
    assert.equal(field.stock, before - 3);
    g.update(0.05);
    g.update(0.05);
    assert.equal(cut.readyAt, 0);
    assert.equal(field.stock, before);
    const loaded = new Game({ levelDefinition: g.levelDefinition });

    assert(loaded.load(g.serialize()));
    assert.equal(loaded.station('u142').cropPatches.length, 25);
  },
);
