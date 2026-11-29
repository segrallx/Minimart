interface FullscreenDocument extends Document {
  webkitFullscreenElement?: Element;
  webkitExitFullscreen?: () => Promise<void> | void;
}
interface FullscreenElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}
interface LandscapeOrientation {
  lock?: (orientation: 'landscape') => Promise<void>;
}

/** 全屏请求必须沿真实用户点击直接发起，满足 Android Chrome 的手势限制。 */
export class FullscreenControl {
  private readonly button: HTMLButtonElement;
  private readonly sync = /* 在浏览器全屏状态变化时刷新按钮，保持文案与实际状态一致。 */ () =>
    this.update();

  /** 建立独立全屏按钮并监听浏览器状态，切换请求保留在真实用户点击链路中。 */
  constructor(private toast: (message: string) => void) {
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

    this.button.setAttribute('aria-label', full ? '退出全屏' : '进入全屏');
    this.button.setAttribute('aria-pressed', String(full));
    this.button.title = full ? '退出全屏' : '进入全屏';
  }

  /** 触屏设备全屏后尝试锁定横屏；不支持锁定的浏览器仍允许用户手动横放手机。 */
  private async lockLandscape(): Promise<void> {
    if (!window.matchMedia('(pointer: coarse)').matches) return;

    try {
      await (screen.orientation as LandscapeOrientation)?.lock?.('landscape');
    } catch {
      // Safari 等浏览器可能拒绝锁定方向，保留现有自动横竖屏适配。
    }
  }

  /** 优先调用标准全屏接口并兼容 WebKit，进入后尝试手机横屏；失败提示重试。 */
  private async toggle(): Promise<void> {
    const doc = document as FullscreenDocument;
    const root = document.documentElement as FullscreenElement;

    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (doc.webkitFullscreenElement) await doc.webkitExitFullscreen?.();
      else if (root.requestFullscreen) {
        await root.requestFullscreen({ navigationUI: 'hide' });
        await this.lockLandscape();
      } else if (root.webkitRequestFullscreen) {
        await root.webkitRequestFullscreen();
        await this.lockLandscape();
      } else this.toast('请横放手机；当前浏览器不支持网页全屏，可使用 Android Chrome');
    } catch {
      this.toast('浏览器未进入全屏，请再次点击全屏按钮');
    }

    this.update();
  }

  /** 移除全屏监听与按钮，避免组件重建后重复响应浏览器事件。 */
  destroy(): void {
    document.removeEventListener('fullscreenchange', this.sync);
    document.removeEventListener('webkitfullscreenchange', this.sync);
    this.button.remove();
  }
}
