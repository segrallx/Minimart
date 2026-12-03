// @ts-nocheck
import { Node, MeshRenderer } from 'cc';
import { createShape } from './RenderPrimitives';
import type { RenderAssets } from './RenderAssets';
import type { RenderSpace } from './RenderSpace';

/** 固定大小的原版烟雾反馈池；事件坐标已由模拟层解析到世界空间。 */
export class PuffRenderer {
  readonly puffs: any[] = [];
  puffCursor = 0;
  readonly smokeBombs: any[] = [];
  private bombMaterial: any;
  private thiefSmokeMaterial: any;

  /** 接入共享烟雾网格与世界空间，反馈池由渲染器单独维护。 */
  constructor(
    readonly assets: RenderAssets,
    readonly space: RenderSpace,
  ) {}

  /** 预建固定大小的烟雾池，避免领取或补货时临时分配节点。 */
  initialize(): void {
    for (let index = 0; index < 32; index++) {
      const node = new Node('Original puff mesh feedback ' + index);

      node.addChild(createShape('puff', this.assets.puffMesh, this.assets.puffMaterial, [0, 0, 0]));

      node.addChild(
        createShape(
          'puff silhouette',
          this.assets.puffOutline,
          this.assets.puffOutlineMaterial,
          [0, 0, 0],
        ),
      );

      this.space.root.addChild(node);
      node.active = false;
      this.puffs.push({ node, life: 0 });
    }
  }

  /** 循环复用池内对象，按世界坐标设置一次烟雾的寿命、尺寸和横向漂移。 */
  emitPuff(x: number, y: number, z: number, size = 0.8, life = 0.3, gray = false) {
    if (!this.puffs.length) return;

    const p = this.puffs[this.puffCursor++ % this.puffs.length];

    Object.assign(p, {
      x,
      y,
      z,
      size,
      life,
      gray,
      age: 0,
      drift: ((this.puffCursor % 3) - 1) * 0.7,
    });

    const renderer = p.node.children?.[0]?.getComponent(MeshRenderer);

    if (renderer)
      renderer.setMaterial(
        gray
          ? (this.thiefSmokeMaterial ||= this.assets.material('#aaa7ad'))
          : this.assets.puffMaterial,
        0,
      );

    p.node.active = true;
    p.node.setPosition(x, y, z);
    p.node.setScale(size, size, size);
  }

  /** 推进活动烟雾的收缩与上浮，寿命结束后回收为隐藏状态。 */
  update(dt: number) {
    for (let index = this.smokeBombs.length - 1; index >= 0; index--) {
      const bomb = this.smokeBombs[index];

      bomb.age += dt;
      const t = Math.min(1, bomb.age / 0.24);

      bomb.node.setPosition(
        bomb.x + t * 0.7,
        bomb.y + 2.5 * (1 - t * t) + Math.sin(t * Math.PI) * 0.5,
        bomb.z + t * 0.5,
      );

      if (t < 1) continue;

      for (let part = 0; part < 12; part++) {
        const angle = (part * Math.PI) / 6;

        this.emitPuff(
          bomb.x + Math.cos(angle) * 1.3,
          bomb.y + 0.8 + (part % 4) * 1.15,
          bomb.z + Math.sin(angle) * 1.3,
          3.1,
          1.15,
          true,
        );
      }

      bomb.node.destroy();
      this.smokeBombs.splice(index, 1);
    }

    for (const p of this.puffs) {
      if (!p.node.active) continue;

      p.age += dt;

      if (p.age >= p.life) {
        p.node.active = false;
        continue;
      }

      const t = p.age / p.life,
        scale = p.size * Math.sqrt(1 - t);

      p.node.setScale(scale, scale, scale);
      p.node.setPosition(p.x + p.drift * t, p.y + t * 0.5, p.z);
    }
  }

  /** 只为领取、补货及投入事件在对应交互端点生成短暂烟雾。 */
  feedback(event: any) {
    if (event.type === 'thief-disappeared') {
      if (!event.smoke || !event.from) return;

      const bomb = createShape(
        '小偷抛下的灰色烟雾弹',
        this.assets.sphere,
        (this.bombMaterial ||= this.assets.material('#5c5964')),
        [event.from.x, (event.from.y || 0) + 2.5, -event.from.z],
        [0.75, 0.75, 0.75],
      );

      bomb.addChild(
        createShape(
          '烟雾弹金色引信',
          this.assets.box,
          this.assets.gold,
          [0, 0.6, 0],
          [0.14, 0.45, 0.14],
        ),
      );

      this.space.root.addChild(bomb);

      if (this.smokeBombs.length >= 4) this.smokeBombs.shift().node.destroy();

      this.smokeBombs.push({
        node: bomb,
        age: 0,
        x: event.from.x,
        y: event.from.y || 0,
        z: -event.from.z,
      });

      for (let index = 0; index < 8; index++) {
        const angle = (index * Math.PI) / 4;

        this.emitPuff(
          event.from.x + Math.cos(angle) * 1.1,
          (event.from.y || 0) + 1 + (index % 3) * 1.1,
          -event.from.z + Math.sin(angle) * 1.1,
          2.4,
          0.8,
          true,
        );
      }

      return;
    }

    if (!['pickup', 'customer-pickup', 'stock', 'input'].includes(event.type)) return;

    const target = event.type.includes('pickup') ? event.from : event.to;

    if (!target) return;

    for (let i = 0; i < 3; i++)
      this.emitPuff(
        target.x + (i - 1) * 0.35,
        (target.y || 0) + 0.5 + i * 0.2,
        -target.z + (i % 2) * 0.3,
        0.65,
        0.28 + i * 0.03,
      );
  }

  /** 销毁全部池节点并清空记录，结束后续反馈的可用对象。 */
  destroy() {
    for (const bomb of this.smokeBombs) bomb.node.destroy();

    this.smokeBombs.length = 0;

    for (const puff of this.puffs) puff.node.destroy();

    this.puffs.length = 0;
  }
}
