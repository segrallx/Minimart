/** 顾客气泡仅维护外观引用；状态、图标及耐心计时仍由 WorldLabelOverlay 决定。 */
interface CustomerBubbleEntry {
  el: HTMLElement;
  icon: HTMLImageElement;
  text: Text;
  tail?: HTMLElement;
  bar?: HTMLElement;
  large?: boolean;
  customerBubble?: boolean;
  bubbleLine?: HTMLElement;
}

/** 用 APK 的原白色圆形 Sprite 及手机版的竖排内容建立气泡，保留缓存节点不逐帧重建。 */
export function createCustomerBubble(entry: CustomerBubbleEntry, circleSource: string): void {
  if (entry.customerBubble) return;

  entry.customerBubble = true;
  entry.el.dataset.presentation = 'mobile-customer-bubble';

  entry.el.style.cssText += [
    ';padding:0;background:none;border-radius:50%;box-shadow:none;',
    'border:1px solid white;box-sizing:border-box;position:absolute;',
    'font:400 20px/1 "MiniMart Original",system-ui;color:white;',
    '-webkit-text-stroke:1.4px #151515;paint-order:stroke fill',
  ].join('');

  const line = entry.el.children[0] as HTMLElement;

  entry.bubbleLine = line;

  line.style.cssText = [
    'position:relative;z-index:1;display:flex;flex-direction:column;',
    'align-items:center;justify-content:center;gap:0;width:100%;height:100%;',
    'box-sizing:border-box;padding:2px 0 3px',
  ].join('');

  const background = document.createElement('img');

  background.alt = '';
  background.draggable = false;

  // 缺少圆形资源时不赋空src，避免把当前文档当作背景图片请求。
  if (circleSource) background.src = circleSource;
  else background.removeAttribute('src');

  background.hidden = !circleSource;

  background.style.cssText = [
    'position:absolute;inset:0;width:100%;height:100%;opacity:.702;',
    'pointer-events:none;object-fit:fill',
  ].join('');

  entry.el.insertBefore(background, line);

  if (entry.tail) {
    entry.tail.style.cssText = [
      'position:absolute;bottom:-5px;left:calc(50% - 3px);width:6px;',
      'height:6px;border-radius:50%;background:white',
    ].join('');

    const smallTail = document.createElement('i');

    smallTail.style.cssText = [
      'position:absolute;left:-1px;top:8px;width:4px;height:4px;',
      'border-radius:50%;background:white',
    ].join('');

    entry.tail.appendChild(smallTail);
  }

  if (entry.bar) {
    entry.bar.style.position = 'absolute';
    entry.bar.style.bottom = '2px';
    entry.bar.style.marginTop = '0';
    entry.bar.style.width = '27px';
    entry.bar.style.height = '3px';
    entry.bar.style.zIndex = '2';
  }

  entry.large = undefined;
  syncCustomerBubble(entry, false);
}

/** 只在购物与表情状态切换时调整布局，保持每帧图标、背景和尾点的节点身份稳定。 */
export function syncCustomerBubble(entry: CustomerBubbleEntry, large: boolean): void {
  if (!entry.customerBubble || entry.large === large) return;

  entry.large = large;
  const size = large ? '48px' : '50px';
  const icon = large ? '34px' : '28px';

  entry.el.style.width = entry.el.style.height = size;
  entry.el.style.padding = '0';
  entry.icon.style.width = entry.icon.style.height = icon;
  entry.icon.style.objectFit = 'contain';

  if (entry.bubbleLine) entry.bubbleLine.style.padding = large ? '5px' : '2px 0 3px';
}
