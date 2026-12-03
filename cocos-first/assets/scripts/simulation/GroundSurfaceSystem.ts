import type { Point, SimulationContext } from './SimulationTypes.ts';

/** 可行走台面与台阶使用保存的逻辑平面范围；解锁门槛与经营地贴共用阶段标识。 */
export interface GroundSurface {
  id: string;
  x1: number;
  x2: number;
  z1: number;
  z2: number;
  height: number;
  requires?: string[];
}

/** 相机射线使用引擎世界坐标，逻辑地面 Z 在投影完成后才反向。 */
export interface GroundRay {
  o: { x: number; y: number; z: number };
  d: { x: number; y: number; z: number };
}

/** 点击先取射线前方最近的有效作者台面，未命中有限台面时保持原来的零高地面投影。 */
export function projectGroundRay(
  ray: GroundRay,
  surfaces: readonly GroundSurface[] = [],
): Point | null {
  if (Math.abs(ray.d.y) < 1e-6) return null;

  const groundDistance = -ray.o.y / ray.d.y;
  let nearest = groundDistance > 0 ? groundDistance : Infinity;

  let result: Point | null =
    groundDistance > 0
      ? { x: ray.o.x + ray.d.x * groundDistance, z: -(ray.o.z + ray.d.z * groundDistance) }
      : null;

  for (const surface of surfaces) {
    const distance = (surface.height - ray.o.y) / ray.d.y;

    if (distance <= 0 || distance >= nearest) continue;

    const x = ray.o.x + ray.d.x * distance;
    const z = -(ray.o.z + ray.d.z * distance);

    if (x < surface.x1 || x > surface.x2 || z < surface.z1 || z > surface.z2) continue;

    nearest = distance;
    result = { x, z };
  }

  return result;
}

/** 将真实角色贴合已保存的平台和台阶；未声明地面的旧关不写入任何角色高度。 */
export class GroundSurfaceSystem {
  readonly game: SimulationContext;

  /** 只连接本局定义和现有角色，不缓存存档高度或创建独立角色副本。 */
  constructor(game: SimulationContext) {
    this.game = game;
  }

  /** 显式空数组表示此关采用地面高度零；字段缺省表示沿用旧关原有高度规则。 */
  private get surfaces(): GroundSurface[] | undefined {
    return (this.game.levelDefinition as { walkableSurfaces?: GroundSurface[] }).walkableSurfaces;
  }

  /** 点击时即时过滤本局解锁门槛，与角色贴地共用前置规则，未开放高台不参与命中。 */
  activeSurfaces(): GroundSurface[] {
    return (this.surfaces || []).filter(
      /** 不缓存激活结果，扩张、招聘或任务完成后的下一次点击立刻采用新台面。 */
      (surface) => this.game.unlockSystem.requirements(surface.requires || []),
    );
  }

  /** 在所有已激活且覆盖该点的表面中选择最高台面，没有表面时回到零高地面。 */
  heightAt(point: Point): number {
    let highest: number | undefined;

    for (const surface of this.surfaces || []) {
      if (
        !this.game.unlockSystem.requirements(surface.requires || []) ||
        point.x < surface.x1 ||
        point.x > surface.x2 ||
        point.z < surface.z1 ||
        point.z > surface.z2
      )
        continue;

      highest = highest === undefined ? surface.height : Math.max(highest, surface.height);
    }

    return highest ?? 0;
  }

  /** 每次移动或读档后按当前静态作者表面重新计算，保证玩家与所有员工使用相同高度。 */
  update(): void {
    if (!this.surfaces) return;

    const state = this.game.state;

    state.player.y = this.heightAt(state.player);

    for (const worker of state.workers) worker.y = this.heightAt(worker);
  }
}
