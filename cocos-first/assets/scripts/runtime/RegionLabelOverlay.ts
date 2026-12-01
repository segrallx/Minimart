import { Camera, Vec3 } from 'cc';
import { RegionLabelAuthoring } from '../authoring/RegionLabelAuthoring';

interface LabelRectangle {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface RegionLabelEntry {
  author: RegionLabelAuthoring;
  el: HTMLDivElement;
  title: HTMLElement;
  leader: SVGLineElement;
  width: number;
  height: number;
  x: number;
  y: number;
  distance: number;
  visible: boolean;
  transform: string;
}

const REGION_COLORS: Record<string, string> = {
  production: '#466fc5',
  service: '#ad7823',
  offering: '#547047',
  landmark: '#956e59',
};

/** 让原设计名附着在场景对应区域，保持未解锁设施也能被辨认。 */
export class RegionLabelOverlay {
  readonly root: HTMLDivElement;
  private readonly entries: RegionLabelEntry[];
  private readonly world = new Vec3();
  private readonly screen = new Vec3();

  /** 仅对实际保存了区域标牌组件的场景创建 DOM，不给其他关卡增加覆盖层。 */
  constructor(authors: RegionLabelAuthoring[]) {
    this.root = document.createElement('div');
    this.root.id = 'mm-region-labels';
    this.root.setAttribute('aria-label', '区域原设计名称');

    this.root.style.cssText = [
      'position:fixed;inset:0;pointer-events:none;z-index:5;overflow:hidden;',
      'font-family:"PingFang SC","Microsoft YaHei",system-ui,sans-serif;',
      'color:#233145;user-select:none;',
    ].join('');

    const lines = document.createElementNS('http://www.w3.org/2000/svg', 'svg');

    lines.setAttribute('aria-hidden', 'true');
    lines.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;overflow:visible';
    this.root.appendChild(lines);

    this.entries = authors
      .filter(
        /** 允许空标题组件作为 Editor 批量生成入口，入口组本身不产生空白标牌。 */
        (author) => !!author.title.trim(),
      )
      .map(
        /** 每个作者节点只创建一次标牌，逐帧只更新投影位置和显隐状态。 */
        (author) => {
          const el = document.createElement('div');

          el.dataset.regionLabelId = author.labelId || author.node.uuid;
          el.dataset.regionCategory = author.category;

          el.style.cssText = [
            'position:absolute;left:0;top:0;box-sizing:border-box;',
            'display:flex;align-items:center;justify-content:center;',
            'padding:5px 9px;background:#fffffff2;border:1px solid #d7dedc;',
            `border-left:4px solid ${REGION_COLORS[author.category] || REGION_COLORS.production};`,
            'border-radius:7px;box-shadow:0 2px 6px #23314526;',
            'white-space:nowrap;line-height:1.3;transform-origin:center bottom;',
          ].join('');

          const title = document.createElement('strong');

          title.textContent = author.title;
          title.style.cssText = 'display:block;font-size:14px;font-weight:750';
          el.appendChild(title);

          const leader = document.createElementNS('http://www.w3.org/2000/svg', 'line');

          leader.setAttribute('stroke', REGION_COLORS[author.category] || REGION_COLORS.production);
          leader.setAttribute('stroke-width', '1.25');
          leader.setAttribute('stroke-opacity', '.65');
          lines.appendChild(leader);
          this.root.appendChild(el);

          return {
            author,
            el,
            title,
            leader,
            width: 0,
            height: 0,
            x: 0,
            y: 0,
            distance: 0,
            visible: false,
            transform: '',
          };
        },
      );

    document.body.appendChild(this.root);
  }

  /** 按相机与本关解锁阶段投影可见标牌，未开放区域的内部名称不会提前泄露。 */
  sync(
    camera: Camera,
    player: { x: number; z: number },
    hidden = false,
    unlockedStages: string[] = [],
  ): void {
    this.root.hidden = hidden;

    if (hidden) return;

    const canvas = document.querySelector('canvas');

    if (!canvas?.width || !canvas.height) return;

    const rect = canvas.getBoundingClientRect();

    if (!rect.width || !rect.height) return;

    const occupiedHud = this.occupiedHudRectangles(rect);
    const compact = camera.orthoHeight >= 65 || rect.width < 650;
    const fontSize = compact ? 12 : 14;

    for (const entry of this.entries) {
      const p = entry.author.node.worldPosition;

      this.world.set(p.x, p.y + entry.author.anchorHeight, p.z);
      camera.worldToScreen(this.world, this.screen);
      entry.x = rect.left + (this.screen.x / canvas.width) * rect.width;
      entry.y = rect.bottom - (this.screen.y / canvas.height) * rect.height;
      entry.distance = Math.hypot(p.x - player.x, -p.z - player.z);

      entry.visible =
        entry.author.node.isValid &&
        (!entry.author.requiresStage || unlockedStages.includes(entry.author.requiresStage)) &&
        (!entry.author.hideAfterStage || !unlockedStages.includes(entry.author.hideAfterStage)) &&
        Number.isFinite(entry.x) &&
        Number.isFinite(entry.y) &&
        entry.x >= rect.left &&
        entry.x <= rect.right &&
        entry.y >= rect.top + 62 &&
        entry.y <= rect.bottom - 30;

      const size = String(fontSize) + 'px';

      if (entry.title.style.fontSize !== size) entry.title.style.fontSize = size;

      const gap = compact ? 18 : 20;

      entry.width = entry.author.title.length * fontSize + 25;
      entry.height = gap + 8;
    }

    const candidates = this.entries.filter(
      /** 仅排布投影确实落在当前画面内的区域，避免把画面外设施误贴到屏幕边缘。 */
      (entry) => entry.visible,
    );

    candidates.sort(
      /** 更重要且靠近玩家的区域先取位置，其余区域用引线轻微错开。 */
      (a, b) => b.author.priority - a.author.priority || a.distance - b.distance,
    );

    const placed: LabelRectangle[] = [];

    for (const entry of candidates) {
      const box = this.place(entry, placed, occupiedHud, rect);

      placed.push(box);
      const transform = `translate3d(${box.x.toFixed(1)}px,${box.y.toFixed(1)}px,0)`;

      if (entry.transform !== transform) {
        entry.el.style.transform = transform;
        entry.transform = transform;
      }

      entry.leader.setAttribute('x1', entry.x.toFixed(1));
      entry.leader.setAttribute('y1', entry.y.toFixed(1));
      entry.leader.setAttribute('x2', (box.x + box.width / 2).toFixed(1));
      entry.leader.setAttribute('y2', (box.y + box.height).toFixed(1));
    }

    for (const entry of this.entries) {
      entry.el.style.display = entry.visible ? 'flex' : 'none';
      entry.leader.style.display = entry.visible ? '' : 'none';
    }
  }

  /** 一次读取当前可见 HUD 的占位，标签避让真实响应式面板，隐藏控件不占空间。 */
  private occupiedHudRectangles(canvas: DOMRect): LabelRectangle[] {
    const selectors = [
      '#mm-hud .mm-delivery-tasks',
      '#mm-hud .mm-cash',
      '#mm-hud .mm-side-tools',
      '#mm-hud .mm-camera-task',
      '#mm-camera-mode',
      '#mm-camera-reset',
      '#mm-fullscreen',
    ].join(',');

    const rectangles: LabelRectangle[] = [];

    for (const element of Array.from(document.querySelectorAll<HTMLElement>(selectors))) {
      if (!element.getClientRects().length) continue;

      const style = getComputedStyle(element);

      if (style.visibility === 'hidden' || Number(style.opacity) === 0) continue;

      const bounds = element.getBoundingClientRect();
      const left = Math.max(bounds.left, canvas.left);
      const top = Math.max(bounds.top, canvas.top);
      const right = Math.min(bounds.right, canvas.right);
      const bottom = Math.min(bounds.bottom, canvas.bottom);

      if (right > left && bottom > top)
        rectangles.push({ x: left, y: top, width: right - left, height: bottom - top });
    }

    return rectangles;
  }

  /** 同时避让其他标牌与 HUD，保留短引线和区域归属，不把标签挪到远处空白位置。 */
  private place(
    entry: RegionLabelEntry,
    placed: LabelRectangle[],
    hud: LabelRectangle[],
    rect: DOMRect,
  ): LabelRectangle {
    const clampX =
      /** 标签限制在画布可视边界内，保留手机两侧的最小呼吸空间。 */
      (x: number) => Math.max(rect.left + 8, Math.min(rect.right - entry.width - 8, x));

    const clampY =
      /** 不让区域标牌压住顶部现金栏或底部操作提示。 */
      (y: number) => Math.max(rect.top + 72, Math.min(rect.bottom - entry.height - 66, y));

    const origin = {
      x: clampX(entry.x - entry.width / 2),
      y: clampY(entry.y - entry.height - 7),
      width: entry.width,
      height: entry.height,
    };

    const candidates: LabelRectangle[] = [];

    for (const offset of [0, -1, 1, -2, 2, -3, 3]) {
      for (const side of [0, -1, 1]) {
        candidates.push({
          ...origin,
          x: clampX(origin.x + side * (entry.width / 2 + 8)),
          y: clampY(origin.y + offset * (entry.height + 5)),
        });
      }
    }

    for (const box of hud) {
      for (const offset of [-1, 0, 1])
        candidates.push(
          {
            ...origin,
            x: clampX(box.x - entry.width - 8),
            y: clampY(origin.y + offset * (entry.height + 5)),
          },
          {
            ...origin,
            x: clampX(box.x + box.width + 8),
            y: clampY(origin.y + offset * (entry.height + 5)),
          },
          {
            ...origin,
            x: clampX(origin.x + offset * (entry.width / 2 + 8)),
            y: clampY(box.y - entry.height - 8),
          },
          {
            ...origin,
            x: clampX(origin.x + offset * (entry.width / 2 + 8)),
            y: clampY(box.y + box.height + 8),
          },
          {
            ...origin,
            y: clampY(box.y + box.height + 8 + (offset + 1) * (entry.height + 5)),
          },
        );
    }

    const distance =
      /** 标签位置偏移以屏幕像素衡量，避免随世界缩放放大引线距离。 */
      (candidate: LabelRectangle) => Math.hypot(candidate.x - origin.x, candidate.y - origin.y);

    const overlapArea =
      /** 计算加入四像素间隔后的相交面积，作为拥挤时优先避免 HUD 遮挡的依据。 */
      (candidate: LabelRectangle, boxes: LabelRectangle[]) =>
        boxes.reduce(
          /** 分别累加每块占位的相交面积，完全分离的矩形贡献为零。 */
          (sum, box) =>
            sum +
            Math.max(
              0,
              Math.min(candidate.x + candidate.width + 4, box.x + box.width + 4) -
                Math.max(candidate.x, box.x),
            ) *
              Math.max(
                0,
                Math.min(candidate.y + candidate.height + 4, box.y + box.height + 4) -
                  Math.max(candidate.y, box.y),
              ),
          0,
        );

    const nearby = candidates.filter(
      /** 超过一百八十像素的移动会破坏区域归属，即使那里有空位也不采用。 */
      (candidate) => distance(candidate) <= 180,
    );

    nearby.sort(
      /** 有多种可读位置时优先选最靠近设施锚点的一处，减少相邻区域间的引线交叉。 */
      (a, b) => distance(a) - distance(b),
    );

    for (const candidate of nearby)
      if (!overlapArea(candidate, hud) && !overlapArea(candidate, placed)) return candidate;

    nearby.sort(
      /** 无法完全避让时优先避开 HUD，再减少标牌之间的覆盖，最后保持靠近原区域。 */
      (a, b) =>
        overlapArea(a, hud) - overlapArea(b, hud) ||
        overlapArea(a, placed) - overlapArea(b, placed) ||
        distance(a) - distance(b),
    );

    return nearby[0] || origin;
  }

  /** 随场景退出清理标牌与引线，切关后不残留上一关的区域名称。 */
  destroy(): void {
    this.root.remove();
  }
}
