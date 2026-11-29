export interface OrbitVector {
  x: number;
  y: number;
  z: number;
}

export interface OrbitQuaternion extends OrbitVector {
  w: number;
}

const DEGREES = Math.PI / 180;

/** 以四元数复合世界旋转，不把作者的任意滚转转换成易丢信息的欧拉角。 */
function multiply(a: OrbitQuaternion, b: OrbitQuaternion): OrbitQuaternion {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

/** 将向量按单位四元数旋转，镜头姿态与跟随偏移因此使用完全相同的轨道变换。 */
function rotate(q: OrbitQuaternion, point: OrbitVector): OrbitVector {
  const tx = 2 * (q.y * point.z - q.z * point.y);
  const ty = 2 * (q.z * point.x - q.x * point.z);
  const tz = 2 * (q.x * point.y - q.y * point.x);

  return {
    x: point.x + q.w * tx + q.y * tz - q.z * ty,
    y: point.y + q.w * ty + q.z * tx - q.x * tz,
    z: point.z + q.w * tz + q.x * ty - q.y * tx,
  };
}

/** 在作者基准上叠加世界 Y 偏航及作者右轴俯仰，零增量严格保留默认姿态和偏移。 */
export function cameraOrbitPose(
  base: OrbitQuaternion,
  offset: OrbitVector,
  yaw: number,
  pitch: number,
): { rotation: OrbitQuaternion; offset: OrbitVector } {
  const right = rotate(base, { x: 1, y: 0, z: 0 });
  const halfPitch = (-pitch * DEGREES) / 2;
  const halfYaw = (yaw * DEGREES) / 2;
  const pitchSin = Math.sin(halfPitch);
  const axisLength = Math.hypot(right.x, right.y, right.z) || 1;

  const delta = multiply(
    { x: 0, y: Math.sin(halfYaw), z: 0, w: Math.cos(halfYaw) },
    {
      x: (right.x * pitchSin) / axisLength,
      y: (right.y * pitchSin) / axisLength,
      z: (right.z * pitchSin) / axisLength,
      w: Math.cos(halfPitch),
    },
  );

  return { rotation: multiply(delta, base), offset: rotate(delta, offset) };
}

/** 从实际视线求下视角，让夹限考虑作者滚转而非只限制假设无滚转的欧拉角。 */
export function cameraDownAngle(rotation: OrbitQuaternion): number {
  const forward = rotate(rotation, { x: 0, y: 0, z: -1 });

  return Math.atan2(-forward.y, Math.hypot(forward.x, forward.z)) / DEGREES;
}

/** 在同一局部俯仰区间内夹住真实视线的 20–80 度，避免越过天顶翻转或穿入地面。 */
export function clampCameraPitch(
  base: OrbitQuaternion,
  previous: number,
  requested: number,
): number {
  const baseAngle = cameraDownAngle(base);
  const wanted = Math.max(20 - baseAngle, Math.min(80 - baseAngle, requested));
  const zero = { x: 0, y: 0, z: 0 };
  const angle = cameraDownAngle(cameraOrbitPose(base, zero, 0, wanted).rotation);

  if (angle >= 20 && angle <= 80) return wanted;

  const oldAngle = cameraDownAngle(cameraOrbitPose(base, zero, 0, previous).rotation);

  // 作者初始角度可能位于常用区间外；允许朝区间恢复，不在首次拖动时强行重置场景。
  if (oldAngle < 20 || oldAngle > 80) {
    const oldError = Math.abs(Math.max(20, Math.min(80, oldAngle)) - oldAngle);
    const newError = Math.abs(Math.max(20, Math.min(80, angle)) - angle);

    return newError < oldError ? wanted : previous;
  }

  let low = 0;
  let high = 1;

  for (let i = 0; i < 32; i++) {
    const middle = (low + high) / 2;
    const value = previous + (wanted - previous) * middle;
    const elevation = cameraDownAngle(cameraOrbitPose(base, zero, 0, value).rotation);

    if (elevation >= 20 && elevation <= 80) low = middle;
    else high = middle;
  }

  return previous + (wanted - previous) * low;
}
