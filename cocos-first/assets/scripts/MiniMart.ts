import { RESTAURANT_MEAL_ICON, RESTAURANT_CLEAN_ICON } from './RestaurantPresentation';
// @ts-nocheck
import {
  _decorator,
  Component,
  Camera,
  Color,
  Vec3,
  JsonAsset,
  AudioClip,
  director,
  view,
  ResolutionPolicy,
  profiler,
  resources,
} from 'cc';
import { Game } from './Game';
import { Hud } from './Hud';
import { SceneView, loadResource } from './SceneView';
import {
  afterLoadingPaint,
  failLoading,
  hideLoading,
  showLoading,
  updateLoading,
} from './ui/LoadingProgress';
import { FullRunDriver } from './qa/FullRunDriver';
import { BigStoreRunDriver } from './qa/BigStoreRunDriver';
import { LevelAuthoring } from './authoring/LevelAuthoring';
import { CameraRig } from './runtime/CameraRig';
import { UnlockCameraDirector } from './runtime/UnlockCameraDirector';
import { ClassicCameraController } from './runtime/ClassicCameraController';
import { StoreCameraController } from './runtime/StoreCameraController';
import type { UnlockCameraTarget } from './runtime/UnlockCameraDirector';
import { InputController } from './runtime/InputController';
import { FullscreenControl } from './runtime/FullscreenControl';
import { bindBrowserViewport } from './runtime/BrowserViewport';
import { GameAudio } from './runtime/GameAudio';
import { addUnlockCash } from './runtime/UnlockCash';
import {
  SCENE_CATALOG,
  reconstructionScene,
  reconstructionSceneUrl,
  reconstructionSaveSlot,
  resolveReconstructionScene,
} from './level/SceneCatalog';
import { createWorldLabel, syncWorldLabels, clearWorldLabels } from './runtime/WorldLabelOverlay';
import { RegionLabelAuthoring } from './authoring/RegionLabelAuthoring';
import { RegionLabelOverlay } from './runtime/RegionLabelOverlay';

const { ccclass } = _decorator;

@ccclass('MiniMart')
export class MiniMart extends Component {
  cashIcon = '';
  uiIcons: Record<string, string> = {};
  simulation: Game;
  sceneView: SceneView;
  hud: Hud;
  camera: Camera;
  ready = false;
  private resetting = false;
  keys = new Set<string>();
  allMap = false;
  saveClock = 0;
  zoom = 35;
  audio: GameAudio;
  listeners: any[] = [];
  labels: HTMLElement;
  labelNodes = new Map<string, any>();
  labelWorld = new Vec3();
  labelScreen = new Vec3();
  levelAuthoring: LevelAuthoring | null = null;
  regionLabels: RegionLabelOverlay | null = null;
  cameraRig: CameraRig;
  unlockCamera: UnlockCameraDirector;
  storeCamera: StoreCameraController | null = null;
  inputController: InputController;
  fullscreenControl: FullscreenControl;
  qaDriver: FullRunDriver | BigStoreRunDriver | null = null;
  qaSpeed = 1;
  automaticRun = false;
  worldUiAnchors: any = {};
  sceneInfo = SCENE_CATALOG[0];
  datasetRoot = 'mm';
  saveKey = SCENE_CATALOG[0].saveKey;
  qaHistoryKey = SCENE_CATALOG[0].qaHistoryKey;

  /** 保留小店诊断入口；大店仅公开通用控制器，不误报启用了经典店教程。 */
  get classicCamera(): StoreCameraController | null {
    return this.sceneInfo.id === 'store01-classic' ? this.storeCamera : null;
  }

  /** 先辨认当前场景和明确 URL 入口，再决定存档键；Editor 直接预览不被跳回旧场景。 */
  prepareScene(): boolean {
    let actualName = director.getScene()?.name;

    // Creator 的 current_scene 预览可能没有场景名；仅此时用已保存作者入口恢复店型。
    if (!actualName) {
      const authoring =
        this.node?.getComponentInChildren(LevelAuthoring) ||
        this.node?.getComponent(LevelAuthoring);

      actualName = SCENE_CATALOG.find(
        /** 数据根只补足匿名预览身份，具名的自定义场景仍保留自己的独立存档。 */
        (scene) => scene.datasetRoot === authoring?.datasetRoot,
      )?.sceneName;
    }

    const requested = reconstructionScene(new URLSearchParams(location.search).get('scene'));

    this.sceneInfo = resolveReconstructionScene(location.search, actualName);
    const slot = reconstructionSaveSlot(this.sceneInfo, location.search);

    this.saveKey = slot.saveKey;
    this.qaHistoryKey = slot.qaHistoryKey;
    this.automaticRun = slot.automaticRun;

    const current = resolveReconstructionScene('', actualName);

    if (requested && current.id !== requested.id) {
      showLoading(`正在进入${requested.title}`, '准备地图资源', 10);

      this.loadSceneWithProgress(
        requested.sceneName,
        /** 直达链接没有可回退的已运行店铺，失败时在加载层显示重试。 */ () =>
          failLoading('关卡加载失败，请重试。'),
      );

      return false;
    }

    return true;
  }

  /** 先让进度层绘制，再按 Cocos 资源回调推进场景下载；加载成功后由新场景接管进度。 */
  private async loadSceneWithProgress(sceneName: string, failed: () => void): Promise<void> {
    await afterLoadingPaint();

    try {
      director.preloadScene(
        sceneName,
        /** 将已经下载的资源数映射到地图下载阶段，后续店铺初始化另行计数。 */ (done, total) => {
          const percent = total > 0 ? Math.floor((done / total) * 18) : 0;

          updateLoading('加载地图资源', 10 + percent);
        },
        /** 场景文件准备好后正式切换；实例的资源初始化尚未完成。 */ (preloadError) => {
          if (preloadError) {
            failed();

            return;
          }

          updateLoading('进入场景', 30);

          const accepted = director.loadScene(
            sceneName,
            /** 保留官方地图名，防止旧资源别名导致 URL 意外反向切换。 */ (error, loadedScene) => {
              if (error) failed();
              else if (loadedScene) loadedScene.name = sceneName;
            },
          );

          if (!accepted) failed();
        },
      );
    } catch (error) {
      console.error('Scene could not be loaded', error);
      failed();
    }
  }

  /** 切场景前保存进度并先发布目标路由，使新组件 start 不会按旧 URL 反向加载；失败回滚。 */
  selectScene(id: string): void {
    const target = reconstructionScene(id);

    if (!this.ready || !target || target.id === this.sceneInfo.id) return;

    this.save();
    this.inputController?.cancel();
    this.ready = false;
    showLoading(`正在切换到${target.title}`, '准备地图资源', 10);
    const previousUrl = location.href;

    history.replaceState(null, '', reconstructionSceneUrl(target.id, previousUrl));

    /** 恢复当前店和路由；同步拒绝与异步失败都走此入口，避免卡在不可操作状态。 */
    const recover = () => {
      if (this.ready) return;

      history.replaceState(null, '', previousUrl);
      this.ready = true;
      hideLoading();
      this.hud?.toast('关卡载入失败，请重试');
    };

    this.loadSceneWithProgress(target.sceneName, recover);
  }

  /** 载入场景配置和存档后组装经营、渲染与输入；QA 使用独立存档，避免覆盖正常试玩进度。 */
  async start() {
    try {
      if (!this.prepareScene()) return;

      document.title = 'My Mini Mart · ' + this.sceneInfo.title;
      updateLoading('准备店铺与存档', 34);
      await afterLoadingPaint();

      document
        .querySelectorAll('.header,.footer')
        .forEach(/* 移除 Creator 默认页头页尾，让游戏画布占满可用区域。 */ (n) => n.remove());

      const style = document.createElement('style');

      style.textContent = [
        'html,body,#GameDiv,#Cocos3dGameContainer{width:100%!important;',
        'height:100%!important;margin:0!important;padding:0!important;',
        'overflow:hidden!important;background:#7ebc64}canvas{display:block;',
        'touch-action:none}#splash{display:none!important}#GameDiv{position:fixed',
        '!important;inset:0!important;border:0!important;',
        'border-radius:0!important}canvas{width:100%!important;',
        'height:100%!important;border:0!important}',
      ].join('');

      document.head.appendChild(style);
      this.listeners.push(bindBrowserViewport());
      view.setDesignResolutionSize(1280, 720, ResolutionPolicy.EXACT_FIT);
      director.getScene().globals.skybox.useHDR = false;
      view.resizeWithBrowserSize(true);
      profiler.hideStats();

      this.audio = new GameAudio(
        /** 由 Creator 解析原包音频地址，使 Editor 预览和静态构建共用同一份资源。 */ (name) =>
          new Promise<string>(
            /** 等待音频导入完成后交给音频模块解码，加载错误可在下一次交互重试。 */ (
              resolve,
              reject,
            ) => {
              resources.load(
                `mm/audio/${name}`,
                AudioClip,
                /** 采用构建后的原生资源地址，避免依赖开发目录或固定文件哈希。 */ (error, clip) =>
                  error ? reject(error) : resolve(clip.nativeUrl),
              );
            },
          ),
      );

      this.hud = new Hud({
        audioSettings: this.audio.settings,
        cameraControls: SCENE_CATALOG.some(
          /** 只有正式登记的地图显示公共的手动镜头操作。 */ (scene) =>
            scene.id === this.sceneInfo.id,
        ),
        tap: /** 点击界面按钮使用原版轻触音，不修改经营或移动输入。 */ () => this.beep('move'),
        sceneOptions: SCENE_CATALOG.map(
          /** 菜单只读取统一入口表，不维护另一份场景身份或存档规则。 */ (scene) => ({
            id: scene.id,
            title: scene.title,
            current: scene.id === this.sceneInfo.id,
          }),
        ),
        selectScene: /** 由主入口统一处理切换、存档与路由，HUD 只负责展示选择。 */ (id) =>
          this.selectScene(id),
        action: /* 把菜单指令交给统一动作入口，保持扣费、存档和提示的处理一致。 */ (
          name,
          payload,
        ) => this.action(name, payload),
        move: /* 将辅助导航转为普通寻路输入，同时播放移动反馈。 */ (x, z) => {
          if (this.unlockCamera?.blocksMovement) return;

          this.unlockCamera?.cancel();
          this.simulation?.moveTo(x, z);
          this.beep('move');
        },
      });

      this.hud.toast('正在准备第一间超市…');

      this.levelAuthoring =
        this.node.getComponentInChildren(LevelAuthoring) || this.node.getComponent(LevelAuthoring);

      // 所有关卡优先编译已保存的地编节点；尚未制作作者场景的旧入口才读取基础 JSON。
      const levelDefinition = this.levelAuthoring
        ? this.levelAuthoring.compile()
        : this.sceneInfo.archiveLayout
          ? (
              await loadResource<JsonAsset>(
                this.sceneInfo.datasetRoot + '/level-definition',
                JsonAsset,
              )
            ).json
          : undefined;

      this.datasetRoot = levelDefinition?.datasetRoot || this.sceneInfo.datasetRoot;

      this.simulation = new Game({
        levelDefinition,
        onEvent: /* 把经营事件同步到提示、音效和原资源反馈，避免各模块重复推进经营状态。 */ (e) => {
          this.hud?.toast(e.text);
          this.beep(e.type);
          this.sceneView?.feedback(e);

          if (this.storeCamera) this.storeCamera.onEvent(e);
          else this.unlockCamera?.onEvent(e);

          if (this.storeCamera && this.unlockCamera.active) this.allMap = false;
        },
      });

      try {
        const saved = localStorage.getItem(this.saveKey);

        if (saved) {
          this.simulation.load(JSON.parse(saved));

          if (!this.automaticRun) this.simulation.state.paused = false;
        }
      } catch (e) {
        console.warn('Save could not be loaded', e);
      }

      const authoredCamera = this.levelAuthoring?.getCamera();

      this.cameraRig = new CameraRig(
        this.node,
        this.simulation.levelDefinition?.playerSpawn || { x: 5, z: -45 },
        authoredCamera,
        this.sceneInfo.archiveLayout ? this.simulation.levelDefinition.camera : undefined,
      );

      if (this.sceneInfo.id !== 'store01-classic')
        this.cameraRig.setOverviewBounds(
          this.simulation.levelDefinition.camera?.overviewBounds ||
            this.simulation.levelDefinition.navigation.bounds,
        );

      this.unlockCamera = new UnlockCameraDirector(
        /* 每次展示都读取当前 Editor 编排与员工位置，不保存过期的原版世界坐标。 */ (target) =>
          this.resolveUnlockCameraTarget(target),
        this.sceneInfo.id === 'store01-classic'
          ? this.simulation.levelDefinition.cameraHighlights
          : this.simulation.levelDefinition.cameraHighlights || {},
      );

      if (this.sceneInfo.id === 'store01-classic')
        this.storeCamera = new ClassicCameraController(this.simulation, this.unlockCamera);
      else
        // 新店只注入各自原版目标表；升级沿用已核验的共用 SkillUpgrade 展示与锁控。
        this.storeCamera = new StoreCameraController(this.simulation, this.unlockCamera, {
          cameraHighlights: this.simulation.levelDefinition.cameraHighlights || {},
        });

      this.camera = this.cameraRig.camera;
      this.zoom = this.camera.orthoHeight;

      if (!authoredCamera) this.camera.clearColor = new Color(126, 188, 100, 255);

      this.sceneView = new SceneView(
        this.node,
        this.levelAuthoring,
        this.datasetRoot,
        !!this.sceneInfo.archiveLayout,
      );

      updateLoading('载入店铺与场景模型', 40);
      await this.sceneView.load();
      updateLoading('载入顾客与角色', 57);
      await this.sceneView.loadCharacters();
      updateLoading('载入设施与商品', 71);
      await this.sceneView.loadProps();
      updateLoading('载入附件与包装', 82);
      await this.sceneView.loadAccessories();
      updateLoading('载入界面资源', 90);

      this.uiIcons = (
        await new Promise<JsonAsset>(
          /* 异步读取原商品与表情图标，载入失败时让启动流程统一处理异常。 */ (resolve, reject) =>
            resources.load(
              (this.sceneInfo.archiveLayout
                ? 'mm/reference-products'
                : this.sceneView.assets.sceneData.geometryRoot || this.datasetRoot) + '/ui-icons',
              JsonAsset,
              /* 将资源加载的错误或图标资源交还等待中的启动流程。 */ (e, a) =>
                e ? reject(e) : resolve(a),
            ),
        )
      ).json;

      if (this.simulation.levelDefinition.restaurant) {
        const minimartIcons = (await loadResource<JsonAsset>('mm/ui-icons', JsonAsset))
          .json as Record<string, string>;

        this.uiIcons = {
          ...this.uiIcons,
          tomato: minimartIcons.tomato,
          egg: minimartIcons.egg,
          meal: RESTAURANT_MEAL_ICON,
          'restaurant-clean': RESTAURANT_CLEAN_ICON,
        };
      }

      this.hud.setProductIcons(this.uiIcons);

      const anchorsAsset = await new Promise<JsonAsset>(
        /* 异步读取原世界气泡锚点，保持招聘、原料和满载提示使用资源坐标。 */ (resolve, reject) =>
          resources.load(
            this.datasetRoot + '/world-ui-anchors',
            JsonAsset,
            /* 将锚点资源加载结果交还等待中的启动流程。 */ (e, a) => (e ? reject(e) : resolve(a)),
          ),
      );

      // JsonAsset 会跨场景缓存；编排矩阵只作用于本实例副本，不能污染返回旧场景时的原坐标。
      this.worldUiAnchors = JSON.parse(JSON.stringify(anchorsAsset.json));

      this.cashIcon = this.uiIcons.cash || '';
      updateLoading('准备营业', 96);
      this.applyWorldUiAuthoring();
      this.bindInput();
      this.labels = document.createElement('div');
      this.labels.id = 'mm-world-labels';

      this.labels.style.cssText =
        'position:fixed;inset:0;pointer-events:none;z-index:6;overflow:hidden';

      document.body.appendChild(this.labels);

      const regionAuthors = this.levelAuthoring?.node.getComponentsInChildren(RegionLabelAuthoring);

      if (regionAuthors?.length) this.regionLabels = new RegionLabelOverlay(regionAuthors);

      if (this.automaticRun) {
        this.qaDriver = this.datasetRoot === 'mm' ? new FullRunDriver() : new BigStoreRunDriver();

        try {
          const trace = sessionStorage.getItem(this.qaHistoryKey);

          if (trace && this.simulation.state.time > 0) {
            this.qaDriver.history = JSON.parse(trace);
            this.qaDriver.startedAt = 0;

            this.qaDriver.done = this.qaDriver.history.some(
              /* 从已有 QA 轨迹判断整关是否已完成，避免恢复后重复执行测试路线。 */ (e) =>
                e.type === 'complete',
            );

            this.qaDriver.log(this.simulation, 'resume');
          }
        } catch {}

        this.qaSpeed = Math.max(
          1,
          Math.min(64, Number(new URLSearchParams(location.search).get('qaSpeed')) || 1),
        );
      }

      this.fullscreenControl = new FullscreenControl(
        /* 把全屏控制的浏览器限制反馈显示到现有提示层。 */ (message) => this.hud.toast(message),
        /* iOS 进入安装页之前保存正在玩的店铺，返回后可继续。 */ () => this.save(),
      );

      // 原版后期店依赖跨店钱包；独立直达只提示显式补款入口，不擅自赠资或预开设施。
      const needsEntryCash =
        this.sceneInfo.archiveLayout &&
        this.simulation.state.money === 0 &&
        !this.simulation.state.unlockedStages.length;

      this.hud.toast(
        needsEntryCash
          ? '本关原版沿用上关现金 · 独立试玩可点左上现金补款'
          : '单指拖动移动 · 轻点寻路 · 双指缩放 · 右侧视角按钮调镜头',
      );

      // 保留状态诊断与普通输入入口，便于复现浏览器试玩；经营仍由同一模拟规则推进。
      (window as any).miniMart = {
        /** 每次读取当前模拟状态，避免加载存档后诊断入口仍持有旧对象。 */
        get state() {
          return (window as any).__mm.simulation.state;
        },
        game: this.simulation,
        component: this,
        engine: 'Cocos Creator 3.8.6',
        save: /* 为运行诊断保留统一存档入口，不直接修改经济或关卡状态。 */ () => this.save(),
      };

      (window as any).__mm = this;
      this.ready = true;
      updateLoading('加载完成', 100);
      hideLoading();
    } catch (e) {
      console.error('MiniMart startup failed', e);
      failLoading('游戏加载失败，请重试。');
    }
  }

  /** 连接屏幕手势与镜头坐标转换，并登记离页存档监听的释放方式。 */
  bindInput() {
    const canvas = document.querySelector('canvas');

    this.inputController = new InputController(canvas, {
      axis: this.hud.axis,
      blocked: /* 原版展示开始后锁定移动，菜单与暂停也阻止新输入，待播镜头不会被移动吞掉。 */ () =>
        !this.ready ||
        this.hud.blocksInput ||
        this.simulation.state.paused ||
        this.unlockCamera.blocksMovement,
      suspended:
        /* 仅原展示临时暂停键盘输出；菜单与暂停优先清键，展示结束恢复仍按住的方向。 */ () =>
          this.ready &&
          !this.hud.blocksInput &&
          !this.simulation.state.paused &&
          this.unlockCamera.blocksMovement,
      moveTo: /* 投影到当前开放台面，台阶与高台按视觉落点寻路，未命中仍沿用普通地面。 */ (x, y) => {
        if (this.unlockCamera.blocksMovement) return;

        const point = this.cameraRig.groundPoint(
          x,
          y,
          canvas,
          this.simulation.groundSurfaces.activeSurfaces(),
        );

        if (point) {
          this.unlockCamera.cancel();
          this.simulation.moveTo(point.x, point.z);
          this.beep('move');
        }
      },
      orbit: /* 画面拖动只修改用户相机增量，不再复用角色移动轴。 */ (x, y) =>
        this.cameraRig.orbit(x, y),
      orbitStart: /* 开始转镜时停止旧寻路，并让解锁镜头平滑归还控制。 */ () => {
        this.simulation.cancelMove();
        this.unlockCamera.cancel();
      },
      resetOrbit: /* 恢复 Editor 基准朝向，并平滑结束可能仍在进行的解锁展示。 */ () => {
        this.cameraRig.resetOrbit();
        this.unlockCamera.cancel();
      },
      zoom: /* 将滚轮方向换成固定步长缩放，再由统一入口约束镜头范围。 */ (direction) =>
        this.setZoom(this.zoom + direction * 3),
      pinch: /* 按双指距离比例调整镜头，避免把缩放手势当成移动。 */ (ratio) =>
        this.setZoom(this.zoom / ratio),
      gestureStart: /* 双指缩放开始时取消已有寻路，防止镜头手势期间人物沿旧目标移动。 */ () =>
        this.simulation.cancelMove(),
    });

    this.keys = this.inputController.keys;
    const save = /* 离开页面前保存当前经营进度。 */ () => this.save();

    window.addEventListener('beforeunload', save);

    this.listeners.push(
      /* 销毁组件时移除离页监听，防止重复组件留下多次存档回调。 */ () =>
        window.removeEventListener('beforeunload', save),
    );
  }

  /** 按原显式引用解析目标；完成地贴不再展示，招聘展示则跟随实际出生的员工。 */
  resolveUnlockCameraTarget(target: UnlockCameraTarget) {
    if (target.kind === 'player') {
      const player = this.simulation.state.player;

      return { x: player.x, y: player.y || 0, z: player.z };
    }

    if (target.kind === 'worker') {
      const worker = this.simulation.state.workers.find(
        /* 员工使用岗位稳定键定位，避免数组顺序或移动后的位置改变展示对象。 */ (entry) =>
          entry.jobId === target.id,
      );

      return worker ? { x: worker.x, y: worker.y || 0, z: worker.z } : null;
    }

    if (target.kind === 'facility') {
      const station = this.simulation.station(target.id);

      if (!station) return null;

      if (target.sourcePoint) {
        const point = new Vec3(target.sourcePoint.x, target.sourcePoint.y, target.sourcePoint.z);
        const delta = this.levelAuthoring?.getFacilityDelta(target.id);

        if (delta) Vec3.transformMat4(point, point, delta);

        return { x: point.x, y: point.y, z: -point.z };
      }

      const point = target.anchor ? station?.[target.anchor] : station;

      return point ? { x: point.x, y: point.y || 0, z: point.z } : null;
    }

    if (target.kind === 'landmark') {
      const authored = this.simulation.levelDefinition.cameraLandmarks?.[target.id];

      if (authored) {
        const point = new Vec3(authored.x, authored.y || 0, -authored.z);
        const delta = this.levelAuthoring?.getUnlockPadDelta(target.id);

        if (delta) Vec3.transformMat4(point, point, delta);

        return { x: point.x, y: point.y, z: -point.z };
      }

      if (this.sceneInfo?.id && this.sceneInfo.id !== 'store01-classic') return null;

      const stage = this.simulation.levelDefinition.stages.find(
        /* 下一商店入口附属于其付费地贴，保留作者调整后的相对关系。 */ (entry) =>
          entry.id === target.id,
      );

      if (!stage) return null;

      if (this.levelAuthoring) {
        const point = new Vec3(91, 0, -62);

        Vec3.transformMat4(point, point, this.levelAuthoring.getUnlockPadDelta(target.id));

        return { x: point.x, y: point.y, z: -point.z };
      }

      return { x: stage.x, y: stage.y || 0, z: stage.z + 29.5 };
    }

    const isJob = target.id.startsWith('job:');
    const id = isJob ? target.id.slice(4) : target.id;

    const entry = (isJob ? this.simulation.jobs : this.simulation.expansions).find(
      /* 以真实建设和招聘状态过滤已完成目标，连续激活不会回看消失的地贴。 */ (item) =>
        item.id === id,
    );

    if (
      !entry ||
      (!target.includeCompleted &&
        ('hired' in entry ? entry.hired : 'unlocked' in entry && entry.unlocked))
    )
      return null;

    const node = this.levelAuthoring?.getMarkerNode(target.id);

    if (node?.isValid) {
      const p = node.worldPosition;

      return { x: p.x, y: p.y, z: -p.z };
    }

    return { x: entry.x, y: entry.y || 0, z: entry.z };
  }

  /** 仅接受有限缩放值并限制范围，防止非法手势比例破坏镜头投影。 */
  setZoom(value: number) {
    if (Number.isFinite(value)) this.zoom = Math.max(10, Math.min(110, value));
  }

  /** 把原世界气泡锚点随 Editor 设施位移一同变换，保持模型与提示对齐。 */
  applyWorldUiAuthoring() {
    if (!this.levelAuthoring) return;

    const point = new Vec3();

    for (const [id, inputs] of Object.entries(this.worldUiAnchors.inputs || {})) {
      const matrix = this.levelAuthoring.getFacilityDelta(id);

      if (!matrix) continue;

      for (const anchor of Object.values(inputs) as any[]) {
        point.set(anchor.x, anchor.y, -anchor.z);
        Vec3.transformMat4(point, point, matrix);
        anchor.x = point.x;
        anchor.y = point.y;
        anchor.z = -point.z;
      }
    }

    for (const [id, anchor] of Object.entries(this.worldUiAnchors.jobs || {}) as any) {
      const mapped = this.levelAuthoring.getJobAnchor?.(id, {
        x: anchor.x,
        y: anchor.y,
        z: -anchor.z,
      });

      if (mapped) {
        anchor.x = mapped.x;
        anchor.y = mapped.y;
        anchor.z = -mapped.z;
      }
    }
  }

  /** 处理菜单及经营操作并存档；清包保留保护货物并反馈实数，补款不计收入。 */
  action(name: string, payload: any) {
    if (!this.simulation || this.resetting) return;

    const s = this.simulation.state;

    if (name === 'pause') {
      s.paused = !s.paused;
      this.inputController.cancel();
    } else if (name === 'map') {
      if (this.storeCamera && this.unlockCamera.active) return;

      this.allMap = !this.allMap;
      this.unlockCamera?.clear();
      this.hud.toast(this.allMap ? '全图视角 · 再点返回跟随' : '跟随视角');
    } else if (name === 'reset') {
      this.resetCurrentLevel();

      return;
    } else if (name === 'unlock-cash') {
      const amount = addUnlockCash(this.simulation);

      this.hud.toast(
        amount > 0 ? `现金 +${amount.toLocaleString()}（当前地贴余款）` : '当前没有待解锁地贴',
      );
    } else if (name === 'discard') {
      const removed = this.simulation.discardInventory();

      const protectedCloth =
        s.player.inventory.includes('cloth') &&
        this.simulation.carryDecaySystem.preservesProduct('cloth');

      this.hud.toast(
        protectedCloth
          ? removed > 0
            ? `已丢弃${removed}件商品 · 保留启动布，先开棉田`
            : '先开棉田，保留启动布'
          : removed > 0
            ? `已丢弃${removed}件商品`
            : '背包没有可丢弃货物',
      );
    } else if (name === 'clinic-therapy') {
      const selected = this.simulation.clinicSystem?.chooseTherapy(
        payload?.roomId,
        payload?.therapy,
      );

      if (selected) this.inputController?.cancel();
    } else if (name === 'sound') {
      this.audio.toggle('sound');
    } else if (name === 'music') {
      this.audio.toggle('music');
    } else if (name === 'focus-task') {
      this.storeCamera?.focusTask();
      this.allMap = false;
    } else if (name === 'focus-upgrade') {
      this.storeCamera?.focusOwner(String(payload));
      this.allMap = false;
    } else if (name === 'upgrade' || name === 'unlock' || name === 'hire') {
      if (name === 'upgrade' && this.storeCamera?.hidesUpgradeMenu) return;

      const id = typeof payload === 'string' ? payload : payload?.id;
      const result = this.simulation[name]?.(id);

      if (!result) this.hud.toast('金币不足，或尚未满足解锁条件');
    }

    this.hud.setCameraShowcaseActive(this.unlockCamera.active);
    this.hud.update(this.simulation.state, this.simulation);
    this.save();
  }

  /** 只清理当前存档槽及其轨迹并重载本关；先禁止保存，防止离页时旧进度被写回。 */
  private resetCurrentLevel() {
    if (!this.ready || this.resetting) return;

    this.resetting = true;
    this.ready = false;
    this.inputController?.cancel();

    try {
      localStorage.removeItem(this.saveKey);
      sessionStorage.removeItem(this.qaHistoryKey);
      showLoading(`正在重置${this.sceneInfo.title}`, '清理进度并重新开始本关', 10);
      location.reload();
    } catch (error) {
      this.resetting = false;
      this.ready = true;
      hideLoading();
      this.save();
      this.hud?.toast('重置失败，当前进度已保留，请重试');
      console.error('关卡重置失败', error);
    }
  }

  /** 经营使用限幅时差，原门补间保留真实渲染时差；加速只用于独立 QA。 */
  update(dt: number) {
    if (!this.ready) return;

    const renderDt = dt;

    dt = Math.min(dt, 0.05);

    if (this.hud.blocksInput) {
      this.simulation.cancelMove();
      this.unlockCamera.cancel();
    }

    if (this.unlockCamera.blocksMovement) {
      this.inputController.cancel(false);
      this.simulation.cancelMove();
    }

    const axis = this.inputController.screenAxis();
    const { x, z } = this.cameraRig.movement(axis.x, axis.z);

    if (Math.hypot(axis.x, axis.z) > 0.05) this.unlockCamera.cancel();

    for (let step = 0; step < (this.qaDriver ? this.qaSpeed : 1); step++) {
      const alreadyDone = this.qaDriver?.done;

      this.qaDriver?.update(this.simulation, dt);

      if (!alreadyDone && this.qaDriver?.done) {
        this.qaSpeed = 1;
        break;
      }

      this.simulation.update(dt, { x, z, controlsLocked: this.unlockCamera.blocksMovement });
    }

    if (this.qaDriver?.done) this.qaSpeed = 1;

    const s = this.simulation.state;

    this.storeCamera?.update(s.paused ? 0 : dt);
    this.hud.setUpgradeCameraHidden(!!this.storeCamera?.hidesUpgradeMenu);
    this.hud.setCameraTask(this.storeCamera?.currentTask);
    this.audio?.setPaused(s.paused);
    this.sceneView.sync(s, this.simulation, renderDt);
    const focus = this.unlockCamera.update(s.paused ? 0 : dt, s.player);

    if (this.unlockCamera.blocksMovement) {
      this.inputController.cancel(false);
      this.simulation.cancelMove();
      s.player.moving = false;
    }

    this.cameraRig.update(s.player, this.zoom, this.allMap, focus);
    this.hud.setCameraShowcaseActive(this.unlockCamera.active);
    this.hud.update(s, this.simulation);
    this.saveClock += dt;

    if (this.saveClock > 4) {
      this.saveClock = 0;
      this.save();
    }
  }

  // 等当帧经营、可视角色和跟随镜头更新完成后再投影，避免气泡跟随延迟。
  lateUpdate() {
    if (!this.ready || !this.labels) return;

    this.camera.camera.update();
    this.syncLabels();

    this.regionLabels?.sync(
      this.camera,
      this.simulation.state.player,
      this.hud.blocksInput,
      this.simulation.state.unlockedStages,
    );
  }

  /** 清理当前世界提示缓存，避免重开或销毁后留下旧角色的图标。 */
  clearLabels() {
    clearWorldLabels(this);
  }

  /** 通过共享工厂创建气泡，保证所有运行入口使用相同的原图标结构。 */
  createLabel(build: boolean, id: string) {
    return createWorldLabel(this, build, id);
  }

  /** 将世界提示同步交给独立模块，维持旧诊断接口并复用已有 DOM。 */
  syncLabels() {
    syncWorldLabels(this);
  }

  /** 序列化当前经营状态到对应存档槽，正常游玩与独立 QA 互不覆盖。 */
  save() {
    if (this.resetting) return;

    if (this.simulation)
      try {
        localStorage.setItem(this.saveKey, this.simulation.serialize());

        if (this.qaDriver)
          sessionStorage.setItem(this.qaHistoryKey, JSON.stringify(this.qaDriver.history));
      } catch (e) {
        console.warn(e);
      }
  }

  /** 将真实经营事件交给原版音频模块，保留现有导航与模拟事件的统一声音入口。 */
  beep(type: string) {
    this.audio?.play(type);
  }

  /** 停止更新并释放输入、全屏、场景和提示监听，防止重载组件后残留状态。 */
  onDestroy() {
    this.ready = false;
    this.audio?.destroy();
    this.unlockCamera?.clear();
    this.inputController?.destroy();
    this.fullscreenControl?.destroy();
    this.listeners.forEach(/* 逐一调用登记的释放函数，清除组件创建的外部监听。 */ (f) => f());
    this.hud?.destroy();
    this.sceneView?.destroy();
    this.clearLabels();
    this.labels?.remove();
    this.regionLabels?.destroy();
  }
}
