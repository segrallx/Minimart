import { MeshRenderer, Vec3, isValid } from 'cc';
import { AnimatedPart } from './AnimatedMesh';
import type { RenderAssets } from './RenderAssets';
import type { StaticSceneRenderer } from './StaticSceneRenderer';

/** 棉花片与模拟再生状态共用标识；命中后隐藏植株，成熟时原位恢复原网格。 */
export class CropCutRenderer {
  readonly records = new Map<string, any>();

  /** 原生作者节点仍控制地图变换，动态网格只改变本轮作物显示。 */
  constructor(
    readonly assets: RenderAssets,
    readonly scenery: StaticSceneRenderer,
  ) {}

  /** 首次按原世界变换将植株顶点分配给最近的收割片，保留土壤和材质UV。 */
  private initialize(station: any): any {
    const source = this.scenery.sourceNodes.find(
      /** 只处理声明了分片收割的设施，不接管旧关作物。 */
      (s: any) => s.extras?.facilityId === station.id,
    );

    if (!source) return null;

    const descriptor = this.assets.sceneData.nodes.find(
      /** 原始几何与当前作者节点逐一对应，不按短名称猜模型。 */
      (s: any) => s.name === source.name,
    );

    const geometry = this.assets.sceneMeshes[descriptor.mesh][0].geometry;
    const renderer = source.nativeRenderer || source.visualNodes[0]?.getComponent(MeshRenderer);

    if (!renderer) return null;

    const originalMesh = renderer.mesh,
      base = new Float32Array(geometry.positions);

    const ys = [];

    for (let n = 1; n < base.length; n += 3) ys.push(base[n]);

    const low = Math.min(...ys),
      high = Math.max(...ys),
      point = new Vec3();

    const groups = new Int16Array(base.length / 3);

    groups.fill(-1);

    for (let n = 0; n < base.length; n += 3) {
      if (base[n + 1] <= low + (high - low) * 0.14) continue;

      Vec3.transformMat4(
        point,
        new Vec3(base[n], base[n + 1], base[n + 2]),
        source.node.worldMatrix,
      );

      let best = Infinity;

      station.cropPatches.forEach(
        /** 每片包含同一小范围内的枝叶和棉球，不让割空区域残留高棉花。 */
        (p: any, i: number) => {
          const d = (p.x - point.x) ** 2 + (p.z + point.z) ** 2;

          if (d < best) {
            best = d;
            groups[n / 3] = i;
          }
        },
      );
    }

    const dynamic = new AnimatedPart(renderer, null, geometry, {}, 0);

    const record = {
      renderer,
      originalMesh,
      dynamic,
      base,
      groups,
      low,
      positions: new Float32Array(base),
      signature: '',
    };

    this.records.set(station.id, record);

    return record;
  }

  /** 仅在某片成熟状态切换时上传网格；消失和再长出严格采用同一模拟截止时间。 */
  sync(state: any): void {
    for (const station of state.stations) {
      if (!station.active || !station.cropPatches) continue;

      const record = this.records.get(station.id) || this.initialize(station);

      if (!record) continue;

      const cut = station.cropPatches.map(
        /** 割后立即消失，等再生截止时间才恢复。 */ (p: any) => p.readyAt > state.time,
      );

      const signature = cut.join(',');

      if (signature === record.signature) continue;

      record.signature = signature;
      record.positions.set(record.base);

      for (let n = 0; n < record.base.length; n += 3) {
        const index = record.groups[n / 3];

        if (index >= 0 && cut[index]) record.positions[n + 1] = record.low - 0.02;
      }

      record.dynamic.update(record.positions);
    }
  }

  /** 卸载时恢复仍有效的原生网格引用，再释放动态缓冲。 */
  destroy(): void {
    for (const record of this.records.values()) {
      if (isValid(record.renderer, true)) record.renderer.mesh = record.originalMesh;

      record.dynamic.destroy();
    }

    this.records.clear();
  }
}
