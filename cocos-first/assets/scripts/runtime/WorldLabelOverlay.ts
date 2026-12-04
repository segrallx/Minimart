import {
  RESTAURANT_CLEAN_ICON,
  restaurantInteractionHints,
  restaurantCustomerPresentation,
  separateRestaurantCustomerLabels,
} from '../RestaurantPresentation';
import { Vec3 } from 'cc';
import { usesVideoPresentation, VIDEO_COIN_ICON } from '../VideoPresentation';
import {
  videoInteractionHints,
  videoOpeningArrowPlacement,
  videoOpeningGuide,
  layoutInteractionCueLabels,
} from '../InteractionCuePresentation';
import type { Camera } from 'cc';
import { createCustomerBubble, syncCustomerBubble } from './CustomerBubblePresentation';
import { dynamicActorHints } from '../DynamicActorPresentation';
import type { RestaurantSystem } from '../simulation/RestaurantSystem';
import {
  clinicCustomerPresentation,
  clinicInteractionHints,
  clinicWaitingPatience,
  clinicOpeningGuide,
} from '../ClinicPresentation';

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
  edgeArrow?: boolean;
  arrowTransform?: string;
  patience?: number | null;
  progressKind?: string;
  restaurantMood?: string;
  clinicAngry?: boolean;
  wageSpeech?: HTMLSpanElement;
  speech?: string;
  connector?: HTMLSpanElement;
  endpoint?: HTMLSpanElement;
  connectorTransform?: string;
  endpointTransform?: string;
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
    levelDefinition?: {
      datasetRoot?: string;
      restaurant?: any;
      clinic?: any;
      ritual?: { materialPerService?: number };
    };
    unlocks?: any[];
    jobs?: any[];
    deliveryTasks?: any[];
    restaurantSystem?: {
      getTakeawayOffer(): { customerId: string; amount: number } | null;
      getKitchenFeedback?: RestaurantSystem['getKitchenFeedback'];
    };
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
  for (const entry of host.labelNodes.values()) {
    entry.el.remove();
    entry.connector?.remove();
    entry.endpoint?.remove();
  }

  host.labelNodes.clear();
}

/** 世界覆盖层只保留建造教程箭头；地贴图文由三维原精灵网格呈现。 */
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
      jobTitle: pad.id?.startsWith('clinic-')
        ? pad.name
        : pad.role === 'chef'
          ? '厨师'
          : pad.role === 'porter'
            ? '原料搬运工'
            : pad.role === 'waiter'
              ? '服务员'
              : pad.role === 'cashier'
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

  const openingGuide = videoOpeningGuide(
    state,
    host.simulation.levelDefinition?.datasetRoot,
    host.simulation.unlocks,
    host.simulation.levelDefinition?.ritual?.materialPerService,
  );

  // 视频首章的箭头由一次性开局教学独占，织布等待和完成后均不插入普通招聘目标。
  if (host.simulation.levelDefinition?.datasetRoot === 'mm/unity-egypt1201-video') next = undefined;

  if (openingGuide) {
    labels.push(openingGuide);
    next = openingGuide;
  }

  const clinicGuide = clinicOpeningGuide(
    state,
    host.simulation.levelDefinition?.clinic,
    host.simulation.unlocks,
    host.simulation.jobs,
  );

  if (clinicGuide) {
    labels.push(clinicGuide);
    next = clinicGuide;
  }

  labels.push(...videoInteractionHints(state, host.simulation.levelDefinition?.datasetRoot));
  labels.push(...dynamicActorHints(state, VIDEO_COIN_ICON));

  labels.push(
    ...restaurantInteractionHints(
      state,
      host.simulation.levelDefinition?.restaurant,
      host.simulation.restaurantSystem?.getKitchenFeedback?.(),
    ),
  );

  labels.push(...clinicInteractionHints(state, host.simulation.levelDefinition?.clinic));

  for (const task of host.simulation.deliveryTasks || []) {
    if (!task.available && !task.complete) continue;

    labels.push({
      x: task.x,
      z: task.z,
      y: (task.y || 0) + 4,
      id: task.id,
      kind: 'delivery-task',
      product: task.product,
      text: `${task.name} ${task.delivered}/${task.amount}${task.complete ? ' · 完成' : ''}`,
      patience: task.delivered / task.amount,
    });
  }

  const takeawayOffer = host.simulation.restaurantSystem?.getTakeawayOffer();

  for (const customer of state.customers || []) {
    if (customer.phase === 'entering') continue;

    if (customer.phase === 'clinic-treat' || (customer.phase === 'clinic-exit' && !customer.angry))
      continue;

    const clinic = customer.phase?.startsWith('clinic-');
    const restaurant = customer.phase?.startsWith('restaurant-');

    const clinicStatus = clinic ? clinicCustomerPresentation(customer) : null;

    const restaurantStatus = restaurant
      ? restaurantCustomerPresentation(customer, takeawayOffer)
      : null;

    const exit = customer.phase === 'exit' || customer.phase === 'restaurant-exit';
    const queue = customer.phase === 'queue' || customer.phase === 'checkout';

    labels.push({
      x: customer.x,
      z: customer.z,
      y: restaurantStatus?.raised ? 10.5 : 8,
      text: clinic
        ? clinicStatus.text
        : restaurant
          ? restaurantStatus.text
          : queue || exit
            ? ''
            : [
                `${customer.currentCollected ?? customer.basket?.length ?? 0}`,
                `/`,
                `${customer.currentRequired ?? customer.desired ?? 1}`,
              ].join(''),
      build: false,
      kind: clinic ? 'clinic-customer' : restaurant ? 'restaurant-customer' : undefined,
      id: customer.id,
      product: clinic ? 'clinic-care' : restaurant ? 'meal' : customer.currentProduct,
      icon: clinicStatus?.icon || restaurantStatus?.icon,
      restaurantTone: restaurantStatus?.tone,
      escaped: !!customer.restaurantEscaped,
      queue,
      exit,
      angry: customer.angry,
      neutral: !!customer.demandChanged,
      progressKind: restaurant && customer.phase === 'restaurant-eat' ? 'eating' : undefined,
      patience: clinic
        ? clinicWaitingPatience(customer, host.simulation.levelDefinition.clinic)
        : restaurant && customer.phase === 'restaurant-wait'
          ? 1 -
            (customer.wait || 0) / (host.simulation.levelDefinition.restaurant.waitSeconds || 20)
          : restaurant && customer.phase === 'restaurant-food'
            ? 1 -
              (host.simulation.state.restaurant?.tables.find(
                /** 入座等餐读取持久桌钟，暂停和读档不会重置耐心条。 */
                (table) => table.id === customer.restaurantTableId,
              )?.timer || 0) /
                (host.simulation.levelDefinition.restaurant.mealWaitSeconds || 30)
            : restaurant && customer.phase === 'restaurant-eat'
              ? customer.eatProgress || 0
              : customer.patienceVisible
                ? 1 - (customer.patienceProgress || 0)
                : null,
    });
  }

  const restaurant = host.simulation.levelDefinition?.restaurant;

  if (restaurant && state.restaurant) {
    for (const table of state.restaurant.tables || []) {
      const definition = restaurant.tables.find(
        /** 表现按稳定餐桌标识关联作者点，不靠数组顺序推测桌位。 */
        (entry: any) => entry.id === table.id,
      );

      const station = state.stations.find(
        /** 未解锁桌子不显示清理提示，也不泄露未来餐区布局。 */
        (entry: any) => entry.id === definition?.stationId,
      );

      if (!station?.active || !['dirty', 'cleaning'].includes(table.phase)) continue;

      labels.push({
        ...definition.cleanPoint,
        y: (definition.cleanPoint.y || 0) + 4,
        id: `restaurant-dirty:${table.id}`,
        kind: 'restaurant-table',
        text: table.phase === 'cleaning' ? '清理' : '脏桌',
        icon: RESTAURANT_CLEAN_ICON,
        patience: table.phase === 'cleaning' ? table.timer / restaurant.cleanSeconds : null,
      });
    }
  }

  for (const station of state.stations || []) {
    if (!station.active || !station.recipe || station.restaurantInputPoints) continue;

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
      label.screenEdgeGuide ||
      host.allMap ||
      Math.hypot(label.x - state.player.x, label.z - state.player.z) <= 55;

    if (!label.visible) continue;

    const actor =
      !label.build && label.kind !== 'input' && host.sceneView.actors.get(String(label.id));

    if (actor) {
      const position = actor.node.worldPosition;

      if (label.localSlot) {
        host.labelWorld.set(label.localSlot[0], label.localSlot[1], label.localSlot[2]);
        Vec3.transformMat4(host.labelWorld, host.labelWorld, actor.node.worldMatrix);
      } else host.labelWorld.set(position.x, position.y + label.y, position.z);
    } else
      host.labelWorld.set(
        label.x,
        label.kind === 'interaction-cue' ? (label.groundY ?? label.y - 1.5) : label.y,
        -label.z,
      );

    const projected = host.camera.worldToScreen(host.labelWorld, host.labelScreen);

    label.screenX = rect.left + (projected.x / canvas.width) * rect.width;
    label.screenY = rect.bottom - (projected.y / canvas.height) * rect.height;

    if (label.kind === 'interaction-cue') {
      label.anchorX = label.screenX;
      label.anchorY = label.screenY;
    }

    if (label.screenEdgeGuide && !host.allMap) {
      const placement = videoOpeningArrowPlacement(
        label.screenX,
        label.screenY,
        {
          left: Math.max(0, rect.left),
          top: Math.max(0, rect.bottom - rect.height),
          right: Math.min(innerWidth, rect.left + rect.width),
          bottom: Math.min(innerHeight, rect.bottom),
        },
        uiScale,
      );

      label.visible = !!placement;

      if (placement) {
        label.screenX = placement.x;
        label.screenY = placement.y;
        label.edgeArrow = placement.edge;
        label.arrowRotation = placement.rotation;
      }

      continue;
    }

    label.visible =
      Number.isFinite(label.screenX) &&
      Number.isFinite(label.screenY) &&
      label.screenX >= 0 &&
      label.screenX <= innerWidth &&
      label.screenY >= 10 &&
      label.screenY <= innerHeight - 15;
  }

  layoutInteractionCueLabels(labels, uiScale, {
    left: Math.max(0, rect.left) + 12,
    top: Math.max(0, rect.bottom - rect.height) + 48,
    right: Math.min(innerWidth, rect.left + rect.width) - 12,
    bottom: Math.min(innerHeight, rect.bottom) - 60,
  });

  separateRestaurantCustomerLabels(labels, uiScale);

  for (const [key, entry] of host.labelNodes) {
    if (!live.has(key)) {
      entry.el.remove();
      entry.connector?.remove();
      entry.endpoint?.remove();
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
      } else if (label.kind === 'delivery-task') {
        entry.el.dataset.kind = 'delivery-task';
        entry.el.style.background = '#f7f3d8f2';
        entry.el.style.color = '#263522';
        entry.el.style.webkitTextStroke = '0';
        entry.el.style.fontWeight = '800';
        entry.tail.hidden = true;
        entry.bar.style.width = '100%';
      } else if (label.kind === 'worker-wage') {
        createCustomerBubble(entry, host.uiIcons['customer-circle']);
        entry.el.dataset.kind = 'worker-wage';
        entry.bar.hidden = true;
        const speech = document.createElement('span');

        speech.style.cssText = [
          'position:absolute;bottom:calc(100% + 8px);left:50%;transform:translateX(-50%);',
          'padding:5px 8px;border-radius:10px;background:#fff5e4ed;',
          'font:400 15px/1.2 "MiniMart Original",system-ui;color:#49351b;',
          '-webkit-text-stroke:0;white-space:nowrap',
        ].join('');

        speech.hidden = true;
        entry.el.appendChild(speech);
        entry.wageSpeech = speech;
      } else if (label.kind === 'thief-alert') {
        entry.el.dataset.kind = label.kind;
        entry.el.style.background = '#fff9e7f5';
        entry.el.style.color = '#b92f20';
        entry.el.style.webkitTextStroke = '0';
        entry.el.style.fontWeight = '900';
        entry.el.style.fontSize = '36px';
        entry.icon.hidden = true;
        entry.icon.style.width = '33px';
        entry.icon.style.height = '33px';
        entry.bar.hidden = true;
        entry.tail.hidden = true;
      } else if (label.kind === 'interaction-cue') {
        entry.el.dataset.kind = 'interaction-cue';
        entry.el.style.zIndex = '1';
        entry.el.style.transformOrigin = '50% 50%';
        entry.el.style.pointerEvents = 'none';
        entry.el.style.background = '#fff5d7f2';
        entry.el.style.color = '#3b2e18';
        entry.el.style.border = '1.5px solid #ac8541';
        entry.el.style.webkitTextStroke = '0';
        entry.el.style.fontWeight = '800';
        entry.icon.style.width = label.product === 'cash' ? '33px' : '23px';
        entry.icon.style.height = label.product === 'cash' ? '33px' : '23px';
        entry.tail.hidden = true;
        entry.bar.hidden = false;

        entry.bar.style.cssText = [
          'position:absolute;bottom:-8px;left:10%;width:80%;height:5px;',
          'background:#dbd8c5;border-radius:4px;overflow:hidden;pointer-events:none',
        ].join('');

        const connector = document.createElement('span');
        const endpoint = document.createElement('span');

        connector.ariaHidden = endpoint.ariaHidden = 'true';
        connector.dataset.kind = 'interaction-cue-line';
        endpoint.dataset.kind = 'interaction-cue-endpoint';

        connector.style.cssText = [
          'position:absolute;left:0;top:0;width:1px;height:1.3px;pointer-events:none;',
          'transform-origin:0 50%;background:#71572dbd;z-index:0',
        ].join('');

        endpoint.style.cssText = [
          'position:absolute;left:0;top:0;width:5px;height:5px;border-radius:50%;',
          'pointer-events:none;background:#fff7d6;border:1px solid #71572d;z-index:0',
        ].join('');

        host.labels.insertBefore(connector, entry.el);
        host.labels.insertBefore(endpoint, entry.el);
        entry.connector = connector;
        entry.endpoint = endpoint;
      } else if (label.kind === 'restaurant-customer') {
        entry.el.dataset.kind = 'restaurant-customer';
        entry.el.style.color = '#5b462d';
        entry.el.style.webkitTextStroke = '0';
        entry.el.style.fontWeight = '700';
        entry.el.style.fontSize = '15px';
        entry.icon.style.width = entry.icon.style.height = '24px';
        entry.bar.style.width = '44px';
        entry.bar.style.height = '5px';
      } else if (label.kind === 'restaurant-table') {
        entry.el.style.background = '#fff2d9ee';
        entry.el.style.color = '#66482e';
        entry.el.style.fontSize = '15px';
        entry.icon.style.width = entry.icon.style.height = '23px';
        entry.el.style.webkitTextStroke = '0';
        entry.tail.hidden = true;
      } else if (label.kind === 'clinic-room' || label.kind === 'clinic-customer') {
        entry.el.dataset.kind = label.kind;
        entry.el.style.background = '#edf8eaf2';
        entry.el.style.color = '#285c4d';
        entry.el.style.fontSize = label.kind === 'clinic-room' ? '16px' : '15px';
        entry.el.style.fontWeight = '800';
        entry.el.style.webkitTextStroke = '0';
        entry.icon.style.width = entry.icon.style.height = '24px';
        entry.tail.hidden = label.kind === 'clinic-room';
        entry.bar.hidden = false;
        entry.bar.style.width = '48px';
        entry.bar.style.height = '5px';
        entry.bar.title = '等候耐心';
        entry.bar.dataset.kind = 'clinic-patience';
      } else if (label.kind === 'input') {
        entry.el.style.background = '#30342c90';
        entry.tail.hidden = true;
      } else if (!label.build && !label.kind) {
        createCustomerBubble(entry, host.uiIcons['customer-circle']);
      }
    }

    if (entry.visible !== label.visible) {
      entry.el.style.display = label.visible ? 'flex' : 'none';

      if (entry.connector) entry.connector.style.display = label.visible ? 'block' : 'none';

      if (entry.endpoint) entry.endpoint.style.display = label.visible ? 'block' : 'none';

      entry.visible = label.visible;
    }

    if (!label.visible) continue;

    if (entry.wageSpeech && entry.speech !== label.speech) {
      entry.wageSpeech.textContent = label.speech;
      entry.wageSpeech.hidden = !label.speech;
      entry.speech = label.speech;
    }

    if (label.kind === 'restaurant-customer' && entry.restaurantMood !== label.restaurantTone) {
      entry.restaurantMood = label.restaurantTone;
      entry.el.style.background = label.restaurantTone === 'escape' ? '#ffe0d9f2' : '#fff5e4ed';
      entry.el.style.color = label.restaurantTone === 'escape' ? '#a33325' : '#5b462d';
      entry.el.style.border = label.restaurantTone === 'escape' ? '1.5px solid #c64b3b' : 'none';
    }

    if (label.kind === 'clinic-customer' && entry.clinicAngry !== !!label.angry) {
      entry.clinicAngry = !!label.angry;
      entry.el.style.background = label.angry ? '#ffe0d9f2' : '#edf8eaf2';
      entry.el.style.color = label.angry ? '#a33325' : '#285c4d';
      entry.el.style.border = label.angry ? '1.5px solid #c64b3b' : 'none';
    }

    const translateY =
      !label.edgeArrow && ((label.build && !label.job) || label.kind === 'max') ? '-100%' : '-50%';

    const transform = [
      `translate3d(${label.screenX}px,${label.screenY}px,0)`,
      ` translate(-50%,${translateY})`,
      ` scale(${label.screenScale || uiScale})`,
    ].join('');

    if (entry.transform !== transform) {
      entry.el.style.transform = transform;
      entry.transform = transform;
    }

    if (entry.connector && entry.endpoint) {
      const startY = label.screenY + label.cueHeight / 2;
      const dx = label.anchorX - label.screenX;
      const dy = label.anchorY - startY;
      const angle = Math.atan2(dy, dx);
      const length = Math.hypot(dx, dy);

      const connectorTransform =
        `translate3d(${label.screenX}px,${startY}px,0)` + ` rotate(${angle}rad) scaleX(${length})`;

      const endpointTransform =
        `translate3d(${label.anchorX}px,${label.anchorY}px,0)` + ' translate(-50%,-50%)';

      if (entry.connectorTransform !== connectorTransform) {
        entry.connector.style.transform = connectorTransform;
        entry.connectorTransform = connectorTransform;
      }

      if (entry.endpointTransform !== endpointTransform) {
        entry.endpoint.style.transform = endpointTransform;
        entry.endpointTransform = endpointTransform;
      }
    }

    if (!label.build && !label.kind) {
      const large = !!(label.queue || label.exit);

      if (entry.large !== large) {
        syncCustomerBubble(entry, large);
        entry.large = large;
      }
    }

    const src =
      label.icon ||
      (label.build
        ? usesVideoPresentation(host.simulation.levelDefinition?.datasetRoot)
          ? VIDEO_COIN_ICON
          : host.cashIcon
        : label.queue
          ? host.uiIcons.checkout
          : label.angry
            ? host.uiIcons.angry
            : label.exit
              ? label.neutral
                ? host.uiIcons.neutral
                : host.uiIcons.smile || host.uiIcons.happy
              : host.uiIcons[label.product] || '');

    if (entry.src !== src && label.kind !== 'max') {
      // 空src可能被浏览器解析为当前HTML，缺少图标时移除属性并隐藏，避免错误图片请求。
      if (src) entry.icon.src = src;
      else entry.icon.removeAttribute('src');

      entry.icon.hidden = !src || label.kind === 'thief-alert';
      entry.src = src;
    }

    const value =
      !label.build && label.angry && !label.escaped && label.kind !== 'clinic-customer'
        ? ''
        : label.text;

    if (entry.value !== value) {
      entry.text.nodeValue = value;
      entry.value = value;
    }

    if (label.build) {
      const arrow = !!next && label.id === padLabelId(next) && !host.allMap;

      if (label.screenEdgeGuide) {
        const edge = !!label.edgeArrow;
        const arrowTransform = edge ? `rotate(${label.arrowRotation}deg)` : '';

        if (entry.edgeArrow !== edge) {
          entry.el.dataset.offscreen = String(edge);
          entry.edgeArrow = edge;
        }

        if (entry.arrowTransform !== arrowTransform) {
          entry.arrow.style.transform = arrowTransform;
          entry.arrowTransform = arrowTransform;
        }
      }

      if (entry.showArrow !== arrow) {
        entry.arrow.style.display = arrow ? '' : 'none';
        entry.showArrow = arrow;
      }
    } else {
      const patience =
        label.kind === 'max' || label.patience == null
          ? null
          : Math.max(0, Math.min(1, label.patience));

      if (entry.patience !== patience || entry.progressKind !== label.progressKind) {
        entry.bar.style.display = patience === null ? 'none' : 'block';

        entry.bar.title =
          label.progressKind === 'cooking'
            ? '加工进度'
            : label.progressKind === 'eating'
              ? '用餐进度'
              : '等候耐心';

        if (patience !== null) {
          entry.fill.style.transform = `scaleX(${patience})`;

          entry.fill.style.background =
            label.progressKind || label.kind === 'restaurant-table'
              ? '#218c9e'
              : patience < 0.3
                ? '#ed6c50'
                : '#83cf4a';
        }

        entry.patience = patience;
        entry.progressKind = label.progressKind;
      }
    }
  }
}
