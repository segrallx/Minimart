/**
 * 角色网格按模型根归一化，顾客原 StickmanParent 却在导航根后方 0.5 单位。
 * 将身体、帽子、推车和包裹整组放回此原点；使用显示朝向使转身时挂点连续，其他角色不偏移。
 */
export function characterRootPosition(e: any, yaw = e.yaw || 0): [number, number, number] {
  const backward = e.role === 'customer' ? 0.5 : 0;

  return [e.x - Math.sin(yaw) * backward, e.y ?? 0, -e.z + Math.cos(yaw) * backward];
}
