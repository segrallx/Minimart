import type { SimulationContext } from './SimulationTypes.ts';

/** 货物背负寿命按模拟时间计算，金币不参与闪烁和超时损失。 */
export interface CarryDecayDefinition {
  holdSeconds: number;
  warningSeconds: number;
  dropInterval: number;
  /** 兼容旧作者配置和存档；货物现已直接消失，不再使用落地表现寿命。 */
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

/** 新关统一使用宽限三十秒、闪烁三秒、每一点五秒掉落一份的基础节奏。 */
export const DEFAULT_CARRY_DECAY: CarryDecayDefinition = {
  holdSeconds: 30,
  warningSeconds: 3,
  dropInterval: 1.5,
  dropLifetime: 1.2,
};

/** 拒绝无限、负数和零间隔，避免失效计时或单帧清空整包物品。 */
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

/** 跟踪玩家货物的独立批次年龄，到期只扣一件货物，钱包金币永不参与。 */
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

  /** 载入一次后清理无效年龄记录，但不替玩家生成、删除或补发真实钱物。 */
  private normalize(state: CarryDecayState): void {
    const now = this.game.state.time;

    state.lots = state.lots
      .filter(
        /** 旧现金批次和无效记录不再计时；删除年龄记录不会退款或改变钱包。 */
        (lot) =>
          lot &&
          typeof lot.product === 'string' &&
          lot.product.length > 0 &&
          lot.product !== 'cash' &&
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
      if (product !== 'cash') actual.set(product, (actual.get(product) || 0) + 1);
    }

    state.lots = state.lots.filter(
      /** 即使运行中接入旧快照，也只删除现金年龄，不动历史损失及真实钱包。 */
      (lot) => lot.product !== 'cash',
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

  /** 警告从各自取得后三十秒开始，后拿的新物品不会跟随旧物一起闪烁。 */
  get warning(): CarryDecayWarning {
    this.reconcile();
    const result: CarryDecayWarning = { cash: 0, products: {}, itemIndices: [] };
    const state = this.state;
    const definition = this.definition;

    if (!state || !definition) return result;

    for (const lot of state.lots) {
      if (this.game.state.time - lot.receivedAt + 1e-8 < definition.holdSeconds) continue;

      result.products[lot.product] = (result.products[lot.product] || 0) + lot.count;
    }

    const remaining = { ...result.products };

    for (const [index, product] of Array.from(this.game.state.player.inventory.entries())) {
      if (!(remaining[product] > 0)) continue;

      result.itemIndices.push(index);
      remaining[product]--;
    }

    return result;
  }

  /** 同一模拟时刻只允许间歇掉一份，长帧或恢复旧档不能把到期背负瞬间全部清空。 */
  update(_dt: number): void {
    if (this.game.state?.paused) return;

    this.reconcile();
    const state = this.state;
    const definition = this.definition;

    if (!state || !definition) return;

    const now = this.game.state.time;

    if (state.lastDropAt !== null && now - state.lastDropAt + 1e-8 < definition.dropInterval)
      return;

    const lot = state.lots.find(
      /** 批次按取得时刻排列，只从已经完成闪烁宽限的最老实物中扣除。 */
      (entry) =>
        now - entry.receivedAt + 1e-8 >= definition.holdSeconds + definition.warningSeconds,
    );

    if (!lot) return;

    this.drop(state, lot);
  }

  /** 原子扣除到期货物并记损失，通知界面移除背负，不生成地面实体或可拾回库存。 */
  private drop(state: CarryDecayState, lot: CarryDecayLot): void {
    const player = this.game.state.player;
    const product = lot.product;
    const sourceIndex = product === 'cash' ? -1 : player.inventory.indexOf(product);

    if (sourceIndex < 0) {
      this.reconcile();

      return;
    }

    player.inventory.splice(sourceIndex, 1);
    state.lostProducts[product] = (state.lostProducts[product] || 0) + 1;
    lot.count--;

    state.lots = state.lots.filter(
      /** 已消失的批次立即释放，读档不会再次扣同一件货物。 */ (entry) => entry.count,
    );

    state.lastDropAt = this.game.state.time;

    this.game._emit('carry-decay-drop', '背负物品消失', {
      dropId: 'carry-drop-' + state.nextId++,
      product,
      amount: 1,
      sourceIndex,
      age: this.game.state.time - lot.receivedAt,
      immediateDisappear: true,
    });
  }
}
