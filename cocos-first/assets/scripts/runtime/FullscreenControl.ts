interface FullscreenDocument extends Document {
  webkitFullscreenElement?: Element;
  webkitFullscreenEnabled?: boolean;
  webkitExitFullscreen?: () => Promise<void> | void;
}
interface FullscreenElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}
interface BrowserOrientation {
  unlock?: () => void;
}

interface AppleNavigator extends Navigator {
  standalone?: boolean;
}

/** 使用现有 dp5 固定入口安装，不让主屏幕书签跟着版本目录过期。 */
export function homeScreenInstallUrl(url: string): string | null {
  const link = new URL(url);

  const stable = link.pathname.match(
    /^(.*\/)releases\/\d{8}T\d{6}Z-[a-f0-9]{12}\/(?:index\.html)?$/,
  );

  if (!stable) return null;

  link.pathname = stable[1];
  link.search = '?home=1';
  link.hash = '';

  return link.href;
}

/** 按浏览器声明的能力选择标准或 WebKit 接口，不因设备型号跳过可用的全屏。 */
function browserFullscreenRequest(root: FullscreenElement, doc: FullscreenDocument) {
  if (typeof root.requestFullscreen === 'function' && doc.fullscreenEnabled !== false) {
    return /** 在原始点击回调内直接发起标准全屏，保留用户手势。 */ () =>
      root.requestFullscreen({ navigationUI: 'hide' });
  }

  if (typeof root.webkitRequestFullscreen === 'function' && doc.webkitFullscreenEnabled !== false) {
    return /** 使用浏览器可用的旧 WebKit 全屏接口，而不是视频专用全屏。 */ () =>
      root.webkitRequestFullscreen?.();
  }

  return null;
}

/** 全屏请求必须沿真实用户点击直接发起，满足 Android Chrome 的手势限制。 */
export class FullscreenControl {
  private readonly button: HTMLButtonElement;
  private enterPending = false;
  private destroyed = false;
  private readonly sync = /* 在浏览器全屏状态变化时刷新按钮，保持文案与实际状态一致。 */ () =>
    this.update();

  /** 建立独立全屏按钮并监听浏览器状态，切换请求保留在真实用户点击链路中。 */
  constructor(
    private toast: (message: string) => void,
    private saveBeforeNavigation: () => void,
  ) {
    this.button = document.createElement('button');
    this.button.id = 'mm-fullscreen';
    this.button.type = 'button';

    this.button.style.cssText = [
      'position:fixed;right:max(12px,env(safe-area-inset-right));',
      'bottom:max(12px,env(safe-area-inset-bottom));z-index:21;width:46px;',
      'height:46px;display:grid;place-items:center;padding:10px;border:0;',
      'border-radius:10px;background:linear-gradient(#bd89f5,#ab77e9);',
      'box-shadow:0 4px 0 #0002,inset 0 2px 0 #ffffff33;color:white;',
      'cursor:pointer;touch-action:manipulation',
    ].join('');

    this.button.innerHTML = [
      '<svg aria-hidden="true" viewBox="0 0 24 24" width="26" height="26" ',
      'fill="none" stroke="currentColor" stroke-width="2.4" ',
      'stroke-linejoin="round"><path d="M9 3H3v6M15 3h6v6M21 15v6h-6M3 ',
      '15v6h6"/></svg>',
    ].join('');

    this.button.addEventListener(
      'click',
      /* 直接响应用户点击请求全屏，满足 Android Chrome 的手势授权要求。 */ () => {
        void this.toggle();
      },
    );

    document.addEventListener('fullscreenchange', this.sync);
    document.addEventListener('webkitfullscreenchange', this.sync);
    document.body.appendChild(this.button);
    this.update();
  }

  /** 根据实际全屏元素更新按钮文案和无障碍状态，不假定请求一定成功。 */
  private update(): void {
    const full = !!(
      document.fullscreenElement || (document as FullscreenDocument).webkitFullscreenElement
    );

    const standalone =
      (navigator as AppleNavigator).standalone === true ||
      window.matchMedia('(display-mode: standalone)').matches;

    const title = full ? '退出全屏' : '进入全屏';

    this.button.hidden = standalone;
    this.button.style.display = standalone ? 'none' : 'grid';
    this.button.setAttribute('aria-label', title);
    this.button.setAttribute('aria-pressed', String(full));
    this.button.title = title;
  }

  /** 释放方向锁，让全屏沿用进入时的设备方向，并继续跟随用户旋转。 */
  private followDeviceOrientation(): void {
    try {
      (screen.orientation as BrowserOrientation)?.unlock?.();
    } catch {
      // 浏览器未提供或拒绝方向接口时，继续沿用浏览器自身的横竖屏适配。
    }
  }

  /** 只有 iOS 在网页全屏不可用时进入安装页；其他平台保留在游戏并显示提示。 */
  private handleUnavailable(): void {
    if (this.destroyed) return;

    const ios =
      /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

    if (!ios) {
      this.toast('当前浏览器无法进入网页全屏。');

      return;
    }

    const install = homeScreenInstallUrl(location.href);

    if (!install) {
      this.toast('在 Safari 中点「分享」→「添加到主屏幕」，再从主屏幕打开。');

      return;
    }

    this.saveBeforeNavigation();
    location.assign(install);
  }

  /** 支持时沿点击链路进入原生全屏，接口缺失或被拒绝时，仅 iOS 跳转到主屏幕安装页。 */
  private async toggle(): Promise<void> {
    if (this.enterPending) return;

    const doc = document as FullscreenDocument;
    const root = document.documentElement as FullscreenElement;

    if (doc.fullscreenElement || doc.webkitFullscreenElement) {
      try {
        if (doc.fullscreenElement) await doc.exitFullscreen();
        else await doc.webkitExitFullscreen?.();
      } catch {
        this.toast('暂时无法退出全屏，请用浏览器的退出全屏操作。');
      }

      this.update();

      return;
    }

    const enter = browserFullscreenRequest(root, doc);

    if (!enter) {
      this.handleUnavailable();

      return;
    }

    this.enterPending = true;

    try {
      const pending = enter();

      if (pending) await pending;
      else
        await new Promise<void>(
          /** 旧 WebKit 不返回 Promise，给原生状态一点时间更新，再处理无响应。 */
          (resolve) => window.setTimeout(resolve, 700),
        );

      if (doc.fullscreenElement || doc.webkitFullscreenElement) this.followDeviceOrientation();
      else this.handleUnavailable();
    } catch {
      this.handleUnavailable();
    } finally {
      this.enterPending = false;

      if (!this.destroyed) this.update();
    }
  }

  /** 移除全屏监听与按钮，避免组件重建后重复响应浏览器事件。 */
  destroy(): void {
    this.destroyed = true;
    document.removeEventListener('fullscreenchange', this.sync);
    document.removeEventListener('webkitfullscreenchange', this.sync);
    this.button.remove();
  }
}
