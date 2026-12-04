import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { Game } from './Game.ts';

const require = createRequire(import.meta.url);
const { loadModule, Node, Quat, Mat4, Vec3, cc } = require('./helpers/rendering-harness.cjs');
const { groundAmountScale, groundPadLocalOffset } = loadModule('rendering/PadPresentation.ts');
/** 作者装饰器只登记编辑属性，专项执行正式compile方法而不初始化编辑器。 */
const decorator = () => /** 保留传入类或属性，不改变业务方法。 */ (value) => value;
/** 属性声明在专项中无需注册，不创建只读描述符影响实例字段。 */
const property = () => /** 保留原始字段的正常可写行为。 */ () => undefined;

const { ObstacleAuthoring } = loadModule('authoring/ObstacleAuthoring.ts', {
  ...cc,
  Component: class {},
  _decorator: { ccclass: decorator, property, menu: decorator },
});

/** 读取已保存的原生数据，不把推荐的新地贴坐标写成测试的唯一答案。 */
function readAsset(path) {
  return JSON.parse(readFileSync(new URL('../cocos-first/assets/' + path, import.meta.url)));
}

/** 恢复作者父链的完整变换，仅使用节点数据，不执行Creator或场景脚本。 */
function nativeNodes(scene) {
  const cache = new Map();

  /** 递归保留父节点缩放与旋转，使地贴、墙和员工出生位处于同一世界空间。 */
  function get(index) {
    if (cache.has(index)) return cache.get(index);

    const source = scene[index];
    const node = new Node(source._name);

    cache.set(index, node);

    if (source._parent) get(source._parent.__id__).addChild(node);

    const p = source._lpos || { x: 0, y: 0, z: 0 };
    const q = source._lrot || { x: 0, y: 0, z: 0, w: 1 };
    const s = source._lscale || { x: 1, y: 1, z: 1 };

    node.setPosition(p.x, p.y, p.z);
    node.setRotation(new Quat(q.x, q.y, q.z, q.w));
    node.setScale(s.x, s.y, s.z);

    return node;
  }

  return get;
}

/** 原生墙体为单位盒网格，将其八角点应用完整作者矩阵后求世界包围范围。 */
function wallCorners(node) {
  const points = [];

  for (const x of [-0.5, 0.5])
    for (const y of [-0.5, 0.5])
      for (const z of [-0.5, 0.5])
        points.push(Vec3.transformMat4(new Vec3(), new Vec3(x, y, z), node.worldMatrix));

  return points;
}

/** 求平面点集的凸包，墙的正交投影区域不能只靠几个角点射线抽样判断。 */
function hull(points) {
  const sorted = [...points].sort(
    /** 固定横纵排序，重复顶点在凸包构造时自然合并。 */ (a, b) => a[0] - b[0] || a[1] - b[1],
  );

  /** 有向面积决定是否应移除转向内部或共线的中间点。 */
  const turn = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

  /** 单侧扫描构造边界，反向再扫得到完整闭合凸包。 */
  function half(entries) {
    const result = [];

    for (const point of entries) {
      while (result.length > 1 && turn(result.at(-2), result.at(-1), point) <= 0) result.pop();

      result.push(point);
    }

    return result.slice(0, -1);
  }

  return [...half(sorted), ...half([...sorted].reverse())];
}

/** 分离轴检查完整地贴与墙的投影是否相交，价格附近被挡而中心可见也必须失败。 */
function overlaps(a, b) {
  for (const polygon of [a, b])
    for (let index = 0; index < polygon.length; index++) {
      const p = polygon[index];
      const q = polygon[(index + 1) % polygon.length];
      const axis = [p[1] - q[1], q[0] - p[0]];

      const ranges = [a, b].map(
        /** 把两个多边形投到当前边法线，任何净空轴都可证明它们不相交。 */ (shape) => {
          const values = shape.map(
            /** 点积保留实际世界尺寸，不依赖像素视口或测试专用缩放。 */
            (point) => point[0] * axis[0] + point[1] * axis[1],
          );

          return [Math.min(...values), Math.max(...values)];
        },
      );

      if (ranges[0][1] < ranges[1][0] - 1e-6 || ranges[1][1] < ranges[0][0] - 1e-6) return false;
    }

  return true;
}

/** 收集作者子树，限定为真实医馆墙及当前招聘点的出生引用。 */
function descendants(scene, index) {
  const result = [index];

  for (const child of scene[index]._children || [])
    result.push(...descendants(scene, child.__id__));

  return result;
}

/** 验证真实费用、付款峰值整面板、相机墙遮挡和保存后的出生/待命通路。 */
test('保洁招聘200完整地贴在默认相机下不被墙遮，移动招聘点保留出生及可达性', () => {
  const scene = readAsset('scenes/Store1201_Video.scene');
  const definition = readAsset('resources/mm/unity-egypt1201-video/level-definition.json');
  const visual = readAsset('resources/mm/unity-egypt1201-video/pad-visuals.json');
  const original = readAsset('resources/' + visual.visualRoot + '/pad-visuals.json');
  const layout = original.runtimeLayout;
  const get = nativeNodes(scene);

  const pad = scene.find(
    /** 稳定招聘身份查原生价格及父节点，不能将附近建设地贴当作保洁价格。 */
    (entry) => entry.unlockId === 'clinic-housekeeper',
  );

  const job = definition.jobs.find(
    /** 基础定义须保持同一岗位金额，已有部分支付进度不参与静态总价断言。 */
    (entry) => entry.id === 'clinic-housekeeper',
  );

  assert.equal(pad.cost, 200);
  assert.equal(job.cost, pad.cost);
  const anchor = get(pad.node.__id__);

  assert(Math.abs(anchor.worldPosition.x - job.x) < 1e-6);
  assert(Math.abs(anchor.worldPosition.z + job.z) < 1e-6);

  const level = scene.find(
    /** 跟随镜头必须取LevelAuthoring实际引用，不能误用界面正交相机。 */
    (entry) => entry.levelId === definition.id && entry.camera,
  );

  const camera = get(scene[level.camera.__id__].node.__id__);

  const direction = Vec3.transformQuat(
    new Vec3(),
    new Vec3(0, 0, 1),
    Mat4.getRotation(new Quat(), camera.worldMatrix),
  );

  assert(direction.y > 0.1, '实际镜头应从地面上方观察');
  const surface = new Node('正式地贴付款峰值');

  anchor.addChild(surface);
  surface.setPosition(...groundPadLocalOffset(layout, false));
  const duration = original.timing.remainingAmountPunchSeconds;
  const peak = groundAmountScale(duration / 2, 0, duration);

  assert(Math.abs(peak - 1.15) < 1e-6);
  surface.setScale(peak, 1, peak);
  const panel = [];

  for (const [x, z] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ]) {
    const point = Vec3.transformMat4(
      new Vec3(),
      new Vec3((x * layout.width) / 2, 0, (z * layout.height) / 2),
      surface.worldMatrix,
    );

    panel.push([point.x, point.z]);
  }

  const height = surface.worldPosition.y;

  const clinic = scene.find(
    /** 医馆区域包含所有外墙和房间隔墙，避免只躲过南墙又钻进侧墙后面。 */
    (entry) => entry.areaRoot && entry.roomIds,
  );

  for (const index of descendants(scene, clinic.areaRoot.__id__)) {
    if (scene[index]._name !== '墙体') continue;

    const shadow = wallCorners(get(index)).map(
      /** 沿真实镜头方向将墙投到地贴平面，实体底部也保留物理占地边界。 */ (point) => {
        const distance = Math.max(0, point.y - height) / direction.y;

        return [point.x - direction.x * distance, point.z - direction.z * distance];
      },
    );

    assert.equal(overlaps(panel, hull(shadow)), false, scene[index]._parent.__id__ + '墙遮住地贴');
  }

  const spawn = descendants(scene, pad.node.__id__)
    .map(/** 招聘子节点保持既有真实出生位置，不随新地贴平移到房内。 */ (index) => scene[index])
    .find(
      /** 原生出生标记使用岗位ID，不能只检查待命节点没被移动。 */ (node) =>
        node._components?.some(
          /** 查找本岗位唯一出生组件。 */ (component) =>
            scene[component.__id__].markerId === job.id,
        ),
    );

  const spawnIndex = scene.indexOf(spawn);
  const birth = get(spawnIndex).worldPosition;
  const idle = get(clinic.housekeeperIdlePoint.__id__).worldPosition;

  assert(Math.hypot(birth.x + 46, birth.y, birth.z - 97) < 1e-6);
  assert(Math.hypot(birth.x - idle.x, birth.y - idle.y, birth.z - idle.z) < 1e-6);

  definition.navigation.obstacles = scene
    .filter(
      /** 原生碰撞盒由正式作者编译方法转换，不使用空JSON障碍伪称可达。 */
      (entry) => entry.obstacleId,
    )
    .map(
      /** 保留阶段启用/移除字段，基础寻路自行应用实际开放状态。 */ (entry) => {
        const author = Object.assign(Object.create(ObstacleAuthoring.prototype), entry, {
          node: get(entry.node.__id__),
        });

        return author.compile();
      },
    );

  definition.initialUnlockedStages = definition.stages.map(
    /** 独立布局夹具检查最拥挤的全建碰撞，不向浏览器或任何存档写解锁。 */ (stage) => stage.id,
  );

  const game = new Game({ levelDefinition: definition });
  const destination = { x: anchor.worldPosition.x, z: -anchor.worldPosition.z };
  const origin = { x: idle.x, z: -idle.z };

  assert(game.isWalkable(destination.x, destination.z));
  assert(game.isWalkable(origin.x, origin.z));
  const path = game.findPath(origin, destination);

  assert(path.length > 0, '待命区与招聘付款点必须保持连续可达');
  assert(Math.hypot(path.at(-1).x - destination.x, path.at(-1).z - destination.z) < 1e-6);
});
