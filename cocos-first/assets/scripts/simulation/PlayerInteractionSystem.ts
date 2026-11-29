import type { SimulationContext } from './SimulationTypes.ts';
import { distance } from './SimulationMath.ts';

/** 独立于渲染器和引擎的玩家移动与站点交互规则。 */
export class PlayerInteractionSystem {
  game: SimulationContext;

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
        distance(actor, s.usePoint) <= game.config.interactRange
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

  /** 选择最高优先级操作并按站点和操作重置计时，结账立即启动、搬运按间隔执行。 */
  interact(dt: number) {
    const game = this.game,
      p = game.state.player;

    const action = game._actions(p)[0];

    if (action) {
      const same =
        game.interaction?.stationId === action.s.id && game.interaction?.kind === action.kind;

      if (!same) game._actionClock = 0;

      if (action.can) {
        if (action.kind === 'cashier') {
          game._act(p, action);
          game._actionClock = 0;
        } else {
          game._actionClock += dt;

          if (game._actionClock >= game.config.interactionInterval) {
            game._act(p, action);
            game._actionClock = 0;
          }
        }
      } else game._actionClock = 0;

      game.interaction = {
        stationId: action.s.id,
        kind: action.kind,
        name: action.name,
        description: action.description,
        progress: game._actionClock / game.config.interactionInterval,
        blocked: !action.can,
        x: action.point.x,
        z: action.point.z,
      };
    } else {
      game.interaction = null;
      game._actionClock = 0;
    }
  }
}
