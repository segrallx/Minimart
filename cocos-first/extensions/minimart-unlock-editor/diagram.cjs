'use strict';

const DEFAULT_WIDTH = 220;
const DEFAULT_HEIGHT = 100;
const COLUMN_GAP = 112;
const ROW_GAP = 72;
const MARGIN = 48;
const EPSILON = 0.000001;

/** 规范节点尺寸并保留原始索引，自动排布与人工路由使用相同身份表。 */
function normalizeNodes(input, positioned) {
  const seen = new Set();

  return input.map(
    /** 未传尺寸采用默认卡片，人工坐标只检查有效性而不会偷偷重排。 */
    (node, index) => {
      if (!node.key || seen.has(node.key)) throw new Error('关系图节点 ID 为空或重复。');

      seen.add(node.key);
      const width = node.width ?? DEFAULT_WIDTH;
      const height = node.height ?? DEFAULT_HEIGHT;

      if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        throw new Error(`关系图节点尺寸无效：${node.key}`);
      }

      if (positioned && (!Number.isFinite(node.x) || !Number.isFinite(node.y))) {
        throw new Error(`关系图节点坐标无效：${node.key}`);
      }

      return { key: node.key, width, height, x: node.x ?? 0, y: node.y ?? 0, index };
    },
  );
}

/** 检查端点并给缺省类型补值，连线 ID 原样保留供界面选择。 */
function normalizeEdges(input, nodes) {
  const keys = new Set(
    nodes.map(
      /** 仅接收当前图内节点，不能把其它场景的引用画成有效连线。 */
      (node) => node.key,
    ),
  );

  return input.map(
    /** 路由内部使用独立索引，不修改外部提供的连线身份。 */
    (edge, index) => {
      if (!keys.has(edge.from) || !keys.has(edge.to)) {
        throw new Error(`关系图连线端点不存在：${edge.from} → ${edge.to}`);
      }

      return { id: edge.id, from: edge.from, to: edge.to, kind: edge.kind ?? 'all', index };
    },
  );
}

/** 将任意侧循环缩成强连通分量，避免普通拓扑排布在合法 OR 回边上卡死。 */
function components(nodes, edges) {
  const outgoing = new Map(
    nodes.map(
      /** 每个节点保留邻接表，独立节点也参与分层。 */
      (node) => [node.key, []],
    ),
  );

  for (const edge of edges) outgoing.get(edge.from).push(edge.to);

  const indices = new Map();
  const lows = new Map();
  const stack = [];
  const onStack = new Set();
  const result = [];
  let next = 0;

  /** 深度遍历只处理当前栈回边，输出分量后不再将其并回其它分量。 */
  function visit(key) {
    indices.set(key, next);
    lows.set(key, next++);
    stack.push(key);
    onStack.add(key);

    for (const target of outgoing.get(key)) {
      if (!indices.has(target)) {
        visit(target);
        lows.set(key, Math.min(lows.get(key), lows.get(target)));
      } else if (onStack.has(target)) lows.set(key, Math.min(lows.get(key), indices.get(target)));
    }

    if (lows.get(key) !== indices.get(key)) return;

    const group = [];
    let member;

    do {
      member = stack.pop();
      onStack.delete(member);
      group.push(member);
    } while (member !== key);

    result.push(group);
  }

  for (const node of nodes) {
    if (!indices.has(node.key)) visit(node.key);
  }

  return result;
}

/** 在缩点后的 DAG 中取最长前置层级，分量内部同列排列以容纳回路。 */
function ranksFor(nodes, edges) {
  const groups = components(nodes, edges);
  const groupOf = new Map();

  groups.forEach(
    /** 保存节点所属分量，后续入边不会递归穿过侧循环。 */
    (group, index) => {
      for (const key of group) groupOf.set(key, index);
    },
  );

  const parents = groups.map(
    /** 每个分量独立去重父分量，重复 AND/OR 连线不增加层深。 */
    () => new Set(),
  );

  for (const edge of edges) {
    const from = groupOf.get(edge.from);
    const to = groupOf.get(edge.to);

    if (from !== to) parents[to].add(from);
  }

  const cache = new Map();

  /** 缩点图不存在环，记忆化计算保证重复跨层连线不会造成指数递归。 */
  function rank(group) {
    if (cache.has(group)) return cache.get(group);

    let value = 0;

    for (const parent of parents[group]) value = Math.max(value, rank(parent) + 1);

    cache.set(group, value);

    return value;
  }

  return new Map(
    nodes.map(
      /** 对同一分量中的全部节点使用相同的稳定列号。 */
      (node) => [node.key, rank(groupOf.get(node.key))],
    ),
  );
}

/** 计算相邻节点在各层中的归一位置，给重心排序提供不同层宽下的可比坐标。 */
function layerPositions(layers) {
  const positions = new Map();

  for (const layer of layers) {
    layer.forEach(
      /** 单节点放在中线，多分支按原有顺序均匀展开。 */
      (node, index) => positions.set(node.key, (index + 0.5) / layer.length),
    );
  }

  return positions;
}

/** 前后交替按重心排列分支，保留稳定索引作为等分时的确定性决胜条件。 */
function orderLayers(layers, edges, ranks) {
  for (let pass = 0; pass < 12; pass++) {
    const forward = pass % 2 === 0;
    const columns = forward ? [...layers.keys()] : [...layers.keys()].reverse();

    for (const column of columns) {
      const positions = layerPositions(layers);
      const scores = new Map();

      for (const node of layers[column]) {
        let total = 0;
        let count = 0;

        for (const edge of edges) {
          const neighbor =
            forward && edge.to === node.key
              ? edge.from
              : !forward && edge.from === node.key
                ? edge.to
                : null;

          if (neighbor === null || ranks.get(neighbor) === column) continue;

          total += positions.get(neighbor);
          count++;
        }

        scores.set(node.key, count ? total / count : positions.get(node.key));
      }

      layers[column].sort(
        /** 相同重心保持稳定场景索引，多次自动排列不会随机跳位。 */
        (a, b) => scores.get(a.key) - scores.get(b.key) || a.index - b.index,
      );
    }
  }
}

/** 对单前置树保留连续子树纵向区域，避免长支线跨过其它分支的主线。 */
function positionForest(nodes, edges) {
  const byKey = new Map(
    nodes.map(
      /** 树布局只调整纵坐标，横坐标仍采用统一分层与实际列宽。 */
      (node) => [node.key, node],
    ),
  );

  const children = new Map(
    nodes.map(
      /** 邻接集合去重同一对节点的不同条件连线。 */
      (node) => [node.key, new Set()],
    ),
  );

  const parents = new Map(
    nodes.map(
      /** 只要存在真实汇合节点就交给通用重心布局，不强行当作树展开。 */
      (node) => [node.key, new Set()],
    ),
  );

  for (const edge of edges) {
    children.get(edge.from).add(edge.to);
    parents.get(edge.to).add(edge.from);
  }

  for (const parentSet of parents.values()) {
    if (parentSet.size > 1) return false;
  }

  const roots = nodes.filter(
    /** 多个独立根按输入顺序排成互不重叠的树区块。 */
    (node) => !parents.get(node.key).size,
  );

  const sizes = new Map();
  const visiting = new Set();
  let cyclic = false;

  /** 子树空间至少容纳父节点，多个子分支之间保留独立走线间隔。 */
  function measure(key) {
    if (visiting.has(key)) {
      cyclic = true;

      return 0;
    }

    if (sizes.has(key)) return sizes.get(key);

    visiting.add(key);
    let sum = 0;

    for (const child of children.get(key)) sum += measure(child);

    sum += Math.max(0, children.get(key).size - 1) * ROW_GAP;
    visiting.delete(key);
    const height = Math.max(byKey.get(key).height, sum);

    sizes.set(key, height);

    return height;
  }

  for (const root of roots) measure(root.key);

  if (cyclic || sizes.size !== nodes.length) return false;

  /** 父节点在子树中央，孩子区域连续分配，祖先与后代的边不会穿越兄弟子树。 */
  function assign(key, top) {
    const node = byKey.get(key);

    node.y = top + (sizes.get(key) - node.height) / 2;
    let childHeight = Math.max(0, children.get(key).size - 1) * ROW_GAP;

    for (const child of children.get(key)) childHeight += sizes.get(child);

    let nextTop = top + (sizes.get(key) - childHeight) / 2;

    for (const child of children.get(key)) {
      assign(child, nextTop);
      nextTop += sizes.get(child) + ROW_GAP;
    }
  }

  let top = MARGIN;

  for (const root of roots) {
    assign(root.key, top);
    top += sizes.get(root.key) + ROW_GAP;
  }

  return true;
}

/** 将排序后的层按最大列宽展开，较短的分支列在垂直方向居中。 */
function positionLayers(nodes, edges) {
  const ranks = ranksFor(nodes, edges);
  const layers = [];

  for (const node of nodes) (layers[ranks.get(node.key)] ??= []).push(node);

  orderLayers(layers, edges, ranks);

  const heights = layers.map(
    /** 行间留出足够避障轨道，不使用相同坐标堆叠同层节点。 */
    (layer) =>
      layer.reduce(
        /** 每张卡片保留自己的真实高度。 */
        (sum, node) => sum + node.height,
        0,
      ) +
      Math.max(0, layer.length - 1) * ROW_GAP,
  );

  const totalHeight = Math.max(0, ...heights);
  let x = MARGIN;

  layers.forEach(
    /** 按列实际尺寸定位，超宽标题卡片不会挤进下一列。 */
    (layer, column) => {
      let y = MARGIN + (totalHeight - heights[column]) / 2;
      let width = 0;

      for (const node of layer) {
        node.x = x;
        node.y = y;
        y += node.height + ROW_GAP;
        width = Math.max(width, node.width);
      }

      x += width + COLUMN_GAP;
    },
  );

  positionForest(nodes, edges);
}

/** 将相邻卡片的出入边按另一端高度排序，减少节点旁边的扇出交叉。 */
function makePorts(nodes, edges) {
  const byKey = new Map(
    nodes.map(
      /** 节点身份查找不依赖排序后的数组位置。 */
      (node) => [node.key, node],
    ),
  );

  const groups = new Map();

  for (const node of nodes) groups.set(node.key, { incoming: [], outgoing: [] });

  for (const edge of edges) {
    groups.get(edge.from).outgoing.push(edge);
    groups.get(edge.to).incoming.push(edge);
  }

  const ports = new Map();

  for (const node of nodes) {
    const group = groups.get(node.key);

    for (const [name, targetField] of [
      ['outgoing', 'to'],
      ['incoming', 'from'],
    ]) {
      group[name].sort(
        /** 另一端从上到下决定端口顺序，同高时使用连线原序稳定决胜。 */
        (a, b) => {
          const left = byKey.get(a[targetField]);
          const right = byKey.get(b[targetField]);

          return left.y + left.height / 2 - right.y - right.height / 2 || a.index - b.index;
        },
      );

      group[name].forEach(
        /** 每条边分配独立端口，避免多边在同一个点相互覆盖。 */
        (edge, index) => {
          const entry = ports.get(edge.index) || {};
          const isSource = name === 'outgoing';

          entry[isSource ? 'start' : 'end'] = {
            x: isSource ? node.x + node.width : node.x,
            y: node.y + (node.height * (index + 1)) / (group[name].length + 1),
          };

          ports.set(edge.index, entry);
        },
      );
    }
  }

  for (const edge of edges) {
    const port = ports.get(edge.index);
    let exitDistance = 20;
    let entryDistance = 20;

    for (const node of nodes) {
      if (
        node.key !== edge.from &&
        port.start.y > node.y &&
        port.start.y < node.y + node.height &&
        node.x > port.start.x
      ) {
        exitDistance = Math.min(exitDistance, (node.x - port.start.x) / 2);
      }

      if (
        node.key !== edge.to &&
        port.end.y > node.y &&
        port.end.y < node.y + node.height &&
        node.x + node.width < port.end.x
      ) {
        entryDistance = Math.min(entryDistance, (port.end.x - node.x - node.width) / 2);
      }
    }

    port.exit = { x: port.start.x + exitDistance, y: port.start.y };
    port.entry = { x: port.end.x - entryDistance, y: port.end.y };
  }

  return ports;
}

/** 判断轴向线段是否穿过障碍内部，贴着边界的安全路径不视为穿卡片。 */
function intersectsRect(a, b, rect) {
  if (Math.abs(a.y - b.y) < EPSILON) {
    return (
      a.y > rect.top + EPSILON &&
      a.y < rect.bottom - EPSILON &&
      Math.max(a.x, b.x) > rect.left + EPSILON &&
      Math.min(a.x, b.x) < rect.right - EPSILON
    );
  }

  return (
    a.x > rect.left + EPSILON &&
    a.x < rect.right - EPSILON &&
    Math.max(a.y, b.y) > rect.top + EPSILON &&
    Math.min(a.y, b.y) < rect.bottom - EPSILON
  );
}

/** 从节点生成导航障碍，正常路线与卡片至少相隔指定安全距离。 */
function rectangles(nodes, padding) {
  return nodes.map(
    /** 路由可在狭窄人工间隔下重试零外扩，但始终避开节点真实内部。 */
    (node) => ({
      key: node.key,
      left: node.x - padding,
      right: node.x + node.width + padding,
      top: node.y - padding,
      bottom: node.y + node.height + padding,
    }),
  );
}

/** 合并浮点近似相同的轨道坐标，防止端口微小误差制造极窄网格。 */
function uniqueCoordinates(values) {
  const sorted = [...values].sort(
    /** 数值排序保持从左到右或从上到下的网格邻接关系。 */
    (a, b) => a - b,
  );

  return sorted.filter(
    /** 只折叠数值误差级别的重复坐标，真实相邻端口仍各自保留。 */
    (value, index) => !index || value - sorted[index - 1] > EPSILON,
  );
}

/** 生成正交可见网格，障碍边缘、端口与外侧绕行轨道都可供 A 星搜索。 */
function navigationGrid(nodes, ports, padding) {
  const rects = rectangles(nodes, padding);
  const xs = [];
  const ys = [];

  for (const rect of rects) {
    xs.push(rect.left, rect.right, rect.left - 16, rect.right + 16);
    ys.push(rect.top, rect.bottom, rect.top - 16, rect.bottom + 16);
  }

  for (const port of ports.values()) {
    xs.push(port.exit.x, port.entry.x);
    ys.push(port.start.y, port.end.y);
  }

  const minimumX = Math.min(0, ...xs);
  const maximumX = Math.max(0, ...xs);
  const minimumY = Math.min(0, ...ys);
  const maximumY = Math.max(0, ...ys);

  for (let lane = 1; lane <= 8; lane++) {
    xs.push(minimumX - lane * 20, maximumX + lane * 20);
    ys.push(minimumY - lane * 20, maximumY + lane * 20);
  }

  return {
    xs: uniqueCoordinates(xs),
    ys: uniqueCoordinates(ys),
    rects,
    links: new Map(),
  };
}

/** 将候选放入小顶堆，代价相同时按递增序号保持搜索确定性。 */
function heapPush(heap, entry) {
  heap.push(entry);
  let index = heap.length - 1;

  while (index > 0) {
    const parent = Math.floor((index - 1) / 2);

    if (
      heap[parent].score < entry.score ||
      (heap[parent].score === entry.score && heap[parent].order <= entry.order)
    )
      break;

    heap[index] = heap[parent];
    index = parent;
  }

  heap[index] = entry;
}

/** 取出最低估计代价节点，避免每步全数组排序拖慢大图人工拖动。 */
function heapPop(heap) {
  const first = heap[0];
  const last = heap.pop();

  if (!heap.length) return first;

  let index = 0;

  while (index * 2 + 1 < heap.length) {
    let child = index * 2 + 1;
    const right = child + 1;

    if (
      right < heap.length &&
      (heap[right].score < heap[child].score ||
        (heap[right].score === heap[child].score && heap[right].order < heap[child].order))
    )
      child = right;

    if (
      last.score < heap[child].score ||
      (last.score === heap[child].score && last.order <= heap[child].order)
    )
      break;

    heap[index] = heap[child];
    index = child;
  }

  heap[index] = last;

  return first;
}

/** 计算两条正交线段的垂直交点，平行或共线路段单独以拥挤代价处理。 */
function crossingPoint(a, b, c, d) {
  const firstHorizontal = Math.abs(a.y - b.y) < EPSILON;
  const secondHorizontal = Math.abs(c.y - d.y) < EPSILON;

  if (firstHorizontal === secondHorizontal) return null;

  const horizontal = firstHorizontal ? [a, b] : [c, d];
  const vertical = firstHorizontal ? [c, d] : [a, b];
  const x = vertical[0].x;
  const y = horizontal[0].y;

  if (
    x < Math.min(horizontal[0].x, horizontal[1].x) - EPSILON ||
    x > Math.max(horizontal[0].x, horizontal[1].x) + EPSILON ||
    y < Math.min(vertical[0].y, vertical[1].y) - EPSILON ||
    y > Math.max(vertical[0].y, vertical[1].y) + EPSILON
  )
    return null;

  return { x, y };
}

/** 比较端点时允许浮点舍入误差，用于忽略同一连线内部的连续拐角。 */
function samePoint(a, b) {
  return Math.abs(a.x - b.x) < EPSILON && Math.abs(a.y - b.y) < EPSILON;
}

/** 对已布线路径增加真实交叉和共线拥挤代价，优先选择空闲轨道。 */
function congestionCost(a, b, paths) {
  let cost = 0;

  for (const points of paths) {
    for (let index = 1; index < points.length; index++) {
      const c = points[index - 1];
      const d = points[index];
      const crossing = crossingPoint(a, b, c, d);

      if (crossing) {
        if (!samePoint(crossing, points[0]) && !samePoint(crossing, points[points.length - 1])) {
          cost += 1600;
        }
      } else if (
        Math.abs(a.y - b.y) < EPSILON &&
        Math.abs(c.y - d.y) < EPSILON &&
        Math.abs(a.y - c.y) < EPSILON
      ) {
        cost +=
          Math.max(
            0,
            Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) -
              Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x)),
          ) * 0.5;
      } else if (
        Math.abs(a.x - b.x) < EPSILON &&
        Math.abs(c.x - d.x) < EPSILON &&
        Math.abs(a.x - c.x) < EPSILON
      ) {
        cost +=
          Math.max(
            0,
            Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y)) -
              Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y)),
          ) * 0.5;
      }
    }
  }

  return cost;
}

/** 缓存网格相邻线段的障碍判定，所有边共享导航网格减少重复碰撞检测。 */
function linkClear(grid, from, to, a, b) {
  const key = from < to ? `${from}:${to}` : `${to}:${from}`;

  if (!grid.links.has(key))
    grid.links.set(
      key,
      !grid.rects.some(
        /** 任何卡片内部都不可通行，连线不能从无关节点的文字区域穿过去。 */
        (rect) => intersectsRect(a, b, rect),
      ),
    );

  return grid.links.get(key);
}

/** 密集累积前置优先使用有限正交候选，保留所有边与避障，不为不可消除的交叉长时间搜索。 */
function denseRoute(port, nodes, index) {
  const bottom =
    Math.max(
      ...nodes.map(
        /** 外侧轨道在所有卡片下方，保证长跨层边不会经过文字区域。 */
        (node) => node.y + node.height,
      ),
    ) +
    24 +
    index * 10;

  const middle = (port.exit.x + port.entry.x) / 2;

  const candidates = [
    [
      port.start,
      port.exit,
      { x: middle, y: port.exit.y },
      { x: middle, y: port.entry.y },
      port.entry,
      port.end,
    ],
    [port.start, port.exit, { x: port.exit.x, y: port.entry.y }, port.entry, port.end],
    [port.start, port.exit, { x: port.entry.x, y: port.exit.y }, port.entry, port.end],
    [
      port.start,
      port.exit,
      { x: port.exit.x, y: bottom },
      { x: port.entry.x, y: bottom },
      port.entry,
      port.end,
    ],
  ];

  const obstacles = rectangles(nodes, 0);

  for (const candidate of candidates) {
    const points = simplify(candidate);

    const blocked = obstacles.some(
      /** 候选数量有限，但每段仍严格检查真实卡片内部。 */
      (rect) =>
        points.some(
          /** 端口边界允许接触，不能用快速布线掩盖穿过节点。 */
          (point, pointIndex) => pointIndex && intersectsRect(points[pointIndex - 1], point, rect),
        ),
    );

    if (!blocked) return points;
  }

  return [];
}

/** 在正交网格搜索最短低交叉路径，方向状态把拐弯代价纳入同一最优状态。 */
function searchRoute(grid, start, end, paths) {
  const width = grid.xs.length;

  const startX = grid.xs.findIndex(
    /** 端口已加入网格，只使用容差查找处理可能的重复坐标折叠。 */
    (value) => Math.abs(value - start.x) < EPSILON,
  );

  const startY = grid.ys.findIndex(
    /** 起点纵轴与节点扇出端口保持精确对齐。 */
    (value) => Math.abs(value - start.y) < EPSILON,
  );

  const endX = grid.xs.findIndex(
    /** 终点横轴为目标左侧的独立入边轨道。 */
    (value) => Math.abs(value - end.x) < EPSILON,
  );

  const endY = grid.ys.findIndex(
    /** 终点纵轴来自目标卡片的入边端口。 */
    (value) => Math.abs(value - end.y) < EPSILON,
  );

  const initial = (startY * width + startX) * 3;
  const costs = new Map([[initial, 0]]);
  const parents = new Map();
  const heap = [];
  let order = 0;

  heapPush(heap, {
    key: initial,
    x: startX,
    y: startY,
    direction: 0,
    cost: 0,
    score: 0,
    order: order++,
  });

  while (heap.length) {
    const current = heapPop(heap);

    if (current.cost !== costs.get(current.key)) continue;

    if (current.x === endX && current.y === endY) {
      const result = [];
      let key = current.key;

      while (key !== undefined) {
        const location = Math.floor(key / 3);

        result.push({ x: grid.xs[location % width], y: grid.ys[Math.floor(location / width)] });
        key = parents.get(key);
      }

      return result.reverse();
    }

    const from = current.y * width + current.x;
    const a = { x: grid.xs[current.x], y: grid.ys[current.y] };

    for (const [dx, dy, direction] of [
      [1, 0, 1],
      [0, 1, 2],
      [0, -1, 2],
      [-1, 0, 1],
    ]) {
      const x = current.x + dx;
      const y = current.y + dy;

      if (x < 0 || x >= width || y < 0 || y >= grid.ys.length) continue;

      const to = y * width + x;
      const b = { x: grid.xs[x], y: grid.ys[y] };

      if (!linkClear(grid, from, to, a, b)) continue;

      const distance = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
      const bend = current.direction && current.direction !== direction ? 32 : 0;
      const cost = current.cost + distance + bend + congestionCost(a, b, paths);
      const key = to * 3 + direction;

      if (cost >= (costs.get(key) ?? Infinity)) continue;

      costs.set(key, cost);
      parents.set(key, current.key);
      const estimate = Math.abs(b.x - end.x) + Math.abs(b.y - end.y);

      heapPush(heap, { key, x, y, direction, cost, score: cost + estimate, order: order++ });
    }
  }

  return [];
}

/** 移除重复点和同向中间网格点，使 SVG 连线保持简洁正交折线。 */
function simplify(points) {
  const result = [];

  for (const point of points) {
    if (result.length && samePoint(result[result.length - 1], point)) continue;

    if (result.length > 1) {
      const a = result[result.length - 2];
      const b = result[result.length - 1];

      if (
        (Math.abs(a.x - b.x) < EPSILON && Math.abs(b.x - point.x) < EPSILON) ||
        (Math.abs(a.y - b.y) < EPSILON && Math.abs(b.y - point.y) < EPSILON)
      )
        result.pop();
    }

    result.push(point);
  }

  return result;
}

/** 输出纯 M/L 路径，控制坐标精度避免浮点尾数污染 SVG 属性。 */
function svgPath(points) {
  return points
    .map(
      /** 首点使用移动命令，后续均为水平或垂直直线。 */
      (point, index) =>
        `${index ? 'L' : 'M'}${Math.round(point.x * 1000) / 1000} ` +
        `${Math.round(point.y * 1000) / 1000}`,
    )
    .join(' ');
}

/** 统计每对路径的独立正交交点，共同图端点不计为视觉交叉。 */
function countCrossings(edges) {
  let count = 0;

  for (let left = 0; left < edges.length; left++) {
    for (let right = left + 1; right < edges.length; right++) {
      const a = edges[left].points;
      const b = edges[right].points;
      const points = new Set();

      for (let i = 1; i < a.length; i++) {
        for (let j = 1; j < b.length; j++) {
          const point = crossingPoint(a[i - 1], a[i], b[j - 1], b[j]);

          if (!point) continue;

          if (
            samePoint(point, a[0]) ||
            samePoint(point, a[a.length - 1]) ||
            samePoint(point, b[0]) ||
            samePoint(point, b[b.length - 1])
          )
            continue;

          points.add(`${Math.round(point.x * 1000)}:${Math.round(point.y * 1000)}`);
        }
      }

      count += points.size;
    }
  }

  return count;
}

/** 保留人工节点位置并按当前障碍重新布线，不能通过路由函数偷偷移动卡片。 */
function routeDiagram(input) {
  const nodes = normalizeNodes(input.nodes, true);
  const edges = normalizeEdges(input.edges, nodes);

  if (!nodes.length) return { nodes: [], edges: [], width: 480, height: 320, crossings: 0 };

  const ports = makePorts(nodes, edges);
  const dense = edges.length > nodes.length * 2;
  const grids = dense ? [] : [navigationGrid(nodes, ports, 8), navigationGrid(nodes, ports, 0)];
  const paths = [];
  const routed = new Map();

  const ordered = [...edges].sort(
    /** 先布较短的局部边，长跨层边可使用外侧轨道绕过已确认的主线。 */
    (a, b) => {
      const left = ports.get(a.index);
      const right = ports.get(b.index);

      return (
        Math.abs(left.start.x - left.end.x) - Math.abs(right.start.x - right.end.x) ||
        a.index - b.index
      );
    },
  );

  for (const edge of ordered) {
    const port = ports.get(edge.index);
    const start = port.exit;
    const end = port.entry;
    let points = dense ? denseRoute(port, nodes, edge.index) : [];

    if (!points.length && !grids.length)
      grids.push(navigationGrid(nodes, ports, 8), navigationGrid(nodes, ports, 0));

    for (const grid of points.length ? [] : grids) {
      const route = searchRoute(grid, start, end, dense ? [] : paths);

      if (!route.length) continue;

      const candidate = simplify([port.start, ...route, port.end]);

      const blocked = rectangles(nodes, 0).some(
        /** 起止短接线同样必须避开其它节点，人工重叠时不伪造可用路线。 */
        (rect) =>
          candidate.some(
            /** 节点边界端口合法，但任何真实内部穿越都拒绝交付。 */
            (point, index) => index && intersectsRect(candidate[index - 1], point, rect),
          ),
      );

      if (!blocked) {
        points = candidate;

        break;
      }
    }

    paths.push(points);

    routed.set(edge.index, {
      id: edge.id,
      from: edge.from,
      to: edge.to,
      kind: edge.kind,
      points,
      path: svgPath(points),
    });
  }

  const outputNodes = nodes.map(
    /** 内部排序索引不进入持久化布局，界面只拿身份、坐标和尺寸。 */
    ({ key, x, y, width, height }) => ({ key, x, y, width, height }),
  );

  const outputEdges = edges.map(
    /** 最终输出恢复调用者边顺序，避免连线 DOM 选择因布线优先级而抖动。 */
    (edge) => routed.get(edge.index),
  );

  const allPoints = outputEdges.flatMap(
    /** 画布边界包含外侧绕行线，不截断向右或向下的长边。 */
    (edge) => edge.points,
  );

  return {
    nodes: outputNodes,
    edges: outputEdges,
    width: Math.max(
      480,
      ...nodes.map(
        /** 真实卡片右边界必须完整放进画布。 */
        (node) => node.x + node.width + MARGIN,
      ),
      ...allPoints.map(
        /** 路由绕到卡片外侧时同步扩大画布范围。 */
        (point) => point.x + MARGIN,
      ),
    ),
    height: Math.max(
      320,
      ...nodes.map(
        /** 卡片底边也参与画布尺寸，不使用固定行数截断。 */
        (node) => node.y + node.height + MARGIN,
      ),
      ...allPoints.map(
        /** 折线路径下探时保留完整可视范围。 */
        (point) => point.y + MARGIN,
      ),
    ),
    crossings: countCrossings(outputEdges),
  };
}

/** 显式自动排列才移动节点；分层排序后复用与人工编辑一致的正交避障路由。 */
function autoLayoutDiagram(input) {
  const nodes = normalizeNodes(input.nodes, false);
  const edges = normalizeEdges(input.edges, nodes);

  if (!nodes.length) return { nodes: [], edges: [], width: 480, height: 320, crossings: 0 };

  positionLayers(nodes, edges);

  return routeDiagram({ nodes, edges });
}

module.exports = { autoLayoutDiagram, routeDiagram };
