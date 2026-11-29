// @ts-nocheck
import {
  _decorator,
  Component,
  Camera,
  Color,
  Vec3,
  JsonAsset,
  director,
  view,
  ResolutionPolicy,
  profiler,
  resources,
} from 'cc';
import { Game } from './Game';
import { Hud } from './Hud';
import { SceneView } from './SceneView';
import { FullRunDriver } from './qa/FullRunDriver';
import { LevelAuthoring } from './authoring/LevelAuthoring';
import { CameraRig } from './runtime/CameraRig';
import { InputController } from './runtime/InputController';
import { FullscreenControl } from './runtime/FullscreenControl';
import { createWorldLabel, syncWorldLabels, clearWorldLabels } from './runtime/WorldLabelOverlay';

const { ccclass } = _decorator;
const QA_SLOT = new URLSearchParams(location.search).get('qaSlot') === 'full-run';
const SAVE = QA_SLOT ? 'mm-cocos-first-qa-full-run' : 'mm-cocos-first-v2-apk';

@ccclass('MiniMart')
export class MiniMart extends Component {
  cashIcon = '';
  uiIcons: Record<string, string> = {};
  simulation: Game;
  sceneView: SceneView;
  hud: Hud;
  camera: Camera;
  ready = false;
  keys = new Set<string>();
  allMap = false;
  saveClock = 0;
  zoom = 35;
  audio: any;
  sound = true;
  listeners: any[] = [];
  labels: HTMLElement;
  labelNodes = new Map<string, any>();
  labelWorld = new Vec3();
  labelScreen = new Vec3();
  levelAuthoring: LevelAuthoring | null = null;
  cameraRig: CameraRig;
  inputController: InputController;
  fullscreenControl: FullscreenControl;
  qaDriver: FullRunDriver | null = null;
  qaSpeed = 1;
  worldUiAnchors: any = {};

  /** 载入场景配置和存档后组装经营、渲染与输入；QA 使用独立存档，避免覆盖正常试玩进度。 */
  async start() {
    try {
      document.title = 'My Mini Mart · 第一间超市';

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
      view.setDesignResolutionSize(1280, 720, ResolutionPolicy.EXACT_FIT);
      director.getScene().globals.skybox.useHDR = false;
      view.resizeWithBrowserSize(true);
      profiler.hideStats();

      this.hud = new Hud({
        action: /* 把菜单指令交给统一动作入口，保持扣费、存档和提示的处理一致。 */ (
          name,
          payload,
        ) => this.action(name, payload),
        move: /* 将辅助导航转为普通寻路输入，同时播放移动反馈。 */ (x, z) => {
          this.simulation?.moveTo(x, z);
          this.beep('move');
        },
      });

      this.hud.toast('正在准备第一间超市…');

      this.levelAuthoring =
        this.node.getComponentInChildren(LevelAuthoring) || this.node.getComponent(LevelAuthoring);

      const levelDefinition = this.levelAuthoring?.compile();

      this.simulation = new Game({
        levelDefinition,
        onEvent: /* 把经营事件同步到提示、音效和原资源反馈，避免各模块重复推进经营状态。 */ (e) => {
          this.hud?.toast(e.text);
          this.beep(e.type);
          this.sceneView?.feedback(e);
        },
      });

      try {
        const saved = localStorage.getItem(SAVE);

        if (saved) {
          this.simulation.load(JSON.parse(saved));

          if (!QA_SLOT) this.simulation.state.paused = false;
        }
      } catch (e) {
        console.warn('Save could not be loaded', e);
      }

      this.cameraRig = new CameraRig(
        this.node,
        this.simulation.levelDefinition?.playerSpawn || { x: 5, z: -45 },
        this.levelAuthoring?.getCamera(),
      );

      this.camera = this.cameraRig.camera;
      this.zoom = this.camera.orthoHeight;
      this.camera.clearColor = new Color(126, 188, 100, 255);
      this.sceneView = new SceneView(this.node, this.levelAuthoring);
      await this.sceneView.load();
      await this.sceneView.loadCharacters();
      await this.sceneView.loadProps();
      await this.sceneView.loadAccessories();

      this.uiIcons = (
        await new Promise<JsonAsset>(
          /* 异步读取原商品与表情图标，载入失败时让启动流程统一处理异常。 */ (resolve, reject) =>
            resources.load(
              'mm/ui-icons',
              JsonAsset,
              /* 将资源加载的错误或图标资源交还等待中的启动流程。 */ (e, a) =>
                e ? reject(e) : resolve(a),
            ),
        )
      ).json;

      this.worldUiAnchors = (
        await new Promise<JsonAsset>(
          /* 异步读取原世界气泡锚点，保持招聘、原料和满载提示使用资源坐标。 */ (resolve, reject) =>
            resources.load(
              'mm/world-ui-anchors',
              JsonAsset,
              /* 将锚点资源加载结果交还等待中的启动流程。 */ (e, a) => (e ? reject(e) : resolve(a)),
            ),
        )
      ).json;

      this.cashIcon = this.uiIcons.cash || '';
      this.applyWorldUiAuthoring();
      this.bindInput();
      this.labels = document.createElement('div');
      this.labels.id = 'mm-world-labels';

      this.labels.style.cssText =
        'position:fixed;inset:0;pointer-events:none;z-index:6;overflow:hidden';

      document.body.appendChild(this.labels);

      if (QA_SLOT) {
        this.qaDriver = new FullRunDriver();

        try {
          const trace = sessionStorage.getItem('mm-full-run-history');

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

      document.querySelector('#mm-loading')?.remove();
      this.ready = true;

      this.fullscreenControl = new FullscreenControl(
        /* 把全屏控制的浏览器限制反馈显示到现有提示层。 */ (message) => this.hud.toast(message),
      );

      this.hud.toast('欢迎开店！拖动移动，双指缩放，右下角进入全屏');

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
    } catch (e) {
      console.error('MiniMart startup failed', e);
      this.hud?.toast('载入失败：' + e.message);
    }
  }

  /** 连接屏幕手势与镜头坐标转换，并登记离页存档监听的释放方式。 */
  bindInput() {
    const canvas = document.querySelector('canvas');

    this.inputController = new InputController(canvas, {
      axis: this.hud.axis,
      blocked: /* 启动未完成、菜单遮挡或暂停时拦住移动输入，防止操作界面时人物继续行走。 */ () =>
        !this.ready || this.hud.blocksInput || this.simulation.state.paused,
      moveTo: /* 把画布点击投影到地面，仅对有效交点发出普通寻路目标。 */ (x, y) => {
        const point = this.cameraRig.groundPoint(x, y, canvas);

        if (point) this.simulation.moveTo(point.x, point.z);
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

  /** 集中处理菜单动作、暂停和重开，再刷新界面并持久化；经营扣费仍由模拟规则决定。 */
  action(name: string, payload: any) {
    if (!this.simulation) return;

    const s = this.simulation.state;

    if (name === 'pause') {
      s.paused = !s.paused;
      this.inputController.cancel();
    } else if (name === 'map') {
      this.allMap = !this.allMap;
      this.hud.toast(this.allMap ? '全图视角 · 再点返回跟随' : '跟随视角');
    } else if (name === 'reset') {
      this.simulation.reset();
      this.clearLabels();
      localStorage.removeItem(SAVE);
      this.allMap = false;
    } else if (name === 'discard') {
      this.simulation.discardInventory();
      this.hud.toast('已清空背包');
    } else if (name === 'sound') {
      this.sound = !this.sound;
      this.hud.toast(this.sound ? '音效已开启' : '音效已关闭');
    } else if (name === 'upgrade' || name === 'unlock' || name === 'hire') {
      const id = typeof payload === 'string' ? payload : payload?.id;
      const result = this.simulation[name]?.(id);

      if (!result) this.hud.toast('金币不足，或尚未满足解锁条件');
    }

    this.hud.update(this.simulation.state, this.simulation);
    this.save();
  }

  /** 按游戏时间推进普通输入、经营和场景，再更新跟随镜头；加速只用于独立 QA。 */
  update(dt: number) {
    if (!this.ready) return;

    dt = Math.min(dt, 0.05);

    if (this.hud.blocksInput) this.simulation.cancelMove();

    const axis = this.inputController.screenAxis();
    const { x, z } = this.cameraRig.movement(axis.x, axis.z);

    for (let step = 0; step < (this.qaDriver ? this.qaSpeed : 1); step++) {
      const alreadyDone = this.qaDriver?.done;

      this.qaDriver?.update(this.simulation, dt);

      if (!alreadyDone && this.qaDriver?.done) {
        this.qaSpeed = 1;
        break;
      }

      this.simulation.update(dt, { x, z });
    }

    if (this.qaDriver?.done) this.qaSpeed = 1;

    const s = this.simulation.state;

    this.sceneView.sync(s, this.simulation);
    this.cameraRig.update(s.player, this.zoom, this.allMap);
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
    if (this.simulation)
      try {
        localStorage.setItem(SAVE, this.simulation.serialize());

        if (this.qaDriver)
          sessionStorage.setItem('mm-full-run-history', JSON.stringify(this.qaDriver.history));
      } catch (e) {
        console.warn(e);
      }
  }

  /** 对允许的经营事件播放短音并限流，避免连续搬运产生叠音或浏览器音频异常。 */
  beep(type: string) {
    if (
      !this.sound ||
      ![
        'harvest',
        'stock',
        'coin',
        'checkout',
        'sale',
        'upgrade',
        'unlock',
        'hire',
        'move',
        'produce',
      ].includes(type)
    )
      return;

    try {
      if (!this.audio) {
        const C = (window as any).AudioContext || (window as any).webkitAudioContext;

        this.audio = new C();
      }

      if (this.audio.state === 'suspended') this.audio.resume();

      if (this.audio.state !== 'running') return;

      const now = this.audio.currentTime;

      if (now - (this._audioTime || 0) < 0.09) return;

      this._audioTime = now;

      const osc = this.audio.createOscillator(),
        gain = this.audio.createGain();

      osc.type = 'sine';

      osc.frequency.setValueAtTime(
        type === 'coin' ? 880 : type === 'unlock' ? 660 : type === 'move' ? 220 : 440,
        now,
      );

      gain.gain.setValueAtTime(0.035, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
      osc.connect(gain).connect(this.audio.destination);
      osc.start(now);
      osc.stop(now + 0.11);
    } catch {}
  }

  /** 停止更新并释放输入、全屏、场景和提示监听，防止重载组件后残留状态。 */
  onDestroy() {
    this.ready = false;
    this.inputController?.destroy();
    this.fullscreenControl?.destroy();
    this.listeners.forEach(/* 逐一调用登记的释放函数，清除组件创建的外部监听。 */ (f) => f());
    this.hud?.destroy();
    this.sceneView?.destroy();
    this.clearLabels();
    this.labels?.remove();
  }
}
