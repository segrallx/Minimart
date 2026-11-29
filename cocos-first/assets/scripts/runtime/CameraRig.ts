import { Camera, Node, Vec3 } from 'cc';

export interface GroundPoint {
  x: number;
  z: number;
}

/** 桌面与竖屏保留原取景，短横屏适度放大物体以改善手机可读性。 */
export function responsiveOrthoHeight(
  height: number,
  width: number,
  viewportHeight: number,
): number {
  const scale = width > viewportHeight ? Math.max(0.55, Math.min(1, viewportHeight / 640)) : 1;

  return height * scale;
}

/** 跟随玩家位置，同时保留 Creator 中编排的镜头旋转。 */
export class CameraRig {
  readonly camera: Camera;
  private readonly offset = new Vec3();
  private readonly target = new Vec3();
  private readonly right = new Vec3();
  private readonly forward = new Vec3();
  private readonly position = new Vec3();

  /** 优先使用 Editor 镜头，仅在缺少配置时创建原参数镜头，并保存相对玩家的跟随偏移。 */
  constructor(parent: Node, spawn: GroundPoint, authoredCamera?: Camera | null) {
    this.camera = authoredCamera || new Node('Follow camera').addComponent(Camera);

    if (!authoredCamera) {
      parent.addChild(this.camera.node);
      this.camera.projection = Camera.ProjectionType.ORTHO;
      this.camera.orthoHeight = 35;
      this.camera.near = 0.1;
      this.camera.far = 1000;
      this.camera.visibility = 0xffffffff;
      this.target.set(spawn.x, 0, -spawn.z);
      this.camera.node.setWorldPosition(spawn.x + 77.379997, 253.929993, -spawn.z + 310.619995);
      this.camera.node.lookAt(this.target);
    }

    const p = this.camera.node.worldPosition;

    this.offset.set(p.x - spawn.x, p.y, p.z + spawn.z);
  }

  /** 更新跟随位置与响应式正交高度，保留 Editor 中编排的镜头旋转。 */
  update(player: GroundPoint, zoom: number, allMap: boolean): void {
    const aspect = Math.max(0.1, innerWidth / Math.max(1, innerHeight));

    this.target.set(allMap ? 29 : player.x, 0, allMap ? 0 : -player.z);

    if (this.camera.projection === Camera.ProjectionType.ORTHO) {
      this.camera.orthoHeight = allMap
        ? Math.max(65, 96 / aspect)
        : responsiveOrthoHeight(zoom, innerWidth, innerHeight);
    }

    Vec3.add(this.position, this.target, this.offset);
    this.camera.node.setWorldPosition(this.position);
  }

  /** 将屏幕方向转为当前镜头的地面方向，编辑偏航后控制仍保持一致。 */
  movement(screenX: number, screenUp: number): GroundPoint {
    const rotation = this.camera.node.worldRotation;

    this.right.set(1, 0, 0);
    this.forward.set(0, 0, -1);
    Vec3.transformQuat(this.right, this.right, rotation);
    Vec3.transformQuat(this.forward, this.forward, rotation);
    const rightLength = Math.hypot(this.right.x, this.right.z) || 1;
    const forwardLength = Math.hypot(this.forward.x, this.forward.z) || 1;

    return {
      x: (this.right.x / rightLength) * screenX + (this.forward.x / forwardLength) * screenUp,
      z: -((this.right.z / rightLength) * screenX + (this.forward.z / forwardLength) * screenUp),
    };
  }

  /** 将画布点击射线与地面求交，拒绝零尺寸画布及平行射线，避免无效寻路目标。 */
  groundPoint(clientX: number, clientY: number, canvas: HTMLCanvasElement): GroundPoint | null {
    const rect = canvas.getBoundingClientRect();

    if (!rect.width || !rect.height) return null;

    const ray = this.camera.screenPointToRay(
      ((clientX - rect.left) / rect.width) * canvas.width,
      ((rect.bottom - clientY) / rect.height) * canvas.height,
    );

    if (Math.abs(ray.d.y) < 1e-6) return null;

    const distance = -ray.o.y / ray.d.y;

    return distance > 0
      ? {
          x: ray.o.x + ray.d.x * distance,
          z: -(ray.o.z + ray.d.z * distance),
        }
      : null;
  }
}
