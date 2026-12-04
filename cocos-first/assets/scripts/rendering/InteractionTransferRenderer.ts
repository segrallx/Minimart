import { restaurantMealPlacement } from '../RestaurantPresentation';
import { Mat4, Node, Quat, Vec3, isValid as isEngineValid } from 'cc';
import { carriedPlacement, characterRole, characterRootPosition } from '../CharacterPresentation';
import {
  usesVideoPresentation,
  VIDEO_COIN_JUMP_HEIGHT,
  videoCarryPlacement,
  videoWalletPlacement,
  videoWalletValues,
} from '../VideoPresentation';
import { transformPoint } from '../CheckoutPresentation';
import {
  INTERACTION_TIMING,
  PLAYER_CASH_SLOT,
  PAD_CASH_TARGET,
  SHELF_JUMP_HEIGHT,
  transferPosition,
  transferProgress,
  transferScale,
} from '../InteractionPresentation';
import type { InteractionTransferKind } from '../InteractionPresentation';
import type { ActorRenderer } from './ActorRenderer';
import type { RenderAssets } from './RenderAssets';
import type { RenderSpace } from './RenderSpace';
import type { RenderableFactory } from './RenderableFactory';
import { authoredVisualStockSlots, productInputGroup } from './StockRenderer';
import type { StockRenderer } from './StockRenderer';

interface Pose {
  position: number[];
  rotation: Quat;
  scale: number[];
}
interface Destination {
  kind: 'actor' | 'stock' | 'cash' | 'pad' | 'body' | 'discard';
  id: string;
  index: number;
  stockKey?: string;
  snapshot?: any;
  product?: string;
  fallback: Pose;
}

export interface InteractionTransfer {
  id: number;
  kind: InteractionTransferKind;
  product: string;
  startedAt: number;
  duration: number;
  moveDuration: number;
  rotateDuration: number;
  jumpVector: number[];
  from: Pose;
  destination: Destination;
  node: Node | null;
  progress: number;
  goldCurrency?: boolean;
}

const MAX_TRANSFERS = 96;
const MAX_DISTANCE = 120;

const vector =
  /** 复制引擎向量为独立坐标数组，冻结交接姿态时不保留可变向量引用。 */
  (point: Readonly<Vec3>): number[] => [point.x, point.y, point.z];

const valid =
  /** 过滤空节点与已销毁节点，兼容引擎有效性检查接口存在或缺失的环境。 */
  (node: Node | null | undefined): node is Node =>
    !!node &&
    (typeof isEngineValid === 'function' ? isEngineValid(node, true) : node.isValid !== false);

const liveChildren =
  /** 只返回仍有效的持物子节点，避免交接选取已销毁的货物。 */
  (node?: Node): Node[] => node?.children.filter(valid) || [];

/**
 * 使用原货物与纸币网格表现交接；Game 提交物品变更后才发事件，
 * 因此仅在副本飞抵前暂时隐藏目标网格。表现回调不修改库存、现金或模拟时序。
 */
export class InteractionTransferRenderer {
  readonly transfers: InteractionTransfer[] = [];
  readonly pools = new Map<string, Node[]>();
  private hidden = new Set<Node>();
  private usedSources = new Set<Node>();
  private nextId = 1;
  private lastTime = 0;
  private lastState: any;
  private ownedNodes = new Set<Node>();
  private wagePayments = new Set<string>();
  totalStarted = 0;
  totalCompleted = 0;

  /** 连接交接渲染所需的原素材、编排空间与角色库存视图，不接管库存或金钱状态。 */
  constructor(
    readonly assets: RenderAssets,
    readonly space: RenderSpace,
    readonly factory: RenderableFactory,
    readonly actors: ActorRenderer,
    readonly stock: StockRenderer,
  ) {}

  /** 统计已经取得飞行节点的交接数量，尚未实例化的记录不计入活跃节点。 */
  get activeCount(): number {
    return this.transfers.filter(
      /** 只计入已实例化飞行物件的交接，用于观察实际渲染负载。 */
      (transfer) => !!transfer.node,
    ).length;
  }

  /** 在模拟提交领取或投放后捕获源姿态与目标槽位，安排原时长动画而不修改交易结果。 */
  feedback(event: any): void {
    if (
      ![
        'pickup',
        'customer-pickup',
        'stock',
        'input',
        'mow-transfer',
        'initial-cash-collected',
        'coin-collected',
        'expansion-payment',
        'worker-wage-payment',
        'restaurant-discard',
        'restaurant-takeaway',
      ].includes(event.type)
    )
      return;

    const wage = event.type === 'worker-wage-payment';

    if (wage) {
      if (!event.paymentId || this.wagePayments.has(event.paymentId)) return;

      this.wagePayments.add(event.paymentId);
    }

    const kind: InteractionTransferKind =
      event.type === 'restaurant-discard'
        ? 'discard'
        : event.type === 'restaurant-takeaway'
          ? 'pickup'
          : event.type === 'expansion-payment' || wage
            ? 'payment'
            : event.type.endsWith('cash-collected') || event.type === 'coin-collected'
              ? 'cash'
              : event.type === 'mow-transfer'
                ? 'input'
                : event.type;

    const startedAt =
      wage && Number.isFinite(event.startedAt)
        ? event.startedAt
        : Number.isFinite(event.time)
          ? event.time
          : this.lastTime;

    const videoCurrency = usesVideoPresentation(this.assets.datasetRoot);
    let from: Pose;
    let destination: Destination;
    let product = event.product;
    let jumpVector = [0, 0, 0];
    let moveDuration: number = INTERACTION_TIMING.pickup;
    let rotateDuration: number = INTERACTION_TIMING.pickup;
    let duration: number = INTERACTION_TIMING.pickupVisual;

    if (event.type === 'restaurant-discard' || event.type === 'restaurant-takeaway') {
      if (!event.from?.id || !event.to || !product || ['cash', 'coin', 'gold'].includes(product))
        return;

      const actor = this.actors.actors.get(String(event.from.id));
      const children = liveChildren(actor?.carry);

      const candidates = children.filter(
        /** 同帧逐件交付或丢弃时，各次事件必须使用尚未消费的真实持物外观。 */
        (node) => node.name === product && !this.usedSources.has(node),
      );

      const source = candidates[candidates.length - 1];
      const sourceIndex = event.from.inventory?.length || 0;
      const snapshot = this.actorSnapshot(event.from);

      from = valid(source) ? this.nodePose(source) : this.actorPose(snapshot, sourceIndex, product);

      if (valid(source)) this.usedSources.add(source);

      if (kind === 'discard') {
        if (!Number.isFinite(event.to.x) || !Number.isFinite(event.to.z)) return;

        destination = {
          kind: 'discard',
          id: 'restaurant-trash-bin',
          index: 0,
          fallback: {
            position: [event.to.x, event.to.y || 0, -event.to.z],
            rotation: from.rotation.clone(),
            scale: [0.08, 0.08, 0.08],
          },
        };

        moveDuration = rotateDuration = duration = INTERACTION_TIMING.discard;
        jumpVector = [0, 0.65, 0];
      } else {
        if (!event.to.id) return;

        const target = this.actorSnapshot(event.to);
        const index = Math.max(0, (event.to.basket || event.to.inventory || []).length - 1);

        destination = {
          kind: 'actor',
          id: String(event.to.id),
          index,
          product,
          snapshot: target,
          fallback: this.actorPose(target, index, product),
        };

        jumpVector = [0, 0.45, 0];
      }

      const consumed = this.consumeIncoming(
        String(event.from.id),
        null,
        product,
        startedAt,
        from,
        true,
      );

      const removedIndex = consumed ?? (source ? children.indexOf(source) : sourceIndex);

      for (const transfer of this.transfers) {
        if (
          transfer.destination.kind === 'actor' &&
          transfer.destination.id === String(event.from.id) &&
          transfer.destination.index > removedIndex
        )
          transfer.destination.index--;
      }
    } else if (event.type === 'mow-transfer') {
      if (!event.from?.id || !event.to?.id || !product) return;

      from = this.stationPose(event.from, product, Math.max(0, event.from.stock || 0), false);

      if (event.cropPoint) from.position = [event.cropPoint.x, 2.9, -event.cropPoint.z];

      const index = Math.max(0, event.to.inputs[product] - 1);

      destination = {
        kind: 'stock',
        id: String(event.to.id),
        stockKey: String(event.to.id) + ':input:' + product,
        index,
        fallback: this.stationPose(event.to, product, index, true),
      };

      jumpVector = [0, 5, 0];
      moveDuration = rotateDuration = duration = 0.55;
    } else if (kind === 'payment') {
      if (!event.from || !event.to?.id) return;

      product = 'cash';
      const source = event.from;

      const position = transformPoint(
        PLAYER_CASH_SLOT,
        characterRootPosition({ ...source, role: 'player' }),
        180 - ((source.yaw || 0) * 180) / Math.PI,
      );

      from = {
        position,
        rotation: Quat.fromEuler(new Quat(), 0, 90, 0),
        scale: [1, 1, 1],
      };

      if (wage) from = this.wageSourcePose(event);
      else if (videoCurrency) {
        const actor = this.actors.actors.get('player');
        const coins = liveChildren(actor?.walletCoins);
        const coin = coins[Math.min(coins.length - 1, event.sourceIndex ?? coins.length - 1)];

        if (valid(coin)) from = this.nodePose(coin);
        else if (actor)
          from.position = this.actors.actorPoint(
            actor,
            videoWalletPlacement(0, !!source.inventory?.length).position,
          );
      }

      if (wage) {
        const worker = this.actors.actors.get(String(event.to.id));

        const body = worker
          ? this.actors.actorPoint(worker, [0, 3.25, 0])
          : [event.to.x, (event.to.y || 0) + 3.25, -event.to.z];

        destination = {
          kind: 'body',
          id: String(event.to.id),
          index: 0,
          snapshot: event.to,
          fallback: { position: body, rotation: from.rotation.clone(), scale: [1, 1, 1] },
        };

        jumpVector = [0, VIDEO_COIN_JUMP_HEIGHT, 0];
        moveDuration = rotateDuration = duration = event.arrivalSeconds || 0.35;
      } else {
        const pad = this.space.bindings?.getMarkerNode?.(event.to.id, event.to.kind);
        let target = [event.to.x, (event.to.y || 0) - 1, -event.to.z];

        jumpVector = [0, 8, 0];

        if (videoCurrency) {
          // 视频地贴只提供世界落点，不把作者缩放与旧纸钞的局部高抛叠进轨迹。
          const origin = valid(pad) ? pad.worldPosition : null;

          target = origin
            ? [origin.x, origin.y + 0.25, origin.z]
            : [event.to.x, (event.to.y || 0) + 0.25, -event.to.z];

          jumpVector = [0, VIDEO_COIN_JUMP_HEIGHT, 0];
        } else if (valid(pad)) {
          const matrix = pad.worldMatrix;
          const origin = Vec3.transformMat4(new Vec3(), new Vec3(), matrix);
          const apex = Vec3.transformMat4(new Vec3(), new Vec3(0, 8, 0), matrix);

          target = vector(
            Vec3.transformMat4(
              new Vec3(),
              new Vec3(PAD_CASH_TARGET[0], PAD_CASH_TARGET[1], PAD_CASH_TARGET[2]),
              matrix,
            ),
          );

          jumpVector = [apex.x - origin.x, apex.y - origin.y, apex.z - origin.z];
        }

        destination = {
          kind: 'pad',
          id: event.to.id,
          index: 0,
          fallback: { position: target, rotation: from.rotation.clone(), scale: [1, 1, 1] },
        };

        moveDuration = rotateDuration = duration = INTERACTION_TIMING.payment;
      }
    } else if (kind === 'cash') {
      if (!event.from || !event.to) return;

      product = 'cash';
      const cashierId = event.coin?.cashierId;
      const rotation = Quat.fromEuler(new Quat(), 0, 90, 0);
      const scale = cashierId ? this.space.scale(cashierId) : new Vec3(1, 1, 1);

      from = {
        position: [event.from.x, event.from.y || 0, -event.from.z],
        rotation: cashierId ? this.space.rotation(cashierId, rotation) : rotation,
        scale: vector(scale),
      };

      const actor = this.actors.actors.get('player');
      const player = this.lastState?.player;

      // 原世界空间 DOJump 只捕获一次 cashSlot，现金不会追随之后移动的玩家。
      const cashTarget = transformPoint(
        PLAYER_CASH_SLOT,
        [event.to.x, event.to.rootY ?? player?.y ?? 0, -event.to.z],
        180 - ((event.to.yaw ?? player?.yaw ?? actor?.yaw ?? 0) * 180) / Math.PI,
      );

      destination = {
        kind: 'cash',
        id: 'player',
        // 每笔领取保存自己的槽号，后续新币入包不会让已有飞币追逐不断升高的顶币。
        index: videoCurrency
          ? Math.max(0, videoWalletValues(this.lastState?.money || 0).length - 1)
          : 0,
        fallback: { position: cashTarget, rotation: from.rotation.clone(), scale: [...from.scale] },
      };

      moveDuration =
        rotateDuration =
        duration =
          event.type === 'initial-cash-collected'
            ? INTERACTION_TIMING.initialCash
            : INTERACTION_TIMING.cash;

      jumpVector = [0, videoCurrency ? VIDEO_COIN_JUMP_HEIGHT : 8, 0];
    } else if (kind === 'pickup' || kind === 'customer-pickup') {
      if (!event.from?.id || !event.to?.id || !product) return;

      const sourceIndex = Math.max(0, event.from.stock || 0);
      const sourceKey = String(event.from.id);

      from = this.stationPose(event.from, product, sourceIndex, false);
      const original = this.stock.stock.get(sourceKey)?.[sourceIndex];

      if (valid(original)) from = this.nodePose(original);

      if (event.cropPoint) from.position = [event.cropPoint.x, 2.9, -event.cropPoint.z];

      const inventory = event.to.inventory || event.to.basket || [];
      const index = Math.max(0, inventory.length - 1);
      const snapshot = this.actorSnapshot(event.to);

      destination = {
        kind: 'actor',
        id: String(event.to.id),
        index,
        snapshot,
        product,
        fallback: this.actorPose(snapshot, index, product),
      };

      this.consumeIncoming(sourceKey, sourceIndex, product, startedAt, from);
    } else {
      if (!event.from?.id || !event.to?.id || !product) return;

      const actor = this.actors.actors.get(String(event.from.id));
      const children = liveChildren(actor?.carry);

      const candidates = children.filter(
        /** 筛选尚未用于本帧交接的同类持物节点，避免重复从同一个货物外观出发。 */
        (node: Node) => node.name === product && !this.usedSources.has(node),
      );

      const source = event.from.jobId ? candidates[0] : candidates[candidates.length - 1];
      const snapshot = this.actorSnapshot(event.from);
      const sourceIndex = event.from.inventory?.length || 0;

      from = valid(source) ? this.nodePose(source) : this.actorPose(snapshot, sourceIndex, product);
      const oldIndex = source ? children.indexOf(source) : sourceIndex;

      const removedEarlier = source
        ? children.slice(0, oldIndex).filter(
            /** 统计源节点前已被取走的持物，修正连续交接后的目标槽位索引。 */
            (node: Node) => this.usedSources.has(node),
          ).length
        : 0;

      if (valid(source)) this.usedSources.add(source);

      const input = !!event.to.recipe;
      const index = Math.max(0, (input ? event.to.inputs?.[product] : event.to.stock) - 1);
      const stockKey = String(event.to.id) + (input ? ':input:' + product : '');

      destination = {
        kind: 'stock',
        id: String(event.to.id),
        stockKey,
        index,
        fallback: this.stationPose(event.to, product, index, input),
      };

      moveDuration = INTERACTION_TIMING.stock;

      rotateDuration =
        product === 'milk' && !input ? INTERACTION_TIMING.milkRotation : INTERACTION_TIMING.stock;

      duration = Math.max(moveDuration, rotateDuration);
      const jumpHeight = input ? 3 : (SHELF_JUMP_HEIGHT[product] ?? 1);

      const up = Vec3.transformQuat(
        new Vec3(),
        new Vec3(0, jumpHeight * destination.fallback.scale[1], 0),
        destination.fallback.rotation,
      );

      jumpVector = vector(up);

      const consumed = this.consumeIncoming(
        String(event.from.id),
        null,
        product,
        startedAt,
        from,
        !event.from.jobId,
      );

      const removedIndex = consumed ?? Math.max(0, oldIndex - removedEarlier);

      for (const transfer of this.transfers) {
        if (
          transfer.destination.kind === 'actor' &&
          transfer.destination.id === String(event.from.id) &&
          transfer.destination.index > removedIndex
        )
          transfer.destination.index--;
      }
    }

    if (this.transfers.length >= MAX_TRANSFERS) this.retire(this.transfers.shift()!);

    this.transfers.push({
      id: this.nextId++,
      kind,
      product,
      startedAt,
      duration,
      moveDuration,
      rotateDuration,
      jumpVector,
      from,
      destination,
      node: null,
      progress: 0,
      goldCurrency: wage,
    });

    this.totalStarted++;
  }

  /** 在角色与库存同步前恢复临时隐藏节点，保留它们本帧的显隐决定；时间回退时清空旧交接。 */
  beforeSync(time: number): void {
    for (const node of this.hidden) if (valid(node)) node.active = true;

    this.hidden.clear();
    this.usedSources.clear();

    if (time + 1e-7 < this.lastTime) this.clear();

    this.lastTime = time;
  }

  /** 同步飞行副本；视频金币跟随自己的后背槽，旧店纸钞仍使用创建时冻结的世界终点。 */
  sync(state: any): void {
    this.lastTime = state.time;
    this.lastState = state;

    for (const worker of state.workers || [])
      for (const payment of worker.fatigue?.payments || []) {
        if (payment.arrivesAt <= state.time) continue;

        this.feedback({ ...payment, type: 'worker-wage-payment', to: payment.to || worker });
      }

    for (let index = this.transfers.length - 1; index >= 0; index--) {
      const transfer = this.transfers[index];
      const elapsed = Math.max(0, state.time - transfer.startedAt);

      if (elapsed >= transfer.duration) {
        this.retire(transfer);
        this.transfers.splice(index, 1);
        continue;
      }

      const target = this.destinationPose(transfer.destination);
      const player = state.player;

      const distance =
        /** 测量交接端点到玩家的平面距离，两个端点都超出距离阈值时暂缓创建飞行节点。 */
        (point: number[]) => Math.hypot(point[0] - player.x, point[2] + player.z);

      if (
        distance(transfer.from.position) > MAX_DISTANCE &&
        distance(target.pose.position) > MAX_DISTANCE
      )
        continue;

      if (!transfer.node) transfer.node = this.acquire(transfer.product, transfer.goldCurrency);

      const progress = transferProgress(transfer.kind, elapsed, transfer.moveDuration);

      transfer.progress = progress;

      transfer.node.setPosition(
        ...(transferPosition(
          transfer.from.position,
          target.pose.position,
          progress,
          transfer.jumpVector,
        ) as [number, number, number]),
      );

      const rotationProgress = transferProgress(transfer.kind, elapsed, transfer.rotateDuration);

      const rotation =
        transfer.kind === 'cash' || transfer.kind === 'payment'
          ? Quat.multiply(
              new Quat(),
              Quat.fromEuler(new Quat(), 360 * rotationProgress, 360 * rotationProgress, 0),
              transfer.from.rotation,
            )
          : Quat.slerp(new Quat(), transfer.from.rotation, target.pose.rotation, rotationProgress);

      transfer.node.setRotation(rotation);
      const pulse = transferScale(transfer.kind, elapsed);

      transfer.node.setScale(
        ...(transfer.from.scale.map(
          /** 逐轴混合起终点缩放并叠加领取脉冲，保留设施编排对物件尺寸的影响。 */
          (value, axis) => (value + (target.pose.scale[axis] - value) * progress) * pulse,
        ) as [number, number, number]),
      );

      if (target.node && target.node.active) {
        this.hidden.add(target.node);
        target.node.active = false;
      }
    }
  }

  /** 保存角色身份与当前位姿，为节点尚未创建时的交接槽位提供稳定后备数据。 */
  private actorSnapshot(actor: any): any {
    return {
      id: String(actor.id),
      role: actor.id === 'player' ? 'player' : actor.jobId ? 'worker' : 'customer',
      jobId: actor.jobId,
      desired: actor.desired,
      inventory: [...(actor.inventory || actor.basket || [])],
      x: actor.x,
      y: actor.y || 0,
      z: actor.z,
      yaw: actor.yaw || 0,
    };
  }

  /** 逐枚工资从付款前对应的背包币片出发；读档后按冻结快照重建，不借用已扣空的新钱包。 */
  private wageSourcePose(event: any): Pose {
    const source = event.from;
    const actor = this.actors.actors.get('player');

    const amount = Number.isFinite(source.walletMoney)
      ? source.walletMoney
      : (event.sourceIndex ?? 0) + 1;

    const values = videoWalletValues(amount);

    let logicalIndex = Math.max(
      0,
      Math.min(Math.floor(amount) - 1, event.sourceIndex ?? amount - 1),
    );

    let visibleIndex = 0;

    while (visibleIndex < values.length - 1 && logicalIndex >= values[visibleIndex]) {
      logicalIndex -= values[visibleIndex];
      visibleIndex++;
    }

    const sameWallet =
      actor?.walletCoinValues?.length === values.length &&
      values.every(
        /** 代表币面额也必须一致，不能用重载后已改变的币柱代替原支付位置。 */
        (value, index) => actor.walletCoinValues[index] === value,
      );

    const coin = liveChildren(actor?.walletCoins)[visibleIndex];

    if (sameWallet && valid(coin) && (event.startedAt ?? this.lastTime) + 1e-7 >= this.lastTime)
      return this.nodePose(coin);

    const placement = videoWalletPlacement(visibleIndex, !!source.inventory?.length);

    const scale =
      this.assets.sceneData?.characterScales?.player ?? this.assets.sceneData?.characterScale ?? 1;

    const worldScale = actor?.node.worldScale || { x: scale, y: scale, z: scale };

    const local = placement.position.map(
      /** 背包币片大小独立，但挂点沿角色世界比例计算，保留台阶高度与原朝向。 */
      (value, axis) => value * [worldScale.x, worldScale.y, worldScale.z][axis],
    );

    return {
      position: transformPoint(
        local,
        characterRootPosition({ ...source, role: 'player' }),
        180 - ((source.yaw || 0) * 180) / Math.PI,
      ),
      rotation: Quat.fromEuler(new Quat(), 0, 180 - ((source.yaw || 0) * 180) / Math.PI, 0),
      scale: [1, 1, 1],
    };
  }

  /** 优先使用当前角色节点计算持物槽位，缺少节点时按事件快照还原位置和朝向。 */
  private actorPose(snapshot: any, index: number, product?: string): Pose {
    const actor = this.actors.actors.get(String(snapshot.id));
    const role = actor?.role || characterRole(snapshot);

    const mealIndex = (snapshot.inventory || []).slice(0, index).filter(
      /** 手前餐盘槽只累计先前的成品，背包中的番茄与鸡蛋不抬高端盘位置。 */
      (item: string) => item === 'meal',
    ).length;

    const placement =
      usesVideoPresentation(this.assets.datasetRoot) && role !== 'customer'
        ? product === 'meal'
          ? restaurantMealPlacement(mealIndex)
          : videoCarryPlacement(index)
        : carriedPlacement(
            this.assets.presentation,
            role,
            index,
            !!actor?.trolley || snapshot.desired > 3,
          );

    const position = actor
      ? this.actors.actorPoint(actor, placement.position)
      : transformPoint(
          placement.position,
          characterRootPosition(snapshot),
          180 - (snapshot.yaw * 180) / Math.PI,
        );

    const rotation = Quat.fromEuler(
      new Quat(),
      0,
      180 - ((actor?.yaw ?? snapshot.yaw) * 180) / Math.PI + placement.yaw,
      0,
    );

    const size = usesVideoPresentation(this.assets.datasetRoot) && product === 'cotton' ? 0.72 : 1;

    return { position, rotation, scale: [size, size, size] };
  }

  /** 从节点世界矩阵复制位置、旋转与缩放，使飞行副本继承源物件实际姿态。 */
  private nodePose(node: Node): Pose {
    const scale = node.worldScale;

    return {
      position: vector(node.worldPosition),
      rotation: Mat4.getRotation(new Quat(), node.worldMatrix),
      scale: vector(scale),
    };
  }

  /** 选择设施原输入或输出槽并应用编辑器变换，缺失槽位时使用交互点作为后备。 */
  private stationPose(station: any, product: string, index: number, input: boolean): Pose {
    const entry = this.assets.slots[station.id] || {};
    const authoredSlots = authoredVisualStockSlots(station);
    let slots = authoredSlots || (station.kind === 'shelf' ? entry.inputSlots : entry.outputSlots);

    if (input) {
      slots =
        station.restaurantInputSlots?.[product] ||
        productInputGroup(entry, station, product, this.assets.productData[product]?.objectType)
          ?.slots;
    }

    const slot = slots?.[Math.min(index, slots.length - 1)];

    if (slot) {
      const authored = input ? !!station.restaurantInputSlots?.[product] : !!authoredSlots;
      const scale = authored ? { x: 1, y: 1, z: 1 } : this.space.scale(station.id);

      const rotation = new Quat(
        ...((slot.rotation || [0, 0, 0, 1]) as [number, number, number, number]),
      );

      return {
        position: authored ? slot.position : this.space.point(station.id, slot.position),
        rotation: authored ? rotation : this.space.rotation(station.id, rotation),
        scale: [
          scale.x * (slot.scale?.[0] ?? 1),
          scale.y * (slot.scale?.[1] ?? 1),
          scale.z * (slot.scale?.[2] ?? 1),
        ],
      };
    }

    const point = input
      ? station.restaurantInputPoints?.[product] || station.inputPoint || station
      : station.outputPoint || station;

    return {
      position: [point.x, (point.y || 0) + 1.2, -point.z],
      rotation: new Quat(),
      scale: [1, 1, 1],
    };
  }

  /** 重新采样货物和视频后背币槽的世界位置，旧店现金保持冻结终点。 */
  private destinationPose(destination: Destination): {
    node?: Node;
    pose: Pose;
  } {
    if (destination.kind === 'stock') {
      const node = this.stock.stock.get(destination.stockKey!)?.[destination.index];

      return valid(node) && node.active
        ? { node, pose: this.nodePose(node) }
        : { pose: destination.fallback };
    }

    const actor = this.actors.actors.get(destination.id);

    if (destination.kind === 'body')
      return {
        pose: {
          ...destination.fallback,
          position: actor
            ? this.actors.actorPoint(actor, [0, 3.25, 0])
            : destination.fallback.position,
        },
      };

    if (destination.kind === 'cash' && usesVideoPresentation(this.assets.datasetRoot) && actor) {
      const index = destination.index;
      const node = liveChildren(actor.walletCoins)[index];
      const local = videoWalletPlacement(index, !!this.lastState?.player?.inventory?.length);

      return valid(node)
        ? { node, pose: this.nodePose(node) }
        : {
            pose: {
              ...destination.fallback,
              position: this.actors.actorPoint(actor, local.position),
              scale: [1, 1, 1],
            },
          };
    }

    if (
      destination.kind === 'cash' ||
      destination.kind === 'pad' ||
      destination.kind === 'discard'
    ) {
      return { pose: destination.fallback };
    }

    const node = liveChildren(actor?.carry)[destination.index];

    return valid(node) && node.name === destination.product
      ? { node, pose: this.nodePose(node) }
      : { pose: this.actorPose(destination.snapshot, destination.index, destination.product) };
  }

  /** 连续交接若取走尚在飞来的货物，就从其当前轨迹位置续接并回收旧飞行。 */
  private consumeIncoming(
    id: string,
    slot: number | null,
    product: string,
    time: number,
    from: Pose,
    last = false,
  ): number | null {
    const matches = this.transfers
      .map(
        /** 标记产品、接收方及可选槽位都匹配的在途交接，保留原数组索引便于回收。 */
        (transfer, index) =>
          transfer.product === product &&
          transfer.destination.id === id &&
          (slot === null || transfer.destination.index === slot)
            ? index
            : -1,
      )
      .filter(
        /** 剔除未匹配的索引，只在同一产品交接链中选择需要续接的记录。 */
        (index) => index >= 0,
      );

    const index = matches[last ? matches.length - 1 : 0] ?? -1;

    if (index < 0) return null;

    const incoming = this.transfers[index];
    const elapsed = Math.max(0, time - incoming.startedAt);

    if (elapsed < incoming.duration) {
      const target = this.destinationPose(incoming.destination).pose;

      from.position = transferPosition(
        incoming.from.position,
        target.position,
        transferProgress(incoming.kind, elapsed, incoming.moveDuration),
        incoming.jumpVector,
      );
    }

    this.retire(incoming);
    this.transfers.splice(index, 1);

    return incoming.destination.index;
  }

  /** 按产品复用飞行节点；总节点达到上限时先释放闲置池资源再创建所需外观。 */
  private acquire(product: string, goldCurrency = false): Node {
    const pool = this.pools.get(goldCurrency ? 'wage-coin' : product);
    let node = pool?.pop();

    if (!node && this.ownedNodes.size >= MAX_TRANSFERS) {
      for (const otherPool of this.pools.values()) {
        const unused = otherPool.pop();

        if (!unused) continue;

        unused.destroy();
        this.ownedNodes.delete(unused);
        break;
      }
    }

    if (!node) {
      node = goldCurrency
        ? this.factory.currencyCoin()
        : product === 'cash'
          ? this.factory.accessory('cash')
          : this.factory.product(product);

      this.ownedNodes.add(node);
    }

    node.name = 'Original interaction flight ' + product;
    this.space.root.addChild(node);
    node.active = true;

    return node;
  }

  /** 将完成或被接续的飞行物回收到对应产品池，并累计已结束的交接数量。 */
  private retire(transfer: InteractionTransfer): void {
    if (valid(transfer.node)) {
      transfer.node.active = false;

      if (transfer.kind === 'discard') {
        this.ownedNodes.delete(transfer.node);
        transfer.node.destroy();
      } else {
        const poolKey = transfer.goldCurrency ? 'wage-coin' : transfer.product;
        let pool = this.pools.get(poolKey);

        if (!pool) this.pools.set(poolKey, (pool = []));

        if (pool.length < MAX_TRANSFERS) pool.push(transfer.node);
        else transfer.node.destroy();
      }
    }

    transfer.node = null;
    this.totalCompleted++;
  }

  /** 恢复临时隐藏的库存节点并回收所有在途副本，供时间回退或场景重置使用。 */
  clear(): void {
    for (const node of this.hidden) if (valid(node)) node.active = true;

    this.hidden.clear();

    for (const transfer of this.transfers) this.retire(transfer);

    this.transfers.length = 0;
    this.wagePayments.clear();
  }

  /** 回收在途交接并销毁全部池节点，释放场景持有的飞行物资源与索引。 */
  destroy(): void {
    this.clear();

    for (const pool of this.pools.values())
      for (const node of pool) if (valid(node)) node.destroy();

    this.pools.clear();
    this.ownedNodes.clear();
  }
}
