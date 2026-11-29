export interface InputAxis {
  x: number;
  z: number;
}

interface InputOptions {
  axis: InputAxis;
  blocked: () => boolean;
  moveTo: (clientX: number, clientY: number) => void;
  zoom: (direction: number) => void;
  pinch?: (distanceRatio: number) => void;
  gestureStart?: () => void;
}

const MOVEMENT_KEYS = new Set([
  'w',
  'a',
  's',
  'd',
  'arrowup',
  'arrowdown',
  'arrowleft',
  'arrowright',
]);

/** 集中管理键盘和触点的生命周期，包含手机转屏、失焦等手势中断。 */
export class InputController {
  readonly keys = new Set<string>();
  private readonly disposers: Array<() => void> = [];
  private pointer: {
    id: number;
    x: number;
    y: number;
    moved: boolean;
  } | null = null;
  private readonly stick: HTMLDivElement;
  private readonly knob: HTMLElement;
  private touches = new Map<
    number,
    {
      x: number;
      y: number;
    }
  >();
  private pinchDistance = 0;
  private pinchConsumed = false;

  /** 建立可中断的键盘、单指摇杆和双指缩放输入，并集中登记监听以便释放。 */
  constructor(
    private canvas: HTMLCanvasElement,
    private options: InputOptions,
  ) {
    this.stick = document.createElement('div');
    this.stick.id = 'mm-touch-stick';
    this.stick.setAttribute('aria-hidden', 'true');

    this.stick.style.cssText = [
      'position:fixed;width:86px;height:86px;transform:translate(-50%,-50%);',
      'border:2px solid #fff8;background:#fff4;border-radius:50%;z-index:9;',
      'pointer-events:none;display:none',
    ].join('');

    this.knob = document.createElement('i');

    this.knob.style.cssText = [
      'display:block;position:absolute;left:24px;top:24px;width:34px;',
      'height:34px;border-radius:50%;background:#fffc;border:2px solid white',
    ].join('');

    this.stick.appendChild(this.knob);
    document.body.appendChild(this.stick);

    this.listen(
      window,
      'keydown',
      /* 仅在未被菜单阻挡且不在文本输入时接收移动键，避免界面操作带动角色。 */ (
        event: KeyboardEvent,
      ) => {
        if (
          options.blocked() ||
          (event.target as HTMLElement)?.closest('input,textarea,[contenteditable=true]')
        )
          return;

        const key = event.key.toLowerCase();

        if (MOVEMENT_KEYS.has(key)) {
          event.preventDefault();
          this.keys.add(key);
        }
      },
    );

    this.listen(
      window,
      'keyup',
      /* 松键时立即清除方向状态，避免人物在释放按键后继续移动。 */ (event: KeyboardEvent) =>
        this.keys.delete(event.key.toLowerCase()),
    );

    this.listen(
      canvas,
      'pointerdown',
      /* 把指针按下交给统一手势起点处理，保持鼠标与触摸入口一致。 */ (event: PointerEvent) =>
        this.begin(event),
    );

    this.listen(
      canvas,
      'pointermove',
      /* 把指针位移交给当前手势处理，按状态区分移动与双指缩放。 */ (event: PointerEvent) =>
        this.move(event),
    );

    this.listen(
      canvas,
      'pointerup',
      /* 在指针松开时结束手势，仅允许未拖动的单点触发地面寻路。 */ (event: PointerEvent) =>
        this.end(event),
    );

    this.listen(
      canvas,
      'pointercancel',
      /* 系统取消指针时清空手势，避免手机中断留下持续移动。 */ () => this.cancel(),
    );

    this.listen(
      canvas,
      'lostpointercapture',
      /* 丢失指针捕获时取消相关手势，避免浏览器接管后保留旧摇杆状态。 */ (event: PointerEvent) => {
        if (this.pointer?.id === event.pointerId || this.touches.has(event.pointerId))
          this.cancel();
      },
    );

    this.listen(
      canvas,
      'wheel',
      /* 阻止页面滚动并在允许交互时转发滚轮缩放，不让菜单滚动改变镜头。 */ (event: WheelEvent) => {
        event.preventDefault();

        if (!options.blocked()) options.zoom(Math.sign(event.deltaY));
      },
      { passive: false },
    );

    for (const event of ['blur', 'resize', 'orientationchange', 'pagehide']) {
      this.listen(
        window,
        event,
        /* 窗口失焦、尺寸改变、转屏或离页时中断手势，防止旧坐标继续驱动移动。 */ () =>
          this.cancel(),
      );
    }

    this.listen(
      document,
      'visibilitychange',
      /* 页面进入后台时清空输入，恢复前台后要求新的用户手势。 */ () => {
        if (document.hidden) this.cancel();
      },
    );
  }

  /** 统一登记事件监听及对应移除操作，保证输入模块可以完整销毁。 */
  private listen(
    target: EventTarget,
    type: string,
    callback: any,
    options?: AddEventListenerOptions,
  ): void {
    target.addEventListener(type, callback, options);

    this.disposers.push(
      /* 销毁时移除本次登记的具体监听，保留其他模块的浏览器事件。 */ () =>
        target.removeEventListener(type, callback, options),
    );
  }

  /** 开始单指摇杆或消费双指缩放；进入缩放时清空移动轴并取消旧寻路。 */
  private begin(event: PointerEvent): void {
    if (event.button !== 0 || this.options.blocked()) return;

    if (event.pointerType === 'touch') {
      this.touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      this.canvas.setPointerCapture(event.pointerId);

      if (this.touches.size >= 2) {
        this.pinchConsumed = true;
        this.pinchDistance = this.touchDistance();
        this.pointer = null;
        this.options.axis.x = this.options.axis.z = 0;
        this.stick.style.display = 'none';
        this.knob.style.transform = '';
        this.options.gestureStart?.();

        return;
      }
    }

    if (this.pointer || this.pinchConsumed) return;

    this.pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    this.canvas.setPointerCapture(event.pointerId);
    this.stick.style.left = `${event.clientX}px`;
    this.stick.style.top = `${event.clientY}px`;
    this.stick.style.display = 'block';
  }

  /** 更新当前手势，按双指距离缩放或归一化摇杆位移；被菜单遮挡时立即取消。 */
  private move(event: PointerEvent): void {
    if (this.touches.has(event.pointerId)) {
      this.touches.set(event.pointerId, { x: event.clientX, y: event.clientY });

      if (this.pinchConsumed) {
        if (this.options.blocked()) {
          this.cancel();

          return;
        }

        const distance = this.touchDistance();

        if (distance > 0 && this.pinchDistance > 0)
          this.options.pinch?.(distance / this.pinchDistance);

        this.pinchDistance = distance;

        return;
      }
    }

    if (!this.pointer || this.pointer.id !== event.pointerId) return;

    if (this.options.blocked()) {
      this.cancel();

      return;
    }

    const dx = event.clientX - this.pointer.x;
    const dy = event.clientY - this.pointer.y;
    const length = Math.hypot(dx, dy);

    if (length > 5) this.pointer.moved = true;

    if (!this.pointer.moved) return;

    const scale = Math.min(1, 42 / (length || 1));

    this.options.axis.x = (dx * scale) / 42;
    this.options.axis.z = (-dy * scale) / 42;
    this.knob.style.transform = `translate(${dx * scale}px,${dy * scale}px)`;
  }

  /** 结束单指点击或双指缩放，缩放使用过的触点不再误触地面寻路。 */
  private end(event: PointerEvent): void {
    if (this.pinchConsumed) {
      this.touches.delete(event.pointerId);

      if (this.canvas.hasPointerCapture(event.pointerId))
        this.canvas.releasePointerCapture(event.pointerId);

      if (!this.touches.size) this.cancel();

      return;
    }

    if (!this.pointer || this.pointer.id !== event.pointerId) return;

    const clicked = !this.pointer.moved;

    this.cancel(false);

    if (clicked && !this.options.blocked()) this.options.moveTo(event.clientX, event.clientY);
  }

  /** 清空触点、捕获、摇杆和可选键盘状态，统一处理松手与系统中断。 */
  cancel(clearKeys = true): void {
    const id = this.pointer?.id;
    const ids = new Set(this.touches.keys());

    if (id !== undefined) ids.add(id);

    this.pointer = null;
    this.touches.clear();
    this.pinchDistance = 0;
    this.pinchConsumed = false;

    if (clearKeys) this.keys.clear();

    this.options.axis.x = this.options.axis.z = 0;
    this.stick.style.display = 'none';
    this.knob.style.transform = '';

    for (const pointerId of ids)
      if (this.canvas.hasPointerCapture(pointerId)) this.canvas.releasePointerCapture(pointerId);
  }

  /** 计算两指之间的当前距离，触点不足时返回零以停止缩放计算。 */
  private touchDistance(): number {
    const [a, b] = Array.from(this.touches.values());

    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }

  /** 把键盘与摇杆合成屏幕方向；界面阻挡时先取消残留输入。 */
  screenAxis(): InputAxis {
    if (this.options.blocked()) this.cancel();

    return {
      x:
        Number(this.keys.has('d') || this.keys.has('arrowright')) -
        Number(this.keys.has('a') || this.keys.has('arrowleft')) +
        this.options.axis.x,
      z:
        Number(this.keys.has('w') || this.keys.has('arrowup')) -
        Number(this.keys.has('s') || this.keys.has('arrowdown')) +
        this.options.axis.z,
    };
  }

  /** 取消当前手势后释放全部监听和摇杆节点，避免重建时残留控制层。 */
  destroy(): void {
    this.cancel();

    this.disposers.forEach(
      /* 逐一调用登记的解绑函数，确保全局输入监听不泄漏。 */ (dispose) => dispose(),
    );

    this.stick.remove();
  }
}
