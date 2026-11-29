// @ts-nocheck
import { Node, MeshRenderer, Quat } from 'cc';
import { PosePlayback, animationBounds } from '../AnimationPlayback';
import { AnimatedPart } from './AnimatedMesh';
import { sourceFacilityId } from './RenderPrimitives';
import type { RenderAssets } from './RenderAssets';
import type { RenderSpace } from './RenderSpace';

/** 在持久编辑源节点空间内插值世界烘焙姿态，保留叶节点的独立编辑。 */
export class PropRenderer {
  readonly props: any[] = [];

  /** 接入设施动画资源和编辑器空间，保持动画状态由此渲染器独立持有。 */
  constructor(
    readonly assets: RenderAssets,
    readonly space: RenderSpace,
  ) {}

  /** 为烘焙世界顶点建立动态网格，利用分层逆 TRS 保留设施与叶节点的独立编辑。 */
  initialize(): void {
    for (const item of this.assets.propsData.items) {
      const stationId = sourceFacilityId('/' + item.sourcePath);
      const node = new Node('Original animation ' + item.name);

      this.space.facilityRoot(stationId).addChild(node);
      const renderers: any[] = [];
      const authoredRoots: Node[] = [];

      item.topology.forEach(
        /** 为各烘焙渲染部件寻找持久源节点，并构造保留编辑变换的网格父级。 */
        (topology: any, rendererIndex: number) => {
          const sourcePath = '/' + topology.sourcePath;

          this.assets.animatedPaths.add(sourcePath);

          if (item.name.startsWith('Animal_Chicken') && rendererIndex > 0) return;

          const bound = this.space.bindings?.getSourceNode(sourcePath);

          const source = this.assets.sceneData.nodes.find(
            /** 按完整路径匹配 APK 原始源节点，供逆变换还原使用。 */
            (entry: any) => entry.name === sourcePath,
          );

          let rendererParent = node;

          if (bound && source) {
            // 姿态帧包含原始世界位置，以三个 TRS 节点表达 E * inverse(S)，避免分解含非均匀缩放的逆矩阵。
            // E 使用编辑后叶节点的完整世界变换，使设施和独立叶节点编辑各生效一次。
            const scale = source.scale || [1, 1, 1];

            if (
              scale.some(
                /** 拒绝原始零缩放，避免产生无法还原的动画坐标。 */
                (value: number) => Math.abs(value) < 1e-12,
              )
            ) {
              throw new Error(`Animated source ${sourcePath} has a non-invertible original scale`);
            }

            const inverseScale = new Node('Original animation inverse scale');

            bound.addChild(inverseScale);

            inverseScale.setScale(
              ...scale.map(
                /** 逐轴取缩放倒数，在独立节点中保留非均匀缩放。 */
                (value: number) => 1 / value,
              ),
            );

            const inverseRotation = new Node('Original animation inverse rotation');

            inverseScale.addChild(inverseRotation);
            const [x, y, z, w] = source.rotation || [0, 0, 0, 1];
            const lengthSquared = x * x + y * y + z * z + w * w;

            inverseRotation.setRotation(
              new Quat(
                -x / lengthSquared,
                -y / lengthSquared,
                -z / lengthSquared,
                w / lengthSquared,
              ),
            );

            rendererParent = new Node('Original animation inverse translation');
            inverseRotation.addChild(rendererParent);

            rendererParent.setPosition(
              ...(source.translation || [0, 0, 0]).map(
                /** 逐轴取原始平移的相反值，抵消世界顶点中的烘焙平移。 */
                (value: number) => -value,
              ),
            );

            authoredRoots.push(inverseScale);
          }

          topology.submeshes.forEach(
            /** 按原子网格索引与材质槽创建动态基础面和轮廓配对。 */
            (indices: number[], materialIndex: number) => {
              const meshNode = new Node(topology.name);

              rendererParent.addChild(meshNode);
              const mr = meshNode.addComponent(MeshRenderer);

              mr.setMaterial(
                this.assets.propMaterials[topology.materials[materialIndex]] ||
                  Object.values(this.assets.propMaterials)[0],
                0,
              );

              const outline = new Node('Prop silhouette');

              rendererParent.addChild(outline);
              const omr = outline.addComponent(MeshRenderer);

              omr.setMaterial(this.assets.outlineMat, 0);
              renderers.push({ mr, omr, r: rendererIndex, i: materialIndex });
            },
          );
        },
      );

      const pose = new PosePlayback(item.clips);

      for (const pair of renderers) {
        const topology = item.topology[pair.r];

        pair.part = new AnimatedPart(
          pair.mr,
          pair.omr,
          {
            positions: pose.positions[pair.r],
            normals: topology.normals,
            uvs: topology.uv,
            indices: topology.submeshes[pair.i],
          },
          animationBounds(item.clips, pair.r),
          0.05,
          true,
        );
      }

      this.props.push({ item, node, renderers, pose, stationId, authoredRoots, clipTime: 0 });
    }
  }

  /** 依据设施生产状态选择原版动作并插值姿态，隐藏未启用设施的动画。 */
  sync(state: any, game: any, dt: number): void {
    for (const prop of this.props) {
      const station = game.station(prop.stationId);

      prop.node.active = !!station?.active;

      for (const root of prop.authoredRoots) root.active = prop.node.active;

      if (!prop.node.active) continue;

      let action: string;

      if (station.kind === 'plant') action = station.stock ? 'Plant_Idle' : 'Plant_Work';
      else if (station.id === 'cow') action = station.processing ? 'Cow_Eat' : 'Cow_LookLeftRight';
      else if (station.id.startsWith('chicken'))
        action = station.processing ? 'chicken_Eat' : 'chicken_TurnHead';
      else if (station.id === 'mill')
        action = station.processing ? 'WheatMill_Work' : 'WheatMill_Idle';
      else action = station.processing ? 'Machine_Work' : 'Machine_Idle';

      prop.clipTime += dt * (station.animationSpeed || 1);
      prop.pose.update(action, prop.clipTime, dt);

      for (const pair of prop.renderers) pair.part.update(prop.pose.positions[pair.r]);
    }
  }

  /** 释放动画动态网格与逆变换节点，避免破坏编辑器原始父节点。 */
  destroy(): void {
    for (const prop of this.props) {
      for (const pair of prop.renderers) pair.part.destroy();

      for (const root of prop.authoredRoots) root.destroy();

      prop.node.destroy();
    }

    this.props.length = 0;
  }
}
