// @ts-nocheck
import { Node } from 'cc';
import { createShape } from './RenderPrimitives';
import type { RenderAssets } from './RenderAssets';
import type { RenderSpace } from './RenderSpace';

/** 复用可编辑建造与雇佣锚点，以独立运行时子节点呈现脉冲。 */
export class MarkerRenderer {
  readonly markers = new Map<string, Node>();
  private records = new Map<string, any>();

  /** 连接标记基础资源和编辑锚点，视觉脉冲由专用子节点承担。 */
  constructor(
    readonly assets: RenderAssets,
    readonly space: RenderSpace,
  ) {}

  /** 只显示当前可用的建造、雇佣和升级点，并保持编辑锚点完整 TRS。 */
  sync(state: any, game: any): void {
    const pads = [
      ...(game.unlocks || [])
        .filter(
          /** 筛选尚未完成且当前可建造的解锁地贴。 */
          (pad: any) => !pad.complete && pad.available !== false,
        )
        .map(
          /** 标记为建造类型，与雇佣地贴统一进入显示列表。 */
          (pad: any) => ({ ...pad, kind: 'build' }),
        ),
      ...(game.jobs || [])
        .filter(
          /** 筛选尚未完成且当前可雇佣的岗位地贴。 */
          (pad: any) => !pad.complete && pad.available !== false,
        )
        .map(
          /** 标记为雇佣类型，便于绑定对应编辑锚点。 */
          (pad: any) => ({ ...pad, kind: 'hire' }),
        ),
      ...(state.upgradePads || []).map(
        /** 把升级地贴作为建造类角标显示。 */
        (pad: any) => ({ ...pad, kind: 'build' }),
      ),
    ];

    const live = new Set(
      pads.map(
        /** 为雇佣标记增加独立键空间，避免与建造标记冲突。 */
        (pad) => (pad.kind === 'hire' ? 'job:' + pad.id : pad.id),
      ),
    );

    for (const [id, record] of this.records) {
      if (live.has(id)) continue;

      record.visual.destroy();

      if (record.bound) record.anchor.active = false;
      else record.anchor.destroy();

      this.records.delete(id);
      this.markers.delete(id);
    }

    for (const pad of pads) {
      if (pad.x == null || pad.z == null) continue;

      const id = pad.kind === 'hire' ? 'job:' + pad.id : pad.id;
      let record = this.records.get(id);

      if (!record) {
        const bound = this.space.bindings?.getMarkerNode?.(pad.id, pad.kind);
        const anchor = bound || new Node('Construction anchor ' + id);

        if (!bound) {
          this.space.root.addChild(anchor);
          anchor.setPosition(pad.x, (pad.y || 0) + 0.08, -pad.z);
        }

        const visual = new Node('Runtime original corner marker ' + id);

        anchor.addChild(visual);
        this.addCorners(visual);
        record = { anchor, visual, bound: !!bound, initialActive: anchor.active };
        this.records.set(id, record);
        this.markers.set(id, anchor);
      }

      record.anchor.active = true;
      const pulse = 1 + Math.sin(state.time * 3) * 0.02;

      // 父锚点保留 Editor 完整 TRS，仅对专用视觉子节点施加脉冲。
      record.visual.setScale(pulse, 1, pulse);
    }
  }

  /** 在独立视觉节点下构造四组原版风格角标，避免动画缩放影响编辑锚点。 */
  private addCorners(node: Node): void {
    for (const x of [-2.7, 2.7])
      for (const z of [-2.2, 2.2]) {
        node.addChild(
          createShape(
            'corner outline',
            this.assets.box,
            this.assets.outlineMat,
            [x - Math.sign(x) * 0.5, -0.015, z],
            [1.58, 0.09, 0.34],
          ),
        );

        node.addChild(
          createShape(
            'corner outline',
            this.assets.box,
            this.assets.outlineMat,
            [x, -0.015, z - Math.sign(z) * 0.5],
            [0.34, 0.09, 1.58],
          ),
        );

        node.addChild(
          createShape(
            'corner horizontal',
            this.assets.box,
            this.assets.white,
            [x - Math.sign(x) * 0.5, 0, z],
            [1.5, 0.1, 0.26],
          ),
        );

        node.addChild(
          createShape(
            'corner vertical',
            this.assets.box,
            this.assets.white,
            [x, 0, z - Math.sign(z) * 0.5],
            [0.26, 0.1, 1.5],
          ),
        );
      }
  }

  /** 释放运行时角标并恢复编辑锚点原显隐，仅销毁本渲染器新建的锚点。 */
  destroy(): void {
    for (const record of this.records.values()) {
      record.visual.destroy();

      if (record.bound) record.anchor.active = record.initialActive;
      else record.anchor.destroy();
    }

    this.records.clear();
    this.markers.clear();
  }
}
