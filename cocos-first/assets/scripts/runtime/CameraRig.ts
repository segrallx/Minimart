import { Camera, Node, Vec3 } from 'cc';
import type { CameraDefinition } from '../level/LevelDefinition';
import type { CameraFocus } from './UnlockCameraDirector';
import { cameraOrbitPose, clampCameraPitch } from './CameraOrbit';
import type { OrbitQuaternion } from './CameraOrbit';
import { copyOverviewBounds, fitCameraOverview } from './CameraOverview';
import type { CameraOverviewBounds } from './CameraOverview';
import { projectGroundRay } from '../simulation/GroundSurfaceSystem';
import type { GroundSurface } from '../simulation/GroundSurfaceSystem';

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

/** 跟随玩家或展示目标，以 Editor 姿态为基准叠加用户轨道旋转。 */
export class CameraRig {
  readonly camera: Camera;
  private readonly offset = new Vec3();
  private readonly target = new Vec3();
  private readonly right = new Vec3();
  private readonly forward = new Vec3();
  private readonly position = new Vec3();
  private readonly orbitOffset = new Vec3();
  private readonly baseRotation: OrbitQuaternion;
  private readonly authoredFar: number;
  private overviewBounds: CameraOverviewBounds | null = null;
  private overviewAdjusted = false;
  private yaw = 0;
  private pitch = 0;

  /** 优先使用 Editor 镜头，仅在缺少配置时创建原参数镜头，并保存相对玩家的跟随偏移。 */
  constructor(
    parent: Node,
    spawn: GroundPoint,
    authoredCamera?: Camera | null,
    sourceCamera?: CameraDefinition,
  ) {
    this.camera = authoredCamera || new Node('Follow camera').addComponent(Camera);

    if (!authoredCamera) {
      parent.addChild(this.camera.node);
      this.camera.projection = Camera.ProjectionType.ORTHO;
      this.camera.orthoHeight = sourceCamera?.orthoHeight ?? 35;
      this.camera.near = 0.1;
      this.camera.far = 1000;
      this.camera.visibility = 0xffffffff;
      this.target.set(spawn.x, 0, -spawn.z);
      const offset = sourceCamera?.offset ?? { x: 77.379997, y: 253.929993, z: 310.619995 };

      this.camera.node.setWorldPosition(spawn.x + offset.x, offset.y, -spawn.z + offset.z);
      this.camera.node.lookAt(this.target);
    }

    const p = this.camera.node.worldPosition;
    const rotation = this.camera.node.worldRotation;

    this.baseRotation = { x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w };

    this.offset.set(p.x - spawn.x, p.y, p.z + spawn.z);
    this.authoredFar = this.camera.far;
  }

  /** 更新目标、用户轨道与响应式高度，位置及姿态同步绕当前目标旋转。 */
  update(player: GroundPoint, zoom: number, allMap: boolean, focus?: CameraFocus | null): void {
    const aspect = Math.max(0.1, innerWidth / Math.max(1, innerHeight));

    const orbit = cameraOrbitPose(this.baseRotation, this.offset, this.yaw, this.pitch);
    const orthographic = this.camera.projection === Camera.ProjectionType.ORTHO;

    const overview =
      allMap && this.overviewBounds
        ? fitCameraOverview(
            this.overviewBounds,
            orbit.rotation,
            orbit.offset,
            aspect,
            this.camera.near,
            this.authoredFar,
            orthographic
              ? {}
              : {
                  fieldOfView: this.camera.fov,
                  horizontalFieldOfView: this.camera.fovAxis === Camera.FOVAxis.HORIZONTAL,
                },
          )
        : null;

    if (overview) {
      this.target.set(overview.center.x, overview.center.y, overview.center.z);
      this.orbitOffset.set(overview.offset.x, overview.offset.y, overview.offset.z);

      if (this.camera.far !== overview.far) this.camera.far = overview.far;

      this.overviewAdjusted = true;

      if (orthographic && this.camera.orthoHeight !== overview.orthoHeight)
        this.camera.orthoHeight = overview.orthoHeight;
    } else {
      const subject = !allMap && focus ? focus : player;

      this.target.set(allMap ? 29 : subject.x, allMap ? 0 : focus?.y || 0, allMap ? 0 : -subject.z);
      this.orbitOffset.set(orbit.offset.x, orbit.offset.y, orbit.offset.z);

      if (this.overviewAdjusted) {
        this.camera.far = this.authoredFar;
        this.overviewAdjusted = false;
      }

      if (orthographic) {
        const height = allMap
          ? Math.max(65, 96 / aspect)
          : responsiveOrthoHeight(zoom * (focus?.lensScale || 1), innerWidth, innerHeight);

        // 相同景别也会令 Creator 投影矩阵失效，移动跟随只需更新实际改变的位置。
        if (this.camera.orthoHeight !== height) this.camera.orthoHeight = height;
      }
    }

    Vec3.add(this.position, this.target, this.orbitOffset);
    const currentPosition = this.camera.node.worldPosition;

    if (
      currentPosition.x !== this.position.x ||
      currentPosition.y !== this.position.y ||
      currentPosition.z !== this.position.z
    )
      this.camera.node.setWorldPosition(this.position);

    const currentRotation = this.camera.node.worldRotation;

    if (
      currentRotation.x !== orbit.rotation.x ||
      currentRotation.y !== orbit.rotation.y ||
      currentRotation.z !== orbit.rotation.z ||
      currentRotation.w !== orbit.rotation.w
    )
      this.camera.node.setWorldRotation(
        orbit.rotation.x,
        orbit.rotation.y,
        orbit.rotation.z,
        orbit.rotation.w,
      );
  }

  /** 显式配置当前场景全图范围；省略或无效范围退回经典店行为，不影响普通跟随。 */
  setOverviewBounds(bounds?: CameraOverviewBounds | null): void {
    this.overviewBounds = copyOverviewBounds(bounds);
  }

  /** 将拖动像素换成适中的用户旋转增量，不回写 Editor 相机，也不更改用户缩放。 */
  orbit(deltaX: number, deltaY: number): void {
    if (!Number.isFinite(deltaX) || !Number.isFinite(deltaY)) return;

    this.yaw = (this.yaw - deltaX * 0.25) % 360;

    if (deltaY)
      this.pitch = clampCameraPitch(this.baseRotation, this.pitch, this.pitch + deltaY * 0.2);
  }

  /** 清除用户旋转增量，下一帧使用作者原姿态；用户缩放仍由独立镜头高度保留。 */
  resetOrbit(): void {
    this.yaw = 0;
    this.pitch = 0;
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

  /** 按当前已开放作者台面求最近交点，旧关仍投影零高地面，拒绝无效画布和射线。 */
  groundPoint(
    clientX: number,
    clientY: number,
    canvas: HTMLCanvasElement,
    surfaces: readonly GroundSurface[] = [],
  ): GroundPoint | null {
    const rect = canvas.getBoundingClientRect();

    if (!rect.width || !rect.height) return null;

    const ray = this.camera.screenPointToRay(
      ((clientX - rect.left) / rect.width) * canvas.width,
      ((rect.bottom - clientY) / rect.height) * canvas.height,
    );

    return projectGroundRay(ray, surfaces);
  }
}
