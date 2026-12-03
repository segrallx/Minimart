// @ts-nocheck
import { Mat4, Node, Quat, Vec3, MeshRenderer } from 'cc';
import { createShape } from './RenderPrimitives';
import { AnimatedPart } from './AnimatedMesh';
import { animationBounds } from '../AnimationPlayback';
import { sampleCheckoutPackage } from '../CheckoutPresentation';
import type { RenderAssets } from './RenderAssets';
import { usesVideoPresentation } from '../VideoPresentation';

/** 复用 APK 共享资源创建实例，模拟规则和布局由上层维护。 */
export class RenderableFactory {
  /** 保存共享资源引用；实例创建和销毁责任仍由调用渲染器承担。 */
  constructor(readonly assets: RenderAssets) {}

  /** 优先实例化原版商品和轮廓，缺少资源时用基础形状提供备用显示。 */
  product(product: string): Node {
    const assets = this.assets;

    if (product === 'meal' && usesVideoPresentation(assets.datasetRoot)) return this.meal();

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

  /** 大餐采用独立餐盘、番茄与煎蛋组合，清楚区分原料和可端走的完成品。 */
  private meal(): Node {
    const node = new Node('meal');
    const assets = this.assets;

    const plate = createShape(
      '蓝边餐盘',
      assets.coinMesh,
      assets.productMaterials.mealRim,
      [0, 0, 0],
      [2.9, 0.7, 2.3],
    );

    node.addChild(plate);

    node.addChild(
      createShape(
        '浅色盘心',
        assets.coinMesh,
        assets.productMaterials.mealPlate,
        [0, 0.1, 0],
        [2.5, 0.5, 1.9],
      ),
    );

    node.addChild(
      createShape(
        '主食',
        assets.sphere,
        assets.productMaterials.mealRice,
        [-0.55, 0.34, 0],
        [0.9, 0.38, 1.2],
      ),
    );

    node.addChild(
      createShape(
        '煎蛋蛋白',
        assets.sphere,
        assets.productMaterials.mealEgg,
        [0.35, 0.3, -0.15],
        [1.2, 0.2, 1.05],
      ),
    );

    node.addChild(
      createShape(
        '金黄蛋心',
        assets.sphere,
        assets.productMaterials.mealYolk,
        [0.42, 0.43, -0.12],
        [0.5, 0.26, 0.5],
      ),
    );

    for (const z of [-0.3, 0.25])
      node.addChild(
        createShape(
          '番茄块',
          assets.sphere,
          assets.productMaterials.mealTomato,
          [0.45, 0.37, z + 0.45],
          [0.5, 0.45, 0.4],
        ),
      );

    node.addChild(
      createShape(
        '绿叶配菜',
        assets.sphere,
        assets.productMaterials.mealLeaf,
        [-0.6, 0.28, 0.6],
        [0.75, 0.2, 0.5],
      ),
    );

    return node;
  }

  /** 实例化原版附件，并恢复烘焙推车的原始缩放轴心以保持收车动作位置。 */
  accessory(key: string): Node {
    if (key === 'cash' && usesVideoPresentation(this.assets.datasetRoot))
      return this.currencyCoin();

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

  /** 视频关金币直接复用1201原硬币几何和本实例金材质，不改变共享纸钞资源。 */
  currencyCoin(): Node {
    const node = new Node('金币');

    node.addChild(
      createShape(
        '金币币身',
        this.assets.videoCoinMesh || this.assets.coinMesh,
        this.assets.gold,
        [0, 0, 0],
      ),
    );

    if (this.assets.videoCoinOutline)
      node.addChild(
        createShape('金币细轮廓', this.assets.videoCoinOutline, this.assets.outlineMat, [0, 0, 0]),
      );

    return node;
  }

  /** 建立原版纸箱开合模型，封盖蒙皮按实例独立分配，避免多台收银共享动画姿态。 */
  package(): Node {
    const node = new Node('Original ' + (this.assets.checkoutData?.sourcePrefab || 'PackagingBox'));
    const animations = this.assets.checkoutData?.animations;
    const dynamicParts = [];

    for (const state of ['open', 'closed']) {
      const group = new Node('Original ' + state + ' packaging');

      for (const [index, part] of this.assets.checkoutModels[state].entries()) {
        const shape = createShape('original package mesh', part.mesh, part.material, [0, 0, 0]);

        const outline = createShape(
          'original package silhouette',
          part.outline,
          this.assets.outlineMat,
          [0, 0, 0],
        );

        group.addChild(shape);
        group.addChild(outline);

        if (state === 'open' && index === 0 && animations?.closing) {
          const geometry = this.assets.checkoutData.states.open.parts[index];

          const dynamic = new AnimatedPart(
            shape.getComponent(MeshRenderer),
            outline.getComponent(MeshRenderer),
            geometry,
            animationBounds(animations, 0, true),
            0.045,
          );

          dynamicParts.push({
            dynamic,
            positions: new Float32Array(geometry.positions),
            normals: new Float32Array(geometry.normals),
          });
        }
      }

      node.addChild(group);
      node[state + 'State'] = group;
    }

    node.packageAnimations = dynamicParts;

    node.on?.(
      'node-destroyed',
      /** 包装随离场顾客或临时结账销毁时，释放该实例专有的动态网格。 */ () => {
        for (const part of dynamicParts) part.dynamic.destroy();
      },
    );

    return node;
  }

  /** 封盖使用原零点六秒片段并停在末帧，柜台等待阶段继续播放原开放片段。 */
  animatePackage(node: any, phase: string, timer: number, time: number): void {
    const clips = this.assets.checkoutData?.animations;

    if (!clips?.closing || ['pickup', 'payment-wait', 'cash-flight', 'complete'].includes(phase))
      return;

    const clip = phase === 'closing' ? clips.closing : clips.opened;

    for (const part of node.packageAnimations || []) {
      sampleCheckoutPackage(clip, phase === 'closing' ? timer : time, part.positions, part.normals);
      part.dynamic.normals = part.normals;
      part.dynamic.update(part.positions);

      part.dynamic.mesh.updateSubMesh(0, {
        positions: part.dynamic.positions,
        normals: part.normals,
        indices16: part.dynamic.indices,
      });
    }
  }

  /** 互斥显示开箱或封箱模型，保留包装节点的现有挂载与变换。 */
  setPackageClosed(node: any, closed: boolean): void {
    node.openState.active = !closed;
    node.closedState.active = closed;
  }
}
