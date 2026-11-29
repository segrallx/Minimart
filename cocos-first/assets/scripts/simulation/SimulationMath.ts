import type { Point } from './SimulationTypes.ts';

export const P = /** 构造统一的水平位置对象，供模拟导航与交互共享坐标格式。 */ (
  x: number,
  z: number,
): Point => ({ x, z });

export const distance = /** 只计算水平面距离，避免表现层高度影响寻路和交互判定。 */ (
  a: Point,
  b: Point,
): number => Math.hypot(a.x - b.x, a.z - b.z);

export const clamp = /** 将数值限制在闭区间内，供容量、进度及几何计算使用。 */ (
  value: number,
  minimum: number,
  maximum: number,
): number => Math.max(minimum, Math.min(maximum, value));

export const copy = /** 深拷贝可序列化的模拟数据，隔离状态快照与关卡定义中的对象引用。 */ <T>(
  value: T,
): T => JSON.parse(JSON.stringify(value));
