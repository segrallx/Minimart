/** 在引擎启动和换关时共用同一层进度界面；Editor 预览没有发布外壳时补齐基本样式。 */

const fallbackStyle = [
  'position:fixed;inset:0;z-index:100;display:grid;place-content:center;gap:12px;',
  'padding:24px;text-align:center;background:#e8f0d7;color:#245e36;font:600 16px system-ui;',
].join('');

const loadingMarkup = [
  '<strong>MINI MART</strong><span data-loading-title>正在加载超市</span>',
  '<progress max="100" aria-label="加载进度"></progress>',
  '<span data-loading-stage role="status">正在启动游戏…</span>',
  '<button type="button" data-loading-retry hidden>重新加载</button>',
].join('');

/** 恢复发布页上的外壳；预览页或旧版外壳缺少节点时，补上兼容用的进度界面。 */
function loadingOverlay(): HTMLElement {
  const existing = document.getElementById('mm-loading');

  if (existing?.querySelector('progress')) return existing;

  const overlay = existing || document.createElement('div');

  overlay.id = 'mm-loading';
  overlay.style.cssText = fallbackStyle;
  overlay.dataset.fallback = 'true';
  overlay.innerHTML = loadingMarkup;

  if (!existing) document.body.appendChild(overlay);

  return overlay;
}

/** 打开一次新的加载流程，旧进度不会沿用到下一间店。 */
export function showLoading(title: string, detail: string, percent: number): void {
  const overlay = loadingOverlay();

  overlay.hidden = false;

  if (overlay.dataset.fallback) overlay.style.display = 'grid';

  delete overlay.dataset.failed;
  overlay.querySelector('progress')!.hidden = false;
  overlay.querySelector<HTMLButtonElement>('[data-loading-retry]')!.hidden = true;
  overlay.querySelector('[data-loading-title]')!.textContent = title;
  overlay.querySelector('progress')!.removeAttribute('value');
  updateLoading(detail, percent);
}

/** 只按完成的工作更新刻度；资源总数变化时允许文案更新但进度不倒退。 */
export function updateLoading(detail: string, percent: number): void {
  const overlay = loadingOverlay();
  const bar = overlay.querySelector<HTMLProgressElement>('progress')!;

  bar.value = Math.min(100, Math.max(bar.value, percent));
  overlay.querySelector('[data-loading-stage]')!.textContent = `${detail} · ${bar.value}%`;
}

/** 游戏初始化成功或旧场景恢复后隐藏外壳，不销毁下次切换要复用的 DOM。 */
export function hideLoading(): void {
  const overlay = document.getElementById('mm-loading');

  if (!overlay) return;

  overlay.hidden = true;

  if (overlay.dataset.fallback) overlay.style.display = 'none';
}

/** 首次启动或新关卡初始化失败时结束等待，并提供明确的重试入口。 */
export function failLoading(detail: string): void {
  const overlay = loadingOverlay();
  const retry = overlay.querySelector<HTMLButtonElement>('[data-loading-retry]')!;

  overlay.hidden = false;

  if (overlay.dataset.fallback) overlay.style.display = 'grid';

  overlay.dataset.failed = 'true';
  overlay.querySelector('progress')!.hidden = true;
  overlay.querySelector('[data-loading-stage]')!.textContent = detail;
  retry.hidden = false;
  retry.onclick = /** 按相同关卡地址重试，不重置任何本地存档。 */ () => location.reload();
}

/** 等一帧实际绘制再开始重任务；后台标签页没有动画帧时也不会卡住加载。 */
export function afterLoadingPaint(): Promise<void> {
  return new Promise<void>(
    /** 等待两次帧回调，或由后台标签页兜底计时器继续。 */ (resolve) => {
      const timer = window.setTimeout(resolve, 120);

      requestAnimationFrame(
        /** 给覆盖层至少一次绘制机会，随后清除计时器并继续。 */ () =>
          requestAnimationFrame(
            /** 动画帧和计时器共享同一个完成状态，先结束的一方生效。 */ () => {
              window.clearTimeout(timer);
              resolve();
            },
          ),
      );
    },
  );
}
