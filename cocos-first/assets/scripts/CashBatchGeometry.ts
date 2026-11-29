// 现金合批沿用原纸币几何、Y 轴正 90 度旋转及 (cash.x, cash.y ?? 2.45, -cash.z) 放置，
// 与逐张渲染保持一致。
/** 保存纸币标识与布局坐标，供现金批次判断是否需要重建动态几何。 */
export function cashLayoutSnapshot(bills: any[]) {
  return bills.map(
    /** 只复制影响纸币布局的字段，并统一缺省台面高度以便后续比较。 */
    (b) => ({ id: b.id, x: b.x, y: b.y ?? 2.45, z: b.z }),
  );
}

/** 逐张比较纸币顺序、标识与位置，仅在布局完全一致时复用现有批次。 */
export function cashLayoutMatches(snapshot: any[], bills: any[]) {
  if (snapshot.length !== bills.length) return false;

  for (let i = 0; i < bills.length; i++) {
    const a = snapshot[i],
      b = bills[i];

    if (a.id !== b.id || a.x !== b.x || a.y !== (b.y ?? 2.45) || a.z !== b.z) return false;
  }

  return true;
}

/** 将同一原纸币网格合成可动态更新的批次，兼顾台面堆叠与轮廓几何。 */
export class CashBatchGeometry {
  source: any;
  capacity: number;
  verticesPerBill: number;
  indicesPerBill: number;
  outlineWidth: number;
  positions: Float32Array;
  normals?: Float32Array;
  uvs?: Float32Array;
  colors?: Float32Array;
  indices32: Uint32Array;
  count = 0;
  minPos = { x: 0, y: 0, z: 0 };
  maxPos = { x: 0, y: 0, z: 0 };

  /** 按容量预分配纸币顶点与索引，并预烘焙旋转后的法线、贴图坐标和明暗。 */
  constructor(source: any, indices: number[], capacity: number, outlineWidth = 0) {
    this.source = source;
    this.capacity = capacity;
    this.outlineWidth = outlineWidth;
    this.verticesPerBill = source.positions.length / 3;
    this.indicesPerBill = indices.length;
    this.positions = new Float32Array(capacity * source.positions.length);
    this.indices32 = new Uint32Array(capacity * indices.length);

    if (!outlineWidth) {
      this.normals = new Float32Array(capacity * source.positions.length);
      this.uvs = new Float32Array(capacity * source.uvs.length);
      this.colors = new Float32Array(capacity * this.verticesPerBill * 4);
    }

    for (let bill = 0; bill < capacity; bill++) {
      const vertexOffset = bill * this.verticesPerBill;

      for (let i = 0; i < indices.length; i++)
        this.indices32[bill * indices.length + i] = indices[i] + vertexOffset;

      if (outlineWidth) continue;

      for (let i = 0; i < source.positions.length; i += 3) {
        const nx = source.normals[i],
          ny = source.normals[i + 1],
          nz = source.normals[i + 2],
          o = bill * source.positions.length + i;

        this.normals![o] = nz;
        this.normals![o + 1] = ny;
        this.normals![o + 2] = -nx;

        const shade = 0.88 + 0.12 * Math.max(0, nx * -0.35 + ny * 0.8 + nz * 0.48),
          c = (vertexOffset + i / 3) * 4;

        this.colors![c] = shade;
        this.colors![c + 1] = shade;
        this.colors![c + 2] = shade;
        this.colors![c + 3] = 1;
      }

      this.uvs!.set(source.uvs, bill * source.uvs.length);
    }
  }

  /** 把每张纸币放入世界布局并更新批次包围盒，超出预分配容量时明确报错。 */
  update(bills: any[]) {
    if (bills.length > this.capacity) throw new RangeError('Cash batch capacity exceeded');

    this.count = bills.length;

    let minX = Infinity,
      minY = Infinity,
      minZ = Infinity,
      maxX = -Infinity,
      maxY = -Infinity,
      maxZ = -Infinity;

    const source = this.source,
      p = source.positions,
      n = source.normals,
      w = this.outlineWidth;

    for (let bill = 0; bill < bills.length; bill++) {
      const b = bills[bill],
        x = b.x,
        y = b.y ?? 2.45,
        z = -b.z,
        offset = bill * p.length;

      for (let i = 0; i < p.length; i += 3) {
        const px = x + p[i + 2] + (n[i + 2] || 0) * w,
          py = y + p[i + 1] + (n[i + 1] || 0) * w,
          pz = z - p[i] - (n[i] || 0) * w;

        this.positions[offset + i] = px;
        this.positions[offset + i + 1] = py;
        this.positions[offset + i + 2] = pz;
        minX = Math.min(minX, px);
        minY = Math.min(minY, py);
        minZ = Math.min(minZ, pz);
        maxX = Math.max(maxX, px);
        maxY = Math.max(maxY, py);
        maxZ = Math.max(maxZ, pz);
      }
    }

    this.minPos = { x: minX, y: minY, z: minZ };
    this.maxPos = { x: maxX, y: maxY, z: maxZ };
  }

  /** 提供首次创建网格所需的完整属性缓冲，索引范围仅覆盖当前纸币数量。 */
  creationGeometry() {
    return {
      positions: this.positions,
      normals: this.normals,
      uvs: this.uvs,
      colors: this.colors,
      indices32: this.indices32.subarray(0, this.count * this.indicesPerBill),
      minPos: this.minPos,
      maxPos: this.maxPos,
    };
  }

  /** 提供动态刷新所需的有效顶点、索引与包围盒，避免提交未使用的容量区域。 */
  updateGeometry() {
    return {
      positions: this.positions.subarray(0, this.count * this.verticesPerBill * 3),
      indices32: this.indices32.subarray(0, this.count * this.indicesPerBill),
      minPos: this.minPos,
      maxPos: this.maxPos,
    };
  }
}
