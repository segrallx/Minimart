// 本地素材浏览器的唯一手写源码；构建脚本将本文件复制到交付目录。
const { THREE, GLTFLoader, OrbitControls } = window.ROKViewerVendor;
const categoryNames = { characters: '角色与动画', props: '预制体道具', 'scene-props': '场景道具' };

const state = {
  models: [],
  selected: null,
  root: null,
  mixer: null,
  action: null,
  playing: false,
  load: 0,
};

const elements = {};

for (const id of [
  'search',
  'category',
  'model-list',
  'count',
  'stage',
  'status',
  'title',
  'subtitle',
  'metrics',
  'animation',
  'play',
  'timeline',
  'time',
  'reset',
  'rotate',
  'download',
  'details',
  'summary',
]) {
  elements[id] = document.getElementById(id);
}

const scene = new THREE.Scene();

scene.background = new THREE.Color('#e9edf0');
const camera = new THREE.PerspectiveCamera(34, 1, 0.01, 10000);
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });

renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
renderer.domElement.setAttribute('aria-label', '当前模型三维预览，可拖动旋转和滚轮缩放');
renderer.domElement.tabIndex = 0;
elements.stage.appendChild(renderer.domElement);
const controls = new OrbitControls(camera, renderer.domElement);

controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.autoRotateSpeed = 1;
scene.add(new THREE.HemisphereLight(0xffffff, 0x71808d, 2.6));
const key = new THREE.DirectionalLight(0xffffff, 3.2);

key.position.set(6, 10, 8);
scene.add(key);
const fill = new THREE.DirectionalLight(0xc0dcff, 1.2);

fill.position.set(-4, 3, -5);
scene.add(fill);
const grid = new THREE.GridHelper(30, 30, 0xbbc6ce, 0xd5dde2);

grid.position.y = -0.025;
scene.add(grid);
const loader = new GLTFLoader();
const clock = new THREE.Clock();

/** 统一输出可读文件体积，便于比较角色与静态道具的导入成本。 */
function sizeLabel(bytes) {
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(2)} MB` : `${Math.round(bytes / 1024)} KB`;
}

/** 仅通过文本节点显示来源名称，避免把资产名解释为 HTML。 */
function textElement(tag, text, className) {
  const element = document.createElement(tag);

  element.textContent = text;

  if (className) element.className = className;

  return element;
}

/** 筛选只影响目录，不清空已加载模型或正在查看的动作。 */
function updateList() {
  const query = elements.search.value.trim().toLocaleLowerCase();
  const category = elements.category.value;

  elements['model-list'].replaceChildren();
  let count = 0;

  for (const model of state.models) {
    if (category && category !== model.category) continue;

    const animationNames = model.animations
      .map(/** 同时允许按动作名寻找角色。 */ (clip) => clip.name)
      .join(' ');

    const searchable = `${model.name} ${model.uuid} ${animationNames}`.toLocaleLowerCase();

    if (query && !searchable.includes(query)) continue;

    count++;
    const button = document.createElement('button');

    button.type = 'button';
    button.className = 'model-item';
    button.dataset.file = model.file;
    button.setAttribute('aria-pressed', String(state.selected?.file === model.file));
    const mark = textElement('span', model.skins ? 'RIG' : '3D', 'model-mark');
    const copy = textElement('span', '', 'model-copy');

    copy.append(textElement('strong', model.name));

    copy.append(
      textElement(
        'small',
        categoryNames[model.category] +
          ' · ' +
          (model.animations.length ? model.animations.length + ' 个动作' : sizeLabel(model.bytes)),
      ),
    );

    button.append(mark, copy);
    // 点击目录项保留异步加载失败的明确反馈。
    button.addEventListener('click', () => loadModel(model));
    elements['model-list'].append(button);
  }

  elements.count.textContent = `${count} / ${state.models.length}`;

  if (!count)
    elements['model-list'].append(textElement('p', '没有匹配的素材，请调整名称或分类。', 'empty'));
}

/** 释放上一个模型的 GPU 对象，连续浏览时不累积几何体和纹理。 */
function disposeRoot(root) {
  if (!root) return;

  root.traverse(
    /** 三维资源可能共享材质，重复 dispose 在 Three 中是安全的。 */ (node) => {
      if (!node.isMesh) return;

      node.geometry.dispose();
      const materials = Array.isArray(node.material) ? node.material : [node.material];

      for (const material of materials) {
        for (const value of Object.values(material)) if (value?.isTexture) value.dispose();

        material.dispose();
      }
    },
  );

  scene.remove(root);
}

/** 基于当前模型包围盒设置视角，不修改原始 GLB 的坐标数据。 */
function resetCamera() {
  camera.position.set(7.4, 5.3, 8.6);
  controls.target.set(0, 1.65, 0);
  controls.update();
}

/** 动作切换会重置时间；静态模型将播放控件禁用并保留绑定姿态。 */
function selectAnimation() {
  state.mixer?.stopAllAction();
  state.action = null;
  const clip = state.clips?.[Number(elements.animation.value)];

  if (clip) {
    state.action = state.mixer.clipAction(clip);
    state.action.reset().play();
    state.mixer.update(0);
    elements.timeline.max = String(clip.duration);
    elements.timeline.value = '0';
    state.playing = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } else {
    state.playing = false;
  }

  elements.play.disabled = !clip;
  elements.timeline.disabled = !clip;
  updatePlayback();
}

/** 将播放状态同步到按钮文案，暂停后依然能手动拖动时间轴。 */
function updatePlayback() {
  elements.play.textContent = state.playing ? '暂停' : '播放';
  elements.play.setAttribute('aria-pressed', String(state.playing));
  const duration = state.action?.getClip().duration || 0;
  const time = state.action?.time || 0;

  elements.time.textContent = `${time.toFixed(2)} / ${duration.toFixed(2)} s`;
}

/** 加载并居中当前模型，使用序号丢弃快速切换后过期的异步结果。 */
async function loadModel(model) {
  const serial = ++state.load;

  state.selected = model;
  updateList();
  elements.status.hidden = false;
  elements.status.textContent = '正在载入三维素材…';
  elements.title.textContent = model.name;
  elements.subtitle.textContent = `${categoryNames[model.category]} / ${sizeLabel(model.bytes)}`;
  elements.download.href = model.file;
  elements.download.download = model.file.split('/').at(-1);

  elements.metrics.textContent = [
    `${model.meshes} 网格`,
    `${model.materials} 材质`,
    `${model.skins} 骨架`,
    `${model.animations.length} 动作`,
  ].join(' · ');

  elements.details.replaceChildren();

  elements.details.append(
    textElement(
      'p',
      '通用 GLB：保留网格、UV、骨骼与可转换的动画。原广告的 HSV 调色、描边和粒子效果需在 Creator 中单独重建。',
    ),
  );

  for (const warning of model.warnings || [])
    elements.details.append(textElement('p', warning, 'warning'));

  elements.details.append(textElement('code', model.uuid));

  try {
    const gltf = await loader.loadAsync(model.file);

    if (serial !== state.load) {
      disposeRoot(gltf.scene);

      return;
    }

    disposeRoot(state.root);
    const group = new THREE.Group();

    group.add(gltf.scene);
    gltf.scene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(gltf.scene);
    const dimensions = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const scalar = 4 / Math.max(dimensions.x, dimensions.y, dimensions.z, 0.0001);

    group.scale.setScalar(scalar);
    group.position.set(-center.x * scalar, -box.min.y * scalar, -center.z * scalar);
    state.root = group;
    scene.add(group);
    state.mixer = new THREE.AnimationMixer(gltf.scene);
    state.clips = gltf.animations;
    elements.animation.replaceChildren();

    for (const [index, clip] of gltf.animations.entries()) {
      const option = document.createElement('option');

      option.value = String(index);
      option.textContent = `${clip.name} · ${clip.duration.toFixed(2)}s`;
      elements.animation.append(option);
    }

    if (!gltf.animations.length) elements.animation.append(new Option('静态模型 / 无骨骼动作', ''));

    elements.animation.disabled = !gltf.animations.length;

    const idle = gltf.animations.findIndex(
      /** 默认展示静止动作，减少首次加载的突兀位移。 */ (clip) => clip.name === 'idle',
    );

    elements.animation.value = String(Math.max(idle, 0));
    selectAnimation();
    resetCamera();
    elements.status.hidden = true;
    window.__rokViewerReady = model.file;
  } catch (error) {
    elements.status.textContent = `素材载入失败：${error.message}`;
    window.__rokViewerError = error.message;
  }
}

// 原生输入控件支持键盘筛选、动作切换与时间轴调整。
elements.search.addEventListener('input', updateList);
elements.category.addEventListener('change', updateList);
elements.animation.addEventListener('change', selectAnimation);
elements.reset.addEventListener('click', resetCamera);

// 播放按钮只控制动画时间，不与模型旋转共用状态。
elements.play.addEventListener('click', () => {
  state.playing = !state.playing;
  updatePlayback();
});

// 只有明确打开旋转后才自动转动视角，默认保持稳定构图。
elements.rotate.addEventListener('click', () => {
  controls.autoRotate = !controls.autoRotate;
  elements.rotate.setAttribute('aria-pressed', String(controls.autoRotate));
});

// 通过混合器时间采样当前片段，拖动时暂停以方便核对动作姿态。
elements.timeline.addEventListener('input', () => {
  state.playing = false;

  if (state.action) {
    state.mixer.setTime(Number(elements.timeline.value));
    updatePlayback();
  }
});

/** 尺寸变化时同步画布物理大小与相机宽高比，避免窄屏模型变形。 */
function resize() {
  const { width, height } = elements.stage.getBoundingClientRect();

  renderer.setSize(width, height);
  camera.aspect = width / Math.max(height, 1);
  camera.updateProjectionMatrix();
}

const observer = new ResizeObserver(resize);

observer.observe(elements.stage);

/** 渲染循环把动画采样与视角控制分开，隐藏标签页时不推进大步时间。 */
function frame() {
  requestAnimationFrame(frame);
  const delta = Math.min(clock.getDelta(), 0.05);

  if (state.mixer && state.playing && !document.hidden) {
    state.mixer.update(delta);
    elements.timeline.value = String(state.action?.time || 0);
    updatePlayback();
  }

  controls.update();
  renderer.render(scene, camera);
}

/** 打开目录只请求同目录文件，缺少本地 HTTP 服务时给出可操作说明。 */
async function initialize() {
  if (location.protocol === 'file:') {
    elements.status.textContent =
      '请通过本地 HTTP 服务打开：在本目录运行 python3 -m http.server 18941，然后访问 http://127.0.0.1:18941/preview.html。';

    return;
  }

  try {
    const response = await fetch('catalog.json');

    if (!response.ok) throw new Error(`目录 HTTP ${response.status}`);

    const catalog = await response.json();

    state.models = catalog.models;

    state.models.sort(
      /** 把角色放在目录前面，其他来源保持中文名称顺序。 */ (a, b) =>
        Number(b.category === 'characters') - Number(a.category === 'characters') ||
        a.name.localeCompare(b.name, 'zh-CN'),
    );

    const characters = state.models.filter(
      /** 骨架变体按可预览模型数显示，不冒充独立角色数量。 */ (model) =>
        model.category === 'characters',
    ).length;

    elements.summary.textContent = [
      `${state.models.length} 个模型`,
      `${characters} 个角色变体`,
      `${catalog.sourceAnimations} 条来源动画`,
    ].join(' · ');

    updateList();

    const first =
      state.models.find(
        /** 优先打开主角，若缺失则退回首个可用模型。 */ (model) => model.name === 'player',
      ) || state.models[0];

    if (first) await loadModel(first);
  } catch (error) {
    elements.status.textContent = `目录读取失败：${error.message}`;
  }
}

resetCamera();
resize();
frame();
initialize();
