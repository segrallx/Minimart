import type { SimulationContext, Station } from './SimulationTypes.ts';
import { P, distance } from './SimulationMath.ts';

/** 独立于渲染器和引擎的现金生成、布局与领取规则。 */
export class CashSystem {
  game: SimulationContext;

  /** 接入共享模拟状态，使现金规则独立于渲染和引擎。 */
  constructor(game: SimulationContext) {
    this.game = game;
  }

  /** 按柜台当前出钞槽和叠层方向重新排列剩余钞票，保留可编辑设施的布局。 */
  cashSlotLayout(cashier: Station) {
    const game = this.game;
    const slots = cashier.cashOutputSlots || [];

    if (!slots.length) return;

    const coins = game.state.cashPickups.filter(
      /** 仅提取当前柜台的钞票，避免不同柜台的堆叠相互影响。 */ (coin) =>
        coin.cashierId === cashier.id,
    );

    coins.forEach(
      /** 按列表次序分配出钞槽及层数，并同步供表现层使用的槽位标识。 */ (coin, index) => {
        const slot = slots[index % slots.length];

        const layer = Math.floor(index / slots.length),
          step = cashier.cashStackStep || {
            x: 0,
            y: 0.18,
            z: 0,
          };

        coin.x = slot.x + layer * step.x;
        coin.z = slot.z + layer * step.z;
        coin.y = slot.y + layer * step.y;
        coin.slotId = slot.id;
        coin.slotIndex = index % slots.length;
        coin.stackIndex = Math.floor(index / slots.length);
      },
    );
  }

  /** 把销售金额向下取整拆成一元钞票并发出落地事件，拾取前不计入钱包。 */
  spawnCash(amount: number, cashier: Station) {
    const game = this.game;

    if (amount <= 0) return;

    for (let unit = 0; unit < Math.floor(amount); unit++) {
      const coin = {
        id: `coin${game._nextCoinId++}`,
        x: cashier.x,
        y: 2.45,
        z: cashier.z,
        value: 1,
        age: 0,
        cashierId: cashier.id,
      };

      game.state.cashPickups.push(coin);
      game._cashSlotLayout(cashier);

      game._emit('coin-spawn', '金币落地', {
        amount: coin.value,
        value: coin.value,
        coinId: coin.id,
        coin: { ...coin },
        from: {
          x: cashier.x,
          y: coin.y,
          z: cashier.z,
        },
        to: {
          x: coin.x,
          y: coin.y,
          z: coin.z,
        },
      });
    }
  }

  /** 以原始箱形触发区和玩家胶囊半径判定初始现金接触，包含边界容差。 */
  insideInitialCashTrigger(player: any, cash: any) {
    const game = this.game;

    // APK 中 BoxCollider 为 16x8x16，玩家物理 CapsuleCollider 半径为 1。
    // 地面高度下两者的 Y 范围相交，水平接触范围因此为圆角矩形。
    const dx = Math.max(0, Math.abs(player.x - cash.x) - 8),
      dz = Math.max(0, Math.abs(player.z - cash.z) - 8);

    return dx * dx + dz * dz <= 1 + 1e-9;
  }

  /** 立即领取所有已接触的初始现金，并保留独立的领取统计和表现事件。 */
  updateInitialCash(dt: number) {
    const game = this.game;

    // HumanPickUpInitialCash 会立即累计每份金额，内部没有领取冷却。
    for (const cash of [...game.state.initialCash]) {
      if (!game._insideInitialCashTrigger(game.state.player, cash)) continue;

      game.state.initialCash.splice(game.state.initialCash.indexOf(cash), 1);
      game.state.money += cash.value;

      game.state.stats.initialCashCollected =
        (game.state.stats.initialCashCollected || 0) + cash.value;

      game._emit('initial-cash-collected', `+${cash.value}`, {
        amount: cash.value,
        cashId: cash.id,
        cash: { ...cash },
        from: {
          x: cash.x,
          y: cash.y,
          z: cash.z,
        },
        to: {
          x: game.state.player.x,
          y: 2.4,
          z: game.state.player.z,
          yaw: game.state.player.yaw,
          rootY: game.state.player.y ?? 0,
        },
      });
    }
  }

  /** 优先检测编辑后的凸多边形收钱区，旧数据则使用柜台相对矩形范围。 */
  insideCashPickupTrigger(player: any, cashierId: string) {
    const game = this.game;

    const station = game.station(cashierId),
      area = station?.cashPickupArea;

    if (station && game.levelDefinition.interactionAreas?.[station.id]?.cash) {
      const contact = game.playerInteractions.nativeContact(player, station, 'cash');

      if (contact !== null) return contact;
    }

    if (area?.length) {
      if (
        player.x <
          Math.min(...area.map(/** 提取收钱区域的横坐标以确定左边界。 */ (p) => p.x)) - 1e-7 ||
        player.x >
          Math.max(...area.map(/** 提取收钱区域的横坐标以确定右边界。 */ (p) => p.x)) + 1e-7 ||
        player.z <
          Math.min(...area.map(/** 提取收钱区域的纵深坐标以确定近侧边界。 */ (p) => p.z)) - 1e-7 ||
        player.z >
          Math.max(...area.map(/** 提取收钱区域的纵深坐标以确定远侧边界。 */ (p) => p.z)) + 1e-7
      )
        return false;

      let sign = 0;

      for (let i = 0; i < area.length; i++) {
        const a = area[i],
          b = area[(i + 1) % area.length],
          cross = (b.x - a.x) * (player.z - a.z) - (b.z - a.z) * (player.x - a.x);

        if (Math.abs(cross) < 1e-7) continue;

        const next = Math.sign(cross);

        if (sign && sign !== next) return false;

        sign = next;
      }

      return true;
    }

    const center = P((station?.x || 0) - 3.25, (station?.z || 0) - 1);

    return Math.abs(player.x - center.x) <= 8.25 && Math.abs(player.z - center.z) <= 5;
  }

  /** 按原始钞票数量阈值逐柜台领取；同一模拟帧仅取一批，小钞堆使用持久化截止时间。 */
  updateCashPickups(dt: number) {
    const game = this.game;

    for (const coin of game.state.cashPickups) coin.age += dt;

    const player = game.state.player;
    const contacts = new Map<string, boolean>();

    const eligible = game.state.cashPickups
      .filter(
        /** 同一轮只按柜台检测一次接触；每枚仍独立判断成熟时间，下一轮立即重查玩家位置。 */
        (coin) => {
          if (!(coin.age >= game.config.coinPickupDelay)) return false;

          if (!contacts.has(coin.cashierId))
            contacts.set(coin.cashierId, game._insideCashPickupTrigger(player, coin.cashierId));

          return contacts.get(coin.cashierId)!;
        },
      )
      .sort(
        /** 优先处理距离玩家较近的钞票所属柜台，不改变柜台内部的后进先出顺序。 */ (a, b) =>
          distance(player, a) - distance(player, b),
      );

    const cashierIds = Array.from(
      new Set<string>(
        eligible.map(
          /** 提取可领取柜台标识，供去重后逐柜台应用领取节拍。 */ (coin) => coin.cashierId,
        ),
      ),
    );

    let collected = false;

    for (const cashierId of cashierIds) {
      const cashier = game.station(cashierId);

      if (!cashier) continue;

      const notes = game.state.cashPickups.filter(
        /** 统计当前柜台已成熟的整堆钞票，用于原始数量阈值和批量领取。 */ (coin) =>
          coin.cashierId === cashierId && coin.age >= game.config.coinPickupDelay,
      );

      const now = game.state.time;

      // MatCashOutputController.GetCash @0x2089ff0 用 frameCount 限制每个出钞点。
      // 确定性模拟以当前游戏时间标记帧，同一时刻重复调用不能再次取一批。
      // 小钞堆的绝对领取截止时间保存在柜台上，离开触发区或读档也不会重置。
      if (!notes.length || cashier.cashPickupFrameTime === now) continue;

      if (notes.length <= 9) {
        const nextAt = cashier.cashPickupNextAt || 0;

        if (now + 1e-7 < nextAt) continue;

        cashier.cashPickupNextAt = now + Math.fround(game.config.cashPickupSmallInterval ?? 0.1);
      }

      cashier.cashPickupFrameTime = now;
      // 原始默认新钞分支中，10..20 张跳过小钞堆计时，至少 21 张时取两张。
      // GetCash 从 list.Count-1 倒序领取，并不按单张钞票距离选择。
      const batch = notes.slice(-(notes.length >= 21 ? 2 : 1)).reverse();

      for (const coin of batch) {
        game.state.cashPickups.splice(game.state.cashPickups.indexOf(coin), 1);
        game.state.money += coin.value;
        game.state.earned += coin.value;
        game.state.stats.coinCollected += coin.value;
        collected = true;

        game._emit('coin-collected', `+${coin.value}`, {
          amount: coin.value,
          value: coin.value,
          coinId: coin.id,
          coin: { ...coin },
          from: {
            x: coin.x,
            y: coin.y,
            z: coin.z,
          },
          to: {
            x: player.x,
            y: 2.4,
            z: player.z,
            yaw: player.yaw,
            rootY: player.y ?? 0,
          },
        });
      }

      game._cashSlotLayout(cashier);
    }

    if (!collected) return;

    if (
      !game.levelDefinition.continuousOperation &&
      game.state.unlockedStages.includes(game.levelDefinition.completionStageId || 'nextMart') &&
      !game.state.completed
    ) {
      game.state.completed = true;
      game._emit('complete', '目标达成，继续经营吧！');
    }
  }
}
