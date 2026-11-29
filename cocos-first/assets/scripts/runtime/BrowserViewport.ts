import { screen as engineScreen, settings, SettingsCategory, Size } from 'cc';

/** 同步桌面源码预览的子画框与真实渲染窗，已构建的原生铺屏路径不额外干预。 */
export function bindBrowserViewport(): () => void {
  if (settings.querySettings(SettingsCategory.SCREEN, 'exactFitScreen') !== false) {
    return /** 原生铺屏由引擎维护，无需安装或释放额外监听。 */ () => {};
  }

  const frame = document.getElementById('GameDiv');
  const canvas = document.getElementById('GameCanvas') as HTMLCanvasElement | null;
  let synchronized = false;
  let previousWidth = 0;
  let previousHeight = 0;
  let ratioQuery: MediaQueryList | null = null;
  let destroyed = false;

  /** 首次必须调用公开窗口 setter；DOM 推导出的 getter 正确不代表 RenderWindow 已同步。 */
  function sync(): void {
    // 引擎的全屏检测包含 WebKit 等浏览器前缀；F11 未进入 DOM 全屏时仍属于可设置子画框。
    if (destroyed || !frame || engineScreen.fullScreen()) return;

    const ratio = engineScreen.devicePixelRatio;
    const cssWidth = Math.max(1, window.innerWidth);
    const cssHeight = Math.max(1, window.innerHeight);
    const width = cssWidth * ratio;
    const height = cssHeight * ratio;

    const inlineMatches =
      frame.style.width === `${cssWidth}px` && frame.style.height === `${cssHeight}px`;

    const canvasMatches = canvas?.width === width && canvas.height === height;

    if (
      synchronized &&
      previousWidth === width &&
      previousHeight === height &&
      inlineMatches &&
      canvasMatches
    )
      return;

    // 此 setter 使 ScreenAdapter 发出原生尺寸事件，View 才会调整 RenderWindow 和关联相机。
    engineScreen.windowSize = new Size(width, height);
    synchronized = true;
    previousWidth = width;
    previousHeight = height;
  }

  /** 解绑旧的分辨率查询，避免换屏后重复响应或在组件销毁后保留回调。 */
  function clearRatioQuery(): void {
    if (!ratioQuery) return;

    if (ratioQuery.removeEventListener) ratioQuery.removeEventListener('change', ratioChanged);
    else ratioQuery.removeListener(ratioChanged);

    ratioQuery = null;
  }

  /** 使用浏览器原始 DPR 监视换屏，实际物理尺寸仍采用引擎限制后的 DPR。 */
  function watchRatio(): void {
    clearRatioQuery();

    if (destroyed || typeof window.matchMedia !== 'function') return;

    ratioQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);

    if (ratioQuery.addEventListener) ratioQuery.addEventListener('change', ratioChanged);
    else ratioQuery.addListener(ratioChanged);
  }

  /** 重新订阅当前显示器的 DPR，同时同步实际物理画布；不监听引擎尺寸事件以避免递归。 */
  function ratioChanged(): void {
    sync();
    watchRatio();
  }

  window.addEventListener('resize', sync);
  document.addEventListener('fullscreenchange', sync);
  document.addEventListener('webkitfullscreenchange', sync);
  watchRatio();
  sync();

  return /** 切店或组件销毁后撤销全部浏览器监听，不保留上一店铺的尺寸状态。 */ () => {
    destroyed = true;
    window.removeEventListener('resize', sync);
    document.removeEventListener('fullscreenchange', sync);
    document.removeEventListener('webkitfullscreenchange', sync);
    clearRatioQuery();
  };
}
