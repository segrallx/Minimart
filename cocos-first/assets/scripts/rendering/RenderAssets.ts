// @ts-nocheck
import { Mesh, Material, Color, Vec3, utils, primitives, JsonAsset, Texture2D } from 'cc';
import { animationBounds } from '../AnimationPlayback';
import { checkoutPackageData } from '../CheckoutPresentation';
import { loadResource, flatMaterial, shadedGeometry, expandedGeometry } from './RenderPrimitives';
import { propsForScene } from './PropSceneAliases';
import { usesVideoPresentation, videoCoinGeometry } from '../VideoPresentation';

/** 共享不可变几何与材质；各渲染器独立管理实例节点和动态网格。 */
export class RenderAssets {
  sceneData: any;
  private geometryRoot: string;
  sceneMeshes: any[] = [];
  sceneMaterials: Material[] = [];
  productData: any;
  productMeshes: Record<string, Mesh> = {};
  productMaterials: Record<string, Material> = {};
  productParts: Record<string, any[]> = {};
  originalProductMaterial: Material;
  slots: any = {};
  groundMesh: Mesh;
  groundMaterial: Material;
  propsData: any;
  propMaterials: Record<string, Material> = {};
  characterData: any = {};
  characterMat: Material;
  presentation: any;
  accessories: any;
  accessoryMeshes: any = {};
  accessoryMaterials: Record<string, Material> = {};
  checkoutData: any;
  checkoutModels: any = {};
  animatedPaths = new Set<string>();
  box: Mesh;
  sphere: Mesh;
  coinMesh: Mesh;
  videoCoinMesh: Mesh;
  videoCoinOutline: Mesh;
  videoCoinSource: any;
  outlineMat: Material;
  shadowMat: Material;
  gold: Material;
  white: Material;
  green: Material;
  puffMesh: Mesh;
  puffOutline: Mesh;
  puffMaterial: Material;
  puffOutlineMaterial: Material;
  private ownedMeshes = new Set<Mesh>();
  private ownedMaterials = new Set<Material>();
  private floorMaterials = new Map<Material, Material>();

  /** 建立可复用的基础形状、轮廓及备用商品材质，并统一登记资源所有权。 */
  constructor(
    readonly datasetRoot = 'mm',
    readonly sourceSceneType = 1,
    readonly archiveLayout = false,
  ) {
    this.outlineMat = this.material('#141817', undefined, true);
    this.shadowMat = this.material('#789280');
    this.box = this.mesh(primitives.box());
    this.sphere = this.mesh(primitives.sphere(0.6, { segments: 8, rings: 6 }));
    this.coinMesh = this.mesh(primitives.cylinder(0.65, 0.65, 0.25, { radialSegments: 12 }));
    this.gold = this.material('#ffcb39');
    this.white = this.material('#fff9e7');
    this.green = this.material('#73cd59');

    const colors = {
      tomato: '#ed453c',
      wheat: '#e9bf53',
      egg: '#fff3d3',
      milk: '#e6f5ff',
      sauce: '#b93027',
      flour: '#eee0bb',
      bread: '#bc7939',
    };

    for (const [id, color] of Object.entries(colors))
      this.productMaterials[id] = this.material(color);
  }

  /** 创建共享网格时补齐真实顶点包围盒，使运行时商品参与剔除与投影，并统一登记销毁责任。 */
  mesh(geometry: any): Mesh {
    // 导出商品的bounds数组不是引擎的minPos/maxPos；缺少计算会令MeshRenderer.worldBounds为空。
    const mesh = utils.createMesh(geometry, undefined, { calculateBounds: true });

    this.ownedMeshes.add(mesh);

    return mesh;
  }

  /** 按指定纹理与剔除方式创建材质，交由资源仓库统一释放。 */
  material(
    hex: string,
    texture?: Texture2D,
    outline = false,
    cullBack = false,
    transparent = false,
  ): Material {
    const material = flatMaterial(hex, texture, outline, transparent, cullBack);

    this.ownedMaterials.add(material);

    return material;
  }

  /** 缓存地板专用亮度副本，避免改变同材质的其他场景物件。 */
  floorMaterial(base: Material): Material {
    let material = this.floorMaterials.get(base);

    if (!material) {
      material = new Material();
      material.copy(base);
      material.setProperty('colorScale', new Vec3(1.43, 1.43, 1.25));
      this.floorMaterials.set(base, material);
      this.ownedMaterials.add(material);
    }

    return material;
  }

  /** 载入 APK 商品、交互槽与静态场景，保留原始网格、纹理和基础面剔除方式。 */
  async loadWorld(): Promise<void> {
    const layout = (await loadResource<JsonAsset>(this.datasetRoot + '/scene', JsonAsset))
      .json as any;

    this.geometryRoot = layout.geometryRoot || this.datasetRoot;

    this.sceneData = layout.geometryRoot
      ? {
          ...(await loadResource<JsonAsset>(this.geometryRoot + '/scene', JsonAsset)).json,
          ...layout,
        }
      : layout;

    if (layout.extraMeshes) {
      this.sceneData.meshes = [...this.sceneData.meshes, ...layout.extraMeshes];
      this.sceneData.materials = [...this.sceneData.materials, ...(layout.extraMaterials || [])];
    }

    if (usesVideoPresentation(this.datasetRoot)) {
      const originalCoin = this.sceneData.meshes[8]?.[0];

      if (!originalCoin?.positions || !originalCoin?.indices)
        throw new Error('视频关缺少1201原金币网格');

      // 只建立本实例的包装对象，绝不修改缓存的JsonAsset或旧店纸钞附件。
      const coin = videoCoinGeometry(originalCoin);

      this.videoCoinSource = { ...coin, submeshes: [{ indices: coin.indices }] };
      this.videoCoinMesh = this.mesh(shadedGeometry(coin));
      this.videoCoinOutline = this.mesh(expandedGeometry(coin, 0.025));
    }

    const productRoot = this.archiveLayout ? 'mm/reference-products' : this.geometryRoot;

    const products = (await loadResource<JsonAsset>(productRoot + '/products', JsonAsset))
      .json as any;

    this.productData = products.products;

    if (this.datasetRoot === 'mm') {
      this.originalProductMaterial = this.material(
        '#ffffff',
        await loadResource<Texture2D>('mm/products-palette/texture', Texture2D),
      );

      for (const [id, product] of Object.entries<any>(this.productData)) {
        const geometry = shadedGeometry(product);

        this.productMeshes[id] = this.mesh(geometry);
        this.productMeshes[id + '-outline'] = this.mesh(expandedGeometry(geometry, 0.035));
      }
    } else {
      await this.loadProductParts(products, productRoot);

      if (usesVideoPresentation(this.datasetRoot)) await this.loadRestaurantProducts();
    }

    this.slots = (
      await loadResource<JsonAsset>(this.datasetRoot + '/interaction-slots', JsonAsset)
    ).json;

    for (const source of this.sceneData.materials) {
      const texture =
        source.image === null
          ? undefined
          : await loadResource<Texture2D>(
              this.geometryRoot + '/texture' + source.image + '/texture',
              Texture2D,
            );

      // 原始场景 Toon 材质使用 _Cull=2（Back），Outline 是 Unity 着色器变体名称。
      // 该子网格包含带纹理的基础面，必须保留；仅额外外扩轮廓通过 outlineMat 剔除正面。
      const material = this.material('#ffffff', texture, false, true);

      if (source.color)
        material.setProperty(
          'mainColor',
          new Color(
            ...source.color.map(
              /** 把原材质归一化颜色转换为 Creator 的字节色值。 */
              (value: number) => value * 255,
            ),
          ),
        );

      this.sceneMaterials.push(material);
    }

    this.sceneMeshes = this.sceneData.meshes.map(
      /** 为每组原始场景子网格建立共享显示资源。 */
      (parts: any[]) =>
        parts.map(
          /** 保留子网格材质绑定，并记录是否需要独立外扩轮廓。 */
          (part) => ({
            mesh: this.mesh(shadedGeometry(part)),
            geometry: part,
            outline: this.sceneData.materials[part.material].name.includes('Outline'),
            mat: this.sceneMaterials[part.material],
          }),
        ),
    );

    // 自定义关卡的地形已作为原生作者模型保存，不再叠加原店的大型地面。
    if (this.sceneData.omitGround) return;

    const groundRoot = this.archiveLayout ? 'mm' : this.datasetRoot;

    const ground = (await loadResource<JsonAsset>(groundRoot + '/original-ground', JsonAsset))
      .json as any;

    const groundMaterialIndex = ground.materialIndex ?? ground.material;

    if (groundMaterialIndex != null) {
      this.groundMaterial = this.sceneMaterials[groundMaterialIndex];

      if (!this.groundMaterial) throw new Error('Missing original ground material');
    } else {
      this.groundMaterial = this.material(
        '#ffffff',
        await loadResource<Texture2D>(groundRoot + '/texture0/texture', Texture2D),
      );

      this.groundMaterial.setProperty('colorScale', new Vec3(1.415, 1.35, 1.12));
    }

    this.groundMesh = this.mesh({
      ...ground,
      colors: ground.positions.flatMap(
        /** 每三个位置分量对应一个顶点，补入完整白色顶点色。 */
        (_: any, index: number) => (index % 3 === 0 ? [1, 1, 1, 1] : []),
      ),
    });
  }

  /** 按新数据集的原子网格和材质绑定建立商品资源，避免以通用盒子或单材质代替商品。 */
  private async loadProductParts(products: any, productRoot: string): Promise<void> {
    const materials: Record<string, Material> = {};
    const textures: Record<string, Texture2D> = {};

    for (const [key, source] of Object.entries<any>(products.textures || {})) {
      textures[key] = await loadResource<Texture2D>(
        productRoot + '/' + source.file.replace(/\.png$/, '') + '/texture',
        Texture2D,
      );
    }

    for (const [key, source] of Object.entries<any>(products.materials || {})) {
      const material = this.material('#ffffff', textures[source.texture]);

      if (source.baseColor) {
        material.setProperty(
          'mainColor',
          new Color(
            ...source.baseColor.map(
              /** 按原材质颜色设置每个分量，保持商品调色板的原有着色。 */
              (value: number) => value * 255,
            ),
          ),
        );
      }

      materials[key] = material;
    }

    for (const [id, product] of Object.entries<any>(products.products)) {
      const submeshes = product.submeshes || [
        { indices: product.indices, material: product.material },
      ];

      this.productParts[id] = submeshes.map(
        /** 每个原子网格独立绑定材质，保留商品局部坐标和轮廓尺寸。 */
        (part: any) => {
          const geometry = shadedGeometry({ ...product, indices: part.indices });
          const material = materials[part.material || product.material];

          if (!material) throw new Error('Missing original product material: ' + id);

          return {
            mesh: this.mesh(geometry),
            outline: this.mesh(expandedGeometry(geometry, 0.035)),
            material,
          };
        },
      );
    }
  }

  /** 第二章只补载既有番茄和鸡蛋商品，保持埃及几何与其他场景的缓存互不污染。 */
  private async loadRestaurantProducts(): Promise<void> {
    const source = (await loadResource<JsonAsset>('mm/products', JsonAsset)).json as any;
    const products = { tomato: source.products.tomato, egg: source.products.egg };

    this.productData = { ...this.productData, ...products };

    const textures = Object.fromEntries(
      Object.entries(source.textures).map(
        /** 普通首店的持久调色板使用合并后文件名，导出元数据仍保留旧源名。 */
        ([key, texture]: [string, any]) => [key, { ...texture, file: 'products-palette.png' }],
      ),
    );

    await this.loadProductParts({ ...source, products, textures }, 'mm');
    this.productMaterials.mealPlate = this.material('#f5e8cd');
    this.productMaterials.mealRim = this.material('#2585b5');
    this.productMaterials.mealRice = this.material('#f0c75c');
    this.productMaterials.mealTomato = this.material('#df4734');
    this.productMaterials.mealEgg = this.material('#fff3d3');
    this.productMaterials.mealYolk = this.material('#f4a52e');
    this.productMaterials.mealLeaf = this.material('#64a64c');
  }

  /** 载入各角色姿态与共享反馈资源，预计算动画包围盒以免运动时被错误裁剪。 */
  async loadCharacters(): Promise<void> {
    this.presentation = (
      await loadResource<JsonAsset>('mm/characters/presentation', JsonAsset)
    ).json;

    this.characterMat = this.material(
      '#ffffff',
      await loadResource<Texture2D>('mm/characters/palette/texture', Texture2D),
    );

    const puff = (await loadResource<JsonAsset>('mm/characters/smoke-puff', JsonAsset)).json;

    this.puffMesh = this.mesh(shadedGeometry(puff));
    this.puffOutline = this.mesh(expandedGeometry(puff, 0.045));

    this.puffMaterial = this.material(
      '#ffffff',
      await loadResource<Texture2D>('mm/characters/palette/texture', Texture2D),
    );

    this.puffOutlineMaterial = this.material('#12243e', undefined, true);

    await Promise.all(
      ['player', 'customer', 'worker1', 'worker2', 'worker3', 'worker4'].map(
        /** 并行载入各角色姿态数据并缓存，互不依赖。 */
        async (role) => {
          const data = (await loadResource<JsonAsset>('mm/characters/' + role + '-play', JsonAsset))
            .json as any;

          data.bounds = data.topology.map(
            /** 按渲染部件预计算覆盖全部姿态的包围盒。 */
            (_: any, index: number) => animationBounds(data.clips, index),
          );

          this.characterData[role] = data;
        },
      ),
    );
  }

  /** 载入设施的烘焙动画和对应原始纹理材质。 */
  async loadProps(): Promise<void> {
    this.propsData = (await loadResource<JsonAsset>(this.geometryRoot + '/props', JsonAsset)).json;

    if (this.geometryRoot !== this.datasetRoot) {
      this.propsData = propsForScene(this.propsData, this.sceneData.nodes);
    }

    for (const [key, source] of Object.entries<any>(this.propsData.materials)) {
      const name = source.textures._BaseMap.file.replace('.png', '');

      this.propMaterials[key] = this.material(
        '#ffffff',
        await loadResource<Texture2D>(this.geometryRoot + '/' + name + '/texture', Texture2D),
      );
    }
  }

  /** 准备推车、纸币和结账包装的原始网格及材质，并保留动画包围盒。 */
  async loadAccessories(): Promise<void> {
    this.accessories = (await loadResource<JsonAsset>('mm/accessories', JsonAsset)).json;

    for (const [key, source] of Object.entries<any>(this.accessories.materials)) {
      const file = this.accessories.textures?.[source.texture]?.file || source.texture;

      const texture = file
        ? await loadResource<Texture2D>('mm/' + file.replace('.png', '') + '/texture', Texture2D)
        : undefined;

      this.accessoryMaterials[key] = this.material('#ffffff', texture);
    }

    for (const [key, asset] of Object.entries<any>(this.accessories.assets)) {
      if (asset.clips) asset.bounds = animationBounds(asset.clips, 0, true);

      this.accessoryMeshes[key] = asset.submeshes.map(
        /** 为附件子网格保留原索引并建立基础面与轮廓。 */
        (part: any) => ({
          mesh: this.mesh(shadedGeometry({ ...asset, indices: part.indices })),
          outline: this.mesh(expandedGeometry({ ...asset, indices: part.indices }, 0.045)),
          material: this.accessoryMaterials[part.material || asset.material],
        }),
      );
    }

    this.checkoutData = (await loadResource<JsonAsset>('mm/characters/checkout', JsonAsset)).json;

    this.checkoutData = {
      ...this.checkoutData,
      ...checkoutPackageData(this.checkoutData, this.sourceSceneType),
    };

    if (this.datasetRoot !== 'mm') {
      const anchors = (
        await loadResource<JsonAsset>(this.datasetRoot + '/checkout-anchors', JsonAsset)
      ).json;

      // 新店只替换设施锚点，箱体网格、相对输入槽及人物付款槽仍复用同一原预制资源。
      this.checkoutData = { ...this.checkoutData, ...anchors };
    }

    for (const [state, data] of Object.entries<any>(this.checkoutData.states)) {
      this.checkoutModels[state] = data.parts.map(
        /** 为每种包装状态准备可共享的原始模型部件。 */
        (part: any) => ({
          mesh: this.mesh(shadedGeometry(part)),
          outline: this.mesh(expandedGeometry(part, 0.045)),
          material: this.accessoryMaterials[part.material],
        }),
      );
    }
  }

  /** 释放本仓库拥有的网格与材质；实例节点由各渲染器管理。 */
  destroy(): void {
    for (const mesh of this.ownedMeshes) mesh.destroy();

    for (const material of this.ownedMaterials) material.destroy();

    this.ownedMeshes.clear();
    this.ownedMaterials.clear();
  }
}
