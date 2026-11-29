import type { SimulationContext } from './SimulationTypes.ts';
import { distance } from './SimulationMath.ts';
import { transformLogicalPoint } from '../level/LevelDefinition.ts';
import { HARVEST_PLAYER_RADIUS, NATIVE_HARVEST_AREAS } from './HarvestTriggerData.ts';

/** 独立于渲染器和引擎的玩家移动与站点交互规则。 */
export class PlayerInteractionSystem {
  game: SimulationContext;
  private pickupActor: any = null;
  private pickupClock = 0;
  private outputContacts: string[] = [];
  private dropAction = '';
  private harvestAreas = new WeakMap<object, Array<{ x: number; z: number }>>();

  /** 接入共享模拟状态，集中处理玩家移动与站点交互规则。 */
  constructor(game: SimulationContext) {
    this.game = game;
  }

  /** 按角色专属容量优先、全局容量兜底，判断背包是否还有空位。 */
  hasCapacity(actor: any = this.game.state.player) {
    const game = this.game;

    return actor.inventory.length < (actor.capacity ?? game.config.capacity);
  }

  /** 从背包末尾移除一件指定商品，缺货时不修改背包并返回失败。 */
  takeInventory(actor: any, p: any) {
    const game = this.game;
    const index = actor.inventory.lastIndexOf(p);

    if (index < 0) return false;

    actor.inventory.splice(index, 1);

    return true;
  }

  /** 还原原输出盒并随设施编辑矩阵移动，WorkerSlot 只供员工停靠，不能作为玩家触发中心。 */
  private harvestArea(station: any) {
    const cached = this.harvestAreas.get(station);

    if (cached) return cached;

    const native = NATIVE_HARVEST_AREAS[station.id];
    const dataset = this.game.levelDefinition.datasetRoot || 'mm';

    if (!native || native.dataset !== dataset) return null;

    const matrix = this.game.levelDefinition.facilityTransforms[station.id];

    const area = native.corners.map(
      /** 原几何只应用一次设施增量；没有矩阵时兼容独立模拟中直接覆盖的设施坐标。 */ (point) =>
        matrix
          ? transformLogicalPoint(matrix, point)
          : {
              x: point.x + station.x - native.root.x,
              z: point.z + station.z - native.root.z,
            },
    );

    this.harvestAreas.set(station, area);

    return area;
  }

  /** 按旋转盒与玩家胶囊的水平接触判定番茄采集，原角落和边界都不能被中心圆漏掉。 */
  private withinHarvestTrigger(actor: any, station: any): boolean {
    const area = this.harvestArea(station);

    if (!area) return distance(actor, station.usePoint) <= this.game.config.interactRange;

    let positive = false;
    let negative = false;
    let distanceSquared = Infinity;
    let twiceArea = 0;

    for (let index = 0; index < area.length; index++) {
      const a = area[index];
      const b = area[(index + 1) % area.length];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const cross = dx * (actor.z - a.z) - dz * (actor.x - a.x);
      const lengthSquared = dx * dx + dz * dz;

      const t = lengthSquared
        ? Math.max(0, Math.min(1, ((actor.x - a.x) * dx + (actor.z - a.z) * dz) / lengthSquared))
        : 0;

      positive ||= cross > 1e-8;
      negative ||= cross < -1e-8;
      twiceArea += a.x * b.z - b.x * a.z;

      distanceSquared = Math.min(
        distanceSquared,
        (actor.x - a.x - t * dx) ** 2 + (actor.z - a.z - t * dz) ** 2,
      );
    }

    return (
      ((!positive || !negative) && Math.abs(twiceArea) > 1e-8) ||
      distanceSquared <= HARVEST_PLAYER_RADIUS ** 2 + 1e-8
    );
  }

  /** 维持原输出区的进入顺序；单区离开不清计时，全部离开或重开才重置。 */
  private pickupActions(actor: any, actions: any[]): any[] {
    if (this.pickupActor !== actor) {
      this.pickupActor = actor;
      this.outputContacts = [];
      this.pickupClock = 0;
      this.dropAction = '';
      this.game._actionClock = 0;
    }

    const outputs = actions.filter(
      /** 缺货或满背包的输出区仍保持接触，库存恢复后不再额外等待一次首件冷却。 */ (action) =>
        action.kind === 'harvest' || action.kind === 'output',
    );

    this.outputContacts = this.outputContacts.filter(
      /** 仅移除已离开的输出，保留仍重叠的其他输出的原进入次序。 */ (id) =>
        outputs.some(
          /** 按稳定设施标识判断当前接触，避免距离排序改写进入顺序。 */ (action) =>
            action.s.id === id,
        ),
    );

    for (const action of outputs)
      if (!this.outputContacts.includes(action.s.id)) this.outputContacts.push(action.s.id);

    if (!this.outputContacts.length) this.pickupClock = 0;

    return this.outputContacts.map(
      /** 从当前帧可用性读取原进入区，空树会被后续选择跳过而不阻挡其他成熟树。 */ (id) =>
        outputs.find(
          /** 定位本帧同一个输出区的实时库存与容量条件。 */ (action) => action.s.id === id,
        ),
    );
  }

  /** 汇总范围内启用站点的可用与受阻操作，按业务优先级和距离排序。 */
  actions(actor: any) {
    const game = this.game;

    const actions = [],
      inventory = actor.inventory;

    for (const s of game.state.stations) {
      if (!s.active) continue;

      if (s.kind === 'shelf') {
        if (distance(actor, s.usePoint) <= game.config.interactRange) {
          const has = inventory.includes(s.product);

          actions.push({
            s,
            point: s.usePoint,
            priority: has && s.stock < s.capacity ? 100 : 5,
            kind: 'stock',
            can: has && s.stock < s.capacity,
            name: `补货 · ${s.name}`,
            description: has
              ? s.stock >= s.capacity
                ? '货架已满'
                : '自动把背包商品放上货架'
              : `需要 ${game.product(s.product).name}`,
          });
        }
      } else if (s.kind === 'machine' || s.kind === 'animal') {
        if (distance(actor, s.inputPoint) <= game.config.interactRange) {
          const product = Object.keys(s.recipe).find(
            /** 选择背包持有且投入槽未满的一种配方原料，避免无效投料。 */ (p) =>
              inventory.includes(p) && s.inputs[p] < s.inputCapacity,
          );

          const need = Object.keys(s.recipe)
            .map(/** 把配方商品转换成名称，用于说明缺失原料。 */ (p) => game.product(p).name)
            .join(' + ');

          actions.push({
            s,
            point: s.inputPoint,
            priority: product ? 90 : 4,
            kind: 'input',
            product,
            can: !!product,
            name: `投料 · ${s.name}`,
            description: product ? `自动投入 ${game.product(product).name}` : `需要 ${need}`,
          });
        }

        if (distance(actor, s.outputPoint) <= game.config.interactRange)
          actions.push({
            s,
            point: s.outputPoint,
            priority: s.stock && game._hasCapacity(actor) ? 80 : 3,
            kind: 'output',
            can: s.stock > 0 && game._hasCapacity(actor),
            name: `取货 · ${game.product(s.product).name}`,
            description: s.stock
              ? game._hasCapacity(actor)
                ? '自动收取加工成品'
                : '背包已满'
              : s.processing
                ? '正在制作'
                : '先到另一侧投料',
          });
      } else if (
        (s.kind === 'plant' || s.kind === 'delivery') &&
        (s.kind === 'plant'
          ? this.withinHarvestTrigger(actor, s)
          : distance(actor, s.usePoint) <= game.config.interactRange)
      ) {
        actions.push({
          s,
          point: s.usePoint,
          priority: s.stock && game._hasCapacity(actor) ? 60 : 2,
          kind: s.kind === 'delivery' ? 'output' : 'harvest',
          can: s.stock > 0 && game._hasCapacity(actor),
          name: `${s.kind === 'delivery' ? '取货' : '采集'} · ${game.product(s.product).name}`,
          description: !game._hasCapacity(actor)
            ? '背包已满，先去补货'
            : s.stock
              ? '靠近自动采集'
              : s.kind === 'delivery'
                ? '等待配送'
                : '等待生长',
        });
      } else if (s.kind === 'cashier' && distance(actor, s.usePoint) <= game.config.interactRange) {
        const ready = game._cashierReady(s);

        actions.push({
          s,
          point: s.usePoint,
          priority: ready ? 110 : 1,
          kind: 'cashier',
          can: !!ready,
          name: `收款 · ${s.name}`,
          description: ready ? '停留即可结账' : '等待顾客排队',
        });
      }
    }

    return actions.sort(
      /** 优先选择高优先级操作，同级时选择离角色更近的交互点。 */ (a, b) =>
        b.priority - a.priority || distance(actor, a.point) - distance(actor, b.point),
    );
  }

  /** 执行已选定的一次商品转移或结账，并发出对应事件供表现层播放。 */
  act(actor: any, action: any) {
    const game = this.game;
    const { s, kind } = action;

    if (kind === 'stock') {
      if (!game._takeInventory(actor, s.product)) return;

      s.stock++;
      game.state.stats.stocked++;

      game._emit('stock', `${game.product(s.product).name} +1`, {
        product: s.product,
        from: actor,
        to: s,
      });
    } else if (kind === 'input') {
      if (!game._takeInventory(actor, action.product)) return;

      s.inputs[action.product]++;

      game._emit('input', `投入 ${game.product(action.product).name}`, {
        product: action.product,
        from: actor,
        to: s,
      });
    } else if (kind === 'output' || kind === 'harvest') {
      s.stock--;
      actor.inventory.push(s.product);

      if (kind === 'harvest') game.state.stats.harvested++;

      game._emit('pickup', `+1 ${game.product(s.product).name}`, {
        product: s.product,
        from: s,
        to: actor,
      });
    } else if (kind === 'cashier') game._pay(s);
  }

  /** 丢弃全部背包或某类商品，实际移除时才发出清理事件。 */
  discardInventory(product: string | null = null) {
    const game = this.game;

    const p = game.state.player,
      old = p.inventory.length;

    p.inventory = product
      ? p.inventory.filter(/** 保留不属于待丢弃品类的商品，维持其原有顺序。 */ (x) => x !== product)
      : [];

    const removed = old - p.inventory.length;

    if (removed) game._emit('discard', `清理背包 ${removed} 件`, { amount: removed });

    return removed;
  }

  /** 限制手动输入幅度并取消点击路径；无手动输入时继续沿自动路线移动。 */
  movePlayer(
    dt: number,
    input: {
      x?: number;
      z?: number;
    },
  ) {
    const game = this.game;

    const p = game.state.player,
      mag = Math.hypot(input.x ?? 0, input.z ?? 0),
      scale = mag > 1 ? 1 / mag : 1;

    p.moving = mag > 0.01;

    if (p.moving) {
      game._playerPath = [];
    }

    if (p.moving) {
      const speed = game.config.speed;

      game._move(p, (input.x ?? 0) * scale * speed * dt, (input.z ?? 0) * scale * speed * dt);
      p.yaw = Math.atan2(input.x, input.z);
    }

    if (!p.moving && game._playerPath.length) {
      p.path = game._playerPath;

      const x = p.x,
        z = p.z;

      game._walk(p, dt, game.config.speed);
      game._playerPath = p.path;
      p.moving = Math.hypot(p.x - x, p.z - z) > 0.001;
    }
  }

  /** 先处理投料补货，再按原进入列表处理输出；两种搬运计时独立，空树与满包不清输出冷却。 */
  interact(dt: number) {
    const game = this.game,
      p = game.state.player;

    const actions = game._actions(p);
    const outputs = this.pickupActions(p, actions);

    if (outputs.length) this.pickupClock += dt;

    const drop = actions.find(
      /** 输入区只在真实持有可投商品时工作，不能仅因站在投料区就永久阻止采集。 */ (action) =>
        action.can && action.kind !== 'harvest' && action.kind !== 'output',
    );

    let action = drop || actions[0];
    let dropped = false;

    if (drop) {
      const identity = `${drop.s.id}:${drop.kind}`;

      if (identity !== this.dropAction) game._actionClock = 0;

      this.dropAction = identity;

      if (drop.kind === 'cashier') {
        game._act(p, drop);
        game._actionClock = 0;
      } else {
        game._actionClock += dt;

        if (game._actionClock + 1e-8 >= game.config.interactionInterval) {
          game._act(p, drop);
          game._actionClock = 0;
          dropped = true;
        }
      }
    } else {
      this.dropAction = '';
      game._actionClock = 0;
    }

    // 原 Update 同帧先输入后输出；刚投出腾出的空位必须按新容量判断，不能沿用旧 can。
    const current = dropped ? game._actions(p) : actions;

    const pickup = outputs
      .map(
        /** 保持进入次序，只刷新投料后同一个输出的实时库存与背包容量。 */ (output) =>
          current.find(
            /** 按输出类型和设施标识重绑，输入与输出可能属于同一设备。 */ (candidate) =>
              candidate.s.id === output.s.id && candidate.kind === output.kind,
          ),
      )
      .find(
        /** 原生跳过空输出，选择进入列表中首个现在能取到商品的输出。 */ (output) => output?.can,
      );

    if (pickup) {
      if (!drop) action = pickup;

      if (this.pickupClock + 1e-8 >= game.config.interactionInterval) {
        game._act(p, pickup);
        this.pickupClock = 0;
        action = pickup;
      }
    }

    if (!action) {
      game.interaction = null;
      game._actionClock = 0;

      return;
    }

    const picking = action.kind === 'harvest' || action.kind === 'output';

    game.interaction = {
      stationId: action.s.id,
      kind: action.kind,
      name: action.name,
      description: action.description,
      progress: Math.min(
        1,
        (picking ? this.pickupClock : game._actionClock) / game.config.interactionInterval,
      ),
      blocked: !action.can,
      x: action.point.x,
      z: action.point.z,
    };
  }
}
