// @ts-nocheck
import { Mat4, Node, Quat, Vec3 } from 'cc';
import { createShape } from './RenderPrimitives';
import type { RenderAssets } from './RenderAssets';

/** 复用 APK 共享资源创建实例，模拟规则和布局由上层维护。 */
export class RenderableFactory {
  /** 保存共享资源引用；实例创建和销毁责任仍由调用渲染器承担。 */
  constructor(readonly assets: RenderAssets) {}

  /** 优先实例化原版商品和轮廓，缺少资源时用基础形状提供备用显示。 */
  product(product: string): Node {
    const assets = this.assets;

    if (assets.productParts[product]) {
      const node = new Node(product);

      for (const part of assets.productParts[product]) {
        node.addChild(createShape('mesh', part.mesh, part.material, [0, 0, 0]));
        node.addChild(createShape('silhouette', part.outline, assets.outlineMat, [0, 0, 0]));
      }

      return node;
    }

    if (assets.productMeshes[product]) {
      const node = new Node(product);

      node.addChild(
        createShape(
          'mesh',
          assets.productMeshes[product],
          assets.originalProductMaterial,
          [0, 0, 0],
        ),
      );

      node.addChild(
        createShape(
          'silhouette',
          assets.productMeshes[product + '-outline'],
          assets.outlineMat,
          [0, 0, 0],
        ),
      );

      return node;
    }

    if (assets.datasetRoot !== 'mm') {
      throw new Error('Missing original product geometry: ' + product);
    }

    const round = product === 'tomato' || product === 'egg';

    const scale =
      product === 'egg' ? [0.9, 1.3, 0.9] : product === 'bread' ? [1.6, 0.8, 1] : [1, 1, 1];

    return createShape(
      product || 'product',
      round ? assets.sphere : assets.box,
      assets.productMaterials[product] || assets.white,
      [0, 0, 0],
      scale,
    );
  }

  /** 实例化原版附件，并恢复烘焙推车的原始缩放轴心以保持收车动作位置。 */
  accessory(key: string): Node {
    const node = new Node('Original accessory ' + key);
    let geometryParent = node;

    const attachment =
      this.assets.accessories?.assets[key]?.relativeMatrixToCustomerRootColumnMajor;

    if (attachment) {
      // 推车顶点已烘焙挂载变换，因此恢复原轴心，并仅在下层抵消已烘焙变换。
      // 收车 DOScale 围绕推车自身缩放；完整尺寸下仍保留每个原始世界顶点。
      const matrix = Mat4.fromArray(new Mat4(), attachment);

      const position = new Vec3(),
        rotation = new Quat(),
        scale = new Vec3();

      Mat4.toRTS(matrix, rotation, position, scale);
      node.setRTS(rotation, position, scale);
      const inverse = Mat4.invert(new Mat4(), matrix);

      Mat4.toRTS(inverse, rotation, position, scale);
      geometryParent = new Node('Baked accessory attachment inverse');
      node.addChild(geometryParent);
      geometryParent.setRTS(rotation, position, scale);
    }

    for (const part of this.assets.accessoryMeshes[key] || []) {
      geometryParent.addChild(
        createShape(
          'original mesh',
          part.mesh,
          part.material || this.assets.characterMat,
          [0, 0, 0],
        ),
      );

      geometryParent.addChild(
        createShape('outline', part.outline, this.assets.outlineMat, [0, 0, 0]),
      );
    }

    return node;
  }

  /** 同时建立原版开箱与封箱模型组，供结账流程切换显示状态。 */
  package(): Node {
    const node = new Node('Original PackagingBasket prefab');

    for (const state of ['open', 'closed']) {
      const group = new Node('Original ' + state + ' packaging');

      for (const part of this.assets.checkoutModels[state]) {
        group.addChild(createShape('original package mesh', part.mesh, part.material, [0, 0, 0]));

        group.addChild(
          createShape(
            'original package silhouette',
            part.outline,
            this.assets.outlineMat,
            [0, 0, 0],
          ),
        );
      }

      node.addChild(group);
      node[state + 'State'] = group;
    }

    return node;
  }

  /** 互斥显示开箱或封箱模型，保留包装节点的现有挂载与变换。 */
  setPackageClosed(node: any, closed: boolean): void {
    node.openState.active = !closed;
    node.closedState.active = closed;
  }
}
