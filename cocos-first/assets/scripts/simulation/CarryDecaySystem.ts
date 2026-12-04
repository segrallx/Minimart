import { isCurrencyInventoryProduct } from './InventoryRules.ts';
import type { Point, SimulationContext } from './SimulationTypes.ts';

/** 货物背负寿命按模拟时间计算，金币不参与闪烁和超时损失。 */
export interface CarryDecayDefinition {
  holdSeconds: number;
  warningSeconds: number;
  /** 兼容旧作者配置；整堆到期不再按此间隔逐件扣除。 */
  dropInterval: number;
  /** 整堆同时下落并消失的短表现时长，不创建可拾回库存。 */
  dropLifetime: number;
}

/** 同一时刻收到的同类货物成批保存，不为钱包金币建立年龄记录。 */
export interface CarryDecayLot {
  id: number;
  product: string;
  count: number;
  receivedAt: number;
}

/** 背包仍是数量真值；保存货物年龄和损失，旧金币损失账目只为兼容保留。 */
export interface CarryDecayState {
  version: 1;
  nextId: number;
  lots: CarryDecayLot[];
  lastDropAt: number | null;
  lostMoney: number;
  lostProducts: Record<string, number>;
}

/** 表现层按商品与背包索引闪烁；cash兼容既有调用且始终为零。 */
export interface CarryDecayWarning {
  cash: number;
  products: Record<string, number>;
  itemIndices: number[];
}

/** 背负最早货物满三十秒后整堆闪烁三秒，到期一次掉落全部非货币货物。 */
export const DEFAULT_CARRY_DECAY: CarryDecayDefinition = {
  holdSeconds: 30,
  warningSeconds: 3,
  dropInterval: 1.5,
  dropLifetime: 1.2,
};

/** 拒绝无限、负数和无效旧间隔，确保警告及整堆下落时长可可靠计算。 */
export function validateCarryDecayDefinition(definition: CarryDecayDefinition): void {
  for (const key of ['holdSeconds', 'dropInterval', 'dropLifetime'] as const) {
    if (!Number.isFinite(definition[key]) || definition[key] <= 0)
      throw new Error('背负掉落配置 ' + key + ' 必须为有限正数');
  }

  if (!Number.isFinite(definition.warningSeconds) || definition.warningSeconds < 0)
    throw new Error('背负掉落配置 warningSeconds 必须为有限非负数');
}

/** 将整数计数约束在非负范围，迁移旧档时不以无效账目增减真实钱物。 */
function nonnegativeInteger(value: unknown): number {
  return Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : 0;
}

/** 保留货物取得批次以对账，最早仍背负货物到期时整堆一次掉落，金币永不参与。 */
export class CarryDecaySystem {
  readonly game: SimulationContext;
  private normalizedState: CarryDecayState | undefined;

  /** 配置缺省时完全禁用，旧还原关不会增加计时或改变背包和现金行为。 */
  constructor(game: SimulationContext) {
    this.game = game;

    if (this.definition) validateCarryDecayDefinition(this.definition);
  }

  /** 只读取关卡显式启用的规则，通用模块不猜测关卡名或商品类型。 */
  get definition(): CarryDecayDefinition | undefined {
    const configured = (
      this.game.levelDefinition as unknown as { carryDecay?: CarryDecayDefinition | false }
    ).carryDecay;

    return configured || undefined;
  }

  /** 旧档首次接入创建空年龄表，随后以当前模拟时刻给全部现有背负完整宽限。 */
  get state(): CarryDecayState | undefined {
    if (!this.definition || !this.game.state) return undefined;

    let stored = this.game.state.carryDecay as CarryDecayState | undefined;

    if (!stored || stored.version !== 1 || !Array.isArray(stored.lots)) {
      stored = {
        version: 1,
        nextId: 1,
        lots: [],
        lastDropAt: null,
        lostMoney: 0,
        lostProducts: {},
      };

      this.game.state.carryDecay = stored;
    }

    if (this.normalizedState !== stored) {
      this.normalize(stored);
      this.normalizedState = stored;
    }

    return stored;
  }

  /** 正式首章未开棉田时保护启动布；只移除计龄资格，不补发实物或改变其他关卡。 */
  private preservesProduct(product: string): boolean {
    return (
      isCurrencyInventoryProduct(product, this.game.products || {}) ||
      (product === 'cloth' &&
        this.game.levelDefinition.datasetRoot === 'mm/unity-egypt1201-video' &&
        !this.game.state.unlockedStages?.includes('build-142'))
    );
  }

  /** 载入一次后清理无效年龄记录，但不替玩家生成、删除或补发真实钱物。 */
  private normalize(state: CarryDecayState): void {
    const now = this.game.state.time;

    state.lots = state.lots
      .filter(
        /** 货币、开田前启动布和无效批次不计龄；只清记录，不退款或补货。 */
        (lot) =>
          lot &&
          typeof lot.product === 'string' &&
          lot.product.length > 0 &&
          !this.preservesProduct(lot.product) &&
          Number.isSafeInteger(lot.count) &&
          lot.count > 0,
      )
      .map(
        /** 未来或无效时刻按本次载入时间处理，不让损坏存档立即清空背包。 */
        (lot, index) => ({
          id: nonnegativeInteger(lot.id) || index + 1,
          product: lot.product,
          count: lot.count,
          receivedAt:
            Number.isFinite(lot.receivedAt) && lot.receivedAt <= now ? lot.receivedAt : now,
        }),
      )
      .sort(
        /** 同类支出先消耗最老批次，重载不会用数组排序绕过原来的背负年龄。 */
        (a, b) => a.receivedAt - b.receivedAt || a.id - b.id,
      );

    state.nextId = Math.max(
      nonnegativeInteger(state.nextId),
      1,
      ...state.lots.map(/** 未来新批次不复用旧的业务编号。 */ (lot) => lot.id + 1),
    );

    state.lastDropAt =
      Number.isFinite(state.lastDropAt) && state.lastDropAt! <= now ? state.lastDropAt : null;

    state.lostMoney = nonnegativeInteger(state.lostMoney);
    const lostProducts = state.lostProducts || {};

    state.lostProducts = {};

    for (const [product, count] of Object.entries(lostProducts))
      state.lostProducts[product] = nonnegativeInteger(count);
  }

  /** 每个业务事件提交数量变更后立即对账，区分同帧一进一出，不能只观察帧末净变化。 */
  observeEvent(): void {
    this.reconcile();
  }

  /** 只按真实货物对齐批次数量，正常交付优先移除同商品最老的计时单位。 */
  reconcile(): void {
    const state = this.state;

    if (!state) return;

    const actual = new Map<string, number>();
    const player = this.game.state.player;

    for (const product of player.inventory || []) {
      if (!this.preservesProduct(product)) actual.set(product, (actual.get(product) || 0) + 1);
    }

    state.lots = state.lots.filter(
      /** 每帧清除被保护货物的旧年龄，开田后重新取得完整宽限，不动实物和历史损失。 */
      (lot) => !this.preservesProduct(lot.product),
    );

    const tracked = new Map<string, number>();

    for (const lot of state.lots)
      tracked.set(lot.product, (tracked.get(lot.product) || 0) + lot.count);

    // Creator松散转换将for-of按数组处理，显式物化迭代器才能保留全部批次。
    for (const [product, count] of Array.from(tracked.entries())) {
      let consumed = count - (actual.get(product) || 0);

      if (consumed <= 0) continue;

      for (const lot of state.lots) {
        if (lot.product !== product || !lot.count) continue;

        const removed = Math.min(consumed, lot.count);

        lot.count -= removed;
        consumed -= removed;

        if (!consumed) break;
      }
    }

    state.lots = state.lots.filter(
      /** 已正常花费或交付的空批次不再参与警告。 */ (lot) => lot.count,
    );

    for (const [product, count] of Array.from(actual.entries())) {
      const received = count - (tracked.get(product) || 0);

      if (received <= 0) continue;

      const last = state.lots[state.lots.length - 1];

      if (last?.product === product && last.receivedAt === this.game.state.time)
        last.count += received;
      else
        state.lots.push({
          id: state.nextId++,
          product,
          count: received,
          receivedAt: this.game.state.time,
        });
    }
  }

  /** 仍背负的最早货物开始警告后整堆一起闪，新拿货物不延长旧货的闪烁截止时间。 */
  get warning(): CarryDecayWarning {
    this.reconcile();
    const result: CarryDecayWarning = { cash: 0, products: {}, itemIndices: [] };
    const state = this.state;
    const definition = this.definition;
    const oldest = state?.lots[0];

    if (
      !oldest ||
      !definition ||
      this.game.state.time - oldest.receivedAt + 1e-8 < definition.holdSeconds
    )
      return result;

    for (const [index, product] of Array.from(this.game.state.player.inventory.entries())) {
      if (this.preservesProduct(product)) continue;

      result.itemIndices.push(index);
      result.products[product] = (result.products[product] || 0) + 1;
    }

    return result;
  }

  /** 最早仍背负货物满三十加三秒便原子清空整堆；长帧与重复更新也只发一次批量事件。 */
  update(_dt: number): void {
    if (this.game.state?.paused) return;

    this.reconcile();
    const state = this.state;
    const definition = this.definition;
    const oldest = state?.lots[0];

    if (!state || !definition || !oldest) return;

    if (
      this.game.state.time - oldest.receivedAt + 1e-8 <
      definition.holdSeconds + definition.warningSeconds
    )
      return;

    this.dropPile(state, oldest.receivedAt);
  }

  /** 一次提交所有非货币货槽及损失账目，再发单个整堆下落事件，表现不能反向改变库存。 */
  private dropPile(state: CarryDecayState, oldestReceivedAt: number): void {
    const player = this.game.state.player;
    const inventory = [...player.inventory];

    const items = inventory.flatMap(
      /** 槽位来自扣量前真实背包，货币及未开田启动布不参与整堆下落。 */
      (product, sourceIndex) => (this.preservesProduct(product) ? [] : [{ product, sourceIndex }]),
    );

    if (!items.length) return;

    const products: Record<string, number> = {};

    for (const { product } of items) {
      products[product] = (products[product] || 0) + 1;
      state.lostProducts[product] = (state.lostProducts[product] || 0) + 1;
    }

    player.inventory = inventory.filter(
      /** 钱包、货币物件及开田前启动布完整保留，不把受保护物件当作到期货物。 */
      (product) => this.preservesProduct(product),
    );

    state.lots = [];
    state.lastDropAt = this.game.state.time;
    const dropId = 'carry-drop-' + state.nextId++;
    const yaw = player.yaw || 0;

    let groundPoint: Point = {
      x: player.x + Math.cos(yaw) * 0.65,
      z: player.z - Math.sin(yaw) * 0.65,
    };

    if (this.game.isWalkable && !this.game.isWalkable(groundPoint.x, groundPoint.z))
      groundPoint = { x: player.x, z: player.z };

    groundPoint.y = this.game.groundSurfaces?.heightAt(groundPoint) ?? player.y ?? 0;

    this.game._emit('carry-decay-drop', '背负货物整堆掉落', {
      dropId,
      amount: items.length,
      products,
      items,
      age: this.game.state.time - oldestReceivedAt,
      lifetime: this.definition!.dropLifetime,
      from: { id: player.id, x: player.x, y: player.y || 0, z: player.z, yaw, inventory },
      groundPoint,
    });
  }
}
