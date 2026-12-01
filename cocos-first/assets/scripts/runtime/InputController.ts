export interface InputAxis {
  x: number;
  z: number;
}

interface InputOptions {
  axis: InputAxis;
  blocked: () => boolean;
  suspended?: () => boolean;
  moveTo: (clientX: number, clientY: number) => void;
  zoom: (direction: number) => void;
  pinch?: (distanceRatio: number) => void;
  gestureStart?: () => void;
  orbit?: (deltaX: number, deltaY: number) => void;
  orbitStart?: () => void;
  resetOrbit?: () => void;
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

const MOVEMENT_CODES: Record<string, string> = {
  KeyW: 'w',
  KeyA: 'a',
  KeyS: 's',
  KeyD: 'd',
  ArrowUp: 'arrowup',
  ArrowDown: 'arrowdown',
  ArrowLeft: 'arrowleft',
  ArrowRight: 'arrowright',
};

/** 优先识别物理键位，使中文输入法的 Process 和布局切换不会丢失按下、松开配对。 */
function movementKey(event: KeyboardEvent): string | null {
  const key = MOVEMENT_CODES[event.code] || event.key?.toLowerCase();

  return MOVEMENT_KEYS.has(key) ? key : null;
}

/** 默认单指浮动摇杆优先，显式视角模式才转镜，并集中处理系统手势中断。 */
export class InputController {
  readonly keys = new Set<string>();
  private readonly disposers: Array<() => void> = [];
  private pointer: {
    id: number;
    x: number;
    y: number;
    lastX: number;
    lastY: number;
    moved: boolean;
  } | null = null;
  private readonly stick: HTMLDivElement;
  private readonly knob: HTMLElement;
  private readonly viewButton: HTMLButtonElement;
  private readonly resetButton: HTMLButtonElement;
  private viewMode = false;
  private touches = new Map<number, { x: number; y: number }>();
  private pinchDistance = 0;
  private pinchConsumed = false;

  /** 建立默认浮动摇杆和独立视角开关，按钮不属于画布触点，不穿透成移动或转镜。 */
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
    this.viewButton = document.createElement('button');
    this.viewButton.id = 'mm-camera-mode';
    this.viewButton.type = 'button';
    this.viewButton.textContent = '视角';

    this.viewButton.style.cssText = [
      'position:fixed;right:max(12px,env(safe-area-inset-right));',
      'bottom:max(76px,calc(env(safe-area-inset-bottom) + 76px));',
      'z-index:19;width:64px;height:46px;box-sizing:border-box;border:2px solid #ffffffa6;',
      'border-radius:10px;background:#9b65db;color:white;font:bold 15px sans-serif;',
      'box-shadow:0 3px 0 #0002;cursor:pointer;touch-action:manipulation',
    ].join('');

    this.resetButton = document.createElement('button');
    this.resetButton.id = 'mm-camera-reset';
    this.resetButton.type = 'button';
    this.resetButton.textContent = '恢复默认视角';
    this.resetButton.setAttribute('aria-label', '恢复编辑器默认镜头朝向，保留当前缩放');

    this.resetButton.style.cssText = [
      'position:fixed;right:max(88px,calc(env(safe-area-inset-right) + 88px));',
      'bottom:max(76px,calc(env(safe-area-inset-bottom) + 76px));',
      'z-index:19;width:124px;height:46px;box-sizing:border-box;border:2px solid #ffffffa6;',
      'border-radius:10px;background:#6c4d98;color:white;font:bold 14px sans-serif;',
      'box-shadow:0 3px 0 #0002;cursor:pointer;touch-action:manipulation;display:none',
    ].join('');

    document.body.appendChild(this.viewButton);
    document.body.appendChild(this.resetButton);
    this.setViewMode(false);

    this.listen(
      this.viewButton,
      'click',
      /* 仅由明确按钮切换单指语义，避免移动和调视角竞争同一手势。 */ (event: PointerEvent) => {
        this.consume(event);
        this.setViewMode(!this.viewMode);
      },
    );

    this.listen(
      this.resetButton,
      'click',
      /* 显式恢复作者默认姿态，缩放和关卡布局不受影响。 */ (event: PointerEvent) => {
        this.consume(event);

        if (!this.options.blocked()) {
          this.cancel();
          this.options.resetOrbit?.();
        }
      },
    );

    this.listen(
      window,
      'keydown',
      /* 菜单、文本输入和浏览器组合快捷键不移动；中文输入法仍按物理 WASD 识别。 */ (
        event: KeyboardEvent,
      ) => {
        if (
          (options.blocked() && !options.suspended?.()) ||
          event.ctrlKey ||
          event.metaKey ||
          event.altKey ||
          (event.target as HTMLElement)?.closest?.(
            'input,textarea,select,[contenteditable]:not([contenteditable="false"])',
          )
        )
          return;

        const key = movementKey(event);

        if (key) {
          event.preventDefault();
          this.keys.add(key);
        }
      },
    );

    this.listen(
      window,
      'keyup',
      /* 松开始终按同一物理键清理，即使输入法或菜单状态在按住期间改变也不粘键。 */ (
        event: KeyboardEvent,
      ) => {
        const key = movementKey(event);

        if (key) this.keys.delete(key);
      },
    );

    this.listen(
      canvas,
      'pointerdown',
      /* 按下准备当前模式的单指手势，拖动后才产生移动或转镜。 */ (event: PointerEvent) =>
        this.begin(event),
    );

    this.listen(
      canvas,
      'pointermove',
      /* 按模式和画布触点数量区分移动、转镜与缩放。 */ (event: PointerEvent) => this.move(event),
    );

    this.listen(
      canvas,
      'pointerup',
      /* 未拖动的单点才能寻路，缩放使用过的触点全部消费。 */ (event: PointerEvent) =>
        this.end(event),
    );

    this.listen(
      canvas,
      'pointercancel',
      /* 系统接管触摸时清空全部手势，要求重新按下。 */ () => this.cancel(),
    );

    this.listen(
      canvas,
      'lostpointercapture',
      /* 非主动释放的捕获丢失会中断相机手势。 */ (event: PointerEvent) => {
        if (this.pointer?.id === event.pointerId || this.touches.has(event.pointerId))
          this.cancel();
      },
    );

    this.listen(
      canvas,
      'wheel',
      /* 页面不滚动；仅在无菜单阻挡时调整游戏镜头缩放。 */ (event: WheelEvent) => {
        event.preventDefault();

        if (!options.blocked()) options.zoom(Math.sign(event.deltaY));
      },
      { passive: false },
    );

    for (const event of ['blur', 'resize', 'orientationchange', 'pagehide']) {
      this.listen(
        window,
        event,
        /* 旧视口坐标和后台触点全部失效，避免恢复时轴粘住。 */ () => this.cancel(),
      );
    }

    this.listen(
      document,
      'visibilitychange',
      /* 切后台时释放键盘、摇杆和捕获，恢复后需新输入。 */ () => {
        if (document.hidden) this.cancel();
      },
    );
  }

  /** 统一保存解绑动作，销毁后不会残留全局输入监听。 */
  private listen(
    target: EventTarget,
    type: string,
    callback: any,
    options?: AddEventListenerOptions,
  ): void {
    target.addEventListener(type, callback, options);

    this.disposers.push(
      /* 只移除本控制器登记的监听，保留其他 UI 的处理。 */ () =>
        target.removeEventListener(type, callback, options),
    );
  }

  /** 视角按钮属于独立 UI，阻止默认行为与冒泡，确保不会穿透成画布手势。 */
  private consume(event: PointerEvent): void {
    event.preventDefault();
    event.stopPropagation();
  }

  /** 明确切换单指作用并消费正在进行的手势，不让旧按下在新模式中变成点击。 */
  setViewMode(enabled: boolean): void {
    if (this.options.blocked() && enabled) return;

    this.cancel();
    this.viewMode = enabled;
    this.viewButton.textContent = enabled ? '视角中' : '视角';

    this.viewButton.setAttribute(
      'aria-label',
      enabled ? '视角模式已开启，点击返回单指移动' : '开启视角模式，拖动调整镜头',
    );

    this.viewButton.setAttribute('aria-pressed', String(enabled));
    this.viewButton.style.background = enabled ? '#6942a3' : '#9b65db';
    this.resetButton.style.display = enabled ? 'block' : 'none';
  }

  /** 单指默认浮动摇杆，视角模式准备转镜；画布两指进入缩放并消费旧单指手势。 */
  private begin(event: PointerEvent): void {
    if (event.button !== 0 || this.options.blocked()) return;

    event.preventDefault();

    if (event.pointerType === 'touch') {
      this.touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      this.canvas.setPointerCapture(event.pointerId);

      if (this.touches.size >= 2) {
        const starting = !this.pinchConsumed;

        this.pinchConsumed = true;
        this.pinchDistance = this.touchDistance();
        this.pointer = null;
        this.options.axis.x = this.options.axis.z = 0;
        this.stick.style.display = 'none';
        this.knob.style.transform = '';

        if (starting) this.options.gestureStart?.();

        return;
      }
    }

    if (this.pointer || this.pinchConsumed) return;

    this.pointer = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      moved: false,
    };

    this.canvas.setPointerCapture(event.pointerId);

    if (!this.viewMode) {
      this.stick.style.left = `${event.clientX}px`;
      this.stick.style.top = `${event.clientY}px`;
      this.stick.style.display = 'block';
    }
  }

  /** 越过轻点阈值才启动相机拖动；已消费的缩放指针不会退化为转镜或寻路。 */
  private move(event: PointerEvent): void {
    if (this.options.blocked()) {
      this.cancel();

      return;
    }

    if (this.touches.has(event.pointerId)) {
      this.touches.set(event.pointerId, { x: event.clientX, y: event.clientY });

      if (this.pinchConsumed) {
        const distance = this.touchDistance();

        if (distance > 0 && this.pinchDistance > 0)
          this.options.pinch?.(distance / this.pinchDistance);

        this.pinchDistance = distance;

        return;
      }
    }

    if (!this.pointer || this.pointer.id !== event.pointerId) return;

    const dx = event.clientX - this.pointer.lastX;
    const dy = event.clientY - this.pointer.lastY;

    if (!this.pointer.moved) {
      if (Math.hypot(event.clientX - this.pointer.x, event.clientY - this.pointer.y) <= 5) return;

      this.pointer.moved = true;

      if (this.viewMode) this.options.orbitStart?.();
    }

    if (this.viewMode) {
      this.options.orbit?.(dx, dy);
      this.pointer.lastX = event.clientX;
      this.pointer.lastY = event.clientY;
    } else {
      const fromX = event.clientX - this.pointer.x;
      const fromY = event.clientY - this.pointer.y;
      const length = Math.hypot(fromX, fromY);
      const scale = Math.min(1, 42 / (length || 1));

      this.options.axis.x = (fromX * scale) / 42;
      this.options.axis.z = (-fromY * scale) / 42;
      this.knob.style.transform = `translate(${fromX * scale}px,${fromY * scale}px)`;
    }
  }

  /** 缩放成员改变时重建距离基线；全部松手之前不恢复轻点或单指转镜。 */
  private end(event: PointerEvent): void {
    if (this.pinchConsumed) {
      this.touches.delete(event.pointerId);
      this.pinchDistance = this.touchDistance();

      if (this.canvas.hasPointerCapture(event.pointerId))
        this.canvas.releasePointerCapture(event.pointerId);

      if (!this.touches.size) {
        this.pinchConsumed = false;
        this.pinchDistance = 0;
      }

      return;
    }

    if (!this.pointer || this.pointer.id !== event.pointerId) return;

    const clicked = !this.pointer.moved && !this.viewMode;

    this.cancel(false);

    if (clicked && !this.options.blocked()) this.options.moveTo(event.clientX, event.clientY);
  }

  /** 中断时先清身份再释放捕获，键盘、画布和摇杆均不会留下旧方向或点击。 */
  cancel(clearKeys = true): void {
    const ids = new Set(this.touches.keys());

    if (this.pointer) ids.add(this.pointer.id);

    this.pointer = null;
    this.touches.clear();
    this.pinchDistance = 0;
    this.pinchConsumed = false;

    if (clearKeys) this.keys.clear();

    this.options.axis.x = this.options.axis.z = 0;
    this.stick.style.display = 'none';
    this.knob.style.transform = '';

    for (const id of Array.from(ids))
      if (this.canvas.hasPointerCapture(id)) this.canvas.releasePointerCapture(id);
  }

  /** 固定使用最早两只画布触点；不足两指时返回零，不在抬手后产生缩放跳变。 */
  private touchDistance(): number {
    const [a, b] = Array.from(this.touches.values());

    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }

  /** 菜单阻挡时统一取消；其余情况把浮动摇杆与键盘合成屏幕方向。 */
  screenAxis(): InputAxis {
    const blocked = this.options.blocked();

    // 教程镜头仅暂停输出，保留仍按住的物理键；菜单、失焦和系统中断仍完全清空。
    if (blocked) this.cancel(!this.options.suspended?.());

    const opacity = blocked ? '0.45' : '1';

    for (const button of [this.viewButton, this.resetButton]) {
      if (button.disabled !== blocked) button.disabled = blocked;

      if (button.style.opacity !== opacity) button.style.opacity = opacity;
    }

    if (blocked) return { x: 0, z: 0 };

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

  /** 销毁时释放所有捕获与监听，移除摇杆和视角按钮而不影响其他界面。 */
  destroy(): void {
    this.cancel();
    this.disposers.forEach(/* 逐一解除本实例登记的事件监听。 */ (dispose) => dispose());
    this.stick.remove();
    this.viewButton.remove();
    this.resetButton.remove();
  }
}
