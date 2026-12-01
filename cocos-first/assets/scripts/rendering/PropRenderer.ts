// @ts-nocheck
import { Node, MeshRenderer, Quat } from 'cc';
import { PosePlayback, animationBounds, sampleInterval } from '../AnimationPlayback';
import { deliveryMotion } from '../DeliveryPresentation';
import { AnimatedPart } from './AnimatedMesh';
import { sourceFacilityId } from './RenderPrimitives';
import { NativePropAnimator } from './NativePropAnimator';
import type { RenderAssets } from './RenderAssets';
import type { RenderSpace } from './RenderSpace';

/** 在持久编辑源节点空间内插值世界烘焙姿态，保留叶节点的独立编辑。 */
export class PropRenderer {
  readonly props: any[] = [];
  readonly deliverySlots = new Map<string, any[]>();

  /** 接入设施动画资源和编辑器空间，保持动画状态由此渲染器独立持有。 */
  constructor(
    readonly assets: RenderAssets,
    readonly space: RenderSpace,
  ) {}

  /** 为烘焙世界顶点建立动态网格，利用分层逆 TRS 保留设施与叶节点的独立编辑。 */
  initialize(): void {
    for (const item of this.assets.propsData.items) {
      const stationId = item.stationId || sourceFacilityId('/' + item.sourcePath);
      const node = new Node('Original animation ' + item.name);

      this.space.facilityRoot(stationId).addChild(node);
      const renderers: any[] = [];
      const authoredRoots: Node[] = [];

      item.topology.forEach(
        /** 为各烘焙渲染部件寻找持久源节点，并构造保留编辑变换的网格父级。 */
        (topology: any, rendererIndex: number) => {
          const sourcePath = '/' + topology.sourcePath;

          this.assets.animatedPaths.add(sourcePath);

          if (
            item.stationId
              ? topology.defaultVisible === false
              : item.name.startsWith('Animal_Chicken') && rendererIndex > 0
          )
            return;

          const bound = this.space.bindings?.getSourceNode(sourcePath);

          const source = this.assets.sceneData.nodes.find(
            /** 按完整路径匹配 APK 原始源节点，供逆变换还原使用。 */
            (entry: any) => entry.name === sourcePath,
          );

          if (source?.extras?.runtimeVisible === false) return;

          let rendererParent = node;

          if (bound && source) {
            // 姿态帧包含原始世界位置，以三个 TRS 节点表达 E * inverse(S)，避免分解含非均匀缩放的逆矩阵。
            // E 使用编辑后叶节点的完整世界变换，使设施和独立叶节点编辑各生效一次。
            // 初建时按本关占地缩放的设施也保留烘焙缩放，不能把这次作者缩放一并抵消。
            const scale = source.extras?.originalScale || source.scale || [1, 1, 1];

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
            // 自定义关可预先转动静态源节点，逆变换仍须使用动画烘焙时的原始旋转。
            const [x, y, z, w] = source.extras?.originalRotation || source.rotation || [0, 0, 0, 1];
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
              ...(source.extras?.originalTranslation || source.translation || [0, 0, 0]).map(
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

      const nativeAnimator = item.nativeAnimator
        ? new NativePropAnimator(item.nativeAnimator, item.clips)
        : null;

      this.props.push({
        item,
        node,
        renderers,
        pose,
        stationId,
        authoredRoots,
        nativeAnimator,
        clipTime: 0,
      });
    }
  }

  /** 依据设施生产状态选择原版动作并插值姿态，隐藏未启用设施的动画。 */
  sync(state: any, game: any, dt: number): void {
    for (const prop of this.props) {
      const station = game.station(prop.stationId);

      const delivery = prop.item.delivery
        ? deliveryMotion(prop.item.delivery, station || {})
        : null;

      prop.node.active = !!station?.active && delivery?.visible !== false;

      for (const root of prop.authoredRoots) root.active = prop.node.active;

      if (!prop.node.active) continue;

      if (prop.nativeAnimator) {
        // 自动产出在未满容量时持续生产，不能仅在完全零库存时播放原工作动作。
        const producing =
          station.kind === 'plant'
            ? Number(station.stock) < Number(station.capacity)
            : !!station.processing;

        const sample = prop.nativeAnimator.update(producing, dt, station.animationSpeed || 1);

        prop.pose.transition = sample.transition;
        prop.pose.update(sample.action, sample.time, sample.blendDt);

        for (const pair of prop.renderers) pair.part.update(prop.pose.positions[pair.r]);

        continue;
      }

      let action: string;

      if (prop.item.idleClip && prop.item.workClip) {
        const working = delivery
          ? delivery.moving
          : station.kind === 'plant'
            ? !station.stock
            : !!station.processing;

        action = working ? prop.item.workClip : prop.item.idleClip;
      } else if (station.kind === 'plant') action = station.stock ? 'Plant_Idle' : 'Plant_Work';
      else if (station.id === 'cow') action = station.processing ? 'Cow_Eat' : 'Cow_LookLeftRight';
      else if (station.id.startsWith('chicken'))
        action = station.processing ? 'chicken_Eat' : 'chicken_TurnHead';
      else if (station.id === 'mill')
        action = station.processing ? 'WheatMill_Work' : 'WheatMill_Idle';
      else action = station.processing ? 'Machine_Work' : 'Machine_Idle';

      if (delivery && prop.deliveryPhase !== station.deliveryPhase) {
        prop.deliveryPhase = station.deliveryPhase;
        prop.clipTime = 0;
      }

      const animationRate = delivery
        ? station.deliveryPhase === 'return'
          ? prop.item.delivery.returnAnimationRate
          : prop.item.delivery.departureAnimationRate
        : station.animationSpeed || 1;

      if (delivery) prop.pose.transition = prop.item.delivery.transition;

      prop.clipTime += dt * animationRate;
      prop.pose.update(action, prop.clipTime, dt);

      if (delivery) {
        if (!prop.deliveryPositions) {
          prop.deliveryPositions = prop.pose.positions.map(
            /** 单独保存位移后的输出，动作过渡缓冲始终保留未平移的骨骼姿态。 */
            (positions: Float32Array) => new Float32Array(positions.length),
          );
        }

        for (let renderer = 0; renderer < prop.pose.positions.length; renderer++) {
          const source = prop.pose.positions[renderer];
          const positions = prop.deliveryPositions[renderer];

          for (let index = 0; index < source.length; index += 3) {
            positions[index] = source[index] + delivery.offset[0];
            positions[index + 1] = source[index + 1] + delivery.offset[1];
            positions[index + 2] = source[index + 2] + delivery.offset[2];
          }
        }

        this.syncDeliverySlots(prop, state.time, delivery.offset);
      }

      for (const pair of prop.renderers)
        pair.part.update((delivery ? prop.deliveryPositions : prop.pose.positions)[pair.r]);
    }
  }

  /** 采样仍留在旧骨架下的原货槽空闲动画，与新车身动画独立推进并共同接受原车位移。 */
  private syncDeliverySlots(prop: any, time: number, offset: number[]): void {
    const clip = prop.item.delivery.cargoAnimation;
    const { left, right, alpha } = sampleInterval(clip, time);
    let slots = this.deliverySlots.get(prop.stationId);

    if (!slots) {
      slots = clip.frames[0].map(
        /** 预分配每个原货槽的可变变换，逐帧复用以减少货物更新分配。 */
        () => ({ position: [0, 0, 0], scale: [1, 1, 1], rotation: [0, 0, 0, 1] }),
      );

      this.deliverySlots.set(prop.stationId, slots);
    }

    for (let index = 0; index < slots.length; index++) {
      const from = clip.frames[left][index];
      const to = clip.frames[right][index];
      const slot = slots[index];

      for (let axis = 0; axis < 3; axis++) {
        slot.position[axis] =
          from.position[axis] + (to.position[axis] - from.position[axis]) * alpha + offset[axis];

        slot.scale[axis] = from.scale[axis] + (to.scale[axis] - from.scale[axis]) * alpha;
      }

      const rotation = Quat.slerp(
        new Quat(),
        new Quat(...from.rotation),
        new Quat(...to.rotation),
        alpha,
      );

      slot.rotation[0] = rotation.x;
      slot.rotation[1] = rotation.y;
      slot.rotation[2] = rotation.z;
      slot.rotation[3] = rotation.w;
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
    this.deliverySlots.clear();
  }
}
