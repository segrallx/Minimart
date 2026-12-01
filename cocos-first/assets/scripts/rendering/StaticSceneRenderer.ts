// @ts-nocheck
import { Node, MeshRenderer, Mat4, Quat, Vec3, isValid } from 'cc';
import { createShape, expandedGeometry } from './RenderPrimitives';
import { NATIVE_DOOR, overlapsDoor, SlidingDoorMotion } from './SlidingDoor';
import type { RenderAssets } from './RenderAssets';
import type { RenderSpace } from './RenderSpace';

/** 持久编辑器网格是场景变换的权威来源，运行时复用其完整编辑结果。 */
export class StaticSceneRenderer {
  readonly sourceNodes: any[] = [];
  private ownedNodes: Node[] = [];
  private groundBinding: any;
  private doors = new Map<string, any>();

  /** 接入共享资源及编辑坐标空间，并单独追踪运行时创建的节点。 */
  constructor(
    readonly assets: RenderAssets,
    readonly space: RenderSpace,
  ) {}

  /** 复用编辑器静态节点及其完整变换，仅补建缺失节点、材质和独立轮廓。 */
  initialize(): void {
    this.space.registerSources(this.assets.sceneData.nodes);

    for (const source of this.assets.sceneData.nodes) {
      const bound = this.space.bindings?.getSourceNode(source.name);
      const node = bound || new Node(source.name);

      if (!bound) {
        this.space.facilityRoot(this.space.facilityId(source.name, source.extras)).addChild(node);

        if (source.translation) node.setPosition(...source.translation);

        if (source.rotation) node.setRotation(new Quat(...source.rotation));

        if (source.scale) node.setScale(...source.scale);

        this.ownedNodes.push(node);
      }

      const nativeRenderer = bound?.getComponent(MeshRenderer);
      const originalMaterials = nativeRenderer?.sharedMaterials.slice();
      const originalRendererEnabled = nativeRenderer?.enabled;
      const visualNodes: Node[] = [];
      const parts = this.assets.sceneMeshes[source.mesh] || [];
      const floor = source.name.endsWith('/floor') || /\/store_Tile0[12]$/.test(source.name);

      parts.forEach(
        /** 为各静态子网格复用原生材质槽，必要时补建基础面和轮廓。 */
        (part: any, index: number) => {
          const material = floor ? this.assets.floorMaterial(part.mat) : part.mat;

          if (nativeRenderer?.mesh) nativeRenderer.setMaterial(material, index);
          else {
            const child = createShape(
              'Runtime static primitive ' + index,
              part.mesh,
              material,
              [0, 0, 0],
            );

            node.addChild(child);
            this.ownedNodes.push(child);
            visualNodes.push(child);
          }

          if (part.outline && !source.name.endsWith('/floor')) {
            const scale = source.scale ? Math.max(...source.scale.map(Math.abs)) : 1;

            const mesh = this.assets.mesh(
              expandedGeometry(part.geometry, 0.05 / Math.max(0.01, scale)),
            );

            const child = createShape(
              'Runtime original toon silhouette',
              mesh,
              this.assets.outlineMat,
              [0, 0, 0],
            );

            node.addChild(child);
            this.ownedNodes.push(child);
            visualNodes.push(child);
          }
        },
      );

      const record = {
        node,
        name: source.name,
        extras: source.extras,
        base: node.position.clone(),
        baseScale: node.scale.clone(),
        baseActive: node.active,
        bound: !!bound,
        nativeRenderer,
        originalMaterials,
        originalRendererEnabled,
        visualNodes,
      };

      this.sourceNodes.push(record);

      const doorMatch = source.name.match(
        /^(.*\/Door_Sliding[^/]*\/door_Sliding)\/door_Sliding_(Left|Right)$/,
      );

      if (doorMatch) {
        const group = this.doors.get(doorMatch[1]) || { motion: new SlidingDoorMotion() };

        group[doorMatch[2].toLowerCase()] = record;
        this.doors.set(doorMatch[1], group);
      }
    }

    if (this.assets.sceneData.omitGround) return;

    const bound = this.space.bindings?.getSourceNode('__originalGround');

    if (bound) {
      const renderer = bound.getComponent(MeshRenderer);

      this.groundBinding = { renderer, materials: renderer?.sharedMaterials.slice() };

      if (renderer) renderer.setMaterial(this.assets.groundMaterial, 0);
    } else {
      const node = createShape(
        'Original ground (Unity Transform 15499)',
        this.assets.groundMesh,
        this.assets.groundMaterial,
        [0, 0, 0],
      );

      this.space.root.addChild(node);
      this.ownedNodes.push(node);
    }
  }

  /** 按设施与阶段状态同步可见性，门组单独使用原触发盒和缩放补间。 */
  sync(state: any, game: any, dt = 0): void {
    for (const source of this.sourceNodes) {
      const facilityId = this.space.facilityId(source.name, source.extras);
      const station = facilityId && game.station(facilityId);

      let active =
        source.baseActive &&
        source.extras?.runtimeVisible !== false &&
        (!station || station.active !== false);

      if (source.extras?.activationStageIds) {
        active &&=
          !!source.extras.initiallyActive ||
          source.extras.activationStageIds.some(
            /** 扩建存在多个激活来源时任一完成即可显露，仍同时受设施自身解锁状态约束。 */
            (id: string) => state.unlockedStages.includes(id),
          );
      }

      if (source.name.includes('/StoreTile1/')) active &&= state.unlockedStages.includes('tile1');

      if (source.name.includes('/StoreTile2/')) active &&= state.unlockedStages.includes('tile2');

      // 鸡窝在购买养鸡设施之前就应可见。
      if (this.assets.datasetRoot === 'mm' && source.name.endsWith('/chicken_Nest'))
        active = source.baseActive;

      source.node.active = active;
      // 源节点仍是烘焙动画的编辑变换父级，只隐藏本渲染器的静态面，不影响其他子节点和鸡窝。
      const animated = this.assets.animatedPaths.has(source.name);

      if (source.nativeRenderer)
        source.nativeRenderer.enabled = !animated && source.originalRendererEnabled;

      for (const visual of source.visualNodes) visual.active = !animated;
    }

    this.syncDoors(state, dt);
  }

  /** 从关门时的作者变换重建原门组触发盒，不让活动门片的缩放反过来改变触发范围。 */
  private closedDoorMatrix(source: any): Mat4 {
    const local = Mat4.fromRTS(new Mat4(), source.node.rotation, source.base, source.baseScale);

    return source.node.parent
      ? Mat4.multiply(new Mat4(), source.node.parent.worldMatrix, local)
      : local;
  }

  /** 两叶共用固定的三十单位触发盒，玩家、顾客与员工均按原角色碰撞体触发开门。 */
  private syncDoors(state: any, dt: number): void {
    const actors = [
      { ...state.player, id: 'player', kind: 'player' },
      ...(state.customers || []).map(
        /** 原 Customer 层参与门触发，不能等玩家靠近才给购物顾客开门。 */
        (actor: any) => ({ ...actor, id: `customer:${actor.id}`, kind: 'customer' }),
      ),
      ...(state.workers || []).map(
        /** Player 层也包含员工；固定收银员保留较小的原盒体尺寸。 */
        (actor: any) => ({
          ...actor,
          id: `worker:${actor.id}`,
          kind: actor.role === 'cashier' && this.assets.datasetRoot !== 'mm' ? 'cashier' : 'worker',
        }),
      ),
    ];

    for (const group of this.doors.values()) {
      if (!group.left || !group.right) continue;

      const leftMatrix = this.closedDoorMatrix(group.left);
      const rightMatrix = this.closedDoorMatrix(group.right);
      const left = Vec3.transformMat4(new Vec3(), new Vec3(), leftMatrix);
      const right = Vec3.transformMat4(new Vec3(), new Vec3(), rightMatrix);
      const xPoint = Vec3.transformMat4(new Vec3(), new Vec3(1, 0, 0), leftMatrix);
      const zPoint = Vec3.transformMat4(new Vec3(), new Vec3(0, 0, 1), leftMatrix);
      const xLength = Math.hypot(xPoint.x - left.x, xPoint.z - left.z);
      const zLength = Math.hypot(zPoint.x - left.x, zPoint.z - left.z);

      const trigger = {
        x: (left.x + right.x) / 2,
        z: -(left.z + right.z) / 2,
        axisX: { x: (xPoint.x - left.x) / xLength, z: -(xPoint.z - left.z) / xLength },
        axisZ: { x: (zPoint.x - left.x) / zLength, z: -(zPoint.z - left.z) / zLength },
        halfX: NATIVE_DOOR.halfSize * xLength,
        halfZ: NATIVE_DOOR.halfSize * zLength,
      };

      const occupants = new Set<string>();

      if (group.left.node.active && group.right.node.active)
        for (const actor of actors) if (overlapsDoor(trigger, actor)) occupants.add(actor.id);

      const scale = group.motion.sync(occupants, dt);

      for (const source of [group.left, group.right]) {
        const x = source.baseScale.x * scale;
        const current = source.node.scale;

        // 开关补间仍逐帧推进，完全静止时不让相同缩放反复污染门和子节点的矩阵。
        if (current.x !== x || current.y !== source.baseScale.y || current.z !== source.baseScale.z)
          source.node.setScale(x, source.baseScale.y, source.baseScale.z);
      }
    }
  }

  /** 仅恢复仍存活的编辑器节点；场景卸载先销毁子节点，不能再写其已清空的材质槽。 */
  destroy(): void {
    for (const source of this.sourceNodes) {
      if (!isValid(source.node, true)) continue;

      if (source.bound) {
        source.node.active = source.baseActive;
        source.node.setScale(source.baseScale);
      }

      if (isValid(source.nativeRenderer, true) && source.originalMaterials)
        source.nativeRenderer.sharedMaterials = source.originalMaterials;

      if (isValid(source.nativeRenderer, true))
        source.nativeRenderer.enabled = source.originalRendererEnabled;
    }

    if (isValid(this.groundBinding?.renderer, true))
      this.groundBinding.renderer.sharedMaterials = this.groundBinding.materials;

    for (const node of this.ownedNodes) if (isValid(node, true)) node.destroy();

    this.sourceNodes.length = 0;
    this.doors.clear();
    this.ownedNodes.length = 0;
    this.groundBinding = null;
  }
}
