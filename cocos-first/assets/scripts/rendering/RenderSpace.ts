import { Mat4, Node, Quat, Vec3 } from 'cc';
import type { RenderSceneBindings } from './RenderBindings';
import { sourceFacilityId } from './RenderPrimitives';

interface FacilitySpace {
  node: Node;
  matrix: Mat4;
  inverse: Mat4;
  values: number[];
  revision: number;
}

/**
 * APK 几何已烘焙到渲染世界空间，设施父节点只应用一次 authoredWorld * inverse(originalWorld)。
 * Game 角色及纸币位置已包含编辑后的逻辑坐标，不能再重复施加设施差量。
 */
export class RenderSpace {
  readonly root: Node;
  readonly bindings?: RenderSceneBindings;
  private facilities = new Map<string, FacilitySpace>();
  private definitionMatrices: Record<string, number[]> = {};
  private sourceRoots: Record<string, string> = {};
  private identity = new Mat4();
  private lastDefinition: any;
  private hasRefreshed = false;

  /** 将运行时视觉根挂到场景世界空间，避免重复继承关卡编辑根的变换。 */
  constructor(parent: Node, bindings?: RenderSceneBindings) {
    this.bindings = bindings;
    this.root = new Node('MiniMart Runtime Visuals');
    // 模拟位置属于世界空间，因此视觉根挂到场景，而不是 LevelAuthoring 的局部空间。
    (parent.scene || parent).addChild(this.root);
  }

  /** 登记完整源根到设施的绑定，跨分区的同名道具不会互相占用父节点。 */
  registerSources(sources: any[]): void {
    for (const source of sources) {
      const extras = source.extras;

      if (extras?.sourceRoot && extras.facilityId)
        this.sourceRoots[extras.sourceRoot] = extras.facilityId;
    }
  }

  /** 按显式元数据与完整原路径解析设施，兼容没有新元数据的普通首店。 */
  facilityId(path: string, extras?: any): string | null {
    return sourceFacilityId(path, extras, this.sourceRoots);
  }

  /** 仅在关卡定义变化时刷新设施变换，避免动画每帧扫描编辑场景。 */
  refresh(levelDefinition?: any): void {
    // 每次预览只编译一次编辑布局，避免动画热路径重复全场查询组件和分解矩阵。
    if (this.hasRefreshed && this.lastDefinition === levelDefinition) return;

    this.hasRefreshed = true;
    this.lastDefinition = levelDefinition;
    this.definitionMatrices = levelDefinition?.facilityTransforms || {};

    for (const station of levelDefinition?.stations || []) {
      const sourceRoot = station.sourceRoot || station.sourcePath;

      if (sourceRoot) this.sourceRoots[sourceRoot] = station.id;
    }

    for (const [id, space] of this.facilities) this.updateFacility(id, space);
  }

  /** 按需创建设施差量变换父节点，让原始世界顶点只接受一次编辑偏移。 */
  facilityRoot(id: string | null): Node {
    if (!id) return this.root;

    let space = this.facilities.get(id);

    if (!space) {
      const node = new Node('Authored facility delta ' + id);

      this.root.addChild(node);
      space = { node, matrix: new Mat4(), inverse: new Mat4(), values: [], revision: 0 };
      this.facilities.set(id, space);
      this.updateFacility(id, space);
    }

    return space.node;
  }

  /** 取得原始渲染世界到编辑后世界的差量矩阵；无设施时返回单位矩阵。 */
  delta(id: string | null): Mat4 {
    if (!id) return this.identity;

    this.facilityRoot(id);

    return this.facilities.get(id)!.matrix;
  }

  /** 取得设施差量的逆矩阵，用于将已解析的世界坐标还原到差量父节点内。 */
  inverse(id: string | null): Mat4 {
    if (!id) return this.identity;

    this.facilityRoot(id);

    return this.facilities.get(id)!.inverse;
  }

  /** 返回设施矩阵版本，供动态几何判断是否需要重新生成。 */
  revision(id: string | null): number {
    if (!id) return 0;

    this.facilityRoot(id);

    return this.facilities.get(id)!.revision;
  }

  /** 判断设施是否没有编辑偏移，以跳过不必要的坐标逆变换。 */
  isIdentity(id: string | null): boolean {
    if (!id) return true;

    this.facilityRoot(id);

    return this.facilities.get(id)!.values.every(
      /** 逐项以浮点容差判断差量矩阵是否为单位矩阵。 */
      (value, index) => Math.abs(value - (index % 5 === 0 ? 1 : 0)) < 1e-8,
    );
  }

  /** 把 APK 原始渲染坐标转换为编辑后世界坐标，供标签及资源锚点使用。 */
  point(id: string | null, original: number[]): number[] {
    const out = new Vec3();

    Vec3.transformMat4(out, new Vec3(original[0], original[1], original[2]), this.delta(id));

    return [out.x, out.y, out.z];
  }

  /** 还原已经应用编辑变换的坐标，防止纸币等位置在父节点下二次偏移。 */
  originalPoint(id: string | null, authored: number[]): number[] {
    const out = new Vec3();

    Vec3.transformMat4(out, new Vec3(authored[0], authored[1], authored[2]), this.inverse(id));

    return [out.x, out.y, out.z];
  }

  /** 将设施差量旋转与局部旋转组合，不附加平移。 */
  rotation(id: string | null, local: Quat): Quat {
    const delta = new Quat();

    Mat4.getRotation(delta, this.delta(id));

    return Quat.multiply(new Quat(), delta, local);
  }

  /** 提取设施差量缩放，供需要独立同步尺寸的视觉对象使用。 */
  scale(id: string | null): Vec3 {
    return Mat4.getScaling(new Vec3(), this.delta(id));
  }

  /** 优先读取编辑器绑定的差量，拒绝不可逆矩阵并在实际变化时更新节点与版本。 */
  private updateFacility(id: string, space: FacilitySpace): void {
    const authoredNode = this.bindings?.getFacilityNode?.(id);
    let next: Mat4;

    if (authoredNode && this.bindings?.getFacilityDelta) next = this.bindings.getFacilityDelta(id);
    else if (this.definitionMatrices[id])
      next = Mat4.fromArray(new Mat4(), this.definitionMatrices[id]);
    else next = this.identity;

    const values = Mat4.toArray([] as number[], next);

    if (
      space.values.length &&
      values.every(
        /** 逐项比较缓存矩阵，跳过未变化设施的节点更新。 */
        (value, index) => Math.abs(value - space.values[index]) < 1e-8,
      )
    )
      return;

    Mat4.copy(space.matrix, next);

    if (Math.abs(Mat4.determinant(next)) < 1e-12)
      throw new Error(`Facility ${id} has a non-invertible render transform`);

    Mat4.invert(space.inverse, next);

    const position = new Vec3(),
      rotation = new Quat(),
      scale = new Vec3();

    Mat4.toRTS(next, rotation, position, scale);
    space.node.setRTS(rotation, position, scale);
    space.values = values;
    space.revision++;
  }
}
