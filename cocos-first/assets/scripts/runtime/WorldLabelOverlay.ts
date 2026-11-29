import { Vec3 } from 'cc';
import type { Camera } from 'cc';
import { PRODUCTS } from '../Game';

/** 缓存单个世界锚点的 DOM 与已显示值，避免每帧重建图标。 */
export interface WorldLabelEntry {
  el: HTMLDivElement;
  icon: HTMLImageElement;
  text: Text;
  arrow?: HTMLSpanElement;
  tail?: HTMLSpanElement;
  bar?: HTMLSpanElement;
  fill?: HTMLElement;
  src?: string;
  value?: string;
  transform?: string;
  visible: boolean;
  large?: boolean;
  showArrow?: boolean;
  patience?: number | null;
}

/** MiniMart 保留这些公开字段，以兼容现有运行诊断入口。 */
export interface WorldLabelHost {
  labels: HTMLElement;
  labelNodes: Map<string, WorldLabelEntry>;
  labelWorld: Vec3;
  labelScreen: Vec3;
  allMap: boolean;
  simulation: {
    state: any;
    unlocks?: any[];
    jobs?: any[];
  };
  sceneView: {
    actors: Map<string, any>;
  };
  camera: Pick<Camera, 'orthoHeight' | 'worldToScreen'>;
  worldUiAnchors: any;
  uiIcons: Record<string, string>;
  cashIcon: string;
  createLabel(build: boolean, id: string): WorldLabelEntry;
}

const padLabelId = /* 给招聘垫增加岗位前缀，避免同名建设设施与招聘气泡共用缓存。 */ (pad: {
  id: string;
  role?: string;
}) => (pad.role ? `job:${pad.id}` : pad.id);

/** 移除所有已缓存的世界提示节点，供重开和组件销毁复用。 */
export function clearWorldLabels(host: WorldLabelHost): void {
  for (const entry of host.labelNodes.values()) entry.el.remove();

  host.labelNodes.clear();
}

/** 创建可复用的建造或角色气泡结构，保留原资源图标并关闭指针命中。 */
export function createWorldLabel(
  host: WorldLabelHost,
  build: boolean,
  id: string,
): WorldLabelEntry {
  const el = document.createElement('div');

  el.dataset.worldLabelId = id;
  el.dataset.kind = build ? 'build' : 'customer';

  el.style.cssText = [
    'position:absolute;left:0;top:0;transform-origin:50% 100%;display:flex;',
    'flex-direction:column;align-items:center;pointer-events:none;',
    'white-space:nowrap',
  ].join('');

  const icon = document.createElement('img');

  icon.alt = '';
  icon.draggable = false;
  icon.decoding = 'async';
  const text = document.createTextNode('');
  const entry: WorldLabelEntry = { el, icon, text, visible: true };

  if (build) {
    const arrow = document.createElement('span');

    arrow.innerHTML = [
      '<svg width=64 height=72 viewBox="0 0 64 72">',
      '<path d="M21 1H43V34H60L32 70 4 34H21Z" fill="#ffff6b" stroke="#393b24" ',
      'stroke-width="1.5"/></svg>',
    ].join('');

    arrow.style.cssText = [
      'font:900 48px/1 system-ui;color:#ffff6b;-webkit-text-stroke:1.3px #333;',
      'margin-bottom:8px;filter:drop-shadow(1px 2px 0 #444)',
    ].join('');

    el.appendChild(arrow);
    entry.arrow = arrow;
    const card = document.createElement('span');

    card.style.cssText = [
      'display:flex;flex-direction:column;align-items:center;',
      'box-sizing:border-box;width:76px;height:76px;justify-content:center;',
      'border-radius:12px;padding:7px 10px;background:#fff5e4e8;color:#171914;',
      'text-shadow:none;font:400 24px/1.1 "MiniMart Original",system-ui;',
      'color:white;-webkit-text-stroke:.8px #222;paint-order:stroke fill',
    ].join('');

    icon.style.cssText = 'width:42px;height:34px;object-fit:contain';
    card.appendChild(icon);
    card.appendChild(text);

    if (id !== 'initial-cash' && !id.startsWith('guide:')) el.appendChild(card);
  } else {
    el.style.cssText += [
      ';background:#fff5e4ed;border-radius:12px;padding:5px 9px;',
      'font:400 17px/1 "MiniMart Original",system-ui;color:white;',
      '-webkit-text-stroke:.7px #25251f;paint-order:stroke fill;box-shadow:none',
    ].join('');

    const line = document.createElement('div');

    line.style.cssText = 'display:flex;align-items:center;gap:3px';
    icon.style.cssText = 'width:28px;height:28px;object-fit:contain';
    line.appendChild(icon);
    line.appendChild(text);
    el.appendChild(line);
    const tail = document.createElement('span');

    tail.style.cssText = [
      'position:absolute;bottom:-6px;left:44%;width:7px;height:7px;',
      'border-radius:50%;background:#fff5e4ed',
    ].join('');

    el.appendChild(tail);
    entry.tail = tail;
    const bar = document.createElement('span');

    bar.style.cssText = [
      'display:block;width:32px;height:4px;background:#dbd8c5;',
      'border-radius:4px;overflow:hidden;margin-top:2px',
    ].join('');

    const fill = document.createElement('i');

    fill.style.cssText = 'display:block;height:100%;transform-origin:0 50%;width:100%';
    bar.appendChild(fill);
    el.appendChild(bar);
    entry.bar = bar;
    entry.fill = fill;
  }

  host.labels.appendChild(el);

  return entry;
}

/** 先批量投影锚点，再修改确有变化的 DOM，避免读写交错与重复布局。 */
export function syncWorldLabels(host: WorldLabelHost): void {
  const hidden = host.allMap && innerWidth < 650;

  if (host.labels.hidden !== hidden) host.labels.hidden = hidden;

  if (hidden) return;

  const state = host.simulation.state;

  const pads = [
    ...(host.simulation.unlocks || []).filter(
      /* 仅为当前可购买且未完成的设施保留建设提示。 */ (pad) => pad.available && !pad.complete,
    ),
    ...(host.simulation.jobs || []).filter(
      /* 仅为当前可招聘且未完成的岗位保留招聘提示。 */ (pad) => pad.available && !pad.complete,
    ),
  ];

  const labels: any[] = pads.map(
    /* 把建设和招聘状态整理成统一气泡数据，岗位锚点仍取原资源坐标。 */ (pad) => ({
      x: pad.x,
      z: pad.z,
      y: 3,
      ...(pad.role ? host.worldUiAnchors.jobs?.[pad.id] : {}),
      text: String(pad.remaining ?? pad.cost),
      build: true,
      id: padLabelId(pad),
      job: pad.role,
      jobIcon: pad.role ? host.uiIcons['job-' + pad.id] : null,
      jobTitle:
        pad.role === 'cashier'
          ? 'CASHIER'
          : pad.role === 'shelf'
            ? 'SHELVER'
            : pad.id === 'chefA'
              ? 'CHEF'
              : 'FARMER',
    }),
  );

  let next =
    pads.find(
      /* 优先选择当前支付得起的建设或招聘目标作为箭头引导。 */ (pad) =>
        state.money >= (pad.remaining ?? pad.cost),
    ) || pads[0];

  if (state.initialCash?.length) {
    const cash = state.initialCash;

    const first = {
      x:
        cash.reduce(
          /* 累加初始纸钞横坐标，让开店箭头指向整堆现金中心。 */ (sum, item) => sum + item.x,
          0,
        ) / cash.length,
      z:
        cash.reduce(
          /* 累加初始纸钞纵坐标，避免箭头只跟随其中一张纸钞。 */ (sum, item) => sum + item.z,
          0,
        ) / cash.length,
      y: 3,
      text: '',
      build: true,
      id: 'initial-cash',
    };

    labels.push(first);
    next = first;
  }

  const firstField = state.stations?.find(
    /* 识别已开放的首块番茄田，限定首轮采集到收银的教程范围。 */ (station) =>
      station.id === 'tomato1' && station.active,
  );

  if (firstField && (state.earned || 0) === 0) {
    const carrying = state.player.inventory?.includes('tomato');
    const stocked = (state.stats?.stocked || 0) > 0;

    const target = carrying
      ? state.stations.find(
          /* 携带番茄时把首轮引导指向对应货架，保持普通补货路径。 */ (station) =>
            station.id === 'tomatoShelf',
        )
      : !stocked
        ? firstField
        : state.stations.find(
            /* 首次补货后将引导切到原收银工作点，等待真正结算与拾款。 */ (station) =>
              station.id === 'cashierA',
          );

    if (target) {
      const point = target.usePoint || target;

      const guide = {
        x: point.x,
        z: point.z,
        y: 3,
        text: '',
        build: true,
        id: 'guide:' + (carrying ? 'stock' : !stocked ? 'harvest' : 'checkout'),
      };

      labels.push(guide);
      next = guide;
    }
  }

  for (const customer of state.customers || []) {
    if (customer.phase === 'entering') continue;

    const exit = customer.phase === 'exit';
    const queue = customer.phase === 'queue' || customer.phase === 'checkout';

    const price = (customer.basket || []).reduce(
      /* 按篮中商品真实售价汇总金额，保持显示数据来自经营规则。 */ (sum, product) =>
        sum + (PRODUCTS[product]?.price || 0),
      0,
    );

    labels.push({
      x: customer.x,
      z: customer.z,
      y: 8,
      text:
        queue || exit
          ? ''
          : [
              `${customer.currentCollected ?? customer.basket?.length ?? 0}`,
              `/`,
              `${customer.currentRequired ?? customer.desired ?? 1}`,
            ].join(''),
      build: false,
      id: customer.id,
      product: customer.currentProduct,
      queue,
      exit,
      angry: customer.angry,
      patience: customer.patienceVisible ? 1 - (customer.patienceProgress || 0) : null,
    });
  }

  for (const station of state.stations || []) {
    if (!station.active || !station.recipe) continue;

    for (const product of Object.keys(station.recipe)) {
      const anchor = host.worldUiAnchors.inputs?.[station.id]?.[product];

      if (!anchor) continue;

      labels.push({
        ...anchor,
        id: `${station.id}:${product}`,
        kind: 'input',
        product,
        text: `${station.inputs[product] || 0}/${station.inputCapacity}`,
        patience: null,
      });
    }
  }

  for (const entity of [{ ...state.player, id: 'player' }, ...(state.workers || [])]) {
    if (!entity.capacity || entity.inventory.length < entity.capacity) continue;

    const slot = host.worldUiAnchors.maxSlots?.[entity.jobId || 'player'];

    if (!slot) continue;

    labels.push({
      x: entity.x,
      z: entity.z,
      y: slot.localPosition[1],
      id: entity.id,
      kind: 'max',
      text: 'MAX',
      localSlot: slot.localPosition,
      patience: null,
    });
  }

  const canvas = document.querySelector('canvas');

  if (!canvas) return;

  const rect = canvas.getBoundingClientRect();

  const uiScale =
    (Math.max(0.55, Math.min(1.6, rect.height / 1080)) * 35) / (host.camera.orthoHeight || 35);

  if (!canvas.width || !canvas.height || !rect.width || !rect.height) return;

  const live = new Set<string>();

  for (const label of labels) {
    label.key = `${label.build ? 'build' : label.kind || 'customer'}:${label.id}`;
    live.add(label.key);

    label.visible =
      host.allMap || Math.hypot(label.x - state.player.x, label.z - state.player.z) <= 55;

    if (!label.visible) continue;

    const actor =
      !label.build && label.kind !== 'input' && host.sceneView.actors.get(String(label.id));

    if (actor) {
      const position = actor.node.worldPosition;

      if (label.localSlot) {
        host.labelWorld.set(label.localSlot[0], label.localSlot[1], label.localSlot[2]);
        Vec3.transformMat4(host.labelWorld, host.labelWorld, actor.node.worldMatrix);
      } else host.labelWorld.set(position.x, position.y + label.y, position.z);
    } else host.labelWorld.set(label.x, label.y, -label.z);

    const projected = host.camera.worldToScreen(host.labelWorld, host.labelScreen);

    label.screenX = rect.left + (projected.x / canvas.width) * rect.width;
    label.screenY = rect.bottom - (projected.y / canvas.height) * rect.height;

    label.visible =
      Number.isFinite(label.screenX) &&
      Number.isFinite(label.screenY) &&
      label.screenX >= 0 &&
      label.screenX <= innerWidth &&
      label.screenY >= 10 &&
      label.screenY <= innerHeight - 15;
  }

  for (const [key, entry] of host.labelNodes) {
    if (!live.has(key)) {
      entry.el.remove();
      host.labelNodes.delete(key);
    }
  }

  for (const label of labels) {
    let entry = host.labelNodes.get(label.key);

    if (!entry) {
      if (!label.visible) continue;

      entry = host.createLabel(label.build, String(label.id));
      host.labelNodes.set(label.key, entry);

      if (label.kind === 'max') {
        entry.el.style.cssText += [
          ';background:none;box-shadow:none;padding:0;font:900 28px/1 system-ui;',
          'color:white;-webkit-text-stroke:1.2px #282828',
        ].join('');

        entry.icon.hidden = true;
        entry.bar.hidden = true;
        entry.tail.hidden = true;
      } else if (label.kind === 'input') {
        entry.el.style.background = '#30342c90';
        entry.tail.hidden = true;
      } else if (label.build && label.job) {
        const jobIcon = document.createElement('img');

        jobIcon.alt = '';
        jobIcon.src = label.jobIcon;
        jobIcon.style.cssText = 'width:64px;height:64px;object-fit:contain';
        const title = document.createElement('b');

        title.textContent = label.jobTitle;

        title.style.cssText =
          'font:900 18px/1 system-ui;color:white;-webkit-text-stroke:.7px #222;margin:3px';

        entry.el.insertBefore(title, entry.el.lastChild);
        entry.el.insertBefore(jobIcon, title);
      }
    }

    if (entry.visible !== label.visible) {
      entry.el.style.display = label.visible ? 'flex' : 'none';
      entry.visible = label.visible;
    }

    if (!label.visible) continue;

    const translateY = (label.build && !label.job) || label.kind === 'max' ? '-100%' : '-50%';

    const transform = [
      `translate3d(${label.screenX}px,${label.screenY}px,0)`,
      ` translate(-50%,${translateY})`,
      ` scale(${uiScale})`,
    ].join('');

    if (entry.transform !== transform) {
      entry.el.style.transform = transform;
      entry.transform = transform;
    }

    if (!label.build && !label.kind) {
      const large = !!(label.queue || label.exit);

      if (entry.large !== large) {
        entry.icon.style.width = entry.icon.style.height = large ? '38px' : '28px';
        entry.el.style.padding = large ? '7px 12px' : '5px 9px';
        entry.large = large;
      }
    }

    const src = label.build
      ? host.cashIcon
      : label.queue
        ? host.uiIcons.checkout
        : label.angry
          ? host.uiIcons.angry
          : label.exit
            ? host.uiIcons.smile || host.uiIcons.happy
            : host.uiIcons[label.product] || host.uiIcons.tomato;

    if (entry.src !== src && label.kind !== 'max') {
      entry.icon.src = src || '';
      entry.src = src;
    }

    const value = !label.build && label.angry ? '' : label.text;

    if (entry.value !== value) {
      entry.text.nodeValue = value;
      entry.value = value;
    }

    if (label.build) {
      const arrow = !!next && label.id === padLabelId(next) && !host.allMap;

      if (entry.showArrow !== arrow) {
        entry.arrow.style.display = arrow ? '' : 'none';
        entry.showArrow = arrow;
      }
    } else {
      const patience =
        label.kind === 'max' || label.patience == null
          ? null
          : Math.max(0, Math.min(1, label.patience));

      if (entry.patience !== patience) {
        entry.bar.style.display = patience === null ? 'none' : 'block';

        if (patience !== null) {
          entry.fill.style.transform = `scaleX(${patience})`;
          entry.fill.style.background = patience < 0.3 ? '#ed6c50' : '#83cf4a';
        }

        entry.patience = patience;
      }
    }
  }
}
