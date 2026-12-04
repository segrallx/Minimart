import type { Actor, Point, SimulationContext, Station } from './SimulationTypes.ts';
import { distance } from './SimulationMath.ts';
import { effectivePlayerSpeed } from '../BalanceRules.ts';

/** 每章复用自己的已保存入口和现金设施，章节锁定时不能成为随机出生候选。 */
export interface ThiefRegionDefinition {
  id: string;
  requiresStage?: string;
  spawnPoint: Point;
  entryPoint: Point;
  exitPoint: Point;
  cashierIds: string[];
  patrolBounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}

/** 小偷只从已落地的真实收益中取币，入口与活动边界由 Creator 作者节点编译。 */
export interface ThiefDefinition {
  regions?: ThiefRegionDefinition[];
  spawnPoint: Point;
  entryPoint: Point;
  stealPoint?: Point;
  patrolBounds?: { minX: number; maxX: number; minZ: number; maxZ: number };
  firstSpawnSeconds?: number;
  respawnMinSeconds?: number;
  respawnMaxSeconds?: number;
  maxLoot?: number;
  stealInterval?: number;
  wanderSeconds?: number;
  surpriseSeconds?: number;
  fleeSeconds?: number;
  noticeRadius?: number;
  catchRadius?: number;
  dropInterval?: number;
  pickupRadius?: number;
  pickupInterval?: number;
  walkSpeed?: number;
  fleeSpeed?: number;
  requiredStageId?: string;
  requiredJobId?: string;
}

/** 作者面板、纯模拟与验收共同采用同一默认节拍，防止重新初建时各自复制不同数值。 */
export const THIEF_DEFAULTS = {
  firstSpawnSeconds: 55,
  respawnMinSeconds: 45,
  respawnMaxSeconds: 65,
  maxLoot: 20,
  stealInterval: 0.12,
  wanderSeconds: 12,
  surpriseSeconds: 0.4,
  fleeSeconds: 10,
  noticeRadius: 6,
  catchRadius: 1.8,
  dropInterval: 0.8,
  pickupRadius: 3,
  pickupInterval: 0.1,
  walkSpeed: 10,
} as const;

/** 不把入场、取币和追逐混成一个计时器；重载保持当前路线和原截止时间。 */
export interface ThiefActor extends Actor {
  role: 'thief';
  regionId?: string;
  exitPoint?: Point;
  exiting?: boolean;
  phase: 'enter' | 'steal' | 'wander' | 'surprised' | 'flee';
  money: number;
  cashierId: string;
  phaseAt: number;
  entryPassed: boolean;
  nextStealAt: number;
  nextDropAt: number;
  surprisedUntil: number;
  fleeStartedAt: number;
}

/** 总量统计只用于核对风险与损失，拾回款仍复用玩家唯一的钱包和领取记录。 */
export interface ThiefState {
  nextId: number;
  nextDropId: number;
  nextSpawnAt: number;
  pickupNextAt: number;
  spawned: number;
  stolen: number;
  dropped: number;
  recovered: number;
  escapedLoss: number;
  caught: number;
  escaped: number;
}

/** 拒绝不能追赶的速度、无效入口及不守恒面额，避免错误作者配置生成假金币。 */
export function validateThiefDefinition(definition: ThiefDefinition): void {
  for (const point of [
    definition.spawnPoint,
    definition.entryPoint,
    ...(definition.stealPoint === undefined ? [] : [definition.stealPoint]),
    ...(definition.regions || []).flatMap(
      /** 各章门点必须来自实际作者引用，不能用缺省零坐标替代。 */
      (region) => [region.spawnPoint, region.entryPoint, region.exitPoint],
    ),
  ]) {
    if (
      !point ||
      !Number.isFinite(point.x) ||
      !Number.isFinite(point.z) ||
      (point.y !== undefined && !Number.isFinite(point.y))
    )
      throw new Error('小偷入口、进场和取币点必须是有限作者坐标');
  }

  for (const key of [
    'respawnMinSeconds',
    'respawnMaxSeconds',
    'maxLoot',
    'stealInterval',
    'wanderSeconds',
    'surpriseSeconds',
    'fleeSeconds',
    'noticeRadius',
    'catchRadius',
    'dropInterval',
    'pickupRadius',
    'pickupInterval',
    'walkSpeed',
    'fleeSpeed',
  ] as const) {
    const value = definition[key];

    if (value !== undefined && (!Number.isFinite(value) || value <= 0))
      throw new Error(`小偷 ${key} 必须为有限正数`);
  }

  if (
    definition.firstSpawnSeconds !== undefined &&
    (!Number.isFinite(definition.firstSpawnSeconds) || definition.firstSpawnSeconds < 0)
  )
    throw new Error('小偷首次进场时间必须为有限非负数');

  if (definition.maxLoot !== undefined && !Number.isSafeInteger(definition.maxLoot))
    throw new Error('小偷最大背币数必须为正整数');

  if (
    (definition.respawnMaxSeconds ?? THIEF_DEFAULTS.respawnMaxSeconds) <
    (definition.respawnMinSeconds ?? THIEF_DEFAULTS.respawnMinSeconds)
  )
    throw new Error('小偷再次进场时间上限不能小于下限');

  if (definition.regions) {
    const ids = new Set<string>();

    if (!definition.regions.length) throw new Error('小偷章节入口不能为空数组');

    for (const region of definition.regions) {
      if (!region.id || ids.has(region.id)) throw new Error('小偷章节入口ID必须非空且不重复');

      ids.add(region.id);

      if (!region.patrolBounds) throw new Error('小偷章节必须保存巡游边界');

      if (
        !region.cashierIds?.length ||
        region.cashierIds.some(
          /** 每章必须明确自己的现金设施，避免随机出生后跨章偷取另一现金堆。 */
          (id) => typeof id !== 'string' || !id,
        )
      )
        throw new Error('小偷章节必须引用实际现金设施');
    }
  }

  for (const bounds of [
    definition.patrolBounds,
    ...(definition.regions || []).map(
      /** 每章巡游和逃跑只使用本章实际开放的边界。 */ (region) => region.patrolBounds,
    ),
  ]) {
    if (
      bounds &&
      (!(['minX', 'maxX', 'minZ', 'maxZ'] as const).every(
        /** 不接受漏掉边界字段的部分对象，避免随机生成NaN目标。 */ (key) =>
          Number.isFinite(bounds[key]),
      ) ||
        bounds.minX >= bounds.maxX ||
        bounds.minZ >= bounds.maxZ)
    )
      throw new Error('小偷巡游和逃跑边界必须为有效矩形');
  }
}

/** 真实进入、偷取、受惊、追逐、落币和永久损失共用现有时间、导航与现金数组。 */
export class ThiefSystem {
  readonly game: SimulationContext;

  /** 不持有缓存角色或现金副本，重开及读档直接沿用当前模拟状态。 */
  constructor(game: SimulationContext) {
    this.game = game;

    if (this.definition) validateThiefDefinition(this.definition);
  }

  /** 缺省不为原版关卡添加风险机制，仅读取明确启用的小偷作者配置。 */
  get definition(): ThiefDefinition | undefined {
    return (this.game.levelDefinition as { thief?: ThiefDefinition | false }).thief || undefined;
  }

  /** 首次采用新机制的旧存档获得完整首次等待，不在载入时突然生成小偷。 */
  get state(): ThiefState | undefined {
    if (!this.definition) return undefined;

    const state = this.game.state;

    state.thieves ??= [];

    state.thief ??= {
      nextId: 1,
      nextDropId: 1,
      nextSpawnAt:
        state.time + (this.definition.firstSpawnSeconds ?? THIEF_DEFAULTS.firstSpawnSeconds),
      pickupNextAt: 0,
      spawned: 0,
      stolen: 0,
      dropped: 0,
      recovered: 0,
      escapedLoss: 0,
      caught: 0,
      escaped: 0,
    } satisfies ThiefState;

    return state.thief;
  }

  /** 原片有限开局不被抢走；真实开田和首位员工到位后才允许首次进场。 */
  private readyToSpawn(): boolean {
    const definition = this.definition!;
    const state = this.game.state;

    return (
      state.unlockedStages.includes(definition.requiredStageId ?? 'build-142') &&
      state.hired.includes(definition.requiredJobId ?? 'worker-4')
    );
  }

  /** 只找存在真实柜台的落地收益，不把自己的掉币、玩家钱包或在途付款算成可偷财物。 */
  private targetCashier(region?: ThiefRegionDefinition): Station | undefined {
    const totals = new Map<string, number>();

    for (const coin of this.game.state.cashPickups) {
      if (
        coin.source === 'thief-drop' ||
        !this.game.station(coin.cashierId) ||
        (region &&
          (!region.cashierIds.includes(coin.cashierId) ||
            !this.game.station(coin.cashierId)?.active)) ||
        coin.age < (this.game.config.coinPickupDelay ?? 0.2)
      )
        continue;

      totals.set(coin.cashierId, (totals.get(coin.cashierId) || 0) + coin.value);
    }

    const richest = Array.from(totals.entries()).sort(
      /** 按真实未领余额选择目标，同额时使用稳定标识保证回放可复验。 */
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    )[0];

    return richest && richest[1] > 0 ? this.game.station(richest[0]) : undefined;
  }

  /** 未声明多章入口的旧配置沿用单门；新配置只返回当前已解锁章节。 */
  private availableRegions(): ThiefRegionDefinition[] {
    return (this.definition?.regions || []).filter(
      /** 章节解锁只看真实阶段状态，不因玩家走近或现金堆存在而提前开放。 */
      (region) =>
        !region.requiresStage || this.game.state.unlockedStages.includes(region.requiresStage),
    );
  }

  /** 旧档没有章节标识时按原现金设施归属关联，保留位置、背币和已消耗的追逐时间。 */
  private regionFor(thief: ThiefActor): ThiefRegionDefinition | undefined {
    const regions = this.definition?.regions;

    return thief.regionId
      ? regions?.find(
          /** 已有标识稳定绑定原章，不能读档重新随机章节。 */ (region) =>
            region.id === thief.regionId,
        )
      : regions?.find(
          /** 旧单门小偷按真实偷取目标迁移，不复制余额或生成新角色。 */ (region) =>
            region.cashierIds.includes(thief.cashierId),
        );
  }

  /** 优先采用被偷设施自身的实际领币站位，避免多柜台时在旧祭台隔空取另一柜台的钱。 */
  private stealPoint(thief: ThiefActor): Point | undefined {
    const station = this.game.station(thief.cashierId);

    return (
      station?.cashApproachPoint ||
      station?.cashPoint ||
      this.definition?.stealPoint ||
      station?.usePoint
    );
  }

  /** 每次仅派一位持久角色，从保存的门口站位实际寻路进入，不在金币堆旁瞬移生成。 */
  private spawn(): void {
    const game = this.game;
    const state = this.state!;
    const definition = this.definition!;

    const candidates = definition.regions
      ? this.availableRegions().flatMap(
          /** 仍要求真实可偷收益，空章不生成假金币，候选章节之间均匀随机。 */
          (region) => {
            const cashier = this.targetCashier(region);

            return cashier ? [{ region, cashier }] : [];
          },
        )
      : [{ region: undefined, cashier: this.targetCashier() }];

    const candidate =
      candidates[
        candidates.length > 1
          ? Math.min(candidates.length - 1, Math.floor(game._random() * candidates.length))
          : 0
      ];

    const cashier = candidate?.cashier;
    const region = candidate?.region;

    if (!cashier || game.state.thieves.length) return;

    const thief: ThiefActor = {
      ...(region?.spawnPoint || definition.spawnPoint),
      ...(region ? { regionId: region.id, exitPoint: { ...region.exitPoint } } : {}),
      id: `thief-${state.nextId++}`,
      role: 'thief',
      yaw: 0,
      inventory: [],
      capacity: definition.maxLoot ?? THIEF_DEFAULTS.maxLoot,
      money: 0,
      moving: false,
      phase: 'enter',
      phaseAt: game.state.time,
      cashierId: cashier.id,
      entryPassed: false,
      nextStealAt: 0,
      nextDropAt: 0,
      surprisedUntil: 0,
      fleeStartedAt: 0,
    };

    game.state.thieves.push(thief);
    state.spawned++;
    game._go(thief, region?.entryPoint || definition.entryPoint);

    game._emit('thief-spawn', '小偷从门口溜进来了', {
      thiefId: thief.id,
      regionId: thief.regionId,
      from: { ...thief },
    });
  }

  /** 同一个活动边界用于巡游和逃跑；只接受可站且有路径的点，不横穿墙或隐藏分区。 */
  private chooseTarget(thief: ThiefActor, fleeing: boolean): void {
    const game = this.game;

    const bounds =
      this.regionFor(thief)?.patrolBounds ||
      this.definition!.patrolBounds ||
      game.levelDefinition.navigation.bounds;

    const away = Math.atan2(thief.z - game.state.player.z, thief.x - game.state.player.x);
    let chosen: Point | undefined;
    let score = -Infinity;

    for (let attempt = 0; attempt < 20; attempt++) {
      const angle = fleeing
        ? away + (game._random() - 0.5) * Math.PI * 1.5
        : game._random() * Math.PI * 2;

      const length = 9 + game._random() * 14;

      const point = {
        x: Math.max(bounds.minX + 1, Math.min(bounds.maxX - 1, thief.x + Math.cos(angle) * length)),
        z: Math.max(bounds.minZ + 1, Math.min(bounds.maxZ - 1, thief.z + Math.sin(angle) * length)),
      };

      if (!game.isWalkable(point.x, point.z) || distance(thief, point) < 2) continue;

      const path = game.findPath(thief, point);

      if (!path.length) continue;

      const candidateScore = fleeing ? distance(point, game.state.player) : length;

      if (candidateScore <= score) continue;

      chosen = point;
      score = candidateScore;

      if (!fleeing) break;
    }

    if (chosen) game._go(thief, chosen);
    else {
      thief.path = [];
      thief.target = null;
    }
  }

  /** 每枚盗取都从设施实际现金中扣除，尚未领取的收益不能同时留在堆里和小偷背上。 */
  private steal(thief: ThiefActor): void {
    const game = this.game;
    const point = this.stealPoint(thief);

    if (!point || distance(thief, point) > 0.6) {
      thief.phase = 'enter';
      thief.entryPassed = true;

      if (point) game._go(thief, point);
      else this.remove(thief, false);

      return;
    }

    const coin = game.state.cashPickups.find(
      /** 只从已锁定柜台取一枚，追逐掉币不会被再次盗取造成循环复制。 */
      (entry) =>
        entry.cashierId === thief.cashierId &&
        entry.source !== 'thief-drop' &&
        entry.age >= (game.config.coinPickupDelay ?? 0.2),
    );

    if (!coin || thief.money >= (this.definition!.maxLoot ?? THIEF_DEFAULTS.maxLoot)) {
      thief.phase = 'wander';
      thief.phaseAt = game.state.time;
      this.chooseTarget(thief, false);

      return;
    }

    if (game.state.time + 1e-8 < thief.nextStealAt) return;

    thief.nextStealAt =
      game.state.time + (this.definition!.stealInterval ?? THIEF_DEFAULTS.stealInterval);

    coin.value--;

    if (coin.value <= 0) game.state.cashPickups.splice(game.state.cashPickups.indexOf(coin), 1);

    thief.money++;
    this.state!.stolen++;
    const station = game.station(thief.cashierId);

    if (station) game._cashSlotLayout(station);

    game._emit('thief-steal', '小偷把一枚金币背走了', {
      thiefId: thief.id,
      amount: 1,
      money: thief.money,
      coinId: coin.id,
      from: { x: coin.x, y: coin.y, z: coin.z },
      to: { ...thief },
    });
  }

  /** 受惊先停一小段并显示惊叹，追逐的十秒窗口从正式逃跑开始而不是从进场开始。 */
  private surprise(thief: ThiefActor): void {
    thief.phase = 'surprised';
    thief.phaseAt = this.game.state.time;

    thief.surprisedUntil =
      thief.phaseAt + (this.definition!.surpriseSeconds ?? THIEF_DEFAULTS.surpriseSeconds);

    thief.path = [];
    thief.target = null;
    thief.moving = false;

    this.game._emit('thief-surprised', '糟了，被发现了！', {
      thiefId: thief.id,
      from: { ...thief },
    });
  }

  /** 未被理会的小偷游荡一段后也会离开，避免一名常驻角色堵住后续时不时进场的节奏。 */
  private flee(thief: ThiefActor): void {
    thief.phase = 'flee';
    thief.phaseAt = this.game.state.time;
    thief.fleeStartedAt = this.game.state.time;

    thief.nextDropAt =
      this.game.state.time + (this.definition!.dropInterval ?? THIEF_DEFAULTS.dropInterval);

    this.chooseTarget(thief, true);
  }

  /** 完整提交一批真实掉币后才发送表现；抓获结算可延后事件，避免保存半完成的消失事务。 */
  private drop(thief: ThiefActor, amount: number, emit = true): Record<string, any>[] {
    const game = this.game;
    const state = this.state!;
    const total = Math.min(thief.money, amount);
    const events: Record<string, any>[] = [];

    for (let index = 0; index < total; index++) {
      const angle = (state.nextDropId * 2.399963229728653) % (Math.PI * 2);
      const offset = total > 1 ? 0.35 + (index % 3) * 0.3 : 0.15;

      const candidate = {
        x: thief.x + Math.cos(angle) * offset,
        z: thief.z + Math.sin(angle) * offset,
      };

      const point = game.isWalkable(candidate.x, candidate.z) ? candidate : thief;
      const groundHeight = game.groundSurfaces?.heightAt(point) ?? 0;

      const coin = {
        id: `thief-drop-${state.nextDropId++}`,
        cashierId: 'thief-loot',
        source: 'thief-drop',
        x: point.x,
        y: groundHeight + 0.2,
        z: point.z,
        groundHeight,
        value: 1,
        age: 0,
        droppedAt: game.state.time,
      };

      thief.money--;
      state.dropped++;
      game.state.cashPickups.push(coin);

      events.push({
        thiefId: thief.id,
        sourceIndex: thief.money,
        amount: 1,
        coinId: coin.id,
        coin: { ...coin },
        from: { ...thief },
        to: { x: coin.x, y: coin.y, z: coin.z },
      });
    }

    if (emit) for (const event of events) game._emit('thief-drop', '小偷慌张地掉下一枚金币', event);

    return events;
  }

  /** 原子结算离场；未解锁旧档只归还实偷金币，不冒充抓获、逃单损失或重新赠币。 */
  private remove(thief: ThiefActor, caught: boolean, stageLocked = false): void {
    const game = this.game;
    const state = this.state!;
    const index = game.state.thieves.indexOf(thief);

    if (index < 0) return;

    const loss = caught || stageLocked ? 0 : thief.money;
    const from = { ...thief };
    const drops = caught || stageLocked ? this.drop(thief, thief.money, false) : [];

    // 未解锁旧档不篡改历史抓获或逃走账目，返还币仍须玩家实际拾取。
    if (!stageLocked) {
      if (caught) state.caught++;
      else {
        state.escaped++;
        state.escapedLoss += loss;
      }
    }

    thief.money = 0;
    game.state.thieves.splice(index, 1);
    const minimum = this.definition!.respawnMinSeconds ?? THIEF_DEFAULTS.respawnMinSeconds;
    const maximum = this.definition!.respawnMaxSeconds ?? THIEF_DEFAULTS.respawnMaxSeconds;

    state.nextSpawnAt = game.state.time + minimum + game._random() * (maximum - minimum);

    for (const event of drops) game._emit('thief-drop', '小偷慌张地掉下一枚金币', event);

    if (caught) game._emit('thief-caught', '抓到小偷了！剩余金币全部掉落', { thiefId: thief.id });
    else if (!stageLocked) {
      game._emit('thief-smoke', '小偷扔下烟雾弹', { thiefId: thief.id, from });
      game._emit('thief-escaped', '小偷带着剩余金币逃走了', { thiefId: thief.id, amount: loss });
    }

    game._emit(
      'thief-disappeared',
      stageLocked ? '小偷暂时离开了' : caught ? '小偷被抓住' : '烟雾散去，小偷消失',
      {
        thiefId: thief.id,
        id: thief.id,
        from: { x: from.x, y: from.y || 0, z: from.z },
        smoke: !caught && !stageLocked,
        reason: stageLocked ? 'stage-locked' : caught ? 'caught' : 'escaped',
        amount: loss,
      },
    );
  }

  /** 掉币按自己的落地位置、地面高度和节拍领取，不借用远处祭台的收钱触发区。 */
  private collectDrops(): void {
    const game = this.game;
    const state = this.state!;

    if (game.state.time + 1e-8 < state.pickupNextAt) return;

    const player = game.state.player;

    const coin = game.state.cashPickups.find(
      /** 同时核对真实落地延迟及脚底高度，拒绝站在平台上隔层吸走地面追逐金币。 */
      (entry) =>
        entry.source === 'thief-drop' &&
        game.state.time - entry.droppedAt >= 0.2 &&
        distance(player, entry) <= (this.definition!.pickupRadius ?? THIEF_DEFAULTS.pickupRadius) &&
        Math.abs((player.y || 0) - entry.groundHeight) <= 0.5,
    );

    if (!coin) return;

    state.pickupNextAt =
      game.state.time + (this.definition!.pickupInterval ?? THIEF_DEFAULTS.pickupInterval);

    game.state.cashPickups.splice(game.state.cashPickups.indexOf(coin), 1);
    game.state.money += coin.value;
    game.state.earned = (game.state.earned || 0) + coin.value;
    game.state.stats.coinCollected = (game.state.stats.coinCollected || 0) + coin.value;
    state.recovered += coin.value;

    game._emit('coin-collected', `捡回${coin.value}金币`, {
      amount: coin.value,
      value: coin.value,
      coinId: coin.id,
      coin: { ...coin },
      from: { x: coin.x, y: coin.y, z: coin.z },
      to: { x: player.x, y: 2.4, z: player.z, yaw: player.yaw, rootY: player.y || 0 },
    });
  }

  /** 所有阶段先核对玩家反应，再按实际路线移动；暂停或展示锁控期间不消耗追逐窗口。 */
  update(dt: number, controlsLocked = false): void {
    if (!this.definition || this.game.state.paused) return;

    const game = this.game;
    const state = this.state!;

    for (const [index, thief] of Array.from((game.state.thieves as ThiefActor[]).entries())) {
      const region = this.regionFor(thief);

      if (
        !this.readyToSpawn() ||
        index > 0 ||
        (this.definition.regions && (!region || !this.availableRegions().includes(region)))
      ) {
        this.remove(thief, false, true);
        continue;
      }

      if (region && !thief.regionId) {
        thief.regionId = region.id;
        thief.exitPoint = { ...region.exitPoint };

        if (thief.phase === 'enter' && !thief.entryPassed) game._go(thief, region.entryPoint);
      }
    }

    if (controlsLocked) {
      const elapsed = Math.max(0, dt);

      state.nextSpawnAt += elapsed;

      for (const thief of game.state.thieves as ThiefActor[]) {
        thief.phaseAt += elapsed;
        thief.fleeStartedAt += elapsed;
        thief.surprisedUntil += elapsed;
        thief.nextStealAt += elapsed;
        thief.nextDropAt += elapsed;
      }

      return;
    }

    this.collectDrops();

    if (!game.state.thieves.length) {
      if (game.state.time >= state.nextSpawnAt && this.readyToSpawn()) this.spawn();

      return;
    }

    for (const thief of [...game.state.thieves] as ThiefActor[]) {
      thief.moving = false;
      const near = distance(thief, game.state.player);
      const sameFloor = Math.abs((thief.y || 0) - (game.state.player.y || 0)) <= 0.5;

      if (
        thief.phase === 'flee' &&
        game.state.time - thief.fleeStartedAt >=
          (this.definition.fleeSeconds ?? THIEF_DEFAULTS.fleeSeconds)
      ) {
        const exit = this.regionFor(thief)?.exitPoint || thief.exitPoint;

        if (!exit || distance(thief, exit) <= 0.35) {
          this.remove(thief, false);
          continue;
        }

        thief.exiting = true;

        if (!thief.target || distance(thief.target, exit) > 0.01 || !thief.path?.length)
          game._go(thief, exit);
      }

      if (
        thief.phase === 'flee' &&
        sameFloor &&
        near <= (this.definition.catchRadius ?? THIEF_DEFAULTS.catchRadius)
      ) {
        this.remove(thief, true);
        continue;
      }

      if (
        thief.money > 0 &&
        (thief.phase === 'steal' || thief.phase === 'wander') &&
        sameFloor &&
        near <= (this.definition.noticeRadius ?? THIEF_DEFAULTS.noticeRadius)
      )
        this.surprise(thief);

      if (thief.phase === 'surprised') {
        if (game.state.time + 1e-8 >= thief.surprisedUntil) this.flee(thief);

        continue;
      }

      if (thief.phase === 'steal') {
        this.steal(thief);
        continue;
      }

      if (
        thief.phase === 'wander' &&
        game.state.time - thief.phaseAt >=
          (this.definition.wanderSeconds ?? THIEF_DEFAULTS.wanderSeconds)
      )
        this.flee(thief);

      if (thief.phase === 'flee') {
        if (thief.money > 0 && game.state.time + 1e-8 >= thief.nextDropAt) {
          thief.nextDropAt =
            game.state.time + (this.definition.dropInterval ?? THIEF_DEFAULTS.dropInterval);

          this.drop(thief, 1);
        }
      }

      const before = { x: thief.x, z: thief.z };

      const speed =
        thief.phase === 'flee'
          ? (this.definition.fleeSpeed ?? effectivePlayerSpeed(game) * 0.9)
          : (this.definition.walkSpeed ?? THIEF_DEFAULTS.walkSpeed);

      thief.speed = speed;
      const arrived = game._walk(thief, Math.max(0, dt), speed);

      thief.moving = distance(before, thief) > 0.001;
      thief.y = game.groundSurfaces?.heightAt(thief) ?? 0;

      if (!arrived) continue;

      if (thief.phase === 'enter') {
        if (!thief.entryPassed) {
          thief.entryPassed = true;
          const point = this.stealPoint(thief);

          if (point) game._go(thief, point);
          else this.remove(thief, false);
        } else {
          const point = this.stealPoint(thief);

          if (!point || distance(thief, point) > 0.5) continue;

          thief.phase = 'steal';
          thief.phaseAt = game.state.time;
        }
      } else if (thief.exiting) {
        const exit = this.regionFor(thief)?.exitPoint || thief.exitPoint;

        if (exit && distance(thief, exit) <= 0.35) this.remove(thief, false);
        else if (exit) game._go(thief, exit);
      } else this.chooseTarget(thief, thief.phase === 'flee');
    }
  }
}
