import { HUD_CASH_ICON, HUD_SIDE_ICONS, HUD_UPGRADE_ICONS } from './ui/HudAssets';
import { HUD_CSS } from './ui/HudStyles';
import { VIDEO_COIN_ICON } from './VideoPresentation';
import type { AudioSettings } from './runtime/GameAudio';
import {
  productPresentation,
  productSource,
  representativeStations,
} from './ui/ProductPresentation';

export interface HudSceneOption {
  id: string;
  title: string;
  current?: boolean;
}

export interface HudHandlers {
  action: (name: string, payload?: any) => void;
  move: (x: number, z: number) => void;
  tap?: () => void;
  sceneOptions?: readonly HudSceneOption[];
  selectScene?: (id: string) => void;
  audioSettings?: AudioSettings;
  cameraControls?: boolean;
}

/** Cocos 场景的浏览器界面；原素材本地加载，不依赖外部界面框架。 */
export class Hud {
  public axis = { x: 0, z: 0 };
  private handlers: HudHandlers;
  private root: HTMLElement;
  private style: HTMLStyleElement;
  private state: any;
  private game: any;
  private map = false;
  private sound = true;
  private music = true;
  private upgradeCameraHidden = false;
  private cameraTaskKey = '';
  private cameraFocusElement: HTMLElement | null = null;
  private cameraShowcaseActive = false;
  private menuOpen = false;
  private tab = 'stations';
  private lastMenu = '';
  private lastRefresh = 0;
  private completedShown = false;
  private resetConfirmationStep = 0;
  private upgradesOpen = false;
  private upgradeCategory = 'workers';
  private lastUpgradeMarkup = '';
  private lastUpgradeRefresh = 0;
  private productIcons: Record<string, string> = {};
  private lastDeliveryTaskMarkup = '';
  private lastClinicGoalMarkup = '';
  private toastTimer: any;
  private joystickPointer: number | null = null;
  private joystickCenter = { x: 0, y: 0 };
  private joystickMove: (e: PointerEvent) => void;
  private joystickEnd: (e: PointerEvent) => void;
  private escape: (e: KeyboardEvent) => void;
  private cashIcon = HUD_CASH_ICON;
  private videoEconomy = false;
  private static upgradeIcons = HUD_UPGRADE_ICONS;
  private static sideIcons = HUD_SIDE_ICONS;

  /** 建立原风格 HUD、现金补款入口及辅助菜单，并管理点击、焦点和画布输入隔离。 */
  constructor(handlers: HudHandlers) {
    this.handlers = handlers;

    this.videoEconomy = !!handlers.sceneOptions?.some(
      /** 只按当前独立入口选择货币，不污染切回旧店时的HUD资源。 */ (scene) =>
        scene.current && scene.id === 'unity-egypt1201-video',
    );

    this.cashIcon = this.videoEconomy ? VIDEO_COIN_ICON : HUD_CASH_ICON;
    this.sound = handlers.audioSettings?.sound ?? true;
    this.music = handlers.audioSettings?.music ?? true;
    this.style = document.createElement('style');
    this.style.textContent = Hud.css;
    document.head.appendChild(this.style);
    this.root = document.createElement('div');
    this.root.id = 'mm-hud';
    this.root.className = this.videoEconomy ? 'mm-video-economy' : '';

    this.root.innerHTML = [
      `
   <button class="mm-cash" type="button" data-cmd="unlock-cash" `,
      `aria-label="增加当前解锁所需${this.currencyName}" title="增加当前可解锁地贴的剩余${this.currencyName}总额">`,
      `<img class="mm-bill" aria-hidden="true" src="`,
      `${this.cashIcon}`,
      `" draggable="false" /><strong data-v="money">10</strong></button>`,
      `
   <div class="mm-side-tools"><button class="mm-worker" `,
      [`data-cmd="upgrade-menu" aria-label="角色与员工升级" title="角色与员工升级">`].join(''),
      `<img class="mm-tool-icon" src="${Hud.sideIcons.upgrades}" alt="" `,
      `draggable="false"/>`,
      `</button><button class="mm-gear" `,
      `data-cmd="settings" aria-label="设置" title="设置">`,
      `<img class="mm-tool-icon" src="${Hud.sideIcons.settings}" alt="" `,
      `draggable="false"/></button>`,
      this.scenePickerButton(),
      `</div>`,
      `<section class="mm-delivery-tasks" hidden aria-label="关卡目标">`,
      `<strong>关卡目标</strong><div class="mm-delivery-task-list"></div></section>`,
      `<section class="mm-clinic-goal" hidden role="status" aria-live="polite" `,
      `aria-atomic="true" aria-label="第三章医馆目标"></section>`,
      `<button class="mm-camera-task" data-cmd="focus-task" hidden `,
      `aria-label="查看当前任务目标"></button>
   <div class="mm-toast" role="status" `,
      `aria-live="polite"></div>
   <div class="mm-compat" hidden>`,
      `<span data-v="bag"></span><span data-v="served"></span>`,
      `<span data-v="objective"></span><span data-v="stage"></span>`,
      `<span data-v="progress"></span><span data-v="items" `,
      `class="mm-bag-items"></span><div class="mm-progress" role="progressbar" `,
      `aria-label="第一关扩建进度" aria-valuemin="0" aria-valuemax="100"><i></i></div>`,
      `<div class="mm-products"></div></div>`,
      `
   <section class="mm-menu" hidden aria-label="设施与升级"><header><div>`,
      `<span class="mm-kicker">经营设施</span><h2>我的超市</h2>`,
      `<p class="mm-menu-status"></p></div><button data-cmd="close-menu" `,
      `class="mm-close" aria-label="关闭设施菜单">×</button></header>`,
      `<nav class="mm-tabs"><button data-tab="stations" class="is-active">`,
      `设施</button><button data-tab="unlocks">建造</button>`,
      `<button data-tab="upgrades">角色</button><button data-tab="hires">`,
      `员工</button></nav><div class="mm-menu-content"></div>`,
      `<div class="mm-menu-footer"><button data-cmd="guide">前往下一目标</button>`,
      `<button data-cmd="discard">清空背包</button></div><p class="mm-menu-tip">`,
      [
        `靠近设施自动操作；站在白色建造框中投入${this.currencyName}。</p></section>
   <div class="mm-upgrades" hidden>`,
      ].join(''),
      `<section class="mm-upgrade-panel" role="dialog" aria-modal="true" `,
      `aria-labelledby="mm-upgrade-title"><header>`,
      `<img class="mm-upgrade-title-icon" src="`,
      `${Hud.upgradeIcons.upgrades}`,
      `" alt=""/><h2 id="mm-upgrade-title">UPGRADES</h2>`,
      `<button data-cmd="close-upgrades" class="mm-upgrade-close" `,
      `aria-label="关闭升级面板"><img src="`,
      `${Hud.upgradeIcons.close}`,
      `" alt=""/></button></header><nav class="mm-upgrade-tabs" role="tablist" `,
      `aria-label="升级分类"><button id="mm-upgrade-tab-workers" role="tab" `,
      `data-upgrade-category="workers" aria-controls="mm-upgrade-cards" `,
      `aria-selected="true">Workers</button>`,
      `<button id="mm-upgrade-tab-machines" role="tab" `,
      `data-upgrade-category="machines" aria-controls="mm-upgrade-cards" `,
      `aria-selected="false">Machines</button>`,
      `<button id="mm-upgrade-tab-animals" role="tab" `,
      `data-upgrade-category="animals" aria-controls="mm-upgrade-cards" `,
      `aria-selected="false">Animals</button></nav>`,
      `<div id="mm-upgrade-cards" class="mm-upgrade-cards" role="tabpanel" `,
      `aria-labelledby="mm-upgrade-tab-workers"></div></section></div>`,
      `
   <div class="mm-overlay" hidden><section class="mm-dialog" `,
      `role="dialog" aria-modal="true" aria-label="游戏菜单">`,
      `<div class="mm-dialog-content"></div></section></div>`,
    ].join('');

    document.body.appendChild(this.root);

    this.root.addEventListener(
      'click',
      /* 用根节点委托处理按钮点击，避免重建卡片时重复绑定监听。 */ (event) => this.onClick(event),
    );

    this.root.addEventListener(
      'keydown',
      /* 升级面板打开时约束焦点和分类切换，并阻止方向键传到角色移动输入。 */ (event) => {
        if (this.handleClinicTherapyKeydown(event)) return;

        if (!this.upgradesOpen) return;

        event.stopPropagation();

        if (event.key === 'Escape') {
          event.preventDefault();
          this.hideUpgrades();
          this.q('[data-cmd="upgrade-menu"]')?.focus();

          return;
        }

        const target = event.target as HTMLElement;

        if (target.dataset.upgradeCategory && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
          event.preventDefault();

          const categories = ['workers', 'machines', 'animals'],
            step = event.key === 'ArrowRight' ? 1 : -1;

          this.upgradeCategory =
            categories[(categories.indexOf(this.upgradeCategory) + step + 3) % 3];

          this.lastUpgradeMarkup = '';
          this.renderUpgrades();
          this.q(`[data-upgrade-category="${this.upgradeCategory}"]`)?.focus();

          return;
        }

        if (event.key === 'Tab') {
          const focusable = Array.from(
              this.q('.mm-upgrade-panel').querySelectorAll<HTMLButtonElement>(
                'button:not(:disabled)',
              ),
            ),
            first = focusable[0],
            last = focusable[focusable.length - 1];

          if (event.shiftKey && target === first) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && target === last) {
            event.preventDefault();
            first?.focus();
          }
        }
      },
    );

    for (const eventName of [
      'pointerdown',
      'pointermove',
      'pointerup',
      'pointercancel',
      'click',
      'wheel',
    ])
      this.root.addEventListener(
        eventName,
        /* 阻止菜单、弹窗和按钮上的指针事件穿透到游戏画布。 */ (e) => {
          if (
            (e.target as HTMLElement).closest('button,.mm-menu,.mm-upgrades,.mm-overlay,.mm-dialog')
          )
            e.stopPropagation();
        },
      );

    this.joystickMove = /* 保留旧摇杆释放接口的空处理器，兼容统一销毁流程。 */ () => {};

    this.joystickEnd = /* 保留旧摇杆结束接口的空处理器，实际移动手势由输入模块管理。 */ () => {};

    this.escape = /* 按界面层级关闭升级、辅助菜单或暂停弹窗，让 Escape 不误触经营动作。 */ (e) => {
      if (this.upgradeCameraHidden) return;

      if (e.code === 'Escape') {
        if (this.q('.mm-overlay').dataset.kind === 'clinic-therapy') {
          e.preventDefault();
          e.stopPropagation();

          return;
        }

        if (this.upgradesOpen) this.hideUpgrades();
        else if (this.menuOpen) this.setMenu(false);
        else if (!this.q('.mm-overlay').hidden) {
          this.closeOverlay();

          if (this.state?.paused) this.handlers.action('pause');
        } else this.showSettings();
      }
    };

    window.addEventListener('keydown', this.escape);
  }

  /** 向输入模块报告是否有菜单遮挡，防止操作界面时人物响应移动。 */
  get blocksInput() {
    return (
      (this.upgradesOpen && !this.upgradeCameraHidden) ||
      this.menuOpen ||
      !this.q('.mm-overlay').hidden
    );
  }

  /** 聚焦时临时隐藏原升级面板并移除命中和键盘焦点，恢复时保留分类及滚动位置。 */
  setUpgradeCameraHidden(hidden: boolean): void {
    if (this.upgradeCameraHidden === hidden) return;

    this.upgradeCameraHidden = hidden;
    const panel = this.q('.mm-upgrades');

    if (hidden) {
      this.cameraFocusElement = panel.contains(document.activeElement)
        ? (document.activeElement as HTMLElement)
        : null;

      this.cameraFocusElement?.blur();
    }

    panel.style.visibility = hidden ? 'hidden' : '';
    panel.inert = hidden;
    panel.setAttribute('aria-hidden', String(hidden));

    if (!hidden && this.upgradesOpen && this.cameraFocusElement?.isConnected)
      this.cameraFocusElement.focus({ preventScroll: true });

    if (!hidden) this.cameraFocusElement = null;
  }

  /** 通关提示等新增弹层等原版展示结束再出现，避免最后一个入口镜头被整块遮住。 */
  setCameraShowcaseActive(active: boolean): void {
    this.cameraShowcaseActive = active;
  }

  /** 任务按钮只展示原版当前任务；等待类任务没有说明时保持隐藏，不伪造自动聚焦。 */
  setCameraTask(task?: { label?: string; id?: string; index?: number } | null): void {
    const label = task?.label || '';
    const key = `${task?.id || task?.index || ''}:${label}`;

    if (key === this.cameraTaskKey) return;

    this.cameraTaskKey = key;
    const button = this.q('.mm-camera-task');

    button.hidden = !label;
    button.textContent = label;
    button.setAttribute('aria-label', `查看任务目标：${label}`);
  }

  /** 在当前 HUD 根节点内查找元素，避免同页面其他区域的选择器冲突。 */
  private q(selector: string) {
    return this.root.querySelector(selector) as HTMLElement;
  }

  /** 仅在显示值改变时写文本，减少每帧重复修改 DOM。 */
  private text(name: string, value: any) {
    const element = this.q(`[data-v="${name}"]`);

    if (element && element.textContent !== String(value)) element.textContent = String(value);
  }

  /** 转义插入 HTML 的动态内容，避免设施名或存档文本改变界面结构。 */
  private esc(value: any) {
    return String(value ?? '').replace(
      /[&<>"']/g,
      /* 将 HTML 特殊字符替换为文本实体，保留内容而不执行标记。 */ (c) =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
    );
  }

  /** 按按钮数据分派导航、升级和弹层动作；禁用按钮不触发扣费或移动。 */
  private onClick(e: Event) {
    const b = (e.target as HTMLElement).closest('button') as HTMLButtonElement;

    if (!b || b.disabled) return;

    if (this.game?.clinicSystem?.pendingTherapyChoice) {
      const room = this.game?.clinicSystem?.pendingTherapyChoice;
      const therapy = b.dataset.therapy;

      if (
        room &&
        b.dataset.clinicRoom === room.id &&
        (therapy === 'acupuncture' || therapy === 'mummy')
      ) {
        this.handlers.tap?.();
        this.handlers.action('clinic-therapy', { roomId: room.id, therapy });
        this.syncClinicTherapyChoice();
      }

      return;
    }

    this.handlers.tap?.();

    if (b.dataset.deliveryTask) {
      const task = this.game?.deliveryTasks?.find(
        /** 从当前关卡任务查回坐标，禁止把按钮中的任意数据当作交货授权。 */
        (entry: any) => entry.id === b.dataset.deliveryTask,
      );

      if (task?.available && !task.complete) {
        this.goTo(task);
        this.toast(`前往${task.name}，靠近自动提交`);
      }

      return;
    }

    if (b.dataset.focusOwner) {
      this.handlers.action('focus-upgrade', b.dataset.focusOwner);

      return;
    }

    if (b.dataset.scene) {
      const option = this.handlers.sceneOptions?.find(
        /** 只允许选择主入口提供的场景，不将任意 DOM 字符串交给加载器。 */
        (scene) => scene.id === b.dataset.scene,
      );

      if (option && !option.current && this.handlers.selectScene) {
        this.closeOverlay();
        this.handlers.selectScene(option.id);
      }

      return;
    }

    if (b.dataset.product) {
      const id = b.dataset.product;
      const stations = this.state?.stations || [];
      const carried = (this.state?.player?.inventory || []).includes(id);

      const target = carried
        ? stations.find(
            /* 携带该商品时寻找已开放的对应货架作为送货目标。 */ (s: any) =>
              s.kind === 'shelf' && s.product === id && this.active(s),
          )
        : productSource(stations, id);

      if (target) {
        this.goTo(target);
        this.toast(`前往${target.name}`);
      } else this.toast('扩建后可解锁这条生产线');

      return;
    }

    if (b.dataset.station) {
      const s = this.state?.stations?.find(
        /* 按按钮记录的设施标识查回真实站点，避免把显示文本当坐标来源。 */ (v: any) =>
          v.id === b.dataset.station,
      );

      if (s) this.goTo(s);

      return;
    }

    if (b.dataset.upgradeCategory) {
      this.upgradeCategory = b.dataset.upgradeCategory;
      this.lastUpgradeMarkup = '';
      this.renderUpgrades();

      return;
    }

    if (b.dataset.tab === 'upgrades') {
      this.showUpgrades();

      return;
    }

    if (b.dataset.tab) {
      this.tab = b.dataset.tab;
      this.lastMenu = '';

      this.root
        .querySelectorAll('[data-tab]')
        .forEach(
          /* 只高亮当前辅助分类，保持按钮状态与内容一致。 */ (el) =>
            el.classList.toggle('is-active', (el as HTMLElement).dataset.tab === this.tab),
        );

      this.renderMenu();

      return;
    }

    if (b.dataset.option) {
      this.handlers.action(b.dataset.kind!, b.dataset.option);
      this.lastMenu = '';
      this.lastUpgradeMarkup = '';

      if (this.upgradesOpen) this.renderUpgrades();

      return;
    }

    const cmd = b.dataset.cmd;

    if (cmd === 'focus-task') {
      this.hideUpgrades();
      this.closeOverlay();
      this.setMenu(false);
      this.handlers.action('focus-task');

      return;
    }

    if (cmd === 'scene-picker') {
      this.showScenePicker();

      return;
    }

    if (cmd === 'settings') {
      this.showSettings();

      return;
    }

    if (cmd === 'upgrade-menu') {
      this.showUpgrades();

      return;
    }

    if (cmd === 'close-upgrades') {
      this.hideUpgrades();

      return;
    }

    if (cmd === 'menu') {
      this.closeOverlay();
      this.tab = 'stations';
      this.activateTab();
      this.setMenu(!this.menuOpen);

      return;
    }

    if (cmd === 'pause') {
      this.closeOverlay();
      this.handlers.action('pause');

      return;
    }

    if (cmd === 'close-menu') {
      this.setMenu(false);

      return;
    }

    if (cmd === 'help') {
      this.showHelp();

      return;
    }

    if (cmd === 'guide') {
      this.guide();

      return;
    }

    if (cmd === 'dismiss') {
      this.closeOverlay();

      return;
    }

    if (cmd === 'continue') {
      this.closeOverlay();

      if (this.state?.paused) this.handlers.action('pause');

      return;
    }

    if (cmd === 'ask-reset') {
      this.showResetConfirmation(1);

      return;
    }

    if (cmd === 'confirm-reset') {
      if (this.resetConfirmationStep !== 1) return;

      this.showResetConfirmation(2);

      return;
    }

    if (cmd === 'reset') {
      if (this.resetConfirmationStep !== 2) return;

      this.completedShown = false;
      this.hideUpgrades();
      this.closeOverlay();
      this.setMenu(false);
      this.handlers.action('reset');

      return;
    }

    if (cmd === 'map') {
      this.map = !this.map;
      b.classList.toggle('is-on', this.map);
      b.setAttribute('aria-pressed', String(this.map));
      b.textContent = this.map ? '返回跟随' : '查看全图';
      this.toast(this.map ? '已切换全图视角' : '已切换跟随视角');
    }

    if (cmd === 'sound') {
      this.sound = !this.sound;
      b.classList.toggle('is-off', !this.sound);
      b.setAttribute('aria-label', this.sound ? '关闭音效' : '开启音效');
      b.setAttribute('aria-pressed', String(this.sound));
      b.textContent = this.sound ? '关闭音效' : '开启音效';
      this.toast(this.sound ? '音效已开启' : '音效已关闭');
    }

    if (cmd === 'music') {
      this.music = !this.music;
      b.classList.toggle('is-off', !this.music);
      b.setAttribute('aria-label', this.music ? '关闭背景音乐' : '开启背景音乐');
      b.setAttribute('aria-pressed', String(this.music));
      b.textContent = this.music ? '关闭背景音乐' : '开启背景音乐';
      this.toast(this.music ? '背景音乐已开启' : '背景音乐已关闭');
    }

    if (cmd) this.handlers.action(cmd);
  }

  /** 打开升级面板时关闭其他弹层并清空手势轴，避免菜单叠加和残留拖动。 */
  private showUpgrades() {
    this.closeOverlay();
    this.setMenu(false);
    this.axis.x = this.axis.z = 0;
    this.upgradesOpen = true;
    this.root.classList.add('mm-upgrades-open');
    this.q('.mm-upgrades').hidden = false;
    this.lastUpgradeMarkup = '';
    this.renderUpgrades();
    this.q('.mm-upgrade-close')?.focus();
  }

  /** 隐藏升级面板并移除横屏状态类，让钱包与输入阻挡恢复正常布局。 */
  private hideUpgrades() {
    this.upgradesOpen = false;
    this.root.classList.remove('mm-upgrades-open');
    this.q('.mm-upgrades').hidden = true;
  }

  /** 把升级前置身份转成当前关卡作者名称，让锁定原因可以直接理解。 */
  private upgradeRequirementName(key: string): string {
    const level = this.game?.levelDefinition;

    const entries = key.startsWith('task:')
      ? level?.deliveryTasks
      : key.startsWith('job:')
        ? level?.jobs
        : level?.stages;

    const id = key.replace(/^(task|job):/, '');

    return (
      entries?.find(
        /** 匹配稳定身份，名称变动不影响实际解锁条件。 */
        (entry: any) => entry.id === id,
      )?.name || key
    );
  }

  /** 分别说明关闭、满级、前置和现金不足，按钮颜色不承担唯一状态说明。 */
  private playerUpgradeStatus(option: any): string {
    if (option.disabledTrack) return '升级已关闭';

    if (option.complete) return '已满级';

    if (option.ownerUnlocked === false) return '尚未解锁';

    const requirements = this.game?.unlockSystem;
    const reasons: string[] = [];

    const missing = (option.requires || []).filter(
      /** 逐个核对全部前置，界面只解释尚未完成的实际条件。 */
      (key: string) => requirements && !requirements.requirements([key]),
    );

    if (missing.length)
      reasons.push(
        '需完成：' +
          missing
            .map(
              /** 使用作者名称展示缺少的建设、招聘或任务。 */
              (key: string) => this.upgradeRequirementName(key),
            )
            .join('、'),
      );

    if (
      option.requiresAny?.length &&
      requirements &&
      !requirements.requirements([], option.requiresAny)
    )
      reasons.push(
        '需任选完成：' +
          option.requiresAny
            .map(
              /** 任一条件组独立解释，不误写成必须全部完成。 */
              (key: string) => this.upgradeRequirementName(key),
            )
            .join('或'),
      );

    if ((this.game?.rank ?? 1) < (option.minRank ?? 1))
      reasons.push(`需达到等级 ${option.minRank}`);

    if (reasons.length) return '未解锁 · ' + reasons.join('；');

    if (option.available === false) return '尚未解锁';

    const cost = option.remaining ?? option.cost;

    if (this.state.money < cost) return `${this.currencyName}不足，还差 ${cost - this.state.money}`;

    return '可升级';
  }

  /** 玩家两条轨道各自显示效果、费用和购买入口，关闭的轨道保留明确状态。 */
  private playerUpgradeTracks(entries: any[]): string {
    return ['capacity', 'speed']
      .map(
        /** 手持与速度互不占用购买按钮，避免先完成背包才能购买速度。 */
        (id) => {
          const label = id === 'capacity' ? '手持物品' : '移动速度';
          const authored = this.game?.levelDefinition?.balance?.player?.[id];
          const savedLevel = Math.max(0, Math.trunc(this.state.upgrades?.[id] || 0));

          const previous =
            id === 'capacity'
              ? this.state.player?.capacity
              : (authored?.levels?.[Math.min(savedLevel, authored.levels.length) - 1]?.value ??
                this.game?.levelDefinition?.balance?.player?.baseSpeed ??
                this.game?.config?.speed);

          const option = entries.find(
            /** 稳定升级编号同时也是现有购买与镜头事件使用的编号。 */
            (entry) => entry.id === id,
          ) || {
            id,
            disabledTrack: true,
            level: savedLevel,
            max: authored?.levels?.length || 0,
            currentValue: previous,
          };

          const status = this.playerUpgradeStatus(option);
          const currentValue = option.currentValue ?? previous ?? '—';

          const value =
            option.nextValue !== undefined && !option.complete
              ? `${currentValue} → ${option.nextValue}`
              : String(currentValue);

          const cost = option.remaining ?? option.cost;

          const canBuy =
            !option.disabledTrack &&
            !option.complete &&
            option.available !== false &&
            option.ownerUnlocked !== false &&
            Number.isFinite(cost) &&
            this.state.money >= cost;

          const statusId = `mm-player-upgrade-${id}-status`;

          const button = option.disabledTrack
            ? ''
            : [
                `<button class="mm-upgrade-buy ${canBuy ? 'can-afford' : ''}" `,
                `data-kind="upgrade" data-option="${id}" `,
                `${canBuy ? '' : 'disabled '}aria-describedby="${statusId}" `,
                `aria-label="${this.esc(label + '升级，费用 ' + cost + '，' + status)}">`,
                option.complete
                  ? '已满级'
                  : `<img src="${this.cashIcon}" alt=""/><span>${this.esc(cost)}</span>`,
                `</button>`,
              ].join('');

          return [
            `<div class="mm-player-upgrade-track" data-upgrade-track="${id}">`,
            `<div class="mm-player-upgrade-copy"><strong>${label}`,
            option.max ? ` · 等级 ${option.level + 1}/${option.max + 1}` : '',
            `</strong><span class="mm-player-upgrade-value">${this.esc(value)}</span>`,
            `<small id="${statusId}">${this.esc(status)}</small></div>${button}</div>`,
          ].join('');
        },
      )
      .join('');
  }

  /** 保留员工与工厂的原版交替升级，玩家使用两条独立的升级入口。 */
  private renderUpgrades() {
    if (!this.upgradesOpen || !this.state) return;

    const category = this.upgradeCategory;

    this.root.querySelectorAll('[data-upgrade-category]').forEach(
      /* 同步升级分类按钮的视觉和无障碍选中状态。 */ (el) => {
        const on = (el as HTMLElement).dataset.upgradeCategory === category;

        el.setAttribute('aria-selected', String(on));
        el.classList.toggle('is-active', on);
      },
    );

    const panel = this.q('.mm-upgrade-cards');

    panel.dataset.category = category;
    panel.setAttribute('aria-labelledby', 'mm-upgrade-tab-' + category);

    const options = this.options('upgrades')
      .map(
        /* 为旧接口补齐展示分组字段，兼容仅提供玩家容量升级的存档与测试入口。 */ (v) => ({
          ...v,
          category: v.category || 'workers',
          ownerId: v.ownerId || 'player',
          type: v.type || 'stack',
        }),
      )
      .filter(
        /* 只显示当前升级分类下的选项，不混入其他员工或设施。 */ (v) => v.category === category,
      );

    const groups = new Map<string, any[]>();

    for (const option of options) {
      if (!groups.has(option.ownerId)) groups.set(option.ownerId, []);

      groups.get(option.ownerId)!.push(option);
    }

    if (category === 'workers' && !groups.has('player')) groups.set('player', []);

    const names: any = {
      player: '玩家',
      shelfA: 'SHELVER',
      shelfB: 'SHELVER',
      chefA: 'CHEF',
      farmerA: 'FARMER',
      blender: 'Blender',
      mill: 'Wheat Mill',
      oven: 'Oven',
      chicken1: 'Chicken',
      chicken2: 'Chicken',
      cow: 'Cow',
    };

    const iconKeys: any = {
      player: 'player',
      shelfA: 'shelver',
      shelfB: 'shelver',
      chefA: 'chef',
      farmerA: 'farmer',
      blender: 'blender',
      mill: 'mill',
      oven: 'oven',
      chicken1: 'chicken',
      chicken2: 'chicken',
      cow: 'cow',
    };

    const html =
      Array.from(groups.entries())
        .map(
          /* 把同一主人下的等级状态和唯一下一项购买入口整理成一张卡片。 */ ([ownerId, entries]) => {
            const first = entries[0] || { ownerUnlocked: true },
              ownerActive =
                first.ownerAvailable ??
                first.ownerUnlocked ??
                entries.some(
                  /* 从该主人的可用升级项推断解锁状态，兼容旧选项结构。 */ (v) =>
                    v.available !== false,
                ),
              iconKey = iconKeys[ownerId],
              icon =
                Hud.upgradeIcons[iconKey] ||
                this.productIcons?.['upgrade-owner:' + ownerId] ||
                this.productIcons?.[this.game?.station?.(ownerId)?.product] ||
                '',
              name = ownerActive ? names[ownerId] || first.ownerName || ownerId : '???';

            const next =
              entries.find(
                /* 选择 APK 规则标出的下一项升级，不由界面自行决定价格或升级顺序。 */ (v) =>
                  v.nextForOwner === true,
              ) ||
              (!entries.some(
                /* 判断接口是否提供原生下一项标记，避免新规则误走旧版回退逻辑。 */ (v) =>
                  'nextForOwner' in v,
              )
                ? entries.find(
                    /* 旧接口缺少下一项标记时，只回退到尚未完成的升级。 */ (v) => !v.complete,
                  )
                : null);

            const maxed = entries.every(
                /* 仅当该主人的所有升级都达到上限时显示满级状态。 */ (v) =>
                  v.complete || v.level >= v.max,
              ),
              cost = next?.remaining ?? next?.cost,
              afford = Number.isFinite(cost) && this.state.money >= cost;

            const rows = entries
              .map(
                /* 把每项当前等级和满级状态转成显示行，锁定主人保持未知占位。 */ (v) =>
                  [
                    `<div class="mm-upgrade-stat"><span>`,
                    `${
                      ownerActive
                        ? `${v.type === 'speed' ? 'Speed' : 'Stack'} – Lvl.${(v.level || 0) + 1}`
                        : '???'
                    }`,
                    `</span>`,
                    `${v.complete && ownerActive ? '<small>MAX</small>' : ''}`,
                    `</div>`,
                  ].join(''),
              )
              .join('');

            const button = ownerActive
              ? [
                  `<button class="mm-upgrade-buy `,
                  `${afford ? 'can-afford' : ''}`,
                  `" data-kind="upgrade" data-option="`,
                  `${this.esc(next?.id || '')}`,
                  `" `,
                  `${!next || !next.available || !afford ? 'disabled' : ''}`,
                  ` aria-label="`,
                  `${this.esc(
                    name +
                      ' ' +
                      (next?.type === 'speed' ? '速度' : '容量') +
                      '升级' +
                      (next ? ' ' + cost + this.currencyName : ''),
                  )}`,
                  `">`,
                  `${
                    maxed
                      ? 'MAX'
                      : next
                        ? `<img src="${this.cashIcon}" alt=""/><span>${this.esc(cost)}</span>`
                        : '—'
                  }`,
                  `</button>`,
                ].join('')
              : '';

            return [
              `<article class="mm-upgrade-card `,
              `${ownerActive ? 'is-unlocked' : 'is-locked'}${ownerId === 'player' ? ' is-player' : ''}`,
              `" data-upgrade-owner="`,
              `${this.esc(ownerId)}`,
              `"><figure>`,
              `${
                ownerActive && this.handlers?.cameraControls
                  ? `<button class="mm-upgrade-locate" ` +
                    `data-focus-owner="${this.esc(ownerId)}" ` +
                    `aria-label="查看${this.esc(name)}的位置">` +
                    (icon ? `<img class="mm-upgrade-owner-icon" src="${icon}" alt=""/>` : name) +
                    `</button>`
                  : icon
                    ? `<img class="mm-upgrade-owner-icon" src="${icon}" alt=""/>`
                    : ''
              }`,
              `<figcaption>`,
              `${this.esc(name)}`,
              `</figcaption></figure>`,
              ownerId === 'player'
                ? `<div class="mm-player-upgrade-tracks">${this.playerUpgradeTracks(entries)}</div>`
                : `<div class="mm-upgrade-stats">${rows}</div>` +
                  `<div class="mm-upgrade-purchase">${button}</div>`,
              `</article>`,
            ].join('');
          },
        )
        .join('') || '<p class="mm-upgrade-empty">继续经营，解锁这类设施。</p>';

    if (html !== this.lastUpgradeMarkup) {
      panel.innerHTML = html;
      this.lastUpgradeMarkup = html;
    }
  }

  /** 判断设施是否实际开放，避免把禁用站点当作可导航的工作目标。 */
  private active(s: any) {
    return s.active !== false && s.unlocked !== false;
  }

  /** 普通投取导航落在原玩家触发区内；已雇收银仍使用可拾款的侧点，避开固定员工。 */
  private goTo(s: any) {
    let p = s.usePoint || s.outputPoint || s;

    if (['machine', 'animal', 'plant', 'delivery'].includes(s.kind)) {
      const station = this.game?.station?.(s.id) || s;
      const side = s.navigationSide === 'input' ? 'input' : 'output';

      const product =
        side === 'input'
          ? (this.state?.player?.inventory || [])
              .slice()
              .reverse()
              .find(
                /** 模拟背包末尾是最新件，导航须选择可接收该原料的独立输入 Mat。 */
                (id: string) => Object.prototype.hasOwnProperty.call(station.recipe || {}, id),
              )
          : undefined;

      p = this.game?.playerInteractions?.navigationPoint?.(station, side, p, product) || p;
    }

    if (s.kind === 'cashier' && (this.state?.hired || []).includes(s.id)) {
      const radius = this.game?.config?.radius,
        candidate = { x: p.x - 2 * radius, z: p.z };

      if (
        Number.isFinite(radius) &&
        this.game?.isWalkable(candidate.x, candidate.z) &&
        this.game?._insideCashPickupTrigger(candidate, s.id)
      )
        p = candidate;
    }

    this.handlers.move(p.x, p.z);
    this.setMenu(false);
  }

  /** 根据现金、背包和生产链选择下一步普通导航，不注入商品或直接建造。 */
  private guide() {
    const state = this.state;

    if (!state) return;

    if (
      this.game?.levelDefinition?.datasetRoot === 'mm/unity-egypt1201-video' &&
      this.game.levelDefinition.completionStageId === 'video-finale'
    ) {
      const finale = this.options('unlocks').find(
        /** 已开放且付得起的最终地贴优先于拾币和背包处理，导航本身不扣钱或解锁。 */
        (pad: any) =>
          pad.id === 'video-finale' &&
          pad.available &&
          !pad.complete &&
          !pad.unlocked &&
          !state.unlockedStages?.includes(pad.id) &&
          (pad.remaining ?? pad.cost) <= state.money,
      );

      if (finale) {
        this.goTo(finale);

        return;
      }
    }

    const bag = state.player.inventory || [],
      stations = (state.stations || []).filter(
        /* 只在已开放站点中规划经营目标。 */ (s: any) => this.active(s),
      );

    const near = /* 按玩家当前位置比较候选距离，让引导优先处理附近事务。 */ (a: any, b: any) =>
      Math.hypot(a.x - state.player.x, a.z - state.player.z) -
      Math.hypot(b.x - state.player.x, b.z - state.player.z);

    let target: any;

    if (state.cashPickups?.length) {
      const cash = [...state.cashPickups].sort(near)[0];

      target =
        stations.find(
          /* 将落地现金关联回收银站点，保留工作侧与固定员工避让逻辑。 */ (s: any) =>
            s.id === cash.cashierId,
        ) || cash;
    } else if (bag.length) {
      target = stations
        .filter(
          /* 优先寻找能接收当前背包商品且尚未装满的货架。 */ (s: any) =>
            s.kind === 'shelf' && bag.includes(s.product) && s.stock < s.capacity,
        )
        .sort(
          /* 先处理库存更少的货架，再选择路程更近的送货点。 */ (a: any, b: any) =>
            a.stock - b.stock || near(a, b),
        )[0];

      if (!target) {
        const machine = stations.find(
          /* 寻找仍能接收背包原料的加工设施，避免满仓投料无效往返。 */ (s: any) =>
            s.recipe &&
            Object.keys(s.recipe).some(
              /* 确认机器配方中存在背包携带且输入未满的原料。 */ (id) =>
                bag.includes(id) && (s.inputs?.[id] || 0) < s.inputCapacity,
            ),
        );

        if (machine) target = { ...machine, usePoint: machine.inputPoint, navigationSide: 'input' };
      }

      if (!target) {
        this.toast('背包商品暂无接收点，可清空背包后重新采集');

        return;
      }
    } else if (
      stations.some(
        /* 判断当前是否有排队顾客需要人工收银。 */ (s: any) =>
          s.kind === 'cashier' && s.queue?.length,
      )
    )
      target = stations.find(
        /* 选择一个已有队列的收银台作为当前工作目标。 */ (s: any) =>
          s.kind === 'cashier' && s.queue?.length,
      );
    else {
      target = this.options('unlocks').find(
        /* 从已满足前置且支付得起的建设垫中选择可推进的分支。 */ (u: any) =>
          u.available && !u.unlocked && !u.complete && (u.remaining ?? u.cost) <= state.money,
      );

      if (!target)
        target = this.options('hires').find(
          /* 从可雇且支付得起的岗位中选择员工目标。 */ (j: any) =>
            j.available && !j.hired && (j.remaining ?? j.cost) <= state.money,
        );

      if (!target) {
        // 下一处建设尚且付不起时，引导继续推进可用生产链，
        // 避免把缺钱的玩家反复送回无法支付的地贴。
        const source = /* 沿真实生产配方递归查找可取原料或待加工设施，并限制深度避免循环依赖。 */ (
          product: string,
          depth = 0,
        ): any => {
          if (depth > 4) return null;

          const producers = stations
            .filter(
              /* 寻找该商品的已开放生产端，排除作为接收端的货架。 */ (s: any) =>
                s.kind !== 'shelf' && s.product === product,
            )
            .sort(near);

          const ready = producers.find(
            /* 优先使用已有产出的设施，减少不必要的等待。 */ (s: any) => s.stock > 0,
          );

          if (ready) return ready;

          for (const machine of producers.filter(
            /* 仅对具有原料配方的设施继续追溯输入来源。 */ (s: any) => s.recipe,
          )) {
            const needed = Object.keys(machine.recipe).find(
              /* 定位当前加工配方缺少的原料，避免重复补充已经足够的输入。 */ (id) =>
                (machine.inputs?.[id] || 0) < machine.recipe[id],
            );

            if (needed) {
              const ingredient = source(needed, depth + 1);

              if (ingredient) return ingredient;
            }

            if (machine.processing) return machine;
          }

          return (
            producers.find(
              /* 加工暂不可用时回退到可等待再生的田块。 */ (s: any) => s.kind === 'plant',
            ) || null
          );
        };

        const shelves = stations
          .filter(
            /* 优先补足库存偏低的货架，避免已有大量库存的商品挤占引导。 */ (s: any) =>
              s.kind === 'shelf' && s.stock < Math.min(4, s.capacity),
          )
          .sort(
            /* 先比较缺货程度，再比较玩家到货架的路程。 */ (a: any, b: any) =>
              a.stock - b.stock || near(a, b),
          );

        for (const shelf of shelves) {
          target = source(shelf.product);

          if (target) break;
        }

        if (!target)
          target = stations.find(
            /* 没有更紧迫生产任务时以收银台作为可用停留目标。 */ (s: any) => s.kind === 'cashier',
          );
      }
    }

    if (target) {
      this.goTo(target);
      this.toast(target.name ? `前往${target.name}` : `前往拾取${this.currencyName}`);
    } else this.toast('等待作物成熟，或在设施菜单查看可用操作');
  }

  /** 使辅助菜单分类按钮与当前内容一致，避免打开菜单后选中状态滞留。 */
  private activateTab() {
    this.root
      .querySelectorAll('[data-tab]')
      .forEach(
        /* 只给当前辅助分类增加选中样式。 */ (el) =>
          el.classList.toggle('is-active', (el as HTMLElement).dataset.tab === this.tab),
      );
  }

  /** 统一开关辅助菜单，首次显示时刷新内容并同步画布输入阻挡。 */
  private setMenu(open: boolean) {
    this.menuOpen = open;
    this.q('.mm-menu').hidden = !open;

    if (open) {
      this.lastMenu = '';
      this.renderMenu();
    }
  }

  /** 兼容数组或对象形式的经营选项，并把招聘、建设映射到真实模拟接口。 */
  private options(kind: string): any[] {
    const value =
      kind === 'hires'
        ? this.game?.jobs || this.game?.hires
        : kind === 'unlocks'
          ? this.game?.unlocks || this.game?.expansions
          : this.game?.[kind];

    if (Array.isArray(value)) return value;

    if (value && typeof value === 'object') return Object.values(value);

    return [];
  }

  /** 生成辅助设施与经营列表；农田仅保留精确代表点，内容不变时不替换节点。 */
  private renderMenu() {
    if (!this.menuOpen || !this.state) return;

    let html = '';

    if (this.tab === 'stations') {
      const stations = this.state.stations || [];

      const filtered = representativeStations(stations);

      html = filtered
        .map(
          /* 依据设施开放状态和真实库存生成导航行，未解锁目标保持禁用。 */ (s: any) => {
            const active = this.active(s),
              p = productPresentation(this.game, s.product);

            return [
              `<button class="mm-station-row" data-station="`,
              `${this.esc(s.id)}`,
              `" `,
              `${active ? '' : 'disabled'}`,
              `><i class="mm-dot" style="--item-color:`,
              `${p?.color || '#67bb78'}`,
              `">`,
              `${p?.abbr || '店'}`,
              `</i><span><strong>`,
              `${this.esc(s.name)}`,
              `</strong><small>`,
              `${
                active
                  ? s.kind === 'cashier'
                    ? '排队 ' + (s.queue?.length || 0) + ' 位'
                    : s.recipe
                      ? '产出 ' +
                        (s.stock || 0) +
                        ' · ' +
                        Object.entries(s.recipe)
                          .map(
                            /* 把机器配方转为可读原料需求，不在界面中另写配方数量。 */ ([id, n]) =>
                              `${productPresentation(this.game, id).name}×${n}`,
                          )
                          .join(' + ')
                      : '库存 ' + (s.stock || 0) + ' / ' + s.capacity
                  : '等待扩建'
              }`,
              `</small></span><b>`,
              `${active ? '前往 →' : '未解锁'}`,
              `</b></button>`,
            ].join('');
          },
        )
        .join('');
    } else {
      const kind = this.tab === 'unlocks' ? 'unlock' : this.tab === 'upgrades' ? 'upgrade' : 'hire';
      const options = this.options(this.tab);

      html = options.length
        ? options
            .map(
              /* 按真实建设、雇佣或升级状态生成购买行，保留已投入金额和前置限制。 */ (v: any) => {
                const complete =
                  v.complete ||
                  v.owned ||
                  v.hired ||
                  v.unlocked === true ||
                  (v.max && v.level >= v.max);

                const available = v.available !== false && v.active !== false;
                const cost = v.remaining ?? v.cost ?? v.price ?? 0;
                const afford = (this.state.money || 0) >= cost;
                const point = v.usePoint || v;

                return [
                  `<div class="mm-option-row"><div><strong>`,
                  `${this.esc(v.name || v.title || v.id)}`,
                  `</strong><small>`,
                  `${this.esc(v.description || v.desc || '')}`,
                  `${v.level ? ' · 等级 ' + v.level : ''}`,
                  `</small>`,
                  `${v.paid ? `<small>已投入 ${v.paid} / ${v.cost}</small>` : ''}`,
                  `</div><button data-kind="`,
                  `${kind}`,
                  `" data-option="`,
                  `${this.esc(v.id)}`,
                  `" `,
                  `${complete || !available ? 'disabled' : ''}`,
                  ` class="`,
                  `${afford ? 'mm-primary' : ''}`,
                  `">`,
                  `${complete ? '已完成' : !available ? '待解锁' : `${cost} ${this.currencyName}`}`,
                  `</button></div>`,
                ].join('');
              },
            )
            .join('')
        : `<div class="mm-empty">${
            this.tab === 'hires'
              ? '扩建生产线后，可以招募员工协助经营。'
              : '继续营业，解锁更多经营项目。'
          }</div>`;
    }

    if (this.tab === 'upgrades')
      html += `<button class="mm-reset-link" data-cmd="ask-reset">重新开始这一关</button>`;

    if (html !== this.lastMenu) {
      this.q('.mm-menu-content').innerHTML = html;
      this.lastMenu = html;
    }
  }

  /** 接收当前场景的原商品与主人图标；切换资源后使已开升级弹窗在下一次刷新时重绘。 */
  setProductIcons(icons: Record<string, string>) {
    this.productIcons = icons;
    this.lastUpgradeMarkup = '';
  }

  /** 只显示已开放或已完成的提交任务，未解锁目标不占顶部 UI，统计仍保留完整任务集合。 */
  private renderDeliveryTasks(): void {
    const panel = this.q('.mm-delivery-tasks');

    const tasks = (this.game?.deliveryTasks || []).filter(
      /** 未开放任务不提前展示；已完成记录保留，方便玩家核对已交付的目标。 */
      (task: any) => task.available || task.complete,
    );

    panel.hidden = tasks.length === 0;

    const markup = tasks
      .map(
        /** 数字与文字共同表示状态，点击仅导航，真正扣货仍由模拟接触规则负责。 */
        (task: any) => {
          const product = productPresentation(this.game, task.product);
          const icon = this.productIcons[task.product];
          const state = task.complete ? '已完成' : '前往提交';

          return [
            `<button type="button" data-delivery-task="${this.esc(task.id)}"`,
            ` class="mm-delivery-task${task.complete ? ' is-complete' : ''}"`,
            task.available && !task.complete ? '' : ' disabled',
            ` aria-label="${this.esc(task.name)}：${this.esc(product.name)}`,
            `已提交${task.delivered}件，共${task.amount}件，${state}">`,
            icon ? `<img src="${this.esc(icon)}" alt="" draggable="false"/>` : '',
            `<span><b>${this.esc(task.name)}</b><small>${state}</small></span>`,
            `<strong>${task.delivered}/${task.amount}</strong></button>`,
          ].join('');
        },
      )
      .join('');

    if (markup === this.lastDeliveryTaskMarkup) return;

    this.lastDeliveryTaskMarkup = markup;
    this.q('.mm-delivery-task-list').innerHTML = markup;
  }

  /** 常驻显示真实成功周转与各房营业记录，完成状态直接续用存档，不依赖易被覆盖的提示。 */
  private renderClinicGoal(): void {
    const panel = this.q('.mm-clinic-goal');
    const definition = this.game?.levelDefinition?.clinic;
    const clinic = this.state?.clinic;

    const visible =
      !!definition && !!clinic && this.state.unlockedStages?.includes(definition.requiresStage);

    panel.hidden = !visible;

    if (!visible) return;

    const rooms = definition.rooms.map(
      /** 按正式房号查询独立记录，旧档数组顺序不影响房间成功数。 */
      (room: any) =>
        clinic.rooms?.find(
          /** 只读取当前房间，不用总治疗或护理员疲劳轮数代替成功营业。 */
          (entry: any) => entry.id === room.id,
        ),
    );

    const built = rooms.filter(
      /** 支付完成的房间才计入已建数。 */ (room: any) => room?.built,
    ).length;

    const successful = rooms.filter(
      /** 同房至少一次真实收费加清扫后才有成功周转，治疗完成本身不算。 */
      (room: any) => room?.built && room.completedTurnovers > 0,
    ).length;

    const turnovers = Number.isFinite(clinic.turnovers)
      ? Math.max(0, Math.floor(clinic.turnovers))
      : 0;

    const complete = clinic.completed === true;

    const finale =
      this.game.levelDefinition.datasetRoot === 'mm/unity-egypt1201-video' &&
      this.game.levelDefinition.completionStageId === 'video-finale' &&
      this.game.levelDefinition.stages?.find(
        /** 最终目标必须来自正式地贴，而非医馆经营成就。 */ (stage: any) =>
          stage.id === 'video-finale',
      );

    const ended = finale && this.state.unlockedStages?.includes(finale.id);

    const finalePad =
      finale &&
      this.game.unlocks?.find(
        /** 地贴运行状态保留实际投入及前置显隐。 */ (pad: any) => pad.id === finale.id,
      );

    const paid = finale ? Math.min(finale.cost, this.state.expansionPaid?.[finale.id] || 0) : 0;

    const title = finale
      ? ended
        ? '游戏结束'
        : '最终目标 · 区域4'
      : complete
        ? '第3章目标完成'
        : '第3章 · 医馆目标';

    const detail = complete
      ? '可继续接诊经营'
      : built < rooms.length
        ? `已建${built}/${rooms.length}房 · 每房需完成周转`
        : '每房收费并清扫后计入周转';

    const markup = finale
      ? [
          `<strong class="mm-clinic-goal-title">${title}</strong>`,
          `<div class="mm-clinic-goal-counts"><span>已投入<b>`,
          `${ended ? finale.cost : paid}/${finale.cost}</b></span>`,
          `<span>最终目标<b>${finale.cost}金币</b></span></div>`,
          `<small>${
            ended
              ? '区域4已付款完成'
              : finalePad?.available
                ? paid >= finale.cost
                  ? '等待投入金币落地'
                  : '前往区域4，付满后游戏结束'
                : '解锁全部设施和岗位后开放'
          }</small>`,
        ].join('')
      : [
          `<strong class="mm-clinic-goal-title">${title}</strong>`,
          `<div class="mm-clinic-goal-counts"><span>成功周转<b>${turnovers}/12</b></span>`,
          `<span>成功营业房间<b>${successful}/${rooms.length}</b></span></div>`,
          `<small>${detail}</small>`,
        ].join('');

    if (markup === this.lastClinicGoalMarkup) return;

    this.lastClinicGoalMarkup = markup;
    panel.dataset.complete = String(finale ? ended : complete);
    panel.innerHTML = markup;
  }

  /** 玩家看到的金额单位随场景选择，旧店仍使用原有现金文案。 */
  private get currencyName(): string {
    return this.videoEconomy ? '金币' : '现金';
  }

  /** 高背堆只限制外观数量，背篓标签继续显示实际棉花与成品件数。 */
  private updateVideoBag(): void {
    if (!this.videoEconomy) return;

    let label = this.root.querySelector<HTMLDivElement>('.mm-video-bag');

    if (!label) {
      label = document.createElement('div');
      label.className = 'mm-video-bag';
      label.setAttribute('aria-label', '背篓物料');

      label.style.cssText = [
        'position:absolute;left:max(12px,env(safe-area-inset-left));bottom:26px;',
        'padding:7px 11px;border-radius:12px;background:#594526cc;color:#fff8dc;',
        'font:600 14px sans-serif;pointer-events:none;max-width:65vw;',
      ].join('');

      this.root.appendChild(label);
    }

    const counts: Record<string, number> = {};

    for (const item of this.state.player?.inventory || []) counts[item] = (counts[item] || 0) + 1;

    const hidden = !Object.keys(counts).length;

    const text =
      '背篓 ' +
      Object.entries(counts)
        .map(
          /** 商品数读取完整库存，不按可见后背层数推算容量。 */
          ([id, count]) => `${this.game.product(id)?.name || id} ${count}`,
        )
        .join(' · ');

    // 保持实时库存与显隐，但同值帧不重写文本节点，避免后续世界标签投影触发重复布局。
    if (label.hidden !== hidden) label.hidden = hidden;

    if (label.textContent !== text) label.textContent = text;
  }

  /** 把当前经营状态同步到钱数、菜单和弹层，重复帧只更新必要内容。 */
  update(state: any, game: any) {
    this.state = state;
    this.game = game;

    if (!state) return;

    this.renderDeliveryTasks();
    this.renderClinicGoal();
    this.updateVideoBag();

    const money = Math.floor(state.money || 0);

    this.text('money', money >= 10000 ? (money / 10000).toFixed(1) + '万' : money.toLocaleString());
    this.text('bag', `${state.player?.inventory?.length || 0} / ${state.player?.capacity || 3}`);
    this.text('served', state.served || 0);
    this.text('objective', state.objective || '采集、补货、收银，让超市成长');

    const unlocks = this.options('unlocks'),
      count = unlocks.filter(
        /* 统计实际已建分支，避免把可用但未支付的建设当成完成。 */ (v: any) =>
          v.complete || v.unlocked || v.owned,
      ).length;

    const stage = state.stage ?? state.expansionStage ?? state.progression?.stage ?? count;
    const total = state.totalStages ?? state.progression?.totalStages ?? (unlocks.length || 7);

    const percent = state.completed
      ? 100
      : Math.min(
          100,
          Math.round(((typeof stage === 'number' ? stage : count) / Math.max(1, total)) * 100),
        );

    this.text(
      'stage',
      state.stageName ||
        state.progression?.name ||
        `扩建 ${typeof stage === 'number' ? stage : count} / ${total}`,
    );

    this.text('progress', `已建设 ${typeof stage === 'number' ? stage : count} / ${total}`);
    const progressFill = this.q('.mm-progress i') as HTMLElement;
    const progress = this.q('.mm-progress');
    const width = `${percent}%`;
    const progressValue = String(percent);

    if (progressFill.style.width !== width) progressFill.style.width = width;

    if (progress.getAttribute('aria-valuenow') !== progressValue)
      progress.setAttribute('aria-valuenow', progressValue);

    const grouped: any = {};

    for (const id of state.player?.inventory || []) grouped[id] = (grouped[id] || 0) + 1;

    let items = Object.entries(grouped)
      .map(
        /* 将背包中相同商品合并成数量条目，减少辅助列表冗余。 */ ([id, n]) =>
          [
            `<span><i style="--item-color:`,
            `${productPresentation(this.game, id).color}`,
            `"></i>`,
            `${this.esc(productPresentation(this.game, id).name)}`,
            ` <b>×`,
            `${n}`,
            `</b></span>`,
          ].join(''),
      )
      .join('');

    if ((state.player?.inventory?.length || 0) > 0)
      items +=
        '<button class="mm-discard" data-cmd="discard" aria-label="清空背包中的所有商品">清空背包</button>';

    if (this.q('.mm-bag-items').innerHTML !== items) this.q('.mm-bag-items').innerHTML = items;

    this.root.querySelectorAll('[data-product]').forEach(
      /* 按商品生产线的实际开放状态控制辅助商品按钮。 */ (el) => {
        const id = (el as HTMLElement).dataset.product!;

        const unlocked = state.stations?.some(
          /* 确认至少有一个已开放站点提供该商品，避免提前开放导航。 */ (s: any) =>
            s.product === id && this.active(s),
        );

        if ((el as HTMLButtonElement).disabled !== !unlocked)
          (el as HTMLButtonElement).disabled = !unlocked;
      },
    );

    const menuStatus = this.q('.mm-menu-status');

    if (menuStatus) {
      const status = [
        `背包 `,
        `${state.player?.inventory?.length || 0}`,
        ` / `,
        `${state.player?.capacity || 3}`,
        ` · 已接待 `,
        `${state.served || 0}`,
        ` · 已建设 `,
        `${count}`,
        ` / `,
        `${total}`,
      ].join('');

      if (menuStatus.textContent !== status) menuStatus.textContent = status;
    }

    const now = Date.now();

    if (this.upgradesOpen && now - this.lastUpgradeRefresh > 200) {
      this.renderUpgrades();
      this.lastUpgradeRefresh = now;
    }

    if (this.menuOpen && now - this.lastRefresh > 300) {
      this.renderMenu();
      this.lastRefresh = now;
    }

    const overlay = this.q('.mm-overlay');

    if (this.syncVideoFinaleDialog()) return;

    if (this.syncClinicTherapyChoice()) return;

    if (state.paused && overlay.hidden) {
      this.axis.x = this.axis.z = 0;

      this.showDialog(
        [
          `<span class="mm-kicker">休息一下</span><h2>营业已暂停</h2><p>`,
          [`你的超市进度会自动保存在这台设备。</p><div class="mm-dialog-actions">`].join(''),
          `<button data-cmd="continue" class="mm-primary">继续营业</button>`,
          `<button data-cmd="ask-reset">重新开始</button></div>`,
        ].join(''),
      );

      overlay.dataset.kind = 'pause';
    }

    if (!state.paused && overlay.dataset.kind === 'pause') {
      overlay.hidden = true;
      delete overlay.dataset.kind;
    }

    if (state.completed && !this.completedShown && !this.cameraShowcaseActive) {
      this.hideUpgrades();
      this.completedShown = true;

      this.showDialog(
        [
          `<span class="mm-kicker">${game.deliveryTasks?.length ? '补给任务完成' : '第一关完成'}</span>`,
          `<div class="mm-win-medal" aria-hidden="true">★</div>`,
          `<h2>${game.deliveryTasks?.length ? '关卡目标全部达成！' : '第一家超市，圆满营业！'}</h2>`,
          `<p>已接待 <strong>`,
          `${state.served || 0}`,
          `</strong> 位顾客，累计收入 <strong>`,
          `${Math.floor(state.earned || 0)}`,
          [
            `</strong> ${this.currencyName}。你可以继续经营，也可以重新挑战。</p><div class="mm-dialog-actions">`,
          ].join(''),
          `<button data-cmd="dismiss" class="mm-primary">继续经营</button>`,
          `<button data-cmd="ask-reset">重新挑战</button></div>`,
        ].join(''),
      );
    }
  }

  /** 区域四付满后每次载入只自动提示一次，取消重开恢复经营并保留通关记录。 */
  private syncVideoFinaleDialog(): boolean {
    const definition = this.game?.levelDefinition;

    if (
      definition?.datasetRoot !== 'mm/unity-egypt1201-video' ||
      definition.completionStageId !== 'video-finale' ||
      !this.state?.unlockedStages?.includes('video-finale') ||
      !this.state.completed
    )
      return false;

    const overlay = this.q('.mm-overlay');

    if (
      !overlay.hidden &&
      (overlay.dataset.kind === 'video-finale' || this.resetConfirmationStep > 0)
    )
      return true;

    if (this.completedShown) return false;

    this.hideUpgrades();
    this.setMenu(false);

    this.showDialog(
      [
        '<span class="mm-kicker">区域4 · 已完成</span>',
        '<div class="mm-win-medal" aria-hidden="true">★</div>',
        '<h2>游戏结束</h2><p>区域4已付满300金币，全部区域解锁完成。</p>',
        '<div class="mm-dialog-actions"><button data-cmd="ask-reset" class="mm-primary">重新开始</button></div>',
      ].join(''),
    );

    overlay.dataset.kind = 'video-finale';
    this.completedShown = true;

    return true;
  }

  /** 新房付清后必须先选疗法；仅在待选房变化时重建弹窗，保留连续帧的键盘焦点。 */
  private syncClinicTherapyChoice(): boolean {
    const room = this.game?.clinicSystem?.pendingTherapyChoice;
    const overlay = this.q('.mm-overlay');

    if (!room) {
      if (overlay.dataset.kind === 'clinic-therapy') this.closeOverlay();

      return false;
    }

    if (overlay.dataset.kind === 'clinic-therapy' && overlay.dataset.clinicRoom === room.id)
      return true;

    this.hideUpgrades();
    this.setMenu(false);
    const roomNumber = this.esc(String(room.id).match(/\d+$/)?.[0] || room.id);
    const roomId = this.esc(room.id);

    this.showDialog(
      [
        `<h2 id="mm-clinic-therapy-title">为${roomNumber}房选择疗法</h2>`,
        '<div class="mm-clinic-therapy-options">',
        `<button type="button" data-clinic-room="${roomId}" data-therapy="acupuncture">`,
        '针灸疗法</button>',
        `<button type="button" data-clinic-room="${roomId}" data-therapy="mummy">`,
        '木乃伊疗法</button></div>',
      ].join(''),
    );

    overlay.dataset.kind = 'clinic-therapy';
    overlay.dataset.clinicRoom = room.id;
    this.q('.mm-dialog').setAttribute('aria-labelledby', 'mm-clinic-therapy-title');

    return true;
  }

  /** 选择疗法时封住键盘冒泡和退出，并将 Tab 焦点循环限制在两个同等选项内。 */
  private handleClinicTherapyKeydown(event: KeyboardEvent): boolean {
    if (this.q('.mm-overlay').dataset.kind !== 'clinic-therapy') return false;

    event.stopPropagation();

    if (event.key === 'Escape') event.preventDefault();

    if (event.key === 'Tab') {
      const buttons = Array.from(
        this.q('.mm-dialog').querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
      );

      const first = buttons[0],
        last = buttons[buttons.length - 1],
        target = event.target;

      if (event.shiftKey && (target === first || !buttons.includes(target as HTMLButtonElement))) {
        event.preventDefault();
        last?.focus();
      } else if (
        !event.shiftKey &&
        (target === last || !buttons.includes(target as HTMLButtonElement))
      ) {
        event.preventDefault();
        first?.focus();
      }
    }

    return true;
  }

  /** 显示通用弹窗并清空手势轴，将焦点交给弹窗按钮而不修改经营参数。 */
  private showDialog(content: string) {
    const overlay = this.q('.mm-overlay');

    this.resetConfirmationStep = 0;
    overlay.hidden = false;
    delete overlay.dataset.kind;
    delete overlay.dataset.clinicRoom;
    this.q('.mm-dialog')?.removeAttribute?.('aria-labelledby');
    this.q('.mm-dialog-content').innerHTML = content;
    this.axis.x = this.axis.z = 0;

    setTimeout(
      /* 等弹窗内容插入后再聚焦首个按钮，保证键盘可直接操作。 */ () =>
        this.q('.mm-dialog button:not(:disabled)')?.focus(),
      0,
    );
  }

  /** 取消终点重开时恢复经营；按钮与Esc共用关闭入口，真正重置已先清除提示标记。 */
  private closeOverlay() {
    const overlay = this.q('.mm-overlay');

    if (overlay.dataset.kind === 'clinic-therapy' && this.game?.clinicSystem?.pendingTherapyChoice)
      return;

    const fromScenePicker = overlay.dataset.kind === 'scene-picker';

    if (
      this.completedShown &&
      (this.resetConfirmationStep > 0 || overlay.dataset.kind === 'video-finale')
    )
      this.game?.resumeVideoFinale?.();

    this.resetConfirmationStep = 0;
    overlay.hidden = true;
    delete overlay.dataset.kind;
    delete overlay.dataset.clinicRoom;
    this.q('.mm-dialog')?.removeAttribute?.('aria-labelledby');

    if (fromScenePicker) this.q('.mm-scene-launch')?.focus();
  }

  /** 打开设置前关闭其他菜单，保持单一交互层和可预期的返回路径。 */
  private showSettings() {
    this.hideUpgrades();
    this.setMenu(false);

    this.showDialog(
      [
        `<h2>设置</h2><div class="mm-settings-grid"><button data-cmd="menu">`,
        [`设施与建造</button><button data-cmd="upgrade-menu">角色与员工</button>`].join(''),
        `<button data-cmd="map">`,
        `${this.map ? '返回跟随' : '查看全图'}`,
        `</button><button data-cmd="sound" aria-pressed="${this.sound}">`,
        `${this.sound ? '关闭音效' : '开启音效'}`,
        `</button><button data-cmd="music" aria-pressed="${this.music}">`,
        `${this.music ? '关闭背景音乐' : '开启背景音乐'}`,
        `</button><button data-cmd="help">操作帮助</button><button data-cmd="pause">`,
        `暂停营业</button><button data-cmd="ask-reset">重置本关</button>`,
        this.scenePickerButton(true),
        `<button data-cmd="dismiss" class="mm-primary">返回游戏</button></div>`,
      ].join(''),
    );
  }

  /** 两次独立确认均标明当前关卡；取消或切换弹窗会清空阶段，不能直接跳到执行。 */
  private showResetConfirmation(step: 1 | 2) {
    const current = this.handlers.sceneOptions?.find(
      /** 使用统一入口提供的当前关卡名称，不把新店文案写死成第一家超市。 */
      (option) => option.current,
    );

    const title = this.esc(current?.title || '当前关卡');

    this.hideUpgrades();
    this.setMenu(false);

    this.showDialog(
      [
        `<span class="mm-kicker">重置本关 · 第 ${step} 次确认 / 共 2 次</span>`,
        `<h2>${step === 1 ? '要重置' : '确定清除'}「${title}」${step === 1 ? '？' : '的进度？'}</h2>`,
        '<p>将清除本机当前关卡的经营进度，从本关初始状态重新开始。其他关卡进度不受影响。</p>',
        step === 2 ? '<p><strong>清除后无法恢复，请再次确认。</strong></p>' : '',
        '<div class="mm-dialog-actions"><button type="button" data-cmd="dismiss">取消，保留进度</button>',
        step === 1
          ? '<button type="button" data-cmd="confirm-reset" class="mm-primary">继续确认</button>'
          : '<button type="button" data-cmd="reset" class="mm-danger">清除并重新开始</button>',
        '</div>',
      ].join(''),
    );

    this.resetConfirmationStep = step;
  }

  /** 关卡入口直接显示在侧栏；设置里的快捷方式使用同一个选择弹窗。 */
  private scenePickerButton(inSettings = false): string {
    if (!this.handlers.selectScene || (this.handlers.sceneOptions?.length ?? 0) < 2) return '';

    const style = inSettings ? '' : ' class="mm-scene-launch"';

    return (
      `<button type="button"${style} data-cmd="scene-picker" ` +
      `aria-label="切换关卡" aria-haspopup="dialog">关卡</button>`
    );
  }

  /** 关卡列表显示当前店型；打开或取消均不修改运行状态与存档。 */
  private showScenePicker() {
    const choices = this.sceneChoices();

    if (!choices) return;

    this.hideUpgrades();
    this.setMenu(false);

    this.showDialog(
      [
        '<h2>切换关卡</h2>',
        choices,
        '<div class="mm-dialog-actions"><button data-cmd="ask-reset">重置本关</button>',
        '<button data-cmd="dismiss">返回游戏</button></div>',
      ].join(''),
    );

    this.q('.mm-overlay').dataset.kind = 'scene-picker';
  }

  /** 仅在主入口提供多个可选还原场景时显示选择，切换和独立存档仍由场景管理负责。 */
  private sceneChoices(): string {
    const options = this.handlers.sceneOptions;

    if (!this.handlers.selectScene || !options || options.length < 2) return '';

    return [
      '<section class="mm-scene-picker" aria-label="可选关卡">',
      '<p>各关卡经营进度分别保存。</p><div>',
      options
        .map(
          /** 明确标记当前场景并只输出已登记的标识，避免误当成下一关或覆盖其他进度。 */
          (option) =>
            `<button data-scene="${this.esc(option.id)}" ` +
            `${option.current ? 'disabled aria-current="true"' : ''}>` +
            `${this.esc(option.title)}${option.current ? ' · 当前' : ''}</button>`,
        )
        .join(''),
      '</div></section>',
    ].join('');
  }

  /** 展示现有自动采集、加工和收银的操作说明，不创建额外经营入口。 */
  private showHelp() {
    this.showDialog(
      [
        [`<span class="mm-kicker">欢迎来到 MINI MART</span><h2>走近，就能开始工作</h2>`].join(''),
        `<div class="mm-help-grid"><p><b>01 · 采集</b><span>`,
        [`靠近番茄和小麦，成熟原料会自动放进背包。</span></p><p><b>02 · 补货与加工</b><span>`].join(
          '',
        ),
        [
          `把原料送往对应货架，或站到机器投料点；到出料点领取成品。</span></p><p><b>03 · 收银</b><span>`,
        ].join(''),
        [
          `顾客会自己选购商品。站到收银台后方结算，再走近落地${this.currencyName}收钱。</span></p><p><b>04 · 扩建</b><span>`,
        ].join(''),
        [
          `用收入解锁新生产线、升级容量和速度、招聘员工。</span></p></div><p class="mm-help-controls">`,
        ].join(''),
        [
          `电脑：WASD / 方向键，或点击地面<br>手机：按住画面并拖动<br>辅助前往：设置中打开设施列表</p>`,
        ].join(''),
        `<div class="mm-dialog-actions"><button data-cmd="dismiss" `,
        `class="mm-primary">开始营业</button></div>`,
      ].join(''),
    );
  }

  /** 只显示需要注意的经营提示，过滤高频搬运消息并统一自动消退。 */
  toast(text: string) {
    if (!text || /取货|送达|^\+|结账|已满|^欢迎开店|^正在准备|^新的一天| 完成$/.test(text)) return;

    const t = this.q('.mm-toast');

    t.textContent = this.videoEconomy ? text.replace(/现金|纸钞|钞票/g, '金币') : text;
    t.classList.add('is-visible');
    clearTimeout(this.toastTimer);

    this.toastTimer = setTimeout(
      /* 在提示显示结束后移除可见状态，避免长时间遮住游戏画面。 */ () =>
        t.classList.remove('is-visible'),
      2300,
    );
  }

  /** 清除计时器与全局监听并移除 HUD 节点，避免重复挂载造成多次响应。 */
  destroy() {
    clearTimeout(this.toastTimer);
    window.removeEventListener('pointermove', this.joystickMove);
    window.removeEventListener('pointerup', this.joystickEnd);
    window.removeEventListener('pointercancel', this.joystickEnd);
    window.removeEventListener('keydown', this.escape);
    this.root.remove();
    this.style.remove();
  }

  private static css = HUD_CSS;
}
