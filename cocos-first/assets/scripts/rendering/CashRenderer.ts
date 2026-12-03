// @ts-nocheck
import { Node, MeshRenderer, utils, isValid } from 'cc';
import { CashBatchGeometry, cashLayoutSnapshot, cashLayoutMatches } from '../CashBatchGeometry';
import type { RenderAssets } from './RenderAssets';
import type { RenderSpace } from './RenderSpace';

/** 合批显示纸币几何，经济数值和编辑后的纸币坐标仍由 Game 维护。 */
export class CashRenderer {
  readonly cashBatches = new Map<string, any>();
  cashBillCount = 0;

  /** 连接原始纸币资源与设施空间，纸币金额和坐标仍由模拟层决定。 */
  constructor(
    readonly assets: RenderAssets,
    readonly space: RenderSpace,
  ) {}

  /** 按收银台合批纸币，仅在布局或设施变换变化时更新网格，并保留每张纸币几何。 */
  sync(cash: any[], flightNotes: any[] = []): void {
    this.cashBillCount = cash.length;
    const groups = new Map<string, any[]>();

    for (const bill of flightNotes.length ? cash.concat(flightNotes) : cash) {
      const id = bill.cashierId || 'initial';
      let notes = groups.get(id);

      if (!notes) groups.set(id, (notes = []));

      notes.push(bill);
    }

    for (const [id, batch] of this.cashBatches) {
      if (!groups.has(id)) {
        this.destroyBatch(batch);
        this.cashBatches.delete(id);
      }
    }

    const source = this.assets.videoCoinSource || this.assets.accessories.assets.cash;

    for (const [id, worldBills] of groups) {
      const facility = id === 'initial' ? null : id.replace(/^flight:/, '');
      const revision = this.space.revision(facility);
      let batch = this.cashBatches.get(id);

      if (batch && batch.revision === revision && cashLayoutMatches(batch.snapshot, worldBills))
        continue;

      if (!batch) {
        const node = new Node('Original cash batch ' + id);

        this.space.facilityRoot(facility).addChild(node);

        const parts = source.submeshes.map(
          /** 为原始纸币每个材质子网格建立可复用的动态合批部件。 */
          (part: any) => {
            const body = new Node('Original bills ' + part.material);

            node.addChild(body);
            const mr = body.addComponent(MeshRenderer);

            mr.setMaterial(
              this.assets.videoCoinSource
                ? this.assets.gold
                : this.assets.accessoryMaterials[part.material || source.material],
              0,
            );

            const outline = new Node('Original bill silhouettes');

            node.addChild(outline);
            const omr = outline.addComponent(MeshRenderer);

            omr.setMaterial(this.assets.outlineMat, 0);

            return { mr, omr, indices: part.indices, capacity: 0 };
          },
        );

        batch = { node, parts, snapshot: [] };
        this.cashBatches.set(id, batch);
      }

      // Game 已解析纸币 XYZ，先仅对这些位置取逆，再使用设施差量父节点。
      // 这样几何的旋转和缩放只生效一次，位置也不会重复平移。
      const bills = this.space.isIdentity(facility)
        ? worldBills
        : worldBills.map(
            /** 先逆变换已解析纸币位置，避免设施父节点再次施加平移。 */
            (bill) => {
              const p = this.space.originalPoint(facility, [bill.x, bill.y ?? 2.45, -bill.z]);

              return { ...bill, x: p[0], y: p[1], z: -p[2] };
            },
          );

      for (const part of batch.parts) {
        if (bills.length > part.capacity) {
          part.mr.mesh = null;
          part.omr.mesh = null;
          part.mesh?.destroy();
          part.outline?.destroy();
          part.capacity = 2 ** Math.ceil(Math.log2(Math.max(1, bills.length)));
          part.geometry = new CashBatchGeometry(source, part.indices, part.capacity);
          part.outlineGeometry = new CashBatchGeometry(source, part.indices, part.capacity, 0.045);
          part.geometry.update(bills);
          part.outlineGeometry.update(bills);

          const options = {
            maxSubMeshes: 1,
            maxSubMeshVertices: part.capacity * part.geometry.verticesPerBill,
            maxSubMeshIndices: part.capacity * part.geometry.indicesPerBill,
          };

          part.mesh = utils.MeshUtils.createDynamicMesh(
            0,
            part.geometry.creationGeometry(),
            undefined,
            options,
          );

          part.outline = utils.MeshUtils.createDynamicMesh(
            0,
            part.outlineGeometry.creationGeometry(),
            undefined,
            options,
          );

          part.mr.mesh = part.mesh;
          part.omr.mesh = part.outline;
        } else {
          part.geometry.update(bills);
          part.outlineGeometry.update(bills);
          part.mesh.updateSubMesh(0, part.geometry.updateGeometry());
          part.outline.updateSubMesh(0, part.outlineGeometry.updateGeometry());
        }

        part.mr.onGeometryChanged();
        part.omr.onGeometryChanged();
      }

      batch.snapshot = cashLayoutSnapshot(worldBills);
      batch.count = worldBills.length;
      batch.revision = revision;
    }
  }

  /** 仅对存活组件解绑网格；场景已销毁子组件时仍释放本批次拥有的动态资源。 */
  destroyBatch(batch: any): void {
    if (batch.destroyed) return;

    batch.destroyed = true;

    if (isValid(batch.node, true)) batch.node.active = false;

    for (const part of batch.parts) {
      if (isValid(part.mr, true) && isValid(part.mr.node, true)) part.mr.mesh = null;

      if (isValid(part.omr, true) && isValid(part.omr.node, true)) part.omr.mesh = null;

      if (isValid(part.mesh, true)) part.mesh.destroy();

      if (isValid(part.outline, true)) part.outline.destroy();

      part.mesh = null;
      part.outline = null;
    }

    if (isValid(batch.node, true)) batch.node.destroy();
  }

  /** 释放全部纸币批次并清空索引，结束本渲染器的资源所有权。 */
  destroy(): void {
    for (const batch of this.cashBatches.values()) this.destroyBatch(batch);

    this.cashBatches.clear();
  }
}
