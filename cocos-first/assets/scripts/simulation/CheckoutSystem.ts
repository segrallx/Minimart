import type { SimulationContext, Station } from './SimulationTypes.ts';
import { distance, clamp } from './SimulationMath.ts';

/** 独立于渲染器和引擎的打包付款状态机。 */
export class CheckoutSystem {
  game: SimulationContext;

  /** 接入共享模拟状态，将打包付款流程与引擎表现解耦。 */
  constructor(game: SimulationContext) {
    this.game = game;
  }

  /** 仅在柜台启用且队首顾客实际到达排队槽时允许开始服务。 */
  cashierReady(s: Station) {
    const game = this.game;

    return (
      s?.active &&
      game.state.customers.find(
        /** 确认队首仍在排队并进入首槽容差范围，避免远处顾客提前结账。 */ (c) =>
          c.id === s.queue[0] && c.phase === 'queue' && distance(c, s.queueSlots[0]) < 0.3,
      )
    );
  }

  /** 幂等启动一次打包付款流程；开始后无需玩家持续站在收银垫上。 */
  pay(s: Station, operatorId?: string) {
    const game = this.game;

    // 开始服务是幂等的；原始 BoxController 启动后会独立完成，
    // 玩家离开收银垫不会中断已开始的流程。
    if (!s?.active) return false;

    if (s.checkout) return true;

    const c = game._cashierReady(s);

    if (!c || !c.basket.length) return false;

    const operator =
      operatorId &&
      game.state.workers.find(
        /** 启动时锁定实际操作员工，完成时不按附近角色猜归属。 */
        (worker) => worker.id === operatorId,
      );

    if (operator && game.workerFatigueSystem?.isResting(operator)) return false;

    const items = [...c.basket],
      total = items.reduce(
        /** 按本次购物篮商品的原价累计应付金额。 */ (sum, p) => sum + game.product(p).price,
        0,
      );

    s.checkout = {
      customerId: c.id,
      phase: 'appearing',
      timer: 0,
      duration: 0.25,
      packed: 0,
      items,
      total,
      startedAt: game.state.time,
      lastPackedAt: null,
      lastProduct: null,
      transfers: [],
      cashLanded: false,
      paymentRecorded: false,
      multiplier: 1,
      packingRate: 0.30000001192092896,
    };

    if (operator && game.workerFatigueSystem?.definition) {
      s.checkout.operatorId = operator.id;
      s.checkout.fatigueCycleId = `checkout:${s.id}:${c.id}:${game.state.time}`;
    }

    s.progress = 0;
    c.phase = 'checkout';
    c.path = [];
    c.yaw = Math.atan2(s.x - c.x, s.z - c.z);
    c.checkoutPhase = 'appearing';
    c.checkoutPacked = 0;
    c.checkoutLastPackedAt = null;
    c.angry = false;

    game._emit('checkout-start', '开始打包', {
      customerId: c.id,
      stationId: s.id,
      amount: total,
    });

    return true;
  }

  /** 按原始阶段时长推进打包、取篮和付钱，钞票落地后才进入可拾取堆。 */
  updateCheckouts(dt: number) {
    const game = this.game;

    for (const s of game.state.stations) {
      const co = s.checkout;

      if (!co) continue;

      const c = game.state.customers.find(
        /** 找到本次结账绑定的顾客，避免队列变化串用其他顾客。 */ (c) => c.id === co.customerId,
      );

      if (!c) {
        s.queue = s.queue.filter(
          /** 剔除已消失顾客的队列记录，释放中断的结账。 */ (id) => id !== co.customerId,
        );

        s.checkout = null;
        s.progress = 0;
        continue;
      }

      co.timer = Math.fround(co.timer + dt);
      const totalDuration = 0.25 + (co.items.length + 1) * co.packingRate + 0.75 + 0.5 + 0.5 + 0.5;

      s.progress = clamp((game.state.time - co.startedAt) / totalDuration, 0, 1);

      const phase = /** 切换结账阶段并重置计时，同时同步顾客供动画读取的阶段。 */ (
        name,
        duration,
      ) => {
        co.phase = name;
        co.timer = 0;
        co.duration = duration;
        c.checkoutPhase = name;
      };

      if (co.phase === 'cash-flight') {
        // CustomerGiveCash 的可见轨迹在 0.35 秒后到达 GiveObject。
        // 只有落地钞票进入拾取堆，不再追加额外延迟。
        if (!co.cashLanded && co.timer + 1e-7 >= 0.3499999940395355) {
          co.cashLanded = true;
          game._spawnCash(co.total, s);
        }

        if (co.timer + 1e-7 >= 0.5) {
          s.queue = s.queue.filter(
            /** 付款飞行结束后移除本次顾客，允许下一位进入服务。 */ (id) => id !== c.id,
          );

          s.checkout = null;
          s.progress = 0;
          c.checkoutPhase = 'complete';

          const operator =
            co.operatorId &&
            game.state.workers.find(
              /** 只给本单开始时保存的实际员工计一轮，玩家代办不占员工额度。 */
              (worker) => worker.id === co.operatorId,
            );

          if (operator) game.workerFatigueSystem?.recordCycle(operator, co.fatigueCycleId);

          game._emit('checkout-complete', '打包付款完成', {
            customerId: c.id,
            stationId: s.id,
          });
        }

        continue;
      }

      if (co.timer + 1e-7 < co.duration) continue;

      if (co.phase === 'appearing') {
        phase('packing', co.packingRate / co.multiplier);
      } else if (co.phase === 'packing') {
        if (co.packed < co.items.length) {
          const index = co.items.length - 1 - co.packed,
            product = co.items[index];

          co.packed++;
          co.lastPackedAt = game.state.time;
          co.lastProduct = product;

          co.transfers.push({
            product,
            index,
            startedAt: game.state.time,
            duration: 0.5 / co.multiplier,
          });

          c.checkoutPacked = co.packed;
          c.checkoutLastPackedAt = co.lastPackedAt;
          c.checkoutLastProduct = product;
          co.timer = 0;

          game._emit('checkout-item', '商品装入购物篮', {
            customerId: c.id,
            stationId: s.id,
            product,
            index,
            from: c,
            to: s,
          });
        } else {
          phase('closing', 0.75);

          game._emit('checkout-close', '购物篮打包完成', {
            customerId: c.id,
            stationId: s.id,
          });
        }
      } else if (co.phase === 'closing') {
        phase('pickup', 0.5);
      } else if (co.phase === 'pickup') {
        phase('payment-wait', 0.5);
      } else if (co.phase === 'payment-wait') {
        co.paymentRecorded = true;
        co.cashFlightStartedAt = game.state.time;

        co.cashFrom = {
          x: c.x,
          y: 3,
          z: c.z,
        };

        game.state.served++;
        game.customerAI.completeDemand(c);

        if (!c.demandUnachievable && !c.demandToHelpPlayers) game.state.currentDemandIndex++;

        game.state.checkoutRevenue += co.total;
        c.phase = 'exit';
        c.exitStartedAt = game.state.time;
        game._go(c, game._exitPoint(c));
        phase('cash-flight', 0.5);

        game._emit('sale', `结账 ${co.total}`, {
          amount: co.total,
          from: c,
          to: s,
        });
      }
    }
  }
}
