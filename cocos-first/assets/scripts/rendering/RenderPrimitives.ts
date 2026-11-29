import { Node, Mesh, MeshRenderer, Material, Color, Vec3, gfx, resources, Texture2D } from 'cc';

/** 把 Creator 资源加载接口转为 Promise，并将加载失败传给调用方。 */
export function loadResource<T>(path: string, type: any): Promise<T> {
  return new Promise(
    /** 把资源异步完成结果接入 Promise 的成功或失败通道。 */
    (resolve, reject) => {
      resources.load(
        path,
        type,
        // 加载错误直接拒绝，成功时保留调用方声明的资源类型。
        (error, asset) => (error ? reject(error) : resolve(asset as T)),
      );
    },
  );
}

/** 生成无光照材质；轮廓剔除正面，原场景基础面可单独启用背面剔除。 */
export function flatMaterial(
  hex: string,
  texture?: Texture2D,
  outline = false,
  transparent = false,
  cullBack = false,
): Material {
  const material = new Material();

  material.initialize({
    effectName: 'builtin-unlit',
    technique: transparent ? 1 : 0,
    defines: { USE_TEXTURE: !!texture, USE_VERTEX_COLOR: !!texture },
    states: {
      rasterizerState: {
        cullMode: outline ? gfx.CullMode.FRONT : cullBack ? gfx.CullMode.BACK : gfx.CullMode.NONE,
      },
    },
  });

  material.setProperty('mainColor', new Color().fromHEX(hex));

  if (texture) {
    material.setProperty('mainTexture', texture);
    material.setProperty('colorScale', new Vec3(1.18, 1.18, 1.03));
  }

  return material;
}

/** 保留原几何，按法线补顶点明暗；仅在资源需要时翻转纹理 V 轴。 */
export function shadedGeometry(geometry: any, flipV = false): any {
  const uvs = (geometry.uvs || []).map(
    /** 仅翻转 UV 的 V 分量，保持 U 分量和未启用翻转的资源不变。 */
    (value: number, index: number) => (index % 2 && flipV ? 1 - value : value),
  );

  const normals = geometry.normals || [];
  const colors: number[] = [];

  for (let index = 0; index < geometry.positions.length; index += 3) {
    const light = Math.max(
      0,
      (normals[index] || 0) * -0.35 +
        (normals[index + 1] ?? 1) * 0.8 +
        (normals[index + 2] || 0) * 0.48,
    );

    const shade = 0.88 + 0.12 * light;

    colors.push(shade, shade, shade, 1);
  }

  return { ...geometry, uvs, colors };
}

/** 沿原始法线外扩顶点，生成与基础面分离的轮廓几何。 */
export function expandedGeometry(geometry: any, width = 0.08): any {
  return {
    ...geometry,
    positions: geometry.positions.map(
      /** 按对应法线分量外扩顶点，不修改原始位置数组。 */
      (value: number, index: number) => value + (geometry.normals?.[index] || 0) * width,
    ),
  };
}

/** 用共享网格和材质建立独立节点，设置局部位置与缩放而不复制资源。 */
export function createShape(
  name: string,
  mesh: Mesh,
  material: Material,
  position: number[],
  scale: number[] = [1, 1, 1],
): Node {
  const node = new Node(name);

  node.setPosition(position[0], position[1], position[2]);
  node.setScale(scale[0], scale[1], scale[2]);
  const renderer = node.addComponent(MeshRenderer);

  renderer.mesh = mesh;
  renderer.setMaterial(material, 0);

  return node;
}

const FACILITY_NAMES: Record<string, string> = {
  CashierDesk: 'cashierA',
  CashierDesk2: 'cashierB',
  Shelf02_Tomato: 'tomatoShelf',
  Shelf03_Egg_Small: 'eggShelf',
  Shelf01_TomatoSauce: 'sauceShelf',
  Shelf07_Wheat: 'wheatShelf',
  Shelf04_FlourBag: 'flourShelf',
  Shelf06_Bread: 'breadShelf',
  Shelf05_Fridge: 'milkShelf',
  Machine_Blender: 'blender',
  Machine_WheatMill: 'mill',
  Machine_Oven_Tabletop: 'oven',
  Animal_Chicken: 'chicken1',
  Animal_Chicken2: 'chicken2',
  Animal_Cow: 'cow',
  Plant_Tomato: 'tomato1',
};

/** 优先按显式设施与完整源路径绑定；旧店缺少元数据时保留原短名规则。 */
export function sourceFacilityId(
  path: string,
  extras?: { facilityId?: string | null; sourceRoot?: string },
  sourceRoots: Record<string, string> = {},
): string | null {
  if (extras && Object.prototype.hasOwnProperty.call(extras, 'facilityId'))
    return extras.facilityId || null;

  const normalized = '/' + path.replace(/^\/+|\/+$/g, '');
  let match: string | null = null;
  let matchedLength = -1;

  for (const [root, id] of Object.entries(sourceRoots)) {
    const sourceRoot = '/' + root.replace(/^\/+|\/+$/g, '');

    if (
      sourceRoot.length > matchedLength &&
      (normalized === sourceRoot || normalized.startsWith(sourceRoot + '/'))
    ) {
      match = id;
      matchedLength = sourceRoot.length;
    }
  }

  if (match) return match;

  const name = path.split('/')[2];

  if (FACILITY_NAMES[name]) return FACILITY_NAMES[name];

  if (/^Plant_Tomato\d+$/.test(name)) return 'tomato' + name.replace('Plant_Tomato', '');

  if (/^Plant_Wheat\d+$/.test(name)) return 'wheat' + name.replace('Plant_Wheat', '');

  return null;
}
