const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ts = require(
  [
    '/Applications/Cocos/Creator/3.8.6/CocosCreator.app/Contents/Resources/',
    'app.asar.unpacked/node_modules/typescript/lib/typescript.js',
  ].join(''),
);

const scripts = path.resolve(__dirname, '../../cocos-first/assets/scripts');
const resourcesPath = path.resolve(__dirname, '../../cocos-first/assets/resources');

class Vec3 {
  /** 建立可变三维向量，供测试复用与 Cocos 一致的坐标读写接口。 */
  constructor(x = 0, y = 0, z = 0) {
    this.set(x, y, z);
  }

  /** 兼容分量与向量两种赋值方式，并返回自身以支持链式坐标计算。 */
  set(x, y, z) {
    if (typeof x === 'object') ({ x, y, z } = x);

    this.x = x;
    this.y = y;
    this.z = z;

    return this;
  }

  /** 复制当前坐标，避免测试中的临时变换改写原始向量。 */
  clone() {
    return new Vec3(this.x, this.y, this.z);
  }

  /** 按列主序矩阵变换坐标并处理齐次分量，用于验证本地与世界空间转换。 */
  static transformMat4(out, p, m) {
    const a = m.a,
      x = p.x,
      y = p.y,
      z = p.z,
      w = a[3] * x + a[7] * y + a[11] * z + a[15] || 1;

    return out.set(
      (a[0] * x + a[4] * y + a[8] * z + a[12]) / w,
      (a[1] * x + a[5] * y + a[9] * z + a[13]) / w,
      (a[2] * x + a[6] * y + a[10] * z + a[14]) / w,
    );
  }

  /** 将四元数旋转应用到向量，供挂点和朝向测试计算实际空间方向。 */
  static transformQuat(out, v, q) {
    const u = { x: q.x, y: q.y, z: q.z },
      dot = u.x * v.x + u.y * v.y + u.z * v.z,
      n = u.x * u.x + u.y * u.y + u.z * u.z;

    return out.set(
      2 * dot * u.x + (q.w * q.w - n) * v.x + 2 * q.w * (u.y * v.z - u.z * v.y),
      2 * dot * u.y + (q.w * q.w - n) * v.y + 2 * q.w * (u.z * v.x - u.x * v.z),
      2 * dot * u.z + (q.w * q.w - n) * v.z + 2 * q.w * (u.x * v.y - u.y * v.x),
    );
  }
}

class Quat {
  /** 保存旋转分量，默认单位四元数代表没有旋转。 */
  constructor(x = 0, y = 0, z = 0, w = 1) {
    Object.assign(this, { x, y, z, w });
  }

  /** 独立复制旋转值，避免节点与调用者共享可变旋转对象。 */
  clone() {
    return new Quat(this.x, this.y, this.z, this.w);
  }

  /** 把角度制欧拉角转为四元数，与节点旋转设置接口保持一致。 */
  static fromEuler(out, x, y, z) {
    const r = Math.PI / 360;

    const sx = Math.sin(x * r),
      cx = Math.cos(x * r),
      sy = Math.sin(y * r),
      cy = Math.cos(y * r),
      sz = Math.sin(z * r),
      cz = Math.cos(z * r);

    return Object.assign(out, {
      x: sx * cy * cz + cx * sy * sz,
      y: cx * sy * cz - sx * cy * sz,
      z: cx * cy * sz + sx * sy * cz,
      w: cx * cy * cz - sx * sy * sz,
    });
  }

  /** 按输入顺序组合两个旋转，先缓存分量以允许输出与输入复用对象。 */
  static multiply(out, a, b) {
    const x = a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
      y = a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
      z = a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
      w = a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z;

    return Object.assign(out, { x, y, z, w });
  }

  /** 沿较短旋转路径插值，角度接近时改用线性权重以避免除以极小值。 */
  static slerp(out, a, b, t) {
    let dot = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w,
      sign = dot < 0 ? -1 : 1;

    dot = Math.abs(dot);

    let p = 1 - t,
      q = t;

    if (dot < 0.99999) {
      const angle = Math.acos(Math.min(1, dot)),
        s = Math.sin(angle);

      p = Math.sin((1 - t) * angle) / s;
      q = Math.sin(t * angle) / s;
    }

    return Object.assign(out, {
      x: p * a.x + q * b.x * sign,
      y: p * a.y + q * b.y * sign,
      z: p * a.z + q * b.z * sign,
      w: p * a.w + q * b.w * sign,
    });
  }
}

Quat.IDENTITY = new Quat();

class Mat4 {
  /** 初始化单位矩阵，让未施加变换的测试节点保持原坐标。 */
  constructor() {
    this.a = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  }

  /** 复制矩阵元素，使后续修改不会污染原始变换。 */
  clone() {
    return Mat4.fromArray(new Mat4(), this.a);
  }

  /** 复制输入数组作为矩阵存储，保持列主序元素顺序。 */
  static fromArray(out, a) {
    out.a = Array.from(a);

    return out;
  }

  /** 将矩阵元素写入调用者提供的数组，供渲染数据与矩阵结果比对。 */
  static toArray(out, m) {
    m.a.forEach(/** 按原索引写出每个矩阵元素，保留列主序布局。 */ (v, i) => (out[i] = v));

    return out;
  }

  /** 把源矩阵复制到指定输出对象，模拟 Cocos 的可复用输出参数。 */
  static copy(out, m) {
    return Mat4.fromArray(out, m.a);
  }

  /** 计算列主序矩阵乘积，用于串联父子节点变换。 */
  static multiply(out, a, b) {
    const r = Array(16).fill(0);

    for (let c = 0; c < 4; c++)
      for (let row = 0; row < 4; row++)
        for (let k = 0; k < 4; k++) r[c * 4 + row] += a.a[k * 4 + row] * b.a[c * 4 + k];

    return Mat4.fromArray(out, r);
  }

  /** 计算仿射矩阵线性部分的行列式，供逆变换计算使用。 */
  static determinant(m) {
    const a = m.a;

    return (
      a[0] * (a[5] * a[10] - a[9] * a[6]) -
      a[4] * (a[1] * a[10] - a[9] * a[2]) +
      a[8] * (a[1] * a[6] - a[5] * a[2])
    );
  }

  /** 求可逆仿射矩阵的逆并反向处理平移，供保留世界变换的换父节点测试使用。 */
  static invert(out, m) {
    const a = m.a,
      d = Mat4.determinant(m),
      r = [
        (a[5] * a[10] - a[9] * a[6]) / d,
        (a[9] * a[2] - a[1] * a[10]) / d,
        (a[1] * a[6] - a[5] * a[2]) / d,
        0,
        (a[8] * a[6] - a[4] * a[10]) / d,
        (a[0] * a[10] - a[8] * a[2]) / d,
        (a[4] * a[2] - a[0] * a[6]) / d,
        0,
        (a[4] * a[9] - a[8] * a[5]) / d,
        (a[8] * a[1] - a[0] * a[9]) / d,
        (a[0] * a[5] - a[4] * a[1]) / d,
        0,
        0,
        0,
        0,
        1,
      ];

    r[12] = -(r[0] * a[12] + r[4] * a[13] + r[8] * a[14]);
    r[13] = -(r[1] * a[12] + r[5] * a[13] + r[9] * a[14]);
    r[14] = -(r[2] * a[12] + r[6] * a[13] + r[10] * a[14]);

    return Mat4.fromArray(out, r);
  }

  /** 把旋转、位移和缩放组合为矩阵，用于重建测试节点的本地变换。 */
  static fromRTS(out, q, p, s) {
    const x = q.x,
      y = q.y,
      z = q.z,
      w = q.w;

    return Mat4.fromArray(out, [
      (1 - 2 * y * y - 2 * z * z) * s.x,
      (2 * x * y + 2 * w * z) * s.x,
      (2 * x * z - 2 * w * y) * s.x,
      0,
      (2 * x * y - 2 * w * z) * s.y,
      (1 - 2 * x * x - 2 * z * z) * s.y,
      (2 * y * z + 2 * w * x) * s.y,
      0,
      (2 * x * z + 2 * w * y) * s.z,
      (2 * y * z - 2 * w * x) * s.z,
      (1 - 2 * x * x - 2 * y * y) * s.z,
      0,
      p.x,
      p.y,
      p.z,
      1,
    ]);
  }

  /** 读取三个基向量的长度作为缩放，供世界缩放与变换分解测试使用。 */
  static getScaling(out, m) {
    const a = m.a;

    return out.set(
      Math.hypot(a[0], a[1], a[2]),
      Math.hypot(a[4], a[5], a[6]),
      Math.hypot(a[8], a[9], a[10]),
    );
  }

  /** 去除各轴缩放后提取四元数，并按矩阵迹选择稳定的求解分支。 */
  static getRotation(out, m) {
    const s = Mat4.getScaling(new Vec3(), m),
      a = m.a;

    const r00 = a[0] / s.x,
      r11 = a[5] / s.y,
      r22 = a[10] / s.z,
      trace = r00 + r11 + r22;

    let x, y, z, w;

    if (trace > 0) {
      const r = Math.sqrt(trace + 1) * 2;

      w = r / 4;
      x = (a[6] / s.y - a[9] / s.z) / r;
      y = (a[8] / s.z - a[2] / s.x) / r;
      z = (a[1] / s.x - a[4] / s.y) / r;
    } else if (r00 > r11 && r00 > r22) {
      const r = Math.sqrt(1 + r00 - r11 - r22) * 2;

      w = (a[6] / s.y - a[9] / s.z) / r;
      x = r / 4;
      y = (a[4] / s.y + a[1] / s.x) / r;
      z = (a[8] / s.z + a[2] / s.x) / r;
    } else if (r11 > r22) {
      const r = Math.sqrt(1 + r11 - r00 - r22) * 2;

      w = (a[8] / s.z - a[2] / s.x) / r;
      x = (a[4] / s.y + a[1] / s.x) / r;
      y = r / 4;
      z = (a[9] / s.z + a[6] / s.y) / r;
    } else {
      const r = Math.sqrt(1 + r22 - r00 - r11) * 2;

      w = (a[1] / s.x - a[4] / s.y) / r;
      x = (a[8] / s.z + a[2] / s.x) / r;
      y = (a[9] / s.z + a[6] / s.y) / r;
      z = r / 4;
    }

    return Object.assign(out, { x, y, z, w });
  }

  /** 按需分解旋转、位移与缩放，仅写入调用者提供的输出对象。 */
  static toRTS(m, q, p, s) {
    if (q) Mat4.getRotation(q, m);

    if (p) p.set(m.a[12], m.a[13], m.a[14]);

    if (s) Mat4.getScaling(s, m);
  }
}

class Node {
  /** 创建具备基础变换、层级与组件容器的节点替身，避免测试依赖 Creator 运行时。 */
  constructor(name = 'node') {
    this.name = name;
    this.children = [];
    this.components = [];
    this.active = true;
    this.isValid = true;
    this.position = new Vec3();
    this.rotation = new Quat();
    this.scale = new Vec3(1, 1, 1);
    this.parent = null;
  }

  /** 沿父链返回根节点，模拟场景根查询。 */
  get scene() {
    return this.parent ? this.parent.scene : this;
  }

  /** 将本地变换递归乘入父节点变换，提供层级测试所需的世界矩阵。 */
  get worldMatrix() {
    const local = Mat4.fromRTS(new Mat4(), this.rotation, this.position, this.scale);

    return this.parent ? Mat4.multiply(new Mat4(), this.parent.worldMatrix, local) : local;
  }

  /** 把本地原点变换到世界空间，供角色挂点与资源位置断言读取。 */
  get worldPosition() {
    return Vec3.transformMat4(new Vec3(), new Vec3(), this.worldMatrix);
  }

  /** 从世界矩阵提取各轴缩放，使测试包含父节点缩放的影响。 */
  get worldScale() {
    return Mat4.getScaling(new Vec3(), this.worldMatrix);
  }

  /** 转发位置赋值参数，兼容向量与三个数值的调用形式。 */
  setPosition(...p) {
    this.position.set(...p);
  }

  /** 复制传入四元数，防止外部修改影响节点已设置的旋转。 */
  setRotation(q) {
    this.rotation = q.clone();
  }

  /** 按角度制欧拉角更新节点旋转，复现 Creator 节点的常用设置入口。 */
  setRotationFromEuler(x, y, z) {
    Quat.fromEuler(this.rotation, x, y, z);
  }

  /** 转发缩放赋值参数，支持向量或独立轴分量。 */
  setScale(...s) {
    this.scale.set(...s);
  }

  /** 统一设置节点本地旋转、位移和缩放，供矩阵分解结果回写。 */
  setRTS(q, p, s) {
    this.setRotation(q);
    this.setPosition(p);
    this.setScale(s);
  }

  /** 通过换父节点入口挂接子节点，保持双向层级关系一致。 */
  addChild(node) {
    node.setParent(this);
  }

  /** 更新父子列表；要求保留世界变换时，先保存旧矩阵再换算新的本地变换。 */
  setParent(parent, keepWorld = false) {
    const old = keepWorld ? this.worldMatrix : null;

    if (this.parent)
      this.parent.children = this.parent.children.filter(
        /** 从旧父节点列表移除当前节点，避免换父节点后出现重复归属。 */ (child) => child !== this,
      );

    this.parent = parent;

    if (parent) parent.children.push(this);

    if (old) {
      const local = parent
        ? Mat4.multiply(new Mat4(), Mat4.invert(new Mat4(), parent.worldMatrix), old)
        : old;

      Mat4.toRTS(local, this.rotation, this.position, this.scale);
    }
  }

  /** 实例化并绑定组件所属节点，让渲染与层级代码能按真实调用方式访问组件。 */
  addComponent(Type) {
    const component = new Type();

    component.node = this;
    this.components.push(component);

    return component;
  }

  /** 按类型返回首个组件，缺失时返回空值以覆盖未挂载组件的路径。 */
  getComponent(Type) {
    return (
      this.components.find(
        /** 匹配目标组件类型，供单组件查询定位测试替身。 */ (c) => c instanceof Type,
      ) || null
    );
  }

  /** 收集当前节点及全部后代中的指定组件，供批量渲染设置测试使用。 */
  getComponentsInChildren(Type) {
    return [
      ...this.components.filter(
        /** 仅保留当前节点上属于目标类型的组件。 */ (c) => c instanceof Type,
      ),
      ...this.children.flatMap(
        /** 递归展开子树的同类组件，保留层级遍历顺序。 */ (child) =>
          child.getComponentsInChildren(Type),
      ),
    ];
  }

  /** 遍历子节点快照逐个销毁，避免销毁过程中修改列表而跳过节点。 */
  destroyAllChildren() {
    for (const child of [...this.children]) child.destroy();
  }

  /** 标记节点失效、递归销毁后代并解除父级引用，供资源清理断言检查。 */
  destroy() {
    this.destroyed = true;
    this.isValid = false;
    this.destroyAllChildren();

    if (this.parent)
      this.parent.children = this.parent.children.filter(
        /** 从父节点列表移除已销毁节点，避免清理后仍被层级查询访问。 */ (c) => c !== this,
      );

    this.parent = null;
  }
}

class MeshRenderer {
  /** 初始化可见性与材质槽，提供渲染测试所需的最小组件状态。 */
  constructor() {
    this.sharedMaterials = [];
    this.enabled = true;
  }

  /** 记录指定材质槽的赋值，供材质替换与批处理测试比对。 */
  setMaterial(material, index) {
    this.sharedMaterials[index] = material;
  }

  /** 累计几何变更通知次数，让测试确认动态网格更新触发了渲染刷新。 */
  onGeometryChanged() {
    this.geometryChanges = (this.geometryChanges || 0) + 1;
  }
}

class Material {
  /** 创建独立属性容器和引擎默认空通道表；替身未编译着色器时不伪造可合批通道。 */
  constructor() {
    this.properties = {};
    this.passes = [];
  }

  /** 记录初始化选项，供着色器与管线配置断言读取。 */
  initialize(options) {
    this.options = options;
  }

  /** 记录材质属性赋值，让测试可检查颜色、贴图及其他渲染参数。 */
  setProperty(k, v) {
    this.properties[k] = v;
  }

  /** 复制材质属性表并沿用初始化选项，模拟派生材质的状态继承。 */
  copy(base) {
    this.properties = { ...base.properties };
    this.options = base.options;
  }

  /** 记录材质销毁状态，供渲染资源释放断言检查。 */
  destroy() {
    this.destroyed = true;
  }
}

class Color {
  /** 保存传入颜色分量，让测试无需真实引擎也可检查颜色构造参数。 */
  constructor(...values) {
    this.values = values;
  }

  /** 保留十六进制颜色输入并返回自身，支持材质构建中的链式用法。 */
  fromHEX(hex) {
    this.hex = hex;

    return this;
  }
}

/** 创建可追踪更新与销毁状态的网格替身，供几何缓存和生命周期测试使用。 */
const makeMesh = (geometry) => ({
  geometry,
  isValid: true,
  updates: 0,
  /** 合并新增几何数据并累计更新次数，供测试区分网格复用与重复创建。 */
  updateSubMesh(index, next) {
    this.geometry = { ...this.geometry, ...next };
    this.updates++;
  },
  /** 使网格失效，供释放后不再复用资源的断言检查。 */
  destroy() {
    this.isValid = false;
  },
});

const dummy = { positions: [0, 0, 0], normals: [0, 1, 0], uvs: [0, 0], indices: [0] };

class JsonAsset {}

class Texture2D {
  /** 记录画布纹理的真实创建尺寸，供地贴资源生命周期测试使用。 */
  reset(info) {
    this.info = info;
  }

  /** 保留上传次数，让测试发现逐帧重画不可变地贴的问题。 */
  uploadData(source) {
    this.source = source;
    this.uploads = (this.uploads || 0) + 1;
  }

  /** 标记纹理释放，不在无图形设备环境中分配真实 GPU 资源。 */
  destroy() {
    this.destroyed = true;
  }
}

/** 浏览器图片替身只提供解码就绪事件，图像像素仍交由真实浏览器视觉回归验证。 */
class BrowserImage {
  width = 261;
  height = 261;

  /** 触发与浏览器相同的解码完成边界，让地贴异步加载进入可测试状态。 */
  set src(value) {
    this.source = value;
    this.onload?.();
  }
}

/** 为平铺地贴提供最小画布接口，专测仍检查原布局、作者变换和资源释放。 */
const browserDocument = {
  fonts: {
    /** 模拟已加载的原字体，不把无字体的系统回退绘制当作视觉断言。 */
    async load() {},
  },
  /** 构建只记录绘制调用的画布替身，避免测试依赖系统图形设备。 */
  createElement() {
    const context = {
      /** 清空逻辑画布，不保留像素缓冲。 */
      clearRect() {},
      /** 保留精灵绘制接口，原裁片与九宫格数值另由资产回归核对。 */
      drawImage() {},
      /** 提供稳定字符宽度，使原生自动字号代码真实执行。 */
      measureText(text) {
        return { width: text.length * 10 };
      },
      /** 模拟原字体黑描边绘制，不伪造像素结果。 */
      strokeText() {},
      /** 模拟原字体正面绘制，不伪造像素结果。 */
      fillText() {},
    };

    return {
      /** 同一画布始终返回同一上下文，保持真实资源缓存行为。 */
      getContext() {
        return context;
      },
    };
  },
};

const cc = {
  Node,
  /** 模拟严格有效性检查：已销毁及本帧已标记待销毁的对象均不能继续写入。 */
  isValid(value, strict = false) {
    return (
      value != null &&
      value.isValid !== false &&
      (!strict || (!value.destroyed && !value.toDestroy))
    );
  },
  MeshRenderer,
  Material,
  Color,
  Vec3,
  Quat,
  Mat4,
  JsonAsset,
  Texture2D,
  Mesh: class {},
  gfx: { CullMode: { FRONT: 1, NONE: 0 } },
  utils: {
    createMesh: makeMesh,
    MeshUtils: {
      createDynamicMesh: /** 保留动态网格创建选项，供测试核对容量等参数是否正确传递。 */ (
        index,
        geometry,
        out,
        options,
      ) => Object.assign(makeMesh(geometry), { options }),
    },
  },
  primitives: {
    box: /** 为盒体构建提供最小几何占位，测试只关注调用后的资源与变换。 */ () => dummy,
    sphere: /** 为球体构建提供最小几何占位，避免引入真实曲面细分开销。 */ () => dummy,
    cylinder: /** 为圆柱构建提供最小几何占位，满足测试中的基础网格创建接口。 */ () => dummy,
  },
  resources: {
    /** 同步读取项目 JSON 或返回纹理替身，并通过同一回调报告读取与解析错误。 */
    load(name, Type, cb) {
      try {
        cb(
          null,
          Type === JsonAsset
            ? {
                json: JSON.parse(fs.readFileSync(path.join(resourcesPath, name + '.json'), 'utf8')),
              }
            : new Texture2D(),
        );
      } catch (error) {
        cb(error);
      }
    },
  },
};

/** 在隔离模块缓存和可替换 Cocos 接口下加载脚本，避免不同测试之间共享模块状态。 */
function loadModule(relative, customCC = cc) {
  const cache = new Map();

  /** 转译并执行项目模块，提前缓存导出对象以支持循环依赖，保留转译失败的错误信息。 */
  function load(filename) {
    filename = path.resolve(filename);

    if (!path.extname(filename)) filename += '.ts';

    if (cache.has(filename)) return cache.get(filename);

    const source = fs.readFileSync(filename, 'utf8'),
      compiled = ts.transpileModule(source, {
        compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
        reportDiagnostics: true,
      });

    if (compiled.diagnostics.length)
      throw new Error(
        compiled.diagnostics
          .map(/** 提取转译诊断文本，供模块加载失败时汇总定位源码错误。 */ (d) => d.messageText)
          .join('\n'),
      );

    const exports = {};

    cache.set(filename, exports);

    /** 将 cc 导入替换为测试接口、相对导入递归加载，其余模块交由 Node 解析。 */
    const require = (name) =>
      name === 'cc'
        ? customCC
        : name.startsWith('.')
          ? load(path.resolve(path.dirname(filename), name))
          : module.require(name);

    vm.runInNewContext(
      compiled.outputText,
      {
        exports,
        require,
        console,
        Float32Array,
        Uint16Array,
        Uint32Array,
        Set,
        Map,
        Math,
        Promise,
        Image: BrowserImage,
        document: browserDocument,
      },
      { filename },
    );

    return exports;
  }

  return load(path.resolve(scripts, relative));
}

module.exports = { cc, loadModule, Node, MeshRenderer, Mat4, Quat, Vec3, makeMesh };
