import { HUD_CASH_ICON, HUD_UPGRADE_ICONS } from './ui/HudAssets';
import { HUD_CSS } from './ui/HudStyles';

/** Cocos 场景的浏览器界面；原素材本地加载，不依赖外部界面框架。 */
export class Hud {
  public axis = { x: 0, z: 0 };
  private handlers: {
    action: (name: string, payload?: any) => void;
    move: (x: number, z: number) => void;
  };
  private root: HTMLElement;
  private style: HTMLStyleElement;
  private state: any;
  private game: any;
  private map = false;
  private sound = true;
  private menuOpen = false;
  private tab = 'stations';
  private lastMenu = '';
  private lastRefresh = 0;
  private completedShown = false;
  private upgradesOpen = false;
  private upgradeCategory = 'workers';
  private lastUpgradeMarkup = '';
  private lastUpgradeRefresh = 0;
  private toastTimer: any;
  private joystickPointer: number | null = null;
  private joystickCenter = { x: 0, y: 0 };
  private joystickMove: (e: PointerEvent) => void;
  private joystickEnd: (e: PointerEvent) => void;
  private escape: (e: KeyboardEvent) => void;
  private static cashIcon = HUD_CASH_ICON;
  private static upgradeIcons = HUD_UPGRADE_ICONS;
  private static products: any = {
    tomato: { name: '番茄', abbr: '茄', color: '#f15d4b', source: 'tomato1' },
    wheat: { name: '小麦', abbr: '麦', color: '#e7b94b', source: 'wheat1' },
    egg: { name: '鸡蛋', abbr: '蛋', color: '#f4e7ba', source: 'chicken1' },
    milk: { name: '牛奶', abbr: '奶', color: '#dceeff', source: 'cow' },
    sauce: { name: '番茄酱', abbr: '酱', color: '#df4938', source: 'blender' },
    flour: { name: '面粉', abbr: '粉', color: '#e7d6ae', source: 'mill' },
    bread: { name: '面包', abbr: '包', color: '#bd7a34', source: 'oven' },
  };

  /** 建立原风格 HUD 与辅助菜单，集中管理点击、键盘焦点和阻挡画布输入的弹层。 */
  constructor(handlers: {
    action: (name: string, payload?: any) => void;
    move: (x: number, z: number) => void;
  }) {
    this.handlers = handlers;
    this.style = document.createElement('style');
    this.style.textContent = Hud.css;
    document.head.appendChild(this.style);
    this.root = document.createElement('div');
    this.root.id = 'mm-hud';

    this.root.innerHTML = [
      `
   <div class="mm-cash" aria-label="现金">`,
      `<img class="mm-bill" aria-hidden="true" src="`,
      `${Hud.cashIcon}`,
      `" /><strong data-v="money">10</strong></div>`,
      `
   <div class="mm-side-tools"><button class="mm-gear" `,
      `data-cmd="settings" aria-label="设置" title="设置">`,
      `<svg viewBox="0 0 48 48" aria-hidden="true">`,
      `<path fill="#f9f7ff" stroke="#272235" stroke-width="2.4" `,
      `stroke-linejoin="round" d="m20 4 8 0 1.1 6 4.1 2.4 5.8-1.8 4 7-4.5 `,
      `4.1v4.6L43 30l-4 7-5.8-1.8-4.1 2.4L28 44h-8l-1.1-6.4-4.1-2.4L9 37l-4-7 `,
      `4.5-3.7v-4.6L5 17.6l4-7 5.8 1.8 4.1-2.4Z"/>`,
      `<circle cx="24" cy="24" r="8" fill="#9d7ada" stroke="#272235" `,
      `stroke-width="2.2"/></svg></button>
   <button class="mm-worker" `,
      [`data-cmd="upgrade-menu" aria-label="角色与员工升级" title="角色与员工升级">`].join(''),
      `<svg viewBox="0 0 54 54" aria-hidden="true">`,
      `<path d="M3 18h23v17H3Z" fill="#6be1cd" stroke="#275d42" `,
      `stroke-width="2"/><path d="M8 5h12v12H8Z" fill="#f7f6d3" `,
      `stroke="#283c30" stroke-width="2"/><path d="M8 17h13l5 7H4Z" `,
      `fill="#4a757a" stroke="#283c30" stroke-width="2"/>`,
      `<circle cx="24" cy="30" r="6" fill="#e777e2" stroke="#41264b" `,
      `stroke-width="1.8"/><path d="m24 36-1 9m0-7-8 1m9-2 6 4m-7 3-6 6m6-6 5 `,
      `5" fill="none" stroke="#41264b" stroke-width="5" `,
      `stroke-linecap="round"/><path d="m24 36-1 9m0-7-8 1m9-2 6 4m-7 3-6 `,
      `6m6-6 5 5" fill="none" stroke="#d76eda" stroke-width="3" `,
      `stroke-linecap="round"/><path d="m39 6-9 13h6v15h8V19h6Z" fill="white" `,
      `stroke="#2c3139" stroke-width="2.4" stroke-linejoin="round"/></svg>`,
      `</button></div>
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
        `靠近设施自动操作；站在白色建造框中投入现金。</p></section>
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
      if (e.code === 'Escape') {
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
    return this.upgradesOpen || this.menuOpen || !this.q('.mm-overlay').hidden;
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

    if (b.dataset.product) {
      const id = b.dataset.product;
      const stations = this.state?.stations || [];
      const carried = (this.state?.player?.inventory || []).includes(id);

      const target = carried
        ? stations.find(
            /* 携带该商品时寻找已开放的对应货架作为送货目标。 */ (s: any) =>
              s.kind === 'shelf' && s.product === id && this.active(s),
          )
        : stations.find(
            /* 空手时寻找该商品的已开放采集设施作为取货目标。 */ (s: any) =>
              s.id === Hud.products[id].source && this.active(s),
          );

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
      this.showDialog(
        [
          [`<span class="mm-kicker">重新开始</span><h2>重新经营第一家超市？</h2><p>`].join(''),
          [`这会清除本机这一关的经营进度。</p><div class="mm-dialog-actions">`].join(''),
          `<button data-cmd="dismiss">保留进度</button>`,
          `<button data-cmd="reset" class="mm-primary">重新开始</button></div>`,
        ].join(''),
      );

      return;
    }

    if (cmd === 'reset') {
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

  /** 由真实升级选项生成卡片，只提供 APK 指定的下一项购买入口，并复用未变化内容。 */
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

    const names: any = {
      player: 'PLAYER',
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
            const first = entries[0],
              ownerActive =
                first.ownerAvailable ??
                first.ownerUnlocked ??
                entries.some(
                  /* 从该主人的可用升级项推断解锁状态，兼容旧选项结构。 */ (v) =>
                    v.available !== false,
                ),
              iconKey = iconKeys[ownerId],
              icon = Hud.upgradeIcons[iconKey],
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
                      (next ? ' ' + cost + '现金' : ''),
                  )}`,
                  `">`,
                  `${
                    maxed
                      ? 'MAX'
                      : next
                        ? `<img src="${Hud.cashIcon}" alt=""/><span>${this.esc(cost)}</span>`
                        : '—'
                  }`,
                  `</button>`,
                ].join('')
              : '';

            return [
              `<article class="mm-upgrade-card `,
              `${ownerActive ? 'is-unlocked' : 'is-locked'}`,
              `" data-upgrade-owner="`,
              `${this.esc(ownerId)}`,
              `"><figure>`,
              `${icon ? `<img class="mm-upgrade-owner-icon" src="${icon}" alt=""/>` : ''}`,
              `<figcaption>`,
              `${this.esc(name)}`,
              `</figcaption></figure><div class="mm-upgrade-stats">`,
              `${rows}`,
              `</div><div class="mm-upgrade-purchase">`,
              `${button}`,
              `</div></article>`,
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

  /** 为设施选择真实工作点；已雇收银时仅使用可走且仍在拾款区内的侧点，避开固定员工。 */
  private goTo(s: any) {
    let p = s.usePoint || s.outputPoint || s;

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

        if (machine) target = { ...machine, usePoint: machine.inputPoint };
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
      this.toast(target.name ? `前往${target.name}` : '前往拾取现金');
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

      const filtered = stations.filter(
        /* 每种农作物只列第一块代表田，避免 wheat11 被末位数字规则误列为重复入口。 */ (s: any) =>
          s.kind !== 'plant' || s.id === 'tomato1' || s.id === 'wheat1',
      );

      html = filtered
        .map(
          /* 依据设施开放状态和真实库存生成导航行，未解锁目标保持禁用。 */ (s: any) => {
            const active = this.active(s),
              p = Hud.products[s.product];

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
                              `${Hud.products[id]?.name || id}×${n}`,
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
                  `${complete ? '已完成' : !available ? '待解锁' : `${cost} 现金`}`,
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

  /** 把当前经营状态同步到钱数、菜单和弹层，重复帧只更新必要内容。 */
  update(state: any, game: any) {
    this.state = state;
    this.game = game;

    if (!state) return;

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
    (this.q('.mm-progress i') as HTMLElement).style.width = `${percent}%`;
    this.q('.mm-progress').setAttribute('aria-valuenow', String(percent));
    const grouped: any = {};

    for (const id of state.player?.inventory || []) grouped[id] = (grouped[id] || 0) + 1;

    let items = Object.entries(grouped)
      .map(
        /* 将背包中相同商品合并成数量条目，减少辅助列表冗余。 */ ([id, n]) =>
          [
            `<span><i style="--item-color:`,
            `${Hud.products[id]?.color || '#bbb'}`,
            `"></i>`,
            `${this.esc(Hud.products[id]?.name || id)}`,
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

        (el as HTMLButtonElement).disabled = !unlocked;
      },
    );

    const menuStatus = this.q('.mm-menu-status');

    if (menuStatus)
      menuStatus.textContent = [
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

    if (state.completed && !this.completedShown) {
      this.hideUpgrades();
      this.completedShown = true;

      this.showDialog(
        [
          `<span class="mm-kicker">第一关完成</span><div class="mm-win-medal" `,
          [`aria-hidden="true">★</div><h2>第一家超市，圆满营业！</h2><p>已接待 <strong>`].join(''),
          `${state.served || 0}`,
          `</strong> 位顾客，累计收入 <strong>`,
          `${Math.floor(state.earned || 0)}`,
          [
            `</strong> 现金。你可以继续经营，也可以重新挑战。</p><div class="mm-dialog-actions">`,
          ].join(''),
          `<button data-cmd="dismiss" class="mm-primary">继续经营</button>`,
          `<button data-cmd="ask-reset">重新挑战</button></div>`,
        ].join(''),
      );
    }
  }

  /** 显示通用弹窗并清空手势轴，将焦点交给弹窗按钮而不修改经营参数。 */
  private showDialog(content: string) {
    const overlay = this.q('.mm-overlay');

    overlay.hidden = false;
    delete overlay.dataset.kind;
    this.q('.mm-dialog-content').innerHTML = content;
    this.axis.x = this.axis.z = 0;

    setTimeout(
      /* 等弹窗内容插入后再聚焦首个按钮，保证键盘可直接操作。 */ () =>
        this.q('.mm-dialog button')?.focus(),
      0,
    );
  }

  /** 隐藏通用弹窗并清除类型标记，避免后续状态误判为暂停弹窗。 */
  private closeOverlay() {
    this.q('.mm-overlay').hidden = true;
    delete this.q('.mm-overlay').dataset.kind;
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
        `</button><button data-cmd="sound">`,
        `${this.sound ? '关闭音效' : '开启音效'}`,
        `</button><button data-cmd="help">操作帮助</button><button data-cmd="pause">`,
        `暂停营业</button><button data-cmd="ask-reset">重新开始</button>`,
        `<button data-cmd="dismiss" class="mm-primary">返回游戏</button></div>`,
      ].join(''),
    );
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
          `顾客会自己选购商品。站到收银台后方结算，再走近落地现金收钱。</span></p><p><b>04 · 扩建</b><span>`,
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

    t.textContent = text;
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
