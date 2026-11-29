import type { OrbitQuaternion, OrbitVector } from './CameraOrbit';

export interface CameraOverviewBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minY?: number;
  maxY?: number;
}

export interface CameraOverviewProjection {
  /** 省略时采用正交取景；透视相机使用作者当前视场角，不另造默认镜头参数。 */
  fieldOfView?: number;
  horizontalFieldOfView?: boolean;
}

export interface CameraOverviewFit {
  center: OrbitVector;
  offset: OrbitVector;
  orthoHeight: number;
  far: number;
}

/** 复制有效边界，防止调用者后续原位修改数据导致全图取景忽然变化。 */
export function copyOverviewBounds(
  bounds?: CameraOverviewBounds | null,
): CameraOverviewBounds | null {
  if (!bounds) return null;

  const { minX, maxX, minZ, maxZ } = bounds;
  const minY = bounds.minY ?? 0;
  const maxY = bounds.maxY ?? 0;

  if (
    ![minX, maxX, minZ, maxZ, minY, maxY].every(
      /** 无穷或缺失坐标不能进入镜头位置和投影矩阵。 */ (value) => Number.isFinite(value),
    ) ||
    minX >= maxX ||
    minZ >= maxZ ||
    minY > maxY
  )
    return null;

  return { minX, maxX, minZ, maxZ, minY, maxY };
}

/** 将世界向量投影到相机基向量，用同一坐标约定计算画幅和裁剪深度。 */
function dot(a: OrbitVector, b: OrbitVector): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

/** 在当前真实姿态下拟合完整边界，缩放只作用于全图，不回写作者跟随偏移或用户 zoom。 */
export function fitCameraOverview(
  input: CameraOverviewBounds,
  rotation: OrbitQuaternion,
  offset: OrbitVector,
  aspect: number,
  near: number,
  authoredFar: number,
  projection: CameraOverviewProjection = {},
): CameraOverviewFit | null {
  const bounds = copyOverviewBounds(input);

  if (!bounds) return null;

  const { x, y, z, w } = rotation;

  const right = {
    x: 1 - 2 * y * y - 2 * z * z,
    y: 2 * x * y + 2 * z * w,
    z: 2 * x * z - 2 * y * w,
  };

  const up = { x: 2 * x * y - 2 * z * w, y: 1 - 2 * x * x - 2 * z * z, z: 2 * y * z + 2 * x * w };

  const forward = {
    x: -2 * x * z - 2 * y * w,
    y: -2 * y * z + 2 * x * w,
    z: -1 + 2 * x * x + 2 * y * y,
  };

  const halfX = (bounds.maxX - bounds.minX) / 2;
  const halfZ = (bounds.maxZ - bounds.minZ) / 2;
  const halfY = ((bounds.maxY || 0) - (bounds.minY || 0)) / 2;

  const horizontal =
    Math.abs(right.x) * halfX + Math.abs(right.y) * halfY + Math.abs(right.z) * halfZ;

  const vertical = Math.abs(up.x) * halfX + Math.abs(up.y) * halfY + Math.abs(up.z) * halfZ;

  const depthRadius =
    Math.abs(forward.x) * halfX + Math.abs(forward.y) * halfY + Math.abs(forward.z) * halfZ;

  const width = horizontal + Math.abs(dot(right, offset));
  const height = vertical + Math.abs(dot(up, offset));
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const clipGuard = Math.max(Number.isFinite(near) ? near : 0, 1e-6);
  // 全图留 5% 画幅余量供边缘辨认；这是取景留白，不是推测 APK 的镜头参数。
  const orthoHeight = Math.max(height, width / safeAspect) * 1.05;
  const currentDepth = -dot(forward, offset);
  let requiredDepth = depthRadius + 2 * clipGuard;

  if (
    Number.isFinite(projection.fieldOfView) &&
    projection.fieldOfView! > 0 &&
    projection.fieldOfView! < 180
  ) {
    const tangent = Math.tan((projection.fieldOfView! * Math.PI) / 360);
    const tangentX = projection.horizontalFieldOfView ? tangent : tangent * safeAspect;
    const tangentY = projection.horizontalFieldOfView ? tangent / safeAspect : tangent;

    requiredDepth = Math.max(
      requiredDepth,
      depthRadius + Math.max(width / tangentX, height / tangentY) * 1.05,
    );
  }

  // 只沿相机后方向延长全图偏移，保留作者的横向构图，并让最近角点位于 near 之后。
  const extra = Math.max(0, requiredDepth - currentDepth);

  return {
    center: {
      x: (bounds.minX + bounds.maxX) / 2,
      y: ((bounds.minY || 0) + (bounds.maxY || 0)) / 2,
      z: -(bounds.minZ + bounds.maxZ) / 2,
    },
    offset: {
      x: offset.x - forward.x * extra,
      y: offset.y - forward.y * extra,
      z: offset.z - forward.z * extra,
    },
    orthoHeight,
    far: Math.max(
      Number.isFinite(authoredFar) ? authoredFar : 0,
      Math.max(currentDepth, requiredDepth) + depthRadius + clipGuard,
    ),
  };
}
