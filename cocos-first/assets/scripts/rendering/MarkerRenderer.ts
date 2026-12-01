import { Node, isValid, Material, Texture2D, Vec3 } from 'cc';
import { createShape } from './RenderPrimitives';
import type { RenderAssets } from './RenderAssets';
import type { RenderSpace } from './RenderSpace';
import { GroundPadTexture, GroundPadTextureSource } from './GroundPadTexture';
import {
  groundAmountScale,
  groundPadKey,
  groundPadLocalOffset,
  groundPadRemaining,
  groundPadScale,
  groundPadVisible,
  groundPadLockKey,
  groundPadDescriptor,
} from './PadPresentation';
import type { PadVisualState } from './PadPresentation';

interface MarkerRecord {
  anchor: Node;
  visual: Node;
  texture: GroundPadTexture;
  bound: boolean;
  initialActive: boolean;
  appearedAt: number;
  changedAt: number;
  retiringAt: number | null;
  remaining: number;
  name: string;
  lockKey: string;
  pad: PadVisualState;
}

/** 把 APK 新版图文地贴平铺到三维地面，并复用可拖动的 Editor 地贴锚点。 */
export class MarkerRenderer {
  readonly markers = new Map<string, Node>();
  private readonly records = new Map<string, MarkerRecord>();
  private readonly source = new GroundPadTextureSource();
  private ready = false;
  private destroyed = false;
  private mesh: ReturnType<RenderAssets['mesh']>;
  private legacyMesh: ReturnType<RenderAssets['mesh']> | null = null;
  private legacyMaterial: Material | null = null;
  private legacyTexture: Texture2D | null = null;

  /** 异步解码原图资源；未加载前不生成旧版悬浮卡片或虚构替代图案。 */
  constructor(
    readonly assets: RenderAssets,
    readonly space: RenderSpace,
  ) {
    this.source.load(assets.datasetRoot || 'mm').then(
      /** 等原图和字体就绪后只创建一份共享平面网格。 */
      () => {
        if (this.destroyed) return;

        const { width, height } = this.source.data.runtimeLayout;

        this.mesh = assets.mesh({
          positions: [
            -width / 2,
            0,
            -height / 2,
            width / 2,
            0,
            -height / 2,
            width / 2,
            0,
            height / 2,
            -width / 2,
            0,
            height / 2,
          ],
          normals: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
          uvs: [0, 0, 1, 0, 1, 1, 0, 1],
          colors: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
          indices: [0, 2, 1, 0, 3, 2],
        });

        const legacy = this.source.data.legacyGeometry;

        if (this.source.data.visualMode === 'legacy-amount' && legacy) {
          this.legacyMesh = assets.mesh(legacy);
          const image = this.source.images.get(legacy.spriteKey)!;

          this.legacyTexture = new Texture2D();
          this.legacyTexture.reset({ width: image.width, height: image.height });
          this.legacyTexture.uploadData(image);
          this.legacyMaterial = assets.material('#ffffff', this.legacyTexture);
          this.legacyMaterial.setProperty('colorScale', new Vec3(1, 1, 1));
        }

        this.ready = true;
      },
      /** 输出明确的资源错误，避免手机版看不到地贴却没有可诊断原因。 */
      (error) => console.error('原版地贴资源载入失败', error),
    );
  }

  /** 仅显示前置已满足且未完成的地贴，付款不足仍保留原图原色与已付进度。 */
  sync(state: any, game: any): void {
    if (!this.ready || this.destroyed) return;

    const pads = [
      ...(game.unlocks || [])
        .filter(
          /** 激活关系决定显隐，Section 锁定仍保留原地贴；不按钱包余额隐藏。 */
          (pad: any) => groundPadVisible(pad),
        )
        .map(
          /** 为建筑记录类型，保持招聘同名键与建筑相互独立。 */
          (pad: any) => ({ ...pad, kind: 'build' }),
        ),
      ...(game.jobs || [])
        .filter(
          /** 呈现已经激活的招聘地贴，包括尚未达到 Section 门槛的原锁定态。 */
          (pad: any) => groundPadVisible(pad),
        )
        .map(
          /** 让招聘图标与 Editor 招聘锚点使用同一命名空间。 */
          (pad: any) => ({ ...pad, kind: 'hire' }),
        ),
      ...(state.upgradePads || [])
        .filter(
          /** 已完成或明确关闭的可选升级地贴不留在场景里。 */
          (pad: any) => groundPadVisible(pad),
        )
        .map(
          /** 可选升级仍沿用统一地面图文管线。 */
          (pad: any) => ({ ...pad, kind: 'build' }),
        ),
    ];

    const live = new Set(
      pads.map(
        /** 仅以地贴唯一键判断生命周期，不能拿同名设施的 active 代替。 */
        (pad) => groundPadKey(pad),
      ),
    );

    const timing = this.source.data.timing;

    for (const [id, record] of this.records) {
      if (live.has(id)) continue;

      if (record.retiringAt === null) {
        record.retiringAt = state.time;
        record.texture.draw(id, 0, record.name, record.pad);
      }

      const scale = groundPadScale(state.time, record.appearedAt, record.retiringAt, timing);

      const currentScale = record.visual.scale;

      if (currentScale.x !== scale || currentScale.y !== 1 || currentScale.z !== scale)
        record.visual.setScale(scale, 1, scale);

      if (state.time - record.retiringAt >= timing.completionScaleToZeroSeconds) {
        this.release(record, false);
        this.records.delete(id);
        this.markers.delete(id);
      }
    }

    for (const pad of pads) {
      if (pad.x == null || pad.z == null) continue;

      const id = groundPadKey(pad);
      const remaining = groundPadRemaining(pad);
      const lockKey = groundPadLockKey(pad);
      let record = this.records.get(id);

      if (!record) {
        const bound = this.space.bindings?.getMarkerNode?.(pad.id, pad.kind);
        const anchor = bound || new Node('Construction anchor ' + id);

        if (!bound) {
          this.space.root.addChild(anchor);
          anchor.setPosition(pad.x, (pad.y || 0) + 0.08, -pad.z);
        }

        const texture = new GroundPadTexture(this.source);

        const offset = groundPadLocalOffset(
          this.source.data.runtimeLayout,
          groundPadDescriptor(this.source.data, id, pad.nodeName)?.hasVisualBlockedGround,
        );

        const visual = createShape(
          'APK mobile ground pad ' + id,
          this.mesh,
          texture.material,
          offset,
        );

        anchor.addChild(visual);

        if (this.legacyMesh && this.legacyMaterial) {
          // 原角框相对地贴根保留原顶点高度；抵消金额平面的离地与 Z 偏移，避免叠加两次。
          const border = createShape(
            'APK legacy mat_Gray geometry ' + id,
            this.legacyMesh,
            this.legacyMaterial,
            [-offset[0], -offset[1] - 0.08, -offset[2]],
          );

          visual.addChild(border);
        }

        texture.draw(id, remaining, pad.name || pad.id, pad);

        record = {
          anchor,
          visual,
          texture,
          bound: !!bound,
          initialActive: anchor.active,
          appearedAt: state.time,
          changedAt: -Infinity,
          retiringAt: null,
          remaining,
          name: pad.name || pad.id,
          lockKey,
          pad,
        };

        this.records.set(id, record);
        this.markers.set(id, anchor);
      }

      record.anchor.active = true;
      record.retiringAt = null;
      record.pad = pad;

      if (remaining !== record.remaining || lockKey !== record.lockKey) {
        const amountChanged = remaining !== record.remaining;

        record.remaining = remaining;

        if (amountChanged) record.changedAt = state.time;

        record.lockKey = lockKey;
        record.texture.draw(id, remaining, pad.name || pad.id, pad);
      }

      const scale =
        groundPadScale(state.time, record.appearedAt, null, timing) *
        groundAmountScale(state.time, record.changedAt, timing.remainingAmountPunchSeconds);

      // 仅缩放视觉子节点，Editor 中的地贴平移、旋转和非均匀缩放完整保留。
      const currentScale = record.visual.scale;

      if (currentScale.x !== scale || currentScale.y !== 1 || currentScale.z !== scale)
        record.visual.setScale(scale, 1, scale);
    }
  }

  /** 无论作者节点是否先被场景销毁都释放自有贴图；只有存活锚点才恢复原显隐。 */
  private release(record: MarkerRecord, restore: boolean): void {
    if (isValid(record.visual, true)) record.visual.destroy();

    record.texture.destroy();

    if (!isValid(record.anchor, true)) return;

    if (record.bound) record.anchor.active = restore ? record.initialActive : false;
    else record.anchor.destroy();
  }

  /** 使尚未返回的异步载入失效，并逐块释放动态地贴纹理与材质。 */
  destroy(): void {
    if (this.destroyed) return;

    this.destroyed = true;

    for (const record of this.records.values()) this.release(record, true);

    this.records.clear();
    this.markers.clear();
    this.legacyTexture?.destroy();
    this.legacyTexture = null;
  }
}
