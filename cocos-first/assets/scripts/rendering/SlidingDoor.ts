/** APK 1.89.5 的 DoorSlidingController 缩放补间及 DOTween 全局 OutQuad 参数。 */
export const NATIVE_DOOR = {
  openScale: 0.1120000034570694,
  openDuration: 1,
  closeDuration: 2.5,
  closeDelay: 2.5,
  halfSize: 15,
} as const;

export interface DoorTrigger {
  x: number;
  z: number;
  axisX: { x: number; z: number };
  axisZ: { x: number; z: number };
  halfX: number;
  halfZ: number;
}

export interface DoorActor {
  x: number;
  z: number;
  yaw?: number;
  kind: 'player' | 'customer' | 'worker' | 'cashier';
}

/** 用原角色碰撞体与门组触发盒求交，避免导航半径或逐门片距离改变开门时机。 */
export function overlapsDoor(trigger: DoorTrigger, actor: DoorActor): boolean {
  const dx = actor.x - trigger.x;
  const dz = actor.z - trigger.z;
  const localX = dx * trigger.axisX.x + dz * trigger.axisX.z;
  const localZ = dx * trigger.axisZ.x + dz * trigger.axisZ.z;

  if (actor.kind === 'player') {
    const x = Math.max(0, Math.abs(localX) - trigger.halfX);
    const z = Math.max(0, Math.abs(localZ) - trigger.halfZ);

    return x * x + z * z <= 1;
  }

  const yaw = actor.yaw || 0;
  const forward = { x: Math.sin(yaw), z: Math.cos(yaw) };
  const right = { x: forward.z, z: -forward.x };
  const customer = actor.kind === 'customer';
  const cashier = actor.kind === 'cashier';
  const halfX = customer ? 0.5 : cashier ? 1.8999996185302734 : 3;
  const halfZ = customer ? 3.0048227310180664 : cashier ? 1.2868523597717285 : 3;
  const offset = customer ? 1.9087839126586914 : 0;
  const centerX = dx + forward.x * offset;
  const centerZ = dz + forward.z * offset;

  for (const axis of [trigger.axisX, trigger.axisZ, right, forward]) {
    const distance = Math.abs(centerX * axis.x + centerZ * axis.z);

    const doorExtent =
      trigger.halfX * Math.abs(trigger.axisX.x * axis.x + trigger.axisX.z * axis.z) +
      trigger.halfZ * Math.abs(trigger.axisZ.x * axis.x + trigger.axisZ.z * axis.z);

    const actorExtent =
      halfX * Math.abs(right.x * axis.x + right.z * axis.z) +
      halfZ * Math.abs(forward.x * axis.x + forward.z * axis.z);

    if (distance > doorExtent + actorExtent) return false;
  }

  return true;
}

/** 每个门组共享占用计数与连续缩放，新的进入事件按原版杀掉旧补间并从当前位置重开。 */
export class SlidingDoorMotion {
  scale = 1;
  private occupants = new Set<string>();
  private from = 1;
  private target = 1;
  private elapsed = 0;
  private duration = 0;
  private pendingClose: number | null = null;

  /** 使用真实渲染时间推进独立于游戏 timeScale 的门动画，关门延时只在最后一人离开时开始。 */
  sync(occupants: Set<string>, dt: number): number {
    let entered = false;

    for (const id of occupants) if (!this.occupants.has(id)) entered = true;

    if (entered) {
      this.pendingClose = null;
      this.start(NATIVE_DOOR.openScale, NATIVE_DOOR.openDuration);
    } else if (this.occupants.size && !occupants.size) this.pendingClose = NATIVE_DOOR.closeDelay;

    this.occupants = occupants;
    let remaining = Math.max(0, dt);

    if (this.pendingClose !== null) {
      const waiting = Math.min(this.pendingClose, remaining);

      this.advance(waiting);
      this.pendingClose -= waiting;
      remaining -= waiting;

      // 原 CloseDoor 不杀掉开门补间，延时结束时才读取当时缩放作为关门起点。
      if (this.pendingClose <= 0) {
        this.pendingClose = null;
        this.start(1, NATIVE_DOOR.closeDuration);
      }
    }

    this.advance(remaining);

    return this.scale;
  }

  /** 替换补间时保留当前缩放，确保关闭途中再次进入不会瞬移或左右门不同步。 */
  private start(target: number, duration: number): void {
    this.from = this.scale;
    this.target = target;
    this.duration = duration;
    this.elapsed = 0;
  }

  /** 延迟关门与尚未完成的开门共存，当前补间仍持续推进到目标而不会半开悬停。 */
  private advance(dt: number): void {
    if (this.duration <= 0) return;

    this.elapsed = Math.min(this.duration, this.elapsed + dt);
    const t = this.elapsed / this.duration;

    this.scale = this.from + (this.target - this.from) * (1 - (1 - t) ** 2);
  }
}
