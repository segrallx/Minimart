import { Mesh, utils } from 'cc';
import { shadedGeometry } from './RenderPrimitives';

/** 管理一个烘焙动画部件的可复用顶点缓冲及可选外扩轮廓。 */
export class AnimatedPart {
  mesh: Mesh;
  outline: Mesh;
  positions: Float32Array;
  outlinePositions: Float32Array;
  indices: Uint16Array;
  normals: any;
  width: number;

  /** 按原始拓扑创建可更新网格和可选轮廓，固定包围盒覆盖完整动画范围。 */
  constructor(mr: any, omr: any, geometry: any, bounds: any, width: number, flip = false) {
    const geo = shadedGeometry(geometry, flip);

    this.positions = new Float32Array(geo.positions);
    this.normals = geo.normals;
    this.width = width;
    this.indices = new Uint16Array(geo.indices);

    const options = {
      maxSubMeshes: 1,
      maxSubMeshVertices: this.positions.length / 3,
      maxSubMeshIndices: this.indices.length,
    };

    this.mesh = utils.MeshUtils.createDynamicMesh(
      0,
      {
        positions: this.positions,
        normals: new Float32Array(geo.normals),
        uvs: new Float32Array(geo.uvs),
        colors: new Float32Array(geo.colors),
        indices16: this.indices,
        ...bounds,
      },
      undefined,
      options,
    );

    mr.mesh = this.mesh;

    if (omr) {
      this.outlinePositions = new Float32Array(this.positions);

      this.outline = utils.MeshUtils.createDynamicMesh(
        0,
        { positions: this.outlinePositions, indices16: this.indices, ...bounds },
        undefined,
        options,
      );

      omr.mesh = this.outline;
    }
  }

  /** 覆写已分配的顶点缓冲并沿原法线更新轮廓，保持索引和纹理拓扑不变。 */
  update(p: Float32Array) {
    this.positions.set(p);
    this.mesh.updateSubMesh(0, { positions: this.positions, indices16: this.indices });

    if (this.outline) {
      for (let i = 0; i < p.length; i++)
        this.outlinePositions[i] = p[i] + (this.normals?.[i] || 0) * this.width;

      this.outline.updateSubMesh(0, { positions: this.outlinePositions, indices16: this.indices });
    }
  }

  /** 释放本动画部件的动态基础网格与可选轮廓。 */
  destroy() {
    this.mesh.destroy();
    this.outline?.destroy();
  }
}
