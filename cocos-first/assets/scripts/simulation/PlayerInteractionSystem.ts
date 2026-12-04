import { isCurrencyInventoryProduct } from './InventoryRules.ts';
import { effectivePlayerSpeed } from '../BalanceRules.ts';
import { MowingSystem } from './MowingSystem.ts';
import type { Point, SimulationContext } from './SimulationTypes.ts';
import { distance } from './SimulationMath.ts';
import { transformLogicalPoint } from '../level/LevelDefinition.ts';
import { HARVEST_PLAYER_RADIUS, NATIVE_HARVEST_AREAS } from './HarvestTriggerData.ts';
import {
  NATIVE_INTERACTION_AREAS,
  type InteractionSide,
  type NativeInteractionMat,
} from './InteractionTriggerData.ts';
import { INTERACTION_TIMING } from '../InteractionPresentation.ts';

/** 独立于渲染器和引擎的玩家移动与站点交互规则。 */
export class PlayerInteractionSystem {
  game: SimulationContext;
  readonly mowing: MowingSystem;
  private pickupActor: any = null;
  private pickupClock = 0;
  private outputContacts: string[] = [];
  private inputContacts: string[] = [];
  private pickupAnimating = false;
  private pickupCompletions: number[] = [];
  private triggerAreas = new WeakMap<
    object,
    Partial<Record<InteractionSide, NativeInteractionMat[]>>
  >();

  /** 接入共享模拟状态，集中处理玩家移动与站点交互规则。 */
  constructor(game: SimulationContext) {
    this.game = game;
    this.mowing = new MowingSystem(game);
  }

  /** 按角色专属容量优先、全局容量兜底，判断背包是否还有空位。 */
  hasCapacity(actor: any = this.game.state.player) {
    const game = this.game;

    return actor.inventory.length < (actor.capacity ?? game.config.capacity);
  }

  /** 模拟背包按旧到新存放，移除末尾匹配件等价于原列表从最新物件开始投料。 */
  takeInventory(actor: any, p: any) {
    const game = this.game;
    const index = actor.inventory.lastIndexOf(p);

    if (index < 0) return false;

    actor.inventory.splice(index, 1);

    return true;
  }

  /** 按独立 Mat 还原原盒并随设施编辑矩阵移动，双输入不可按设施合并为一个接触区。 */
  private interactionAreas(station: any, side: InteractionSide) {
    const cached = this.triggerAreas.get(station) || {};

    if (cached[side]) return cached[side];

    const facility =
      this.game.levelDefinition.interactionAreas?.[station.id] ||
      NATIVE_INTERACTION_AREAS[station.id];

    const tree = side === 'output' ? NATIVE_HARVEST_AREAS[station.id] : null;
    const native = facility || tree;
    const dataset = this.game.levelDefinition.datasetRoot || 'mm';

    if (!native || native.dataset !== dataset) return null;

    const matrix = this.game.levelDefinition.facilityTransforms[station.id];

    const mats: readonly NativeInteractionMat[] = facility
      ? facility[side] || []
      : [
          {
            contactId: `${dataset}:${station.id}:harvest`,
            product: station.product,
            corners: tree.corners,
          },
        ];

    const radiusScale = matrix
      ? Math.max(
          Math.hypot(matrix[0], matrix[1], matrix[2]),
          Math.hypot(matrix[8], matrix[9], matrix[10]),
        )
      : 1;

    const areas = mats.map(
      /** 每个已核对Mat分别保留原组件标识和接受商品，编辑增量只应用一次。 */ (mat) => ({
        ...mat,
        ...(Number.isFinite(mat.contactHeight)
          ? {
              contactHeight: matrix
                ? transformLogicalPoint(matrix, {
                    ...(mat.corners[0] || native.root),
                    y: mat.contactHeight,
                  }).y
                : mat.contactHeight + (station.y || 0) - (native.root.y || 0),
            }
          : {}),
        capsule:
          'capsule' in mat && mat.capsule
            ? {
                start: matrix
                  ? transformLogicalPoint(matrix, mat.capsule.start)
                  : {
                      ...mat.capsule.start,
                      x: mat.capsule.start.x + station.x - native.root.x,
                      z: mat.capsule.start.z + station.z - native.root.z,
                    },
                end: matrix
                  ? transformLogicalPoint(matrix, mat.capsule.end)
                  : {
                      ...mat.capsule.end,
                      x: mat.capsule.end.x + station.x - native.root.x,
                      z: mat.capsule.end.z + station.z - native.root.z,
                    },
                radius: mat.capsule.radius * radiusScale,
              }
            : undefined,
        corners: mat.corners.map(
          /** 没有编辑矩阵时兼容独立模拟直接移动设施根；员工站位不影响真实盒。 */ (point) =>
            matrix
              ? transformLogicalPoint(matrix, point)
              : {
                  x: point.x + station.x - native.root.x,
                  z: point.z + station.z - native.root.z,
                },
        ),
      }),
    );

    cached[side] = areas;
    this.triggerAreas.set(station, cached);

    return areas;
  }

  /** 保留采集验收读取原番茄盒的入口，实际判定统一走独立 Mat 几何。 */
  private harvestArea(station: any) {
    return this.interactionAreas(station, 'output')?.[0]?.corners || null;
  }

  /** 高度与真实Mat共同校验，只有视频关明确保存的台前领币和地面供布区域可在台下操作。 */
  private platformContact(
    actor: any,
    station: any,
    side?: InteractionSide,
    mat?: NativeInteractionMat,
  ): boolean {
    const groundCash =
      this.game.levelDefinition.datasetRoot === 'mm/unity-egypt1201-video' &&
      station.id === this.game.levelDefinition.ritual?.altarStationId &&
      side === 'cash' &&
      mat?.contactId === 'video:altar-cash-ground' &&
      Number.isFinite(mat.contactHeight);

    const groundCloth =
      this.game.levelDefinition.datasetRoot === 'mm/unity-egypt1201-video' &&
      station.id === this.game.levelDefinition.ritual?.supplyStationId &&
      side === 'input' &&
      mat?.contactId === 'video:altar-cloth-ground' &&
      Number.isFinite(mat.contactHeight);

    const required = groundCash || groundCloth ? mat.contactHeight : station.platformHeight;

    if (!Number.isFinite(required)) return true;

    const height = actor.y ?? this.game.groundSurfaces?.heightAt(actor) ?? 0;

    return Math.abs(height - required) <= 0.4;
  }

  /** 祭祀仍要求真实登台，明确的领币和供布Mat分别按保存的地面高度判定。 */
  nativeContact(actor: any, station: any, side: InteractionSide): boolean | null {
    const areas = this.interactionAreas(station, side);

    if (!this.shelfFrontContact(actor, station)) return false;

    return areas
      ? areas.some(
          /** 只检测本关已声明的独立 Mat，不回退到更大的工作点距离。 */
          (mat) =>
            this.platformContact(actor, station, side, mat) &&
            this.withinMat(
              actor,
              mat,
              side === 'cash' ? this.game.config.cashInteractionRadius : undefined,
            ),
        )
      : this.platformContact(actor, station)
        ? null
        : false;
  }

  /** 已声明正面边界的货架只允许前沿接触，拒绝背面和相邻侧隔物件投料。 */
  private shelfFrontContact(actor: any, station: any): boolean {
    const edge = station.shelfServiceEdge;

    if (!edge || edge.length !== 2) return true;

    const [a, b] = edge,
      dx = b.x - a.x,
      dz = b.z - a.z;

    const length = dx * dx + dz * dz;
    const along = (actor.x - a.x) * dx + (actor.z - a.z) * dz;
    const side = dx * (actor.z - a.z) - dz * (actor.x - a.x);

    return length > 1e-8 && along >= -1e-7 && along <= length + 1e-7 && side <= 1e-7;
  }

  /** 用射线奇偶规则兼容作者凹多边形，并保留玩家半径一胶囊的边界接触与退化范围行为。 */
  private withinArea(
    actor: any,
    area: NativeInteractionMat['corners'],
    radius = this.game.config.nativeInteractionRadius ?? HARVEST_PLAYER_RADIUS,
  ) {
    let inside = false;
    let distanceSquared = Infinity;
    let twiceArea = 0;

    for (let index = 0; index < area.length; index++) {
      const a = area[index];
      const b = area[(index + 1) % area.length];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const lengthSquared = dx * dx + dz * dz;

      const t = lengthSquared
        ? Math.max(0, Math.min(1, ((actor.x - a.x) * dx + (actor.z - a.z) * dz) / lengthSquared))
        : 0;

      // 半开区间避免水平边或相邻边共享顶点时重复计数，顺时针与逆时针结果一致。
      if (a.z > actor.z !== b.z > actor.z && actor.x < a.x + ((actor.z - a.z) * dx) / dz)
        inside = !inside;

      twiceArea += a.x * b.z - b.x * a.z;

      distanceSquared = Math.min(
        distanceSquared,
        (actor.x - a.x - t * dx) ** 2 + (actor.z - a.z - t * dz) ** 2,
      );
    }

    return (inside && Math.abs(twiceArea) > 1e-8) || distanceSquared <= radius ** 2 + 1e-8;
  }

  /** 牛舍输入原为竖直胶囊，投影后按轴段与玩家胶囊接触，不能把空角点当作无效盒。 */
  private withinMat(actor: any, mat: NativeInteractionMat, contactRadius?: number) {
    if (!mat.capsule) return this.withinArea(actor, mat.corners, contactRadius);

    const { start, end, radius } = mat.capsule;
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    const lengthSquared = dx * dx + dz * dz;

    const t = lengthSquared
      ? Math.max(
          0,
          Math.min(1, ((actor.x - start.x) * dx + (actor.z - start.z) * dz) / lengthSquared),
        )
      : 0;

    return (
      (actor.x - start.x - t * dx) ** 2 + (actor.z - start.z - t * dz) ** 2 <=
      (radius + HARVEST_PLAYER_RADIUS) ** 2 + 1e-8
    );
  }

  /** 返回当前真实接触的独立 Mat；尚无原盒证据的货架、配送和自建设施沿用既有交互点。 */
  private contactTriggers(actor: any, station: any, side: InteractionSide, point: any) {
    const areas = this.interactionAreas(station, side);

    if (!this.shelfFrontContact(actor, station)) return [];

    if (areas)
      return areas.filter(
        /** 原工厂已核对盒之外不可退回中心圆，否则会从盒外向错误输入投料。 */ (area) =>
          this.platformContact(actor, station, side, area) && this.withinMat(actor, area),
      );

    return this.platformContact(actor, station) &&
      distance(actor, point) <= this.game.config.interactRange
      ? [{ contactId: `${station.id}:${side}`, product: undefined, corners: [] }]
      : [];
  }

  /** 给普通导航选原 Mat 内可走的停留点；只查询几何与导航，不移动玩家或放宽触发盒。 */
  navigationPoint(
    station: any,
    side: InteractionSide,
    preferred?: Point,
    product?: string,
  ): Point | null {
    const game = this.game;

    preferred ||= side === 'input' ? station.inputPoint : station.outputPoint || station.usePoint;
    const areas = this.interactionAreas(station, side);

    const accepts = /** 导航投影之后仍需接触正确商品的原Mat，不能仅检查附近存在其他操作。 */ (
      point: Point,
    ) =>
      game.isWalkable(point.x, point.z) &&
      this.shelfFrontContact(point, station) &&
      (areas
        ? areas.some(
            /** 双输入分别检查绑定商品；空输入或满料不影响几何有效性。 */ (area) =>
              this.platformContact(point, station, side, area) &&
              (!product || area.product === product) &&
              this.withinMat(point, area),
          )
        : this.platformContact(point, station) &&
          distance(point, preferred) <= game.config.interactRange);

    const projected = game._nearestFree(preferred);

    if (accepts(projected)) return projected;

    let best: Point | null = null;
    let bestDistance = Infinity;

    for (const area of areas || []) {
      if (product && area.product !== product) continue;

      const candidates: Point[] = [];

      if (area.capsule) {
        const { start, end } = area.capsule;

        candidates.push(start, end, { x: (start.x + end.x) / 2, z: (start.z + end.z) / 2 });
      } else {
        let x = 0;
        let z = 0;

        for (let index = 0; index < area.corners.length; index++) {
          const a = area.corners[index];
          const b = area.corners[(index + 1) % area.corners.length];

          x += a.x;
          z += a.z;
          candidates.push(a, { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 });
        }

        if (area.corners.length)
          candidates.push({ x: x / area.corners.length, z: z / area.corners.length });
      }

      for (const candidate of candidates) {
        const point = game._nearestFree(candidate);
        const travel = distance(point, preferred);

        if (accepts(point) && travel < bestDistance) {
          best = point;
          bestDistance = travel;
        }
      }
    }

    return best;
  }

  /** 重开后清理接触与回调；锁控期间不调用本方法，现有输入输出计时保持冻结。 */
  private resetActor(actor: any) {
    if (this.pickupActor === actor) return;

    this.pickupActor = actor;
    this.outputContacts = [];
    this.inputContacts = [];
    this.pickupClock = 0;
    this.pickupAnimating = false;
    this.pickupCompletions = [];
    this.game._actionClock = 0;
  }

  /** 保持每类原 Mat 的进入次序，空手、满槽和空输出也属于有效接触。 */
  private contactActions(actions: any[], side: InteractionSide): any[] {
    const matching = actions.filter(
      /** 输入包括货架及配方原料，输出包括农田及加工成品。 */ (action) =>
        side === 'input'
          ? action.kind === 'stock' || action.kind === 'input'
          : action.kind === 'harvest' || action.kind === 'output',
    );

    const previous = side === 'input' ? this.inputContacts : this.outputContacts;

    const contacts = previous.filter(
      /** 单区离开只移除该区，不清其他重叠 Mat 的共享计时。 */ (id) =>
        matching.some(
          /** 按原独立Mat标识保留进入顺序，双输入不能按设施合并。 */ (action) =>
            action.contactId === id,
        ),
    );

    for (const action of matching)
      if (!contacts.includes(action.contactId)) contacts.push(action.contactId);

    if (side === 'input') {
      this.inputContacts = contacts;

      if (!contacts.length) this.game._actionClock = 0;
    } else {
      this.outputContacts = contacts;

      if (!contacts.length) this.pickupClock = 0;
    }

    return contacts.map(
      /** 重新取得当前帧条件，避免缓存的满包或空槽状态阻止后续有效交接。 */ (id) =>
        matching.find(/** 读取同一个 Mat 的实时可用性。 */ (action) => action.contactId === id),
    );
  }

  /** 原列表最新件在首位，模拟数组最新件在末尾；逆序后再按输入进入列表选首个可接收区。 */
  private dropoffAction(actor: any, inputs: any[]) {
    for (let index = actor.inventory.length - 1; index >= 0; index--) {
      const product = actor.inventory[index];

      for (const action of inputs) {
        const station = action.s;

        if (action.acceptedProduct && action.acceptedProduct !== product) continue;

        if (
          action.kind === 'stock'
            ? station.product === product && station.stock < station.capacity
            : Object.prototype.hasOwnProperty.call(station.recipe, product) &&
              station.inputs[product] < station.inputCapacity
        )
          return action.kind === 'input' ? { ...action, product, can: true } : action;
      }
    }

    return null;
  }

  /** 原每个收取移动各有完成回调，任一回调清共享标志；锁控时间推进而暂停时间冻结。 */
  private finishPickupAnimations() {
    const now = this.game.state.time;

    if (
      this.pickupCompletions.some(
        /** 浮点时间容差只对齐原 0.15 秒移动完成，不提前整个拾取周期。 */ (end) =>
          end <= now + 1e-8,
      )
    )
      this.pickupAnimating = false;

    this.pickupCompletions = this.pickupCompletions.filter(
      /** 仅保留尚未完成的独立移动，不能用最后一件期限覆盖较早回调。 */ (end) => end > now + 1e-8,
    );
  }

  /** 汇总范围内启用站点的可用与受阻操作，按业务优先级和距离排序。 */
  actions(actor: any) {
    const game = this.game;

    const actions = [],
      inventory = actor.inventory;

    for (const s of game.state.stations) {
      if (
        !s.active ||
        game.clinicSystem?.isClinicStation(s.id) ||
        game.restaurantSystem?.isTable(s.id) ||
        s.id === game.levelDefinition.restaurant?.cashStationId
      )
        continue;

      if (s.kind === 'shelf') {
        for (const trigger of this.contactTriggers(actor, s, 'input', s.usePoint)) {
          const has = inventory.includes(s.product);

          actions.push({
            s,
            contactId: trigger.contactId,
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
        for (const trigger of this.contactTriggers(actor, s, 'input', s.inputPoint)) {
          const product = [...inventory]
            .reverse()
            .find(
              /** 数组末尾是最新物件，与原列表index0等价；配方键顺序不能改写优先级。 */ (p) =>
                (!trigger.product || trigger.product === p) &&
                Object.prototype.hasOwnProperty.call(s.recipe, p) &&
                s.inputs[p] < s.inputCapacity,
            );

          const need = Object.keys(s.recipe)
            .map(/** 把配方商品转换成名称，用于说明缺失原料。 */ (p) => game.product(p).name)
            .join(' + ');

          actions.push({
            s,
            contactId: trigger.contactId,
            acceptedProduct: trigger.product,
            point: s.inputPoint,
            priority: product ? 90 : 4,
            kind: 'input',
            product,
            can: !!product,
            name: `投料 · ${s.name}`,
            description: product ? `自动投入 ${game.product(product).name}` : `需要 ${need}`,
          });
        }

        const mealAllowed = game.restaurantSystem?.canCollectMeal(actor, s) ?? true;

        for (const trigger of this.contactTriggers(actor, s, 'output', s.outputPoint))
          actions.push({
            s,
            contactId: trigger.contactId,
            point: s.outputPoint,
            priority: s.stock && game._hasCapacity(actor) && mealAllowed ? 80 : 3,
            kind: 'output',
            can: s.stock > 0 && game._hasCapacity(actor) && mealAllowed,
            name: `取货 · ${game.product(s.product).name}`,
            description: !mealAllowed
              ? '已端一份大餐，先去送餐'
              : s.stock
                ? game._hasCapacity(actor)
                  ? '自动收取加工成品'
                  : '背包已满'
                : s.processing
                  ? '正在制作'
                  : '先到另一侧投料',
          });
      } else if (s.kind === 'plant' || s.kind === 'delivery') {
        const mowing = !!s.autoFeedTargets || !!s.mowToInventory;

        const room = mowing
          ? !actor.mowing &&
            (s.mowToInventory ? game._hasCapacity(actor) : this.mowing.targets(s).length > 0) &&
            (!s.cropPatches || !!this.mowing.patch(actor, s))
          : game._hasCapacity(actor);

        const trigger = this.contactTriggers(actor, s, 'output', s.usePoint)[0];

        if (!trigger) continue;

        actions.push({
          s,
          contactId: trigger.contactId,
          point: s.usePoint,
          priority: s.stock && room ? 60 : 2,
          kind: s.kind === 'delivery' ? 'output' : 'harvest',
          can: s.stock > 0 && room,
          name: `${mowing ? '割棉花' : s.kind === 'delivery' ? '取货' : '采集'} · ${game.product(s.product).name}`,
          description: mowing
            ? s.mowToInventory
              ? game._hasCapacity(actor)
                ? '挥镰割棉背起原料，送到织布机入口'
                : '棉花已背满，先送到织布机投料'
              : this.mowing.targets(s).length
                ? '挥镰刀后均分飞往织布机'
                : '先建设织布机'
            : !game._hasCapacity(actor)
              ? '背包已满，先去补货'
              : s.stock
                ? '靠近自动采集'
                : s.kind === 'delivery'
                  ? '等待配送'
                  : '等待生长',
        });
      } else if (
        s.kind === 'cashier' &&
        this.contactTriggers(actor, s, 'service', s.usePoint).length
      ) {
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
      // 厨房真实库存可能来自超额旧档或同帧投料，执行时再次核验，不吞包中原料。
      if (
        s.id === game.levelDefinition.restaurant?.kitchenStationId &&
        (s.inputs?.[action.product] || 0) >= s.inputCapacity
      )
        return;

      if (!game._takeInventory(actor, action.product)) return;

      s.inputs[action.product]++;

      game._emit('input', `投入 ${game.product(action.product).name}`, {
        product: action.product,
        from: actor,
        to: s,
      });
    } else if (kind === 'output' || kind === 'harvest') {
      if (kind === 'output' && game.restaurantSystem?.canCollectMeal(actor, s) === false) return;

      if (s.autoFeedTargets || s.mowToInventory) {
        this.mowing.start(actor, s);

        return;
      }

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

    p.inventory = p.inventory.filter(
      /** 货币与开田前启动布共用保护规则；指定商品也不能绕过，其他货物保持原顺序。 */
      (entry) =>
        isCurrencyInventoryProduct(entry, game.products) ||
        game.carryDecaySystem?.preservesProduct(entry) ||
        (!!product && entry !== product),
    );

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
      const speed = effectivePlayerSpeed(game);

      game._move(p, (input.x ?? 0) * scale * speed * dt, (input.z ?? 0) * scale * speed * dt);
      p.yaw = Math.atan2(input.x, input.z);
    }

    if (!p.moving && game._playerPath.length) {
      p.path = game._playerPath;

      const x = p.x,
        z = p.z;

      game._walk(p, dt, effectivePlayerSpeed(game));
      game._playerPath = p.path;
      p.moving = Math.hypot(p.x - x, p.z - z) > 0.001;
    }
  }

  /** 先处理投料补货，再按原进入列表处理输出；两种搬运计时独立，空树与满包不清输出冷却。 */
  interact(dt: number) {
    const game = this.game,
      p = game.state.player;

    this.resetActor(p);
    this.finishPickupAnimations();

    this.mowing.update(
      p,
      /** 离开真实作物接触区就停止挥割，不隔远程地形收割。 */
      (station) => this.nativeContact(p, station, 'output') === true,
    );

    if (game.clinicSystem?.interact(dt)) return;

    if (game.restaurantSystem?.interact(dt)) return;

    // 实物任务区域优先于同帧设施交互，避免交付腾出空位后又自动取回附近货物。
    if (game.deliveryTaskSystem.interact(dt)) return;

    const actions = game._actions(p);
    const outputs = this.contactActions(actions, 'output');
    const inputs = this.contactActions(actions, 'input');

    if (outputs.length) this.pickupClock += dt;

    const cashier = actions.find(
      /** 收银沿用原优先工作分支，不能因统一 Mat 计时改变柜台结账语义。 */ (action) =>
        action.kind === 'cashier' && action.can,
    );

    const drop = this.dropoffAction(p, inputs);
    let action = cashier || drop || actions[0];
    let dropped = false;

    if (cashier) {
      game._act(p, cashier);
      game._actionClock = 0;
    } else if (inputs.length) {
      // 原输入即使空手或满料也计时，每次达到周期后尝试一次并清零，不像输出持续积攒。
      game._actionClock += dt;

      if (game._actionClock + 1e-8 >= game.config.interactionInterval) {
        if (drop && !this.pickupAnimating) {
          game._act(p, drop);
          dropped = true;
        }

        game._actionClock = 0;
      }
    }

    // 原 Update 同帧先输入后输出；刚投出腾出的空位必须按新容量判断，不能沿用旧 can。
    const current = dropped ? game._actions(p) : actions;

    const pickup = outputs
      .map(
        /** 保持进入次序，只刷新投料后同一个输出的实时库存与背包容量。 */ (output) =>
          current.find(
            /** 按独立Mat标识重绑，不能由同设施的其他输入输出替代。 */ (candidate) =>
              candidate.contactId === output.contactId && candidate.kind === output.kind,
          ),
      )
      .find(
        /** 原生跳过空输出，选择进入列表中首个现在能取到商品的输出。 */ (output) => output?.can,
      );

    if (pickup) {
      if (!drop && !cashier) action = pickup;

      if (this.pickupClock + 1e-8 >= game.config.interactionInterval) {
        game._act(p, pickup);
        this.pickupClock = 0;
        this.pickupAnimating = true;
        this.pickupCompletions.push(game.state.time + INTERACTION_TIMING.pickup);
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
