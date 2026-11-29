// @ts-nocheck
import { Node, MeshRenderer, Quat, Vec3, isValid } from 'cc';
import { createShape, expandedGeometry } from './RenderPrimitives';
import type { RenderAssets } from './RenderAssets';
import type { RenderSpace } from './RenderSpace';

/** 持久编辑器网格是场景变换的权威来源，运行时复用其完整编辑结果。 */
export class StaticSceneRenderer {
  readonly sourceNodes: any[] = [];
  private ownedNodes: Node[] = [];
  private groundBinding: any;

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

      this.sourceNodes.push({
        node,
        name: source.name,
        extras: source.extras,
        base: node.position.clone(),
        baseActive: node.active,
        bound: !!bound,
        nativeRenderer,
        originalMaterials,
        originalRendererEnabled,
        visualNodes,
      });
    }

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

  /** 按设施与阶段状态同步可见性，并以编辑后的关门位置驱动自动门。 */
  sync(state: any, game: any): void {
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

      if (source.name.includes('Door_Sliding')) {
        const position = source.node.worldPosition;
        const near = Math.hypot(state.player.x - position.x, -state.player.z - position.z) < 15;
        const offset = near ? (source.name.includes('Left') ? -3 : 3) : 0;

        // 自动门以编辑后的关闭位置为基准，避免运行时退回 APK 原始坐标。
        source.node.setPosition(source.base.x + offset, source.base.y, source.base.z);
      }
    }
  }

  /** 仅恢复仍存活的编辑器节点；场景卸载先销毁子节点，不能再写其已清空的材质槽。 */
  destroy(): void {
    for (const source of this.sourceNodes) {
      if (!isValid(source.node, true)) continue;

      if (source.bound) source.node.active = source.baseActive;

      if (isValid(source.nativeRenderer, true) && source.originalMaterials)
        source.nativeRenderer.sharedMaterials = source.originalMaterials;

      if (isValid(source.nativeRenderer, true))
        source.nativeRenderer.enabled = source.originalRendererEnabled;
    }

    if (isValid(this.groundBinding?.renderer, true))
      this.groundBinding.renderer.sharedMaterials = this.groundBinding.materials;

    for (const node of this.ownedNodes) if (isValid(node, true)) node.destroy();

    this.sourceNodes.length = 0;
    this.ownedNodes.length = 0;
    this.groundBinding = null;
  }
}
