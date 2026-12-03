import { Node, Texture2D } from 'cc';
import type { RenderAssets } from './RenderAssets';
import type { RenderSpace } from './RenderSpace';
import { createShape } from './RenderPrimitives';

/** 将本关实际服务区、收钱区绘成地面角框，显示范围直接读取交互数据。 */
export class CashierZoneRenderer {
  private records = new Map<string, { node: Node; texture: Texture2D }>();

  /** 共享世界坐标和资源生命周期，只对明确开启显示的迁移关生效。 */
  constructor(
    readonly assets: RenderAssets,
    readonly space: RenderSpace,
  ) {}

  /** 创建地贴一次，之后只按对应收银台的开放状态更新显隐。 */
  sync(state: any, game: any): void {
    if (!this.assets.sceneData.showCashierZones) return;

    for (const station of state.stations) {
      if (station.kind !== 'cashier') continue;

      for (const side of ['service', 'cash']) {
        const areas = game.levelDefinition.interactionAreas?.[station.id]?.[side] || [];

        for (let index = 0; index < areas.length; index++) {
          const key = `${station.id}:${side}:${index}`;
          let record = this.records.get(key);

          if (!record) {
            const points = areas[index].corners;

            const xs = points.map(
              /** 按实际角点生成贴图坐标，保留编辑后的区域。 */ (p: any) => p.x,
            );

            const zs = points.map(/** 逻辑 Z 只在绘制时反射一次。 */ (p: any) => p.z);

            const minX = Math.min(...xs),
              maxX = Math.max(...xs);

            const minZ = Math.min(...zs),
              maxZ = Math.max(...zs);

            const positions = points.flatMap(
              /** 同一真实多边形同时控制显示与业务触发。 */ (p: any) => [
                p.x,
                side === 'cash' ? 0.15 : 0.17,
                -p.z,
              ],
            );

            const uvs = points.flatMap(
              /** 在区域平面映射完整角框和文字。 */ (p: any) => [
                (p.x - minX) / (maxX - minX),
                (maxZ - p.z) / (maxZ - minZ),
              ],
            );

            const indices: number[] = [];

            for (let n = 1; n + 1 < points.length; n++) indices.push(0, n + 1, n);

            const mesh = this.assets.mesh({
              positions,
              uvs,
              indices,
              normals: points.flatMap(/** 地贴始终朝上，不改变触发几何。 */ () => [0, 1, 0]),
              colors: points.flatMap(/** 透明度来自贴图，顶点保持白色。 */ () => [1, 1, 1, 1]),
            });

            const canvas = document.createElement('canvas');

            canvas.width = 512;
            canvas.height = 384;
            const context = canvas.getContext('2d')!;

            context.fillStyle = side === 'cash' ? 'rgba(65,170,80,.18)' : 'rgba(55,140,205,.15)';
            context.fillRect(0, 0, 512, 384);
            context.strokeStyle = '#fffbe9';
            context.lineWidth = 10;

            for (const [x, y, sx, sy] of [
              [12, 12, 1, 1],
              [500, 12, -1, 1],
              [500, 372, -1, -1],
              [12, 372, 1, -1],
            ]) {
              context.beginPath();
              context.moveTo(x, y + sy * 62);
              context.lineTo(x, y);
              context.lineTo(x + sx * 62, y);
              context.stroke();
            }

            context.textAlign = 'center';
            context.textBaseline = 'middle';
            context.font = 'bold 94px sans-serif';
            context.strokeStyle = '#34402b';
            context.lineWidth = 9;
            const label = side === 'cash' ? '领钱' : '收银';

            context.strokeText(label, 256, 192);
            context.fillStyle = '#fffbe9';
            context.fillText(label, 256, 192);
            const texture = new Texture2D();

            texture.reset({ width: 512, height: 384 });
            texture.uploadData(canvas);
            const material = this.assets.material('#ffffff', texture, false, false, true);
            const node = createShape('收银区域 · ' + key, mesh, material, [0, 0, 0]);

            this.space.root.addChild(node);
            record = { node, texture };
            this.records.set(key, record);
          }

          record.node.active = station.active;
        }
      }
    }
  }

  /** 地贴纹理由本模块持有，静态网格和材质由共享资源仓库释放。 */
  destroy(): void {
    for (const record of this.records.values()) {
      record.node.destroy();
      record.texture.destroy();
    }

    this.records.clear();
  }
}
