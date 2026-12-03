import { Node } from 'cc';
import type { RenderAssets } from './RenderAssets';
import { createShape } from './RenderPrimitives';

/** 为缺少镰刀和挥割片段的角色补轻量网格与程序手臂姿态，库存仍由模拟提交。 */
export class MowingRenderer {
  /** 工具网格和材质进入现有资产生命周期，角色卸载时销毁实例节点。 */
  constructor(readonly assets: RenderAssets) {}

  /** 生成有厚度的弯刀，刀口渐尖，正反和侧面均可见。 */
  private blade() {
    const positions: number[] = [],
      indices: number[] = [];

    const segments = 18;

    for (let side = 0; side < 2; side++)
      for (let n = 0; n <= segments; n++) {
        const t = n / segments,
          angle = t * Math.PI * 1.15;

        const width = 0.25 * Math.sin(Math.PI * Math.min(0.99, t + 0.05));

        for (const radius of [0.85, 0.85 - width])
          positions.push(
            -0.65 + Math.cos(angle) * radius,
            0.95 + Math.sin(angle) * radius,
            side ? 0.065 : -0.065,
          );
      }

    const layer = (segments + 1) * 2;

    for (let n = 0; n < segments; n++) {
      const a = n * 2,
        b = a + 2;

      indices.push(
        a,
        b,
        a + 1,
        a + 1,
        b,
        b + 1,
        a + layer,
        a + 1 + layer,
        b + layer,
        a + 1 + layer,
        b + 1 + layer,
        b + layer,
        a,
        a + layer,
        b,
        a + layer,
        b + layer,
        b,
        a + 1,
        b + 1,
        a + 1 + layer,
        a + 1 + layer,
        b + 1,
        b + 1 + layer,
      );
    }

    return this.assets.mesh({ positions, indices });
  }

  /** 首次使用才创建工具，手柄握在原持物手附近，不使用外部模型或安装软件。 */
  private create(actor: any): Node {
    const node = new Node('手持镰刀 · 程序模型');

    actor.node.addChild(node);

    node.addChild(
      createShape(
        '木柄',
        this.assets.box,
        this.assets.material('#80512c'),
        [0, 0.36, 0],
        [0.14, 1.05, 0.14],
      ),
    );

    node.addChild(
      createShape('金属刀刃', this.blade(), this.assets.material('#e3f5f4'), [0, 0, 0]),
    );

    node.addChild(
      createShape(
        '黄铜套环',
        this.assets.box,
        this.assets.material('#d6a93e'),
        [0, 0.83, 0],
        [0.21, 0.18, 0.21],
      ),
    );

    return node;
  }

  /** 以同一挥刀曲线变形右臂并移动手持工具；复制姿态以免污染共享原动作缓存。 */
  sync(actor: any, entity: any, time: number): Float32Array[] {
    const swing = entity.mowing;

    if (!swing) {
      if (actor.sickle) actor.sickle.active = false;

      return actor.pose.positions;
    }

    if (!actor.sickle) actor.sickle = this.create(actor);

    actor.sickle.active = true;
    const t = Math.max(0, Math.min(1, (time - swing.startedAt) / (swing.endAt - swing.startedAt)));

    const phase = Math.min(1, t / 0.72),
      smooth = phase * phase * (3 - 2 * phase),
      angle = -1.1 + 2.2 * smooth;

    const weight = Math.sin(Math.PI * t),
      cos = Math.cos(angle),
      sin = Math.sin(angle);

    const turn = /** 肩关节的水平弧线与刀柄挂点共享变换，避免工具脱离手部。 */ (
      x: number,
      y: number,
      z: number,
    ) => {
      const dx = x - 0.5,
        dz = z - 0.05;

      return [0.5 + dx * cos + dz * sin, y - 0.22 * weight, 0.05 - dx * sin + dz * cos];
    };

    const hand = turn(0.95, 2.35, 1.2);

    actor.sickle.setPosition(hand[0], hand[1], hand[2]);
    actor.sickle.setRotationFromEuler(65, (angle * 180) / Math.PI, -25);

    actor.mowPositions ||= actor.pose.positions.map(
      /** 每个角色独享可复用的挥割顶点缓冲。 */ (p: Float32Array) => new Float32Array(p.length),
    );

    actor.pose.positions.forEach(
      /** 身体主体保持原持物动作，只对右臂区域渐变施加肩部挥割。 */ (
        source: Float32Array,
        r: number,
      ) => {
        const output = actor.mowPositions[r];

        output.set(source);

        for (let n = 0; n < source.length; n += 3) {
          const x = source[n],
            y = source[n + 1],
            z = source[n + 2];

          const w =
            Math.max(0, Math.min(1, (x - 0.35) / 0.45)) *
            Math.max(0, Math.min(1, (3.35 - y) / 0.4)) *
            Math.max(0, Math.min(1, (y - 1.55) / 0.4));

          if (!w) continue;

          const p = turn(x, y, z);

          for (let axis = 0; axis < 3; axis++)
            output[n + axis] = source[n + axis] * (1 - w) + p[axis] * w;
        }
      },
    );

    return actor.mowPositions;
  }
}
