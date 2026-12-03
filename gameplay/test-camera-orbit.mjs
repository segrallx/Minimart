import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { projectGroundRay } from '../cocos-first/assets/scripts/simulation/GroundSurfaceSystem.ts';

const require = createRequire(import.meta.url);
const ts = require('../node_modules/typescript');
const root = new URL('../cocos-first/assets/scripts/runtime/', import.meta.url);

/** 按真实发布的 ES5 松散规则加载纯轨道计算与相机模块。 */
function load(name, dependencies = {}) {
  const module = { exports: {} };

  const compiled = ts.transpileModule(fs.readFileSync(new URL(name + '.ts', root), 'utf8'), {
    compilerOptions: {
      target: ts.ScriptTarget.ES5,
      module: ts.ModuleKind.CommonJS,
      downlevelIteration: false,
    },
    reportDiagnostics: true,
  });

  assert.equal(compiled.diagnostics.length, 0);

  vm.runInNewContext(compiled.outputText, {
    module,
    exports: module.exports,
    innerWidth: 844,
    innerHeight: 390,
    require: /** 引擎边界使用最小替身，纯轨道公式始终读取真实模块。 */ (specifier) =>
      dependencies[specifier],
  });

  return module.exports;
}

const orbitMath = load('CameraOrbit');
const overviewMath = load('CameraOverview');
const { fitCameraOverview, copyOverviewBounds } = overviewMath;
const { cameraOrbitPose, cameraDownAngle, clampCameraPitch } = orbitMath;
const radians = Math.PI / 180;

/** 将误差范围明确到数值计算精度，避免四元数三角函数的浮点尾差干扰行为断言。 */
function near(actual, expected, message = '') {
  assert(Math.abs(actual - expected) < 1e-7, `${message}: ${actual} != ${expected}`);
}

/** 逐轴比较位置或方向，不依赖虚拟机对象的原型。 */
function nearVector(actual, expected) {
  for (const key of ['x', 'y', 'z']) near(actual[key], expected[key], key);
}

/** 生成无偏航滚转的已编排下视镜头，方便用解析几何独立核验轨道结果。 */
function downQuaternion(angle) {
  return { x: -Math.sin((angle * radians) / 2), y: 0, z: 0, w: Math.cos((angle * radians) / 2) };
}

/** 独立使用旋转矩阵表达式模拟引擎向量变换，不直接复用被测轨道函数。 */
function transform(point, q) {
  const { x, y, z, w } = q;

  return {
    x:
      (1 - 2 * y * y - 2 * z * z) * point.x +
      (2 * x * y - 2 * z * w) * point.y +
      (2 * x * z + 2 * y * w) * point.z,
    y:
      (2 * x * y + 2 * z * w) * point.x +
      (1 - 2 * x * x - 2 * z * z) * point.y +
      (2 * y * z - 2 * x * w) * point.z,
    z:
      (2 * x * z - 2 * y * w) * point.x +
      (2 * y * z + 2 * x * w) * point.y +
      (1 - 2 * x * x - 2 * y * y) * point.z,
  };
}

class Vec3 {
  /** 建立相机复用向量，保持引擎调用形状。 */
  constructor(x = 0, y = 0, z = 0) {
    this.set(x, y, z);
  }

  /** 原位写入坐标，模拟 Cocos 向量复用。 */
  set(x, y, z) {
    Object.assign(this, { x, y, z });

    return this;
  }

  /** 组合目标与轨道偏移。 */
  static add(out, a, b) {
    return out.set(a.x + b.x, a.y + b.y, a.z + b.z);
  }

  /** 按独立矩阵计算方向，让真实 CameraRig.movement 接受当前世界姿态。 */
  static transformQuat(out, point, rotation) {
    const p = transform(point, rotation);

    return out.set(p.x, p.y, p.z);
  }
}

const { CameraRig, responsiveOrthoHeight } = load('CameraRig', {
  './CameraOrbit': orbitMath,
  './CameraOverview': overviewMath,
  '../simulation/GroundSurfaceSystem': { projectGroundRay },
  cc: {
    Vec3,
    Camera: {
      ProjectionType: { ORTHO: 0, PERSPECTIVE: 1 },
      FOVAxis: { VERTICAL: 0, HORIZONTAL: 1 },
    },
  },
});

/** 提供真实作者相机形状，记录运行时变换而不改动传入基准对象。 */
function fixture(base = downQuaternion(45), offset = { x: 0, y: 100, z: 100 }, cameraOptions = {}) {
  const camera = {
    projection: 0,
    orthoHeight: 35,
    near: 0.1,
    far: 1000,
    ...cameraOptions,
    node: {
      worldPosition: { ...offset },
      worldRotation: { ...base },
      setWorldPosition: /** 拷贝临时向量，防止同一对象复用掩盖上一帧的位置。 */ (value) => {
        camera.node.worldPosition = { ...value };
      },
      setWorldRotation: /** 模拟引擎把四元数应用到实际相机，供方向与恢复测试读取。 */ (
        x,
        y,
        z,
        w,
      ) => {
        camera.node.worldRotation = { x, y, z, w };
      },
    },
  };

  return { camera, rig: new CameraRig(null, { x: 0, z: 0 }, camera) };
}

/** 真实相机入口按画布物理像素生成射线，再将作者台面传给同一纯投影计算。 */
test('groundPoint按画布缩放坐标求射线并使用高台交点，零尺寸画布不求射线', () => {
  const { camera, rig } = fixture();
  const calls = [];

  camera.screenPointToRay = /** 记录引擎收到的物理坐标，返回经过高台脚点的世界射线。 */ (x, y) => {
    calls.push([x, y]);

    return { o: { x: 10, y: 10, z: 10 }, d: { x: -1, y: -1, z: -1 } };
  };

  const canvas = {
    width: 1200,
    height: 800,
    getBoundingClientRect: /** 模拟画布二倍像素密度与页面偏移，不能直接拿CSS像素求射线。 */ () => ({
      left: 100,
      bottom: 450,
      width: 600,
      height: 400,
    }),
  };

  const point = rig.groundPoint(400, 250, canvas, [
    { id: 'platform', x1: 0, x2: 5, z1: -5, z2: 0, height: 2.5 },
  ]);

  near(point.x, 2.5);
  near(point.z, -2.5);
  assert.deepEqual(calls, [[600, 400]]);

  canvas.getBoundingClientRect = /** 尚未布局的画布不生成无效输入目标。 */ () => ({
    left: 0,
    bottom: 0,
    width: 0,
    height: 0,
  });

  assert.equal(rig.groundPoint(0, 0, canvas), null);
  assert.equal(calls.length, 1);
});

test(
  'zero orbit preserves every authored component including yaw, roll and unusual offsets',
  /** 任意编辑器基准在零输入时原样保留，轨道计算不重建 lookAt 或丢滚转。 */ () => {
    const base = Object.freeze({
      x: -0.283114052808671,
      y: 0.37835831878531,
      z: 0.272363262217005,
      w: 0.838003060797339,
    });

    const offset = Object.freeze({ x: 77.379997, y: 253.929993, z: 310.619995 });
    const result = cameraOrbitPose(base, offset, 0, 0);

    nearVector(result.offset, offset);
    nearVector(result.rotation, base);
    near(result.rotation.w, base.w);
    const turned = cameraOrbitPose(base, offset, 73, 11);

    near(
      Math.hypot(turned.offset.x, turned.offset.y, turned.offset.z),
      Math.hypot(offset.x, offset.y, offset.z),
    );

    near(
      Math.hypot(turned.rotation.x, turned.rotation.y, turned.rotation.z, turned.rotation.w),
      Math.hypot(base.x, base.y, base.z, base.w),
    );
  },
);

test(
  'world yaw and camera-right pitch rotate both pose and target offset consistently',
  /** 四个象限与俯仰使用可解析方向核对，防止位置绕转而相机姿态未同步。 */ () => {
    const base = downQuaternion(45);
    const offset = { x: 0, y: 100, z: 100 };

    for (const [yaw, expected] of [
      [90, { x: 100, y: 100, z: 0 }],
      [-90, { x: -100, y: 100, z: 0 }],
      [180, { x: 0, y: 100, z: -100 }],
      [270, { x: -100, y: 100, z: 0 }],
    ]) {
      const pose = cameraOrbitPose(base, offset, yaw, 0);

      nearVector(pose.offset, expected);
      near(cameraDownAngle(pose.rotation), 45);
      const forward = transform({ x: 0, y: 0, z: -1 }, pose.rotation);

      nearVector(forward, {
        x: -pose.offset.x / Math.sqrt(20000),
        y: -pose.offset.y / Math.sqrt(20000),
        z: -pose.offset.z / Math.sqrt(20000),
      });
    }

    const pitch = cameraOrbitPose(base, offset, 0, 20);

    near(cameraDownAngle(pitch.rotation), 65);

    nearVector(pitch.offset, {
      x: 0,
      y: 100 * (Math.cos(20 * radians) + Math.sin(20 * radians)),
      z: 100 * (Math.cos(20 * radians) - Math.sin(20 * radians)),
    });
  },
);

test(
  'actual down angle remains in range under repeated extreme pitch and authored roll',
  /** 极端拖动不越过地平线或天顶，带滚转的作者姿态按真实视线夹限。 */ () => {
    const baselines = [
      downQuaternion(45),
      { x: -0.283114052808671, y: 0.37835831878531, z: 0.272363262217005, w: 0.838003060797339 },
    ];

    for (const base of baselines) {
      let pitch = 0;

      for (const requested of [10000, -10000, 80, -80, 10000, 0]) {
        pitch = clampCameraPitch(base, pitch, requested);

        const angle = cameraDownAngle(
          cameraOrbitPose(base, { x: 0, y: 1, z: 1 }, 120, pitch).rotation,
        );

        assert(angle >= 20 - 1e-7 && angle <= 80 + 1e-7, String(angle));
      }
    }

    near(clampCameraPitch(downQuaternion(45), 0, 10000), 35);
    near(clampCameraPitch(downQuaternion(45), 0, -10000), -25);
  },
);

test(
  'real rig moves keyboard axes with current orbit and resets exactly to Editor baseline',
  /** 真实相机在四方向下的 WASD 与画面一致；显式恢复清用户增量，缩放仍独立保留。 */ () => {
    const { camera, rig } = fixture();

    const expectedRight = [
      { x: 0, z: 1 },
      { x: -1, z: 0 },
      { x: 0, z: -1 },
      { x: 1, z: 0 },
    ];

    const expectedForward = [
      { x: -1, z: 0 },
      { x: 0, z: -1 },
      { x: 1, z: 0 },
      { x: 0, z: 1 },
    ];

    for (let i = 0; i < 4; i++) {
      rig.orbit(-360, 0);
      rig.update({ x: 0, z: 0 }, 56, false);
      const right = rig.movement(1, 0);
      const up = rig.movement(0, 1);

      near(right.x, expectedRight[i].x);
      near(right.z, expectedRight[i].z);
      near(up.x, expectedForward[i].x);
      near(up.z, expectedForward[i].z);
    }

    rig.orbit(112, 9000);
    rig.update({ x: 8, z: 9 }, 56, false);
    assert(cameraDownAngle(camera.node.worldRotation) <= 80 + 1e-7);
    const valid = { ...camera.node.worldRotation };

    rig.orbit(NaN, 0);
    rig.update({ x: 8, z: 9 }, 56, false);
    nearVector(camera.node.worldRotation, valid);
    rig.resetOrbit();
    rig.update({ x: 8, z: 9 }, 56, false);
    nearVector(camera.node.worldPosition, { x: 8, y: 100, z: 91 });
    nearVector(camera.node.worldRotation, downQuaternion(45));
    near(camera.node.worldRotation.w, downQuaternion(45).w);
    near(camera.orthoHeight, (56 * 390) / 640);
  },
);

test(
  'orbit stays relative to live showcase/follow targets and preserves landscape zoom',
  /** 展示目标切换和回玩家时共用轨道偏移，用户旋转与双指高度不会被展示重置。 */ () => {
    const { camera, rig } = fixture();

    rig.orbit(-360, 0);
    rig.update({ x: 0, z: 0 }, 70, false, { x: 50, z: 12, y: 3, lensScale: 25 / 35 });
    nearVector(camera.node.worldPosition, { x: 150, y: 103, z: -12 });
    near(camera.orthoHeight, (((70 * 25) / 35) * 390) / 640);
    rig.update({ x: 8, z: 9 }, 56, false, null);
    nearVector(camera.node.worldPosition, { x: 108, y: 100, z: -9 });
    near(camera.orthoHeight, (56 * 390) / 640);
    near(responsiveOrthoHeight(35, 844, 390), (35 * 390) / 640);
    near(responsiveOrthoHeight(35, 1440, 900), 35);
    near(responsiveOrthoHeight(35, 390, 844), 35);
  },
);

/** 从独立旋转矩阵逐角点验证取景和裁剪，不用被测拟合公式自行证明自己。 */
function assertOverviewContains(
  bounds,
  rotation,
  position,
  height,
  aspect,
  nearClip,
  farClip,
  perspective = null,
) {
  const right = transform({ x: 1, y: 0, z: 0 }, rotation);
  const up = transform({ x: 0, y: 1, z: 0 }, rotation);
  const forward = transform({ x: 0, y: 0, z: -1 }, rotation);

  for (const x of [bounds.minX, bounds.maxX])
    for (const y of [bounds.minY ?? 0, bounds.maxY ?? 0])
      for (const z of [bounds.minZ, bounds.maxZ]) {
        const point = { x: x - position.x, y: y - position.y, z: -z - position.z };
        const horizontal = point.x * right.x + point.y * right.y + point.z * right.z;
        const vertical = point.x * up.x + point.y * up.y + point.z * up.z;
        const depth = point.x * forward.x + point.y * forward.y + point.z * forward.z;
        let halfWidth = height * aspect;
        let halfHeight = height;

        if (perspective) {
          const tangent = Math.tan((perspective.fieldOfView * Math.PI) / 360);

          halfWidth = depth * tangent * (perspective.horizontalFieldOfView ? 1 : aspect);
          halfHeight = (depth * tangent) / (perspective.horizontalFieldOfView ? aspect : 1);
        }

        assert(Math.abs(horizontal) <= halfWidth + 1e-7, 'horizontal corner clipped');
        assert(Math.abs(vertical) <= halfHeight + 1e-7, 'vertical corner clipped');
        assert(depth >= nearClip - 1e-7, 'near corner clipped');
        assert(depth <= farClip + 1e-7, 'far corner clipped');
      }
}

test(
  'large overview fits current yaw pitch roll and aspect without Classic coordinates',
  /** 大场景边界不依赖经典店中心或固定高度，横竖屏和任意作者滚转均包含八角点。 */ () => {
    const bounds = { minX: -500, maxX: 4500, minZ: -6000, maxZ: 2000, minY: 0, maxY: 18 };

    const bases = [
      downQuaternion(45),
      { x: -0.283114052808671, y: 0.37835831878531, z: 0.272363262217005, w: 0.838003060797339 },
    ];

    for (const baseInput of bases) {
      const length = Math.hypot(baseInput.x, baseInput.y, baseInput.z, baseInput.w);

      const base = {
        x: baseInput.x / length,
        y: baseInput.y / length,
        z: baseInput.z / length,
        w: baseInput.w / length,
      };

      for (const aspect of [844 / 390, 390 / 844, 1])
        for (const [yaw, pitch] of [
          [0, 0],
          [90, -20],
          [-135, 20],
          [180, 0],
        ]) {
          const orbit = cameraOrbitPose(base, { x: 0, y: 100, z: 100 }, yaw, pitch);
          const fit = fitCameraOverview(bounds, orbit.rotation, orbit.offset, aspect, 0.1, 1000);

          nearVector(fit.center, { x: 2000, y: 9, z: 2000 });

          const position = {
            x: fit.center.x + fit.offset.x,
            y: fit.center.y + fit.offset.y,
            z: fit.center.z + fit.offset.z,
          };

          assertOverviewContains(
            bounds,
            orbit.rotation,
            position,
            fit.orthoHeight,
            aspect,
            0.1,
            fit.far,
          );

          assert(fit.far > 1000);
        }
    }
  },
);

test(
  'overview can fit authored perspective FOV on either locked axis',
  /** 作者改成透视相机时按真实视场角后移，既不猜默认 FOV 也不修改镜头本身。 */ () => {
    const bounds = { minX: 10, maxX: 1010, minZ: -800, maxZ: 600 };
    const rotation = downQuaternion(35);

    for (const aspect of [844 / 390, 390 / 844])
      for (const horizontalFieldOfView of [false, true]) {
        const projection = { fieldOfView: 50, horizontalFieldOfView };

        const fit = fitCameraOverview(
          bounds,
          rotation,
          { x: 0, y: 100, z: 100 },
          aspect,
          0.1,
          500,
          projection,
        );

        const position = {
          x: fit.center.x + fit.offset.x,
          y: fit.center.y + fit.offset.y,
          z: fit.center.z + fit.offset.z,
        };

        assertOverviewContains(
          bounds,
          rotation,
          position,
          fit.orthoHeight,
          aspect,
          0.1,
          fit.far,
          projection,
        );
      }
  },
);

test(
  'real CameraRig overview restores authored far offset and live user zoom',
  /** 全图只临时扩展范围和裁剪，退出后跟随用户当前朝向与 zoom，经典未配置分支保持旧行为。 */ () => {
    const { camera, rig } = fixture();
    const bounds = { minX: -500, maxX: 4500, minZ: -6000, maxZ: 2000 };
    const original = { ...bounds };

    rig.setOverviewBounds(bounds);
    bounds.minX = 1000;
    rig.update({ x: 8, z: 9 }, 56, true);
    assert(camera.far > 1000);

    assertOverviewContains(
      original,
      camera.node.worldRotation,
      camera.node.worldPosition,
      camera.orthoHeight,
      844 / 390,
      0.1,
      camera.far,
    );

    rig.orbit(-180, 50);
    rig.update({ x: 8, z: 9 }, 56, true);

    assertOverviewContains(
      original,
      camera.node.worldRotation,
      camera.node.worldPosition,
      camera.orthoHeight,
      844 / 390,
      0.1,
      camera.far,
    );

    rig.update({ x: 8, z: 9 }, 70, false);
    const orbit = cameraOrbitPose(downQuaternion(45), { x: 0, y: 100, z: 100 }, 45, 10);

    nearVector(camera.node.worldPosition, {
      x: 8 + orbit.offset.x,
      y: orbit.offset.y,
      z: -9 + orbit.offset.z,
    });

    near(camera.far, 1000);
    near(camera.orthoHeight, (70 * 390) / 640);
    rig.setOverviewBounds(null);
    rig.resetOrbit();
    rig.update({ x: 8, z: 9 }, 70, true);
    nearVector(camera.node.worldPosition, { x: 29, y: 100, z: 100 });
    near(camera.orthoHeight, 65);
    near(camera.far, 1000);
    assert.equal(copyOverviewBounds({ minX: NaN, maxX: 1, minZ: 0, maxZ: 1 }), null);
    assert.equal(copyOverviewBounds({ minX: 0, maxX: 1, minZ: 2, maxZ: 1 }), null);
  },
);

test(
  'perspective CameraRig fits the authored locked FOV and restores original clipping',
  /** 真实透视接入读取 Camera 的锁定轴，离开全图后保持原 FOV、投影模式与裁剪值。 */ () => {
    const bounds = { minX: -1000, maxX: 2000, minZ: -3000, maxZ: 1000 };

    const { camera, rig } = fixture(undefined, undefined, {
      projection: 1,
      fov: 42,
      fovAxis: 1,
      far: 200,
    });

    rig.setOverviewBounds(bounds);
    rig.update({ x: 8, z: 9 }, 70, true);

    assertOverviewContains(
      bounds,
      camera.node.worldRotation,
      camera.node.worldPosition,
      camera.orthoHeight,
      844 / 390,
      0.1,
      camera.far,
      { fieldOfView: 42, horizontalFieldOfView: true },
    );

    assert(camera.far > 200);
    rig.update({ x: 8, z: 9 }, 70, false);
    near(camera.far, 200);
    near(camera.fov, 42);
    near(camera.projection, 1);
    nearVector(camera.node.worldPosition, { x: 8, y: 100, z: 91 });
  },
);

const bigDefinitionUrl = new URL(
  '../cocos-first/assets/resources/mm/big-store1/level-definition.json',
  import.meta.url,
);

test(
  'actual BigStore1 navigation bounds fit a deliberately close camera in landscape and portrait',
  /** 直接消费新店数据的实际导航范围，用测试近镜头验证拟合，不把测试姿态冒充 APK 参数。 */ () => {
    const definition = JSON.parse(fs.readFileSync(bigDefinitionUrl, 'utf8'));
    const bounds = definition.navigation.bounds;

    assert(copyOverviewBounds(bounds), 'BigStore1 must supply finite navigation bounds');

    const authored = definition.camera;
    const offset = authored.offset;
    const down = Math.atan2(offset.y, Math.hypot(offset.x, offset.z)) / radians;
    const yaw = Math.atan2(offset.x, offset.z) / radians;
    const base = cameraOrbitPose(downQuaternion(down), { x: 0, y: 0, z: 0 }, yaw, 0).rotation;

    const nativeFit = fitCameraOverview(
      bounds,
      base,
      offset,
      844 / 390,
      authored.near,
      authored.far,
    );

    assertOverviewContains(
      bounds,
      base,
      {
        x: nativeFit.center.x + nativeFit.offset.x,
        y: nativeFit.center.y + nativeFit.offset.y,
        z: nativeFit.center.z + nativeFit.offset.z,
      },
      nativeFit.orthoHeight,
      844 / 390,
      authored.near,
      nativeFit.far,
    );

    for (const aspect of [844 / 390, 390 / 844]) {
      for (const [yaw, pitch] of [
        [0, 0],
        [90, -20],
        [-135, 20],
      ]) {
        const orbit = cameraOrbitPose(downQuaternion(45), { x: 0, y: 10, z: 10 }, yaw, pitch);

        const fit = fitCameraOverview(bounds, orbit.rotation, orbit.offset, aspect, 0.1, 50);

        const position = {
          x: fit.center.x + fit.offset.x,
          y: fit.center.y + fit.offset.y,
          z: fit.center.z + fit.offset.z,
        };

        near(fit.center.x, (bounds.minX + bounds.maxX) / 2);
        near(fit.center.z, -(bounds.minZ + bounds.maxZ) / 2);

        assertOverviewContains(
          bounds,
          orbit.rotation,
          position,
          fit.orthoHeight,
          aspect,
          0.1,
          fit.far,
        );
      }
    }
  },
);
