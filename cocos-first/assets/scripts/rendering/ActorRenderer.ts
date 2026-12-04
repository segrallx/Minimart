// @ts-nocheck
import {
  restaurantMealPlacement,
  restaurantSeated,
  restaurantSeatedPositions,
} from '../RestaurantPresentation';
import { clinicLying, clinicLyingTransform } from '../ClinicPresentation';
import { Node, MeshRenderer, Quat, isValid } from 'cc';
import { PosePlayback, smoothYaw } from '../AnimationPlayback';
import {
  characterRole,
  customerUVs,
  usesTrolley,
  characterAction,
  characterClipRate,
  characterTransitionDuration,
  characterRootPosition,
  carriedPlacement,
  customerHat,
} from '../CharacterPresentation';
import {
  visibleCustomerItems,
  holdsCheckoutPackage,
  transformPoint,
} from '../CheckoutPresentation';
import { MowingRenderer } from './MowingRenderer';
import {
  usesVideoPresentation,
  videoCarryPlacement,
  videoWalletPlacement,
  videoWalletValues,
} from '../VideoPresentation';
import { AnimatedPart } from './AnimatedMesh';
import { createShape } from './RenderPrimitives';
import type { RenderAssets } from './RenderAssets';
import type { RenderSpace } from './RenderSpace';
import type { RenderableFactory } from './RenderableFactory';
import type { PuffRenderer } from './PuffRenderer';
import { decayBlinkVisible, walletWarningIndices } from '../DynamicActorPresentation';
import type { CarryWarning } from '../DynamicActorPresentation';

/** 动态角色直接读取 Game 已应用场景编排的最终坐标，避免重复叠加设施位置差。 */
export class ActorRenderer {
  readonly actors = new Map<string, any>();
  readonly mowing: MowingRenderer;

  /** 连接角色素材、场景空间、物件工厂与脚步特效，供后续按模拟状态同步外观。 */
  constructor(
    readonly assets: RenderAssets,
    readonly space: RenderSpace,
    readonly factory: RenderableFactory,
    readonly puffs: PuffRenderer,
  ) {
    this.mowing = new MowingRenderer(assets);
  }

  /** 汇总玩家、顾客与员工并同步存活角色，清理已离场实体及其动画资源。 */
  sync(state: any, dt: number, warning?: CarryWarning): void {
    const entities = [
      { ...state.player, id: 'player', role: 'player', walletMoney: state.money },
      ...state.customers.map(
        /** 为顾客快照补齐渲染身份，不修改模拟中的顾客对象。 */
        (entity: any) => ({ ...entity, role: 'customer' }),
      ),
      ...state.workers.map(
        /** 为员工快照补齐渲染身份，以便按岗位选择角色外观。 */
        (entity: any) => ({ ...entity, jobRole: entity.role, role: 'worker' }),
      ),
      ...(state.thieves || []).map(
        /** 小偷复用已有角色引擎，独立身份和真实背币仍由模拟层保管。 */
        (entity: any) => ({ ...entity, role: 'thief' }),
      ),
    ];

    const live = new Set(
      entities.map(
        /** 把实体标识归一为字符串，统一判断哪些已有角色仍需保留。 */
        (entity: any) => String(entity.id),
      ),
    );

    for (const [id, actor] of this.actors)
      if (!live.has(id)) {
        this.destroyActor(actor);
        this.actors.delete(id);
      }

    for (const entity of entities) this.syncActor(entity, state.time, dt, warning);
  }

  /** 将角色局部持物点转换到当前世界位置，沿用角色平滑后的朝向。 */
  actorPoint(actor: any, local: number[]) {
    const p = actor.node.worldPosition;

    const scale = actor.node.worldScale || { x: 1, y: 1, z: 1 };
    const scaled = [local[0] * scale.x, local[1] * scale.y, local[2] * scale.z];

    return transformPoint(scaled, [p.x, p.y, p.z], 180 - (actor.yaw * 180) / Math.PI);
  }

  /** 让普通封箱对准顾客躯干中线；保留原槽位高度、前伸距离和箱盖朝向。 */
  checkoutPackagePose() {
    const slot = this.assets.presentation.anchors.customer.box;

    return {
      position: [0, slot.position[1], slot.position[2]],
      rotation: Quat.fromEuler(
        new Quat(),
        0,
        (Math.atan2(slot.matrix[2], slot.matrix[0]) * 180) / Math.PI,
        0,
      ),
    };
  }

  /** 把已取走的封箱挂到与取箱终点相同的姿势，转身离店时保持在躯干正前方。 */
  mountCheckoutPackage(actor: any, node: any) {
    const pose = this.checkoutPackagePose();

    actor.node.addChild(node);
    node.setPosition(...pose.position);
    node.setRotation(pose.rotation);
    const scale = node.authoredScale;

    node.setScale(scale?.x ?? 1, scale?.y ?? 1, scale?.z ?? 1);
    actor.package = node;
  }

  /** 仅操作仍存活的角色节点；场景已销毁节点时仍释放身体与帽子的自有动态网格。 */
  destroyActor(a: any) {
    if (isValid(a.node, true)) {
      a.node.active = false;
      a.node.destroy();
    }

    a.renderers.forEach(
      /** 逐个释放身体子网格持有的动态缓冲与轮廓资源。 */
      (p) => p.part.destroy(),
    );

    a.hatMeshes?.forEach(
      /** 释放帽子的独立动画网格，避免角色离场后配饰缓冲残留。 */
      (p) => p.dynamic.destroy(),
    );
  }

  /** 创建或更新单个角色的姿态、朝向、脚步特效、配饰及持物，不改模拟库存。 */
  syncActor(e: any, time: number, dt: number, warning?: CarryWarning) {
    // 休息时停下工作与镰刀，由共享动作选择原生坐姿；复制快照不改模拟及真实付款状态。
    if (e.fatigue?.resting) e = { ...e, working: false, mowing: null };

    const id = String(e.id);
    let a = this.actors.get(id);

    if (!a) {
      const role = e.role === 'thief' ? 'player' : characterRole(e);
      const node = new Node('Original character ' + id);

      this.space.root.addChild(node);

      // Unity 迁移关通过自身数据指定视觉比例，原 APK 关卡保持默认尺寸。
      const characterScale =
        this.assets.sceneData.characterScales?.[role] ?? this.assets.sceneData.characterScale ?? 1;

      node.setScale(characterScale, characterScale, characterScale);

      const renderers = [],
        data = this.assets.characterData[role],
        pose = new PosePlayback(data.clips);

      data.topology.forEach(
        /** 按原角色拓扑为每个网格分组建立渲染部件，保持采样网格索引对应。 */
        (top: any, r: number) =>
          top.submeshes.forEach(
            /** 为当前子网格创建身体与轮廓渲染器，共用对应姿态缓冲并保留原材质坐标。 */
            (indices: any) => {
              const child = new Node('Original interpolated skinned mesh');

              node.addChild(child);
              const mr = child.addComponent(MeshRenderer);

              mr.setMaterial(
                e.role === 'thief'
                  ? (this.thiefMaterial ||= this.assets.material('#38354d'))
                  : this.assets.characterMat,
                0,
              );

              const outline = new Node('Original character silhouette');

              node.addChild(outline);
              const omr = outline.addComponent(MeshRenderer);

              omr.setMaterial(this.assets.outlineMat, 0);

              const part = new AnimatedPart(
                mr,
                omr,
                {
                  positions: pose.positions[r],
                  normals: top.normals,
                  uvs:
                    e.role === 'customer'
                      ? customerUVs(top.uv, this.assets.presentation.customerVariants, e.color)
                      : top.uv,
                  indices,
                },
                data.bounds[r],
                0.085,
                true,
              );

              renderers.push({ mr, omr, part, r });
            },
          ),
      );

      const carry = new Node('Carried original products');

      node.addChild(carry);

      a = {
        node,
        role,
        entityRole: e.role,
        renderers,
        pose,
        carry,
        lastX: e.x,
        lastZ: e.z,
        yaw: e.yaw || 0,
        moveHold: 0,
        action: '',
        clipTime: time + Number(id.replace(/\D/g, '') || 0) * 0.13,
      };

      let lower = Infinity;
      let upper = -Infinity;

      for (const positions of pose.positions)
        for (let index = 1; index < positions.length; index += 3) {
          lower = Math.min(lower, positions[index]);
          upper = Math.max(upper, positions[index]);
        }

      a.clinicHalfHeight = Number.isFinite(lower + upper) ? (lower + upper) / 2 : 3;
      a.clinicHeadHeight = Number.isFinite(upper) ? upper : 6;

      this.actors.set(id, a);

      // 接触阴影让脚部在原白色地面上仍清晰可辨。
      const shadow = createShape(
        'Contact shadow',
        this.assets.coinMesh,
        this.assets.shadowMat,
        [0, 0.06, 0],
        [1.9, 0.12, 1.3],
      );

      node.addChild(shadow);
      a.shadow = shadow;

      if (e.role === 'thief') this.addThiefAppearance(node);
    }

    const moved = Math.hypot(e.x - a.lastX, e.z - a.lastZ) > 0.002;

    a.moveHold = moved ? 0.06 : Math.max(0, a.moveHold - dt);
    const moving = !clinicLying(e.phase) && (moved || a.moveHold > 0);

    a.lastX = e.x;
    a.lastZ = e.z;

    if (moved) {
      a.dustClock = (a.dustClock || 0) + dt;
      const interval = e.role === 'player' ? 0.08 : 0.18;

      if (a.dustClock >= interval) {
        a.dustClock = 0;

        this.puffs.emitPuff(
          e.x - Math.sin(e.yaw || 0) * 0.7,
          0.24,
          -e.z + Math.cos(e.yaw || 0) * 0.7,
          e.role === 'player' ? 0.95 : 0.6,
          e.role === 'player' ? 0.32 : 0.24,
        );
      }
    } else a.dustClock = 0;

    a.yaw = smoothYaw(a.yaw, e.yaw || 0, dt);
    const seated = restaurantSeated(e.phase);
    const lying = clinicLying(e.phase);

    if (lying) a.yaw = e.yaw || 0;

    const clinicPose = lying
      ? clinicLyingTransform({ ...e, yaw: a.yaw }, a.clinicHalfHeight * a.node.scale.y)
      : null;

    const position = clinicPose
      ? clinicPose.position
      : seated
        ? [e.x, e.y ?? 0, -e.z]
        : characterRootPosition(e, a.yaw);

    const current = a.node.position;

    // Creator 相同值的 setter 也会使整棵角色树失效，站立时保留原变换即可。
    if (current.x !== position[0] || current.y !== position[1] || current.z !== position[2])
      a.node.setPosition(...position);

    if (e.mowing) a.yaw = smoothYaw(a.yaw, e.mowing.yaw, dt);

    if (a.renderedYaw !== a.yaw || a.clinicLying !== lying) {
      if (clinicPose) a.node.setRotationFromEuler(...clinicPose.rotation);
      else a.node.setRotationFromEuler(0, 180 - (a.yaw * 180) / Math.PI, 0);

      a.renderedYaw = a.yaw;
      a.clinicLying = lying;
    }

    if (a.shadow) a.shadow.active = !lying;

    const videoCarry = usesVideoPresentation(this.assets.datasetRoot) && e.role !== 'customer';
    const inventory = e.role === 'customer' ? visibleCustomerItems(e) : e.inventory || [];

    e.checkoutCarryWhileFlying =
      e.phase === 'checkout' &&
      e.checkoutLastPackedAt != null &&
      time - e.checkoutLastPackedAt < 0.5;

    const usingTrolley = usesTrolley(e, !!a.trolley),
      action = e.mowing ? 'Idle_Happy_Carry' : characterAction(e, moving, !!a.trolley);

    if (a.action !== action) {
      if (a.action && (!a.action.startsWith('Run') || !action.startsWith('Run'))) a.clipTime = 0;

      a.action = action;
    }

    a.clipTime += dt * characterClipRate(e, action);
    a.pose.transition = characterTransitionDuration(action);
    a.pose.update(action, a.clipTime, dt);

    const basePositions = this.mowing.sync(a, e, time);
    let renderedPositions = basePositions;

    if (seated) {
      a.seatedPositions ??= [];

      for (let index = 0; index < basePositions.length; index++)
        a.seatedPositions[index] = restaurantSeatedPositions(
          basePositions[index],
          a.seatedPositions[index],
        );

      renderedPositions = a.seatedPositions;
    }

    a.renderers.forEach(
      /** 将本帧身体姿态写入各自网格，确保不同子网格读取正确的顶点数组。 */
      (pair) => pair.part.update(renderedPositions[pair.r]),
    );

    if (e.role === 'customer') {
      const hatKey = customerHat(e, this.assets.presentation);

      if (hatKey && !a.hat) {
        a.hat = new Node('Original animated customer hat');
        a.node.addChild(a.hat);
        a.hatKey = hatKey;
        a.hatMeshes = [];
        const asset = this.assets.accessories.assets[hatKey];

        a.hatPose = new PosePlayback(asset.clips, true);

        asset.submeshes.forEach(
          /** 按帽子原始子网格和材质建立独立动画部件，使帽子跟随同一动作时间轴。 */
          (part: any) => {
            const child = new Node('hat');

            a.hat.addChild(child);
            const mr = child.addComponent(MeshRenderer);

            mr.setMaterial(
              this.assets.accessoryMaterials[part.material || asset.material] ||
                this.assets.characterMat,
              0,
            );

            const dynamic = new AnimatedPart(
              mr,
              null,
              {
                positions: a.hatPose.positions[0],
                normals: asset.normals,
                uvs: asset.uvs,
                indices: part.indices,
              },
              asset.bounds,
              0.045,
            );

            a.hatMeshes.push({ mr, part, dynamic });
          },
        );
      }

      if (a.hat) {
        a.hatPose.transition = characterTransitionDuration(action);
        a.hatPose.update(action, a.clipTime, dt);

        a.hatMeshes.forEach(
          /** 把本帧帽子姿态同步到所有帽子子网格，避免配饰与身体动作错帧。 */
          (pair) => pair.dynamic.update(a.hatPose.positions[0]),
        );
      }

      if (e.desired > 3 && !a.trolley) {
        a.trolley = this.factory.accessory('trolley');
        a.node.addChild(a.trolley);
      }

      if (a.trolley) {
        a.trolley.active =
          e.phase !== 'exit' &&
          !['pickup', 'payment-wait', 'cash-flight', 'complete'].includes(e.checkoutPhase);

        if (e.checkoutPhase !== 'closing') {
          const scale = a.trolley.scale;

          if (scale.x !== 1 || scale.y !== 1 || scale.z !== 1) a.trolley.setScale(1, 1, 1);
        }
      }

      if (
        e.phase === 'exit' &&
        (!e.checkoutPhase || e.checkoutPhase === 'complete') &&
        (e.basket?.length || 0) &&
        !a.package
      ) {
        a.package = this.factory.package();
        this.factory.setPackageClosed(a.package, true);
        this.mountCheckoutPackage(a, a.package);
      }

      if (a.package) a.package.active = holdsCheckoutPackage(e);
    }

    if (a.hat && a.hat.position.y !== (seated ? 0.35 : 0))
      a.hat.setPosition(0, seated ? 0.35 : 0, 0);

    const signature = JSON.stringify([usingTrolley, inventory]);

    a.carry.active = !lying && !(e.role === 'customer' && e.phase === 'exit');

    if (a.signature !== signature) {
      a.carry.destroyAllChildren();
      let mealIndex = 0;

      (videoCarry ? inventory.slice(0, 60) : inventory).forEach(
        /** 按库存顺序重建可见货物，并放到对应手部或购物车堆叠槽位。 */
        (p: any, i: number) => {
          const product = typeof p === 'string' ? p : p.product;
          const n = this.factory.product(product);

          a.carry.addChild(n);

          const placement = videoCarry
            ? product === 'meal'
              ? restaurantMealPlacement(mealIndex++)
              : videoCarryPlacement(i)
            : carriedPlacement(this.assets.presentation, a.role, i, usingTrolley);

          // 商品已按统一世界单位导入，只补偿人物缩放，避免手中货物跟着人物变大。
          const scale = a.node.scale;

          const size = videoCarry && p === 'cotton' ? 0.72 : 1;

          n.setScale(size / scale.x, size / scale.y, size / scale.z);
          n.setPosition(...placement.position);
          n.setRotationFromEuler(0, placement.yaw, 0);
        },
      );

      a.signature = signature;
    }

    if ((videoCarry && e.role === 'player') || e.role === 'thief')
      this.syncVideoWallet(
        a,
        e.role === 'thief' ? e.money || 0 : e.walletMoney || 0,
        inventory.length > 0,
      );

    if (e.role === 'player') {
      const expired = new Set(warning?.itemIndices || []);
      const coins = walletWarningIndices(a.walletCoinValues || [], warning?.cash || 0);
      const visible = decayBlinkVisible(time);

      for (const [index, node] of a.carry.children.entries()) {
        node.decayWarning = expired.has(index);
        node.active = !node.decayWarning || visible;
      }

      for (const [index, node] of (a.walletCoins?.children || []).entries()) {
        node.decayWarning = coins.has(index);
        node.active = !node.decayWarning || visible;
      }
    }
  }

  private thiefMaterial: any;

  /** 深色身体配白色眼罩与条纹，使用现有几何和动作让小偷明显区别员工。 */
  private addThiefAppearance(node: Node): void {
    const mask = createShape(
      '小偷面罩',
      this.assets.box,
      this.thiefMaterial,
      [0, 5.5, 0.6],
      [1.65, 0.55, 0.28],
    );

    node.addChild(mask);

    for (const side of [-1, 1])
      node.addChild(
        createShape(
          '小偷白眼',
          this.assets.box,
          this.assets.white,
          [side * 0.4, 5.55, 0.8],
          [0.32, 0.16, 0.1],
        ),
      );

    for (let index = 0; index < 3; index++)
      node.addChild(
        createShape(
          '小偷衣服条纹',
          this.assets.box,
          this.assets.white,
          [0, 3.2 + index * 0.4, 0.46],
          [1.4, 0.17, 0.16],
        ),
      );
  }

  /** 钱包金币独立挂在后背，不进入物料背包；支付后按真实余额立刻缩短背柱。 */
  private syncVideoWallet(actor: any, money: number, carriesProducts: boolean): void {
    const values = videoWalletValues(money);

    if (!actor.walletCoins) {
      actor.walletCoins = new Node('后背金币 · 与物料容量独立');
      actor.node.addChild(actor.walletCoins);
    }

    const signature = JSON.stringify([values, carriesProducts]);

    if (actor.walletSignature === signature) return;

    actor.walletCoins.destroyAllChildren();
    actor.walletCoinValues = values;

    for (const [index, value] of values.entries()) {
      const coin = this.factory.currencyCoin();
      const placement = videoWalletPlacement(index, carriesProducts);

      coin.name = `后背金币 ${index + 1} · ${value}`;
      actor.walletCoins.addChild(coin);
      coin.setPosition(...placement.position);
      coin.setScale(1 / actor.node.scale.x, 1 / actor.node.scale.y, 1 / actor.node.scale.z);
      coin.representedValue = value;
    }

    actor.walletSignature = signature;
  }

  /** 清理全部角色与索引，供场景卸载或重新载入时释放渲染资源。 */
  destroy() {
    for (const actor of this.actors.values()) this.destroyActor(actor);

    this.actors.clear();
  }
}
