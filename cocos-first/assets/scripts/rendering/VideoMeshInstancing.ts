import { Material, MeshRenderer, isValid } from 'cc';
import type { Node } from 'cc';

interface InstancedRendererBinding {
  renderer: MeshRenderer;
  original: (Material | null)[];
  applied: (Material | null)[];
}

/** 仅在视频关运行实例合批重复模型，完整保留作者节点、材质属性和场景资产。 */
export class VideoMeshInstancing {
  private readonly materials = new Map<Material, Material>();
  private readonly bindings: InstancedRendererBinding[] = [];
  private initialized = false;

  /** 保存场景身份，其他关卡即使复用相同原材质也不进入本次优化。 */
  constructor(private readonly datasetRoot: string) {}

  /** 在角色创建前一次性替换原生共享材质，同一原材质始终共用一份运行副本。 */
  initialize(root: Node): void {
    if (this.initialized || this.datasetRoot !== 'mm/unity-egypt1201-video') return;

    this.initialized = true;

    for (const renderer of root.getComponentsInChildren(MeshRenderer)) {
      if (!renderer.mesh) continue;

      const original = renderer.sharedMaterials.slice();

      const applied = original.map(
        /** 只替换明确支持实例矩阵的不透明着色器，空槽和其它管线保持原引用。 */
        (material) =>
          material && this.supportsInstancing(material) ? this.copy(material) : material,
      );

      if (
        applied.every(
          /** 所有材质槽都未变化时不触碰原生渲染器，避免无效管线重建。 */
          (material, index) => material === original[index],
        )
      )
        continue;

      renderer.sharedMaterials = applied;
      this.bindings.push({ renderer, original, applied: applied.slice() });
    }
  }

  /** 限定已验证的着色器与不透明首通道，混合材质不能因合批改变排序与遮挡。 */
  private supportsInstancing(material: Material): boolean {
    const name = material.effectAsset?.name || '';

    const supported =
      name === 'builtin-unlit' || name === 'VideoToon' || name.endsWith('/VideoToon');

    const pass = material.passes[0];

    return (
      supported &&
      material.technique === 0 &&
      !!pass &&
      !pass.blendState.targets.some(
        /** 首通道一旦开启透明混合便保留原材质，附加阴影通道不改变首通道身份。 */
        (target) => target.blend,
      )
    );
  }

  /** 用引擎复制接口保留宏、颜色、贴图与管线状态，只覆盖实例矩阵宏。 */
  private copy(original: Material): Material {
    let material = this.materials.get(original);

    if (!material) {
      material = new Material();
      material.copy(original, { defines: { USE_INSTANCING: true } });
      this.materials.set(original, material);
    }

    return material;
  }

  /** 恢复仍由本模块持有的槽位后释放副本，节点已销毁或被其它模块换材质时不覆盖。 */
  destroy(): void {
    for (const { renderer, original, applied } of this.bindings) {
      if (!isValid(renderer, true) || !isValid(renderer.node, true)) continue;

      const current = renderer.sharedMaterials.slice();
      let changed = false;

      for (let index = 0; index < applied.length; index++) {
        if (applied[index] === original[index] || current[index] !== applied[index]) continue;

        current[index] = original[index];
        changed = true;
      }

      if (changed) renderer.sharedMaterials = current;
    }

    for (const material of this.materials.values()) material.destroy();

    this.bindings.length = 0;
    this.materials.clear();
  }
}
