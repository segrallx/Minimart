'use strict';

const model = require('../model.cjs');
const MIN_ZOOM = 0.04;
const MAX_ZOOM = 1.6;
const DRAG_THRESHOLD = 4;

/** 鼠标图编辑只改变局部草稿；世界地贴坐标、存档和真实场景均由主进程显式应用。 */
class GraphInteraction {
  /** 把图编辑控制器绑定到固定视口，动态卡片与线路不各自注册监听。 */
  constructor(host) {
    this.host = host;
    this.pointer = null;
    this.selectedEdge = null;
    this.connectionSource = null;
    this.suppressClickUntil = 0;
    this.bind();
  }

  /** 统一监听滚轮、指针与删除键，推演和只读状态由每次操作即时判断。 */
  bind() {
    const host = this.host;
    const viewport = host.find('#graph-viewport');

    host.listen(
      viewport,
      'wheel',
      /** 滚轮始终缩放图形而不滚动面板，光标所在图坐标保持不变。 */
      (event) => this.wheel(event),
      { passive: false },
    );

    for (const type of ['mousedown', 'auxclick']) {
      host.listen(
        viewport,
        type,
        /** 中键仅用于平移，禁止浏览器自动滚动、打开链接或生成其他辅助点击行为。 */
        (event) => {
          if (event.button !== 1) return;

          event.preventDefault();
          event.stopPropagation();
        },
      );
    }

    host.listen(
      viewport,
      'pointerdown',
      /** 按下只记录意图，越过阈值才作为拖动。 */ (event) => this.pointerDown(event),
    );

    host.listen(
      viewport,
      'pointermove',
      /** 拖动时更新局部预览，不发送 Editor 消息。 */ (event) => this.pointerMove(event),
    );

    host.listen(
      viewport,
      'pointerup',
      /** 松手后才提交图位置或依赖到草稿。 */ (event) => this.pointerUp(event),
    );

    host.listen(
      viewport,
      'pointercancel',
      /** 系统取消手势时恢复原显示，不提交半次拖动。 */ () => this.cancelPointer(),
    );

    host.listen(
      host.root,
      'keydown',
      /** 删除键仅作用于图中选中的依赖，不截获表单文字编辑或教程模块。 */
      (event) => this.keyDown(event),
    );
  }

  /** 将浏览器客户区坐标转换为未缩放的逻辑画布位置。 */
  graphPoint(clientX, clientY) {
    const viewport = this.host.find('#graph-viewport');
    const bounds = viewport.getBoundingClientRect();

    return {
      x: (clientX - bounds.left + viewport.scrollLeft) / this.host.zoom,
      y: (clientY - bounds.top + viewport.scrollTop) / this.host.zoom,
    };
  }

  /** 围绕明确的客户区锚点缩放，不假定画布从屏幕原点开始。 */
  zoomAt(value, clientX, clientY) {
    const host = this.host;
    const viewport = host.find('#graph-viewport');
    const bounds = viewport.getBoundingClientRect();
    const anchor = this.graphPoint(clientX, clientY);

    host.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, value));
    host.updateGraphScale();
    viewport.scrollLeft = anchor.x * host.zoom - (clientX - bounds.left);
    viewport.scrollTop = anchor.y * host.zoom - (clientY - bounds.top);

    // 中键尚未松开时同步新的滚动锚点，后续拖动不能跳回缩放前的位置。
    if (this.pointer?.kind === 'pan') {
      Object.assign(this.pointer, {
        clientX,
        clientY,
        scrollLeft: viewport.scrollLeft,
        scrollTop: viewport.scrollTop,
      });
    }
  }

  /** 将像素、行或整页滚轮统一为温和的指数缩放，并阻止浏览器默认滚动。 */
  wheel(event) {
    if (!this.host.draft || this.host.view !== 'graph') return;

    event.preventDefault();
    event.stopPropagation();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 300 : 1;
    const distance = Math.max(-500, Math.min(500, event.deltaY * unit));

    this.zoomAt(this.host.zoom * Math.exp(-distance * 0.0015), event.clientX, event.clientY);
  }

  /** 取得当前连线类型；合法 OR 回边可由用户显式连出，再由模型检查真实可达性。 */
  connectionKind() {
    return this.host.find('#connection-kind').value === 'any' ? 'any' : 'all';
  }

  /** 中键优先平移视图，左键才按编辑权限处理节点和端口；按下均不改配置。 */
  pointerDown(event) {
    const host = this.host;

    if (host.view !== 'graph') return;

    const viewport = host.find('#graph-viewport');

    if (event.button === 1) {
      event.preventDefault();
      event.stopPropagation();

      if (this.pointer) this.cancelPointer();

      this.pointer = {
        kind: 'pan',
        pointerId: event.pointerId,
        clientX: event.clientX,
        clientY: event.clientY,
        scrollLeft: viewport.scrollLeft,
        scrollTop: viewport.scrollTop,
      };

      viewport.classList.add('panning');
      viewport.setPointerCapture?.(event.pointerId);
      viewport.focus({ preventScroll: true });

      return;
    }

    if (event.button !== 0 || !host.canEdit()) return;

    const output = event.target.closest('[data-port="output"]');
    const input = event.target.closest('[data-port="input"]');
    const card = event.target.closest('[data-node-key]');

    if (output) {
      this.connectionSource = output.dataset.key;

      this.pointer = {
        kind: 'connect',
        key: output.dataset.key,
        pointerId: event.pointerId,
        clientX: event.clientX,
        clientY: event.clientY,
        moved: false,
      };
    } else if (card && !input) {
      const position = host.layout.nodes.find(
        /** 布局位置与世界 pad.position 完全分离。 */ (node) => node.key === card.dataset.nodeKey,
      );

      if (!position) return;

      this.pointer = {
        kind: 'move',
        key: card.dataset.nodeKey,
        pointerId: event.pointerId,
        clientX: event.clientX,
        clientY: event.clientY,
        x: position.x,
        y: position.y,
        nextX: position.x,
        nextY: position.y,
        moved: false,
      };
    } else return;

    viewport.setPointerCapture?.(event.pointerId);
    viewport.focus({ preventScroll: true });
  }

  /** 中键仅按屏幕位移改变滚动；左键越过容差才预览节点或连线，松手后才写草稿。 */
  pointerMove(event) {
    const state = this.pointer;
    const host = this.host;

    if (!state || state.pointerId !== event.pointerId) return;

    if (state.kind === 'pan') {
      event.preventDefault();
      event.stopPropagation();
      const viewport = host.find('#graph-viewport');

      viewport.scrollLeft = state.scrollLeft - (event.clientX - state.clientX);
      viewport.scrollTop = state.scrollTop - (event.clientY - state.clientY);

      return;
    }

    if (!host.canEdit()) return;

    const deltaX = event.clientX - state.clientX;
    const deltaY = event.clientY - state.clientY;

    if (!state.moved && Math.hypot(deltaX, deltaY) < DRAG_THRESHOLD) return;

    state.moved = true;
    event.preventDefault();

    if (state.kind === 'connect') {
      host.drawConnectionPreview(state.key, this.graphPoint(event.clientX, event.clientY));

      return;
    }

    state.nextX = Math.max(16, Math.round(state.x + deltaX / host.zoom));
    state.nextY = Math.max(16, Math.round(state.y + deltaY / host.zoom));
    host.drawNodeDragPreview(state.key, state.nextX, state.nextY);
  }

  /** 从 ShadowRoot 获取捕获手势下的真实落点，避免误把视口本身当作连接目标。 */
  hitTarget(event) {
    const tree = this.host.root.getRootNode?.();
    const surface = typeof tree?.elementFromPoint === 'function' ? tree : this.host.document;

    return surface.elementFromPoint?.(event.clientX, event.clientY) || event.target;
  }

  /** 松手时提交单个布局项或一条新依赖；短距离点击仍走普通选择逻辑。 */
  pointerUp(event) {
    const state = this.pointer;
    const host = this.host;

    if (!state || state.pointerId !== event.pointerId) return;

    if (state.kind === 'pan') {
      this.releasePointer(event.pointerId);
      this.pointer = null;
      host.find('#graph-viewport').classList.remove('panning');
      this.suppressClickUntil = Date.now() + 250;
      event.preventDefault();
      event.stopPropagation();

      return;
    }

    const target = this.hitTarget(event);

    this.releasePointer(event.pointerId);
    this.pointer = null;
    host.clearConnectionPreview();

    if (!host.canEdit()) {
      host.renderGraph();

      return;
    }

    if (state.kind === 'connect') {
      const input = target?.closest('[data-port="input"]');
      const card = target?.closest('[data-node-key]');
      const key = input?.dataset.key || card?.dataset.nodeKey;

      if (key && key !== state.key) {
        this.addEdge(state.key, key, this.connectionKind());
        this.suppressClickUntil = Date.now() + 250;
      } else {
        this.connectionSource = state.key;
        host.renderControls();
        host.setNotice('已选输出端口。请点击目标输入端口，或从输出端口拖线到目标卡片。');
      }

      return;
    }

    if (!state.moved) {
      this.suppressClickUntil = Date.now() + 250;
      host.select(state.key);

      return;
    }

    event.preventDefault();
    this.suppressClickUntil = Date.now() + 250;
    const draft = model.cloneSnapshot(host.draft);

    draft.layout = {
      positions: {
        ...(draft.layout?.positions || {}),
        [state.key]: { x: state.nextX, y: state.nextY },
      },
    };

    host.selectedKey = state.key;
    host.replaceDraft(draft, '图形位置已写入草稿，地贴在游戏世界中的位置保持不变。');
  }

  /** 释放已捕获指针；原生取消或面板关闭后不存在捕获时不额外报错。 */
  releasePointer(pointerId) {
    const viewport = this.host.find('#graph-viewport');

    if (viewport.hasPointerCapture?.(pointerId)) viewport.releasePointerCapture(pointerId);
  }

  /** 手势取消仅清理视觉预览，从不把尚未松手的位置写入草稿。 */
  cancelPointer() {
    const panning = this.pointer?.kind === 'pan';

    if (this.pointer) this.releasePointer(this.pointer.pointerId);

    this.pointer = null;
    this.host.find('#graph-viewport').classList.remove('panning');

    if (panning) return;

    this.host.clearConnectionPreview();
    this.host.renderGraph();
  }

  /** 防止拖动结束后浏览器合成的点击被当成卡片选择或推演完成。 */
  consumeClick(event, target) {
    if (
      Date.now() < this.suppressClickUntil &&
      ['graph-pad', 'start-connection', 'finish-connection', 'select-edge'].includes(
        target.dataset.action,
      )
    ) {
      event.preventDefault();

      return true;
    }

    return false;
  }

  /** 用鼠标连线写入与下拉编辑相同的前置字段，重复边不反复添加。 */
  addEdge(from, to, kind) {
    const host = this.host;

    if (!host.canEdit() || from === to) return false;

    const draft = model.cloneSnapshot(host.draft);
    const source = draft.pads.find(/** 必须来自当前场景中的真实地贴。 */ (pad) => pad.key === from);

    const target = draft.pads.find(
      /** 连到目标意味着目标依赖源地贴完成。 */ (pad) => pad.key === to,
    );

    const field = kind === 'any' ? 'any' : 'all';

    if (!source || !target || target.kind === 'task' || target[field].includes(from)) return false;

    target[field].push(from);
    this.connectionSource = null;
    this.selectedEdge = null;
    host.replaceDraft(draft, `已添加${field === 'any' ? '任一' : '全部'}前置连线。`);

    return true;
  }

  /** 选线只改变面板选择状态，删除必须通过按钮或明确的 Delete 键操作。 */
  selectEdge(edge) {
    this.selectedEdge = edge;
    this.connectionSource = null;
    this.host.renderControls();
    this.host.renderGraph();
    this.host.find('#graph-viewport').focus({ preventScroll: true });

    const target = this.host.draft.pads.find(
      /** 任务规则只在原生组件修改，选线仍可查看但不得误导为可删除。 */
      (pad) => pad.key === edge.to,
    );

    this.host.setNotice(
      target?.kind === 'task'
        ? '这是提交任务的只读前置；请在该任务的原生 Inspector 修改。'
        : '已选中连线。点击“断开选中连线”或按 Delete 可移除此依赖。',
    );
  }

  /** 只移除选中分组中的一条边，同一对节点的其他 AND/OR 关系仍保留。 */
  disconnect() {
    const host = this.host;
    const edge = this.selectedEdge;

    if (!edge || !host.canEdit()) return false;

    const draft = model.cloneSnapshot(host.draft);

    const target = draft.pads.find(
      /** 从连线目标的前置数组中删除指定来源。 */ (pad) => pad.key === edge.to,
    );

    if (!target || target.kind === 'task') return false;

    target[edge.kind] = target[edge.kind].filter(
      /** 保留其他来源，不删除节点本身。 */ (key) => key !== edge.from,
    );

    this.selectedEdge = null;
    host.replaceDraft(draft, '选中的依赖连线已断开。');

    return true;
  }

  /** 将优化后的全部节点位置写入草稿；首次只读显示不自动产生此布局变更。 */
  autoArrange() {
    const host = this.host;

    if (!host.canEdit()) return;

    const layout = host.computeDiagram(true);
    const draft = model.cloneSnapshot(host.draft);
    const positions = {};

    for (const node of layout.nodes) positions[node.key] = { x: node.x, y: node.y };

    draft.layout = { positions };
    host.replaceDraft(draft, `自动排列已写入草稿，当前线路交叉 ${layout.crossings} 处。`);
    host.fitGraph();
  }

  /** 声明式端口与选线按钮同时支持键盘、鼠标点击和拖线。 */
  handleAction(target) {
    const host = this.host;
    const action = target.dataset.action;

    if (action === 'auto-layout') {
      this.autoArrange();

      return true;
    }

    if (action === 'disconnect-edge') {
      this.disconnect();

      return true;
    }

    if (action === 'select-edge') {
      this.selectEdge({
        from: target.dataset.from,
        to: target.dataset.to,
        kind: target.dataset.kind,
      });

      return true;
    }

    if (action === 'start-connection') {
      if (host.canEdit()) {
        this.connectionSource = target.dataset.key;
        this.selectedEdge = null;
        host.renderControls();
        host.setNotice('已选输出端口，请点击目标输入端口；也可直接拖线连接。');
      }

      return true;
    }

    if (action === 'finish-connection') {
      if (this.connectionSource)
        this.addEdge(this.connectionSource, target.dataset.key, this.connectionKind());

      return true;
    }

    return false;
  }

  /** 图快捷键不干扰输入框、系统撤销或教程模块自己的编辑。 */
  keyDown(event) {
    if (
      event.target.closest(
        'input,textarea,select,[contenteditable="true"],[data-role="progression"]',
      )
    )
      return;

    if (this.host.view !== 'graph') return;

    if (['Enter', ' '].includes(event.key) && event.target.dataset.action === 'select-edge') {
      event.preventDefault();
      this.handleAction(event.target);

      return;
    }

    if (event.key === 'Escape') {
      this.connectionSource = null;
      this.selectedEdge = null;
      this.cancelPointer();
      this.host.renderControls();

      return;
    }

    if (
      (event.key === 'Delete' || event.key === 'Backspace') &&
      this.selectedEdge &&
      this.host.canEdit()
    ) {
      event.preventDefault();
      this.disconnect();
    }
  }
}

module.exports = { GraphInteraction };
