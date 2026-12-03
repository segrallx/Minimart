import type { SimulationContext, Point } from './SimulationTypes.ts';
import { P, distance, clamp, copy } from './SimulationMath.ts';

// 固定邻居顺序决定等分路径的取舍；跨搜索复用偏移，不改变原轴向与对角访问顺序。
const NAVIGATION_NEIGHBORS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1],
] as const;

/** 独立于引擎的平面网格导航与设施避障近似。 */
export class Navigation {
  game: SimulationContext;
  private routingCustomer: any = null;

  /** 接入共享模拟状态，用可测试的平面导航处理移动和避障。 */
  constructor(game: SimulationContext) {
    this.game = game;
  }

  /** 从玩家当前位置生成点击目标路径，并返回是否找到可行路线。 */
  moveTo(x: number, z: number) {
    const game = this.game;

    game._playerPath = game.findPath(game.state.player, P(x, z));

    return game._playerPath.length > 0;
  }

  /** 同时清空玩家控制路径和实体路径，停止后续自动行走。 */
  cancelMove() {
    const game = this.game;

    game._playerPath = [];
    game.state.player.path = [];
  }

  /** 将角色视作水平圆，检查其是否留在关卡边界内并避开矩形障碍。 */
  isWalkable(x: number, z: number, r: number = this.game.config.radius) {
    const game = this.game;
    const { minX, maxX, minZ, maxZ } = game.levelDefinition.navigation.bounds;

    if (x < minX + r || x > maxX - r || z < minZ + r || z > maxZ - r) return false;

    if (
      this.routingCustomer &&
      game.state.customers.some(
        /** 临时顾客重寻路只加入其他顾客占地，不污染设施导航或原版角色。 */
        (other) =>
          other !== this.routingCustomer &&
          !other.remove &&
          Math.hypot(x - other.x, z - other.z) < game.config.customerMinDistance - 1e-7,
      )
    )
      return false;

    for (const o of game.obstacles) {
      const cx = clamp(x, o.x1, o.x2),
        cz = clamp(z, o.z1, o.z2);

      if ((x - cx) ** 2 + (z - cz) ** 2 < r * r - 1e-7) return false;
    }

    return true;
  }

  /** 把位移拆成短步做连续碰撞检查，受阻时分别沿两轴滑动。 */
  move(actor: any, dx: number, dz: number) {
    const game = this.game;

    const length = Math.hypot(dx, dz),
      steps = Math.max(1, Math.ceil(length / 0.75));

    for (let n = 0; n < steps; n++) {
      const xx = dx / steps,
        zz = dz / steps;

      if (game._clearLine(actor, P(actor.x + xx, actor.z + zz))) {
        actor.x += xx;
        actor.z += zz;
      } else {
        if (game._clearLine(actor, P(actor.x + xx, actor.z))) actor.x += xx;

        if (game._clearLine(actor, P(actor.x, actor.z + zz))) actor.z += zz;
      }
    }
  }

  /** 把玩家放到目标附近可站立位置并重置交互计时，不更改导航路径。 */
  teleport(x: number, z: number) {
    const game = this.game;
    let point = game._nearestFree(P(x, z));

    game.state.player.x = point.x;
    game.state.player.z = point.z;
    game._actionClock = 0;

    return point;
  }

  /** 径向搜索附近可站立点；有限搜索失败时回退关卡玩家出生点。 */
  nearestFree(
    point: Point,
    navigationRadius: number = point.navigationRadius ?? this.game.config.radius,
  ) {
    const game = this.game;

    if (game.isWalkable(point.x, point.z, navigationRadius)) return P(point.x, point.z);

    for (let radius = 1; radius <= 20; radius++)
      for (let i = 0; i < 24; i++) {
        let p = P(
          point.x + Math.cos((i * Math.PI) / 12) * radius,
          point.z + Math.sin((i * Math.PI) / 12) * radius,
        );

        if (
          game.isWalkable(p.x, p.z, navigationRadius) &&
          game._clearLine(point, p, navigationRadius)
        )
          return p;
      }

    return P(game.levelDefinition.playerSpawn.x, game.levelDefinition.playerSpawn.z);
  }

  /** 用当前障碍生成并简化网格 A* 路径；这是平面近似，并非原始 NavMesh。 */
  findPath(from: Point, to: Point) {
    const game = this.game;
    const radius = from.navigationRadius ?? game.config.radius;

    const start = game._nearestFree(from, radius),
      goal = game._nearestFree(to, radius);

    const escape = distance(from, start) > 1e-8 ? [start] : [];

    // 新设施可能在付款玩家身边出现；先按正常速度走完合法脱离段，不跳到净空点。
    if (!game._clearLine(from, start, radius)) return [];

    if (game._clearLine(start, goal, radius)) return escape.concat([goal]);

    const { minX, maxX, minZ, maxZ } = game.levelDefinition.navigation.bounds;

    const step = game.config.gridSize,
      nx = Math.ceil((maxX - minX) / step) + 1,
      nz = Math.ceil((maxZ - minZ) / step) + 1;

    const cell = /** 把世界坐标投到有界网格，避免搜索索引越出关卡。 */ (p) => [
      clamp(Math.round((p.x - minX) / step), 0, nx - 1),
      clamp(Math.round((p.z - minZ) / step), 0, nz - 1),
    ];

    const point = /** 把网格索引还原为用于碰撞检测和行走的世界坐标。 */ ([x, z]: number[]) =>
      P(minX + x * step, minZ + z * step);

    // 只在当前同步搜索内复用碰撞结果；下一次搜索必须读取最新设施与角色半径。
    const walkableCells = new Map<number, boolean>();

    const free = /** 同一网格中心只检测一次完整碰撞，连不可站立结果也缓存。 */ (c) => {
      const id = c[0] + c[1] * nx;
      const cached = walkableCells.get(id);

      if (cached !== undefined) return cached;

      const walkable = game.isWalkable(minX + c[0] * step, minZ + c[1] * step, radius);

      walkableCells.set(id, walkable);

      return walkable;
    };

    const near = /** 寻找可与实际起终点直连的邻近网格，避免路径首尾穿过障碍。 */ (c, anchor) => {
      const valid = /** 同时验证网格边界、站立空间和锚点连线，确保入口可达。 */ (n) =>
        n[0] >= 0 &&
        n[0] < nx &&
        n[1] >= 0 &&
        n[1] < nz &&
        free(n) &&
        game._clearLine(anchor, point(n), radius);

      if (valid(c)) return c;

      for (let k = 1; k < 8; k++)
        for (let a = -k; a <= k; a++)
          for (const b of [-k, k]) {
            for (const d of [
              [a, b],
              [b, a],
            ]) {
              const n = [c[0] + d[0], c[1] + d[1]];

              if (valid(n)) return n;
            }
          }

      return null;
    };

    const s = near(cell(start), start),
      g = near(cell(goal), goal);

    if (!s || !g) return [];

    const key = /** 把二维网格索引编码为搜索表使用的唯一键。 */ (c) => c[0] + c[1] * nx,
      sid = key(s),
      gid = key(g),
      cacheKey = `${radius}:${start.x}:${start.z}:${goal.x}:${goal.z}`;

    if (!this.routingCustomer && game._navCache.has(cacheKey))
      return escape.concat(
        game._navCache
          .get(cacheKey)
          .map(/** 复制缓存路点，避免角色消耗路径时修改共享缓存。 */ (p) => ({ ...p })),
      );

    const open = [sid],
      came = new Map(),
      cost = new Map([[sid, 0]]),
      score = new Map([[sid, Math.hypot(s[0] - g[0], s[1] - g[1])]]),
      closed = new Set();

    let found = false;

    for (let attempt = 0; open.length && attempt < 16000; attempt++) {
      let best = 0;

      for (let i = 1; i < open.length; i++)
        if (score.get(open[i]) < score.get(open[best])) best = i;

      const current = open.splice(best, 1)[0];

      if (current === gid) {
        found = true;
        break;
      }

      closed.add(current);

      const cx = current % nx,
        cz = Math.floor(current / nx);

      for (const [dx, dz] of NAVIGATION_NEIGHBORS) {
        const cc = [cx + dx, cz + dz];

        if (cc[0] < 0 || cc[1] < 0 || cc[0] >= nx || cc[1] >= nz) continue;

        const id = key(cc);

        // 已关闭节点不会再次改善路径；先跳过，避免为无效邻居重复检查整段碰撞。
        if (closed.has(id) || !free(cc)) continue;

        if (!game._clearLine(point([cx, cz]), point(cc), radius)) continue;

        const nc = cost.get(current) + Math.hypot(dx, dz);

        if (nc >= (cost.get(id) ?? Infinity)) continue;

        came.set(id, current);
        cost.set(id, nc);
        score.set(id, nc + Math.hypot(cc[0] - g[0], cc[1] - g[1]));

        if (!open.includes(id)) open.push(id);
      }
    }

    if (!found) return [];

    const raw = [];

    for (let id = gid; id !== sid; id = came.get(id))
      raw.push(point([id % nx, Math.floor(id / nx)]));

    raw.reverse();
    raw.unshift(point(s));
    const path = [];
    let anchor = start;

    for (let i = 0; i < raw.length;) {
      let j = i;

      while (j + 1 < raw.length && game._clearLine(anchor, raw[j + 1], radius)) j++;

      path.push(raw[j]);
      anchor = raw[j];
      i = j + 1;
    }

    if (game._clearLine(path[path.length - 1] ?? start, goal, radius)) path.push(goal);

    // 顾客位置随帧变化，临时绕行路线不得读取或写入只按静态布局索引的共享缓存。
    if (!this.routingCustomer) game._navCache.set(cacheKey, path);

    if (!this.routingCustomer && game._navCache.size > 600) game._navCache.clear();

    return escape.concat(
      path.map(/** 复制新路径路点，避免调用方移动过程污染缓存。 */ (p) => ({ ...p })),
    );
  }

  /** 起点已被新障碍覆盖时，只允许减少圆形角色与该盒的重叠，不赋予外部角色穿墙能力。 */
  private exitsOverlap(a: Point, b: Point, box: any): boolean {
    const x = clamp(a.x, box.x1, box.x2);
    const z = clamp(a.z, box.z1, box.z2);
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const ox = a.x - x;
    const oz = a.z - z;

    if (ox * ox + oz * oz > 1e-12) return ox * dx + oz * dz >= -1e-9 && dx * dx + dz * dz > 1e-12;

    const faces = [
      { distance: a.x - box.x1, outward: -dx },
      { distance: box.x2 - a.x, outward: dx },
      { distance: a.z - box.z1, outward: -dz },
      { distance: box.z2 - a.z, outward: dz },
    ];

    let nearest = Infinity;

    for (const face of faces) nearest = Math.min(nearest, face.distance);

    return faces.some(
      /** 至少朝一个最近边界外移，不能穿过盒心或在原盒内部横穿到另一侧。 */ (face) =>
        face.distance <= nearest + 1e-9 && face.outward > 1e-9,
    );
  }

  /** 检查带角色半径的整段路线是否绕开矩形障碍，而非仅检查端点。 */
  clearLine(
    a: Point,
    b: Point,
    navigationRadius: number = a.navigationRadius ?? this.game.config.radius,
  ) {
    const game = this.game;

    if (
      this.routingCustomer &&
      !this.customerSegmentClear(a, b, this.routingCustomer, game.config.customerMinDistance)
    )
      return false;

    const r = navigationRadius,
      rr = r * r - 1e-7;

    const { minX, maxX, minZ, maxZ } = game.levelDefinition.navigation.bounds;

    for (const point of [a, b])
      if (point.x < minX + r || point.x > maxX - r || point.z < minZ + r || point.z > maxZ - r)
        return false;

    const dx = b.x - a.x,
      dz = b.z - a.z,
      len2 = dx * dx + dz * dz;

    const pointSegment = /** 计算障碍角到路线段的最短距离平方，覆盖擦角碰撞。 */ (x, z) => {
      const t = len2 ? clamp(((x - a.x) * dx + (z - a.z) * dz) / len2, 0, 1) : 0;

      return (x - a.x - t * dx) ** 2 + (z - a.z - t * dz) ** 2;
    };

    const endpointRect = /** 计算路线端点到矩形的距离平方，覆盖靠近障碍边缘的碰撞。 */ (p, o) => {
      const x = clamp(p.x, o.x1, o.x2),
        z = clamp(p.z, o.z1, o.z2);

      return (p.x - x) ** 2 + (p.z - z) ** 2;
    };

    for (const o of game.obstacles) {
      if (endpointRect(a, o) < rr) {
        if (!this.exitsOverlap(a, b, o)) return false;

        continue;
      }

      if (
        Math.max(a.x, b.x) < o.x1 - r ||
        Math.min(a.x, b.x) > o.x2 + r ||
        Math.max(a.z, b.z) < o.z1 - r ||
        Math.min(a.z, b.z) > o.z2 + r
      )
        continue;

      let lo = 0,
        hi = 1,
        intersects = true;

      for (const [origin, delta, min, max] of [
        [a.x, dx, o.x1, o.x2],
        [a.z, dz, o.z1, o.z2],
      ]) {
        if (Math.abs(delta) < 1e-12) {
          if (origin < min || origin > max) {
            intersects = false;
            break;
          }
        } else {
          let t1 = (min - origin) / delta,
            t2 = (max - origin) / delta;

          if (t1 > t2) [t1, t2] = [t2, t1];

          lo = Math.max(lo, t1);
          hi = Math.min(hi, t2);

          if (lo > hi) {
            intersects = false;
            break;
          }
        }
      }

      if (intersects) return false;

      const d2 = Math.min(
        endpointRect(a, o),
        endpointRect(b, o),
        pointSegment(o.x1, o.z1),
        pointSegment(o.x1, o.z2),
        pointSegment(o.x2, o.z1),
        pointSegment(o.x2, o.z2),
      );

      if (d2 < rr) return false;
    }

    return true;
  }

  /** 保存独立的目标坐标并生成角色路线，避免共享目标对象被外部改动。 */
  go(actor: any, target: Point) {
    const game = this.game;

    actor.target = { ...target };
    actor.path = game.findPath(actor, target);
  }

  /** 检查路线对其他顾客的完整扫掠线；既有交叠只允许逐步扩大距离，绝不推开旁人。 */
  private customerSegmentClear(start: Point, next: Point, actor: any, spacing: number): boolean {
    const dx = next.x - start.x;
    const dz = next.z - start.z;
    const lengthSquared = dx * dx + dz * dz;

    for (const other of this.game.state.customers) {
      if (other === actor || other.remove) continue;

      const startSquared = (start.x - other.x) ** 2 + (start.z - other.z) ** 2;
      const endSquared = (next.x - other.x) ** 2 + (next.z - other.z) ** 2;

      const projection = lengthSquared
        ? clamp(((other.x - start.x) * dx + (other.z - start.z) * dz) / lengthSquared, 0, 1)
        : 0;

      const nearestSquared =
        (start.x + dx * projection - other.x) ** 2 + (start.z + dz * projection - other.z) ** 2;

      if (startSquared < spacing * spacing - 1e-7) {
        if (nearestSquared < startSquared - 1e-7 || endSquared <= startSquared + 1e-7) return false;
      } else if (nearestSquared < spacing * spacing - 1e-7) return false;
    }

    return true;
  }

  /** 临时按真实顾客圆形占地重建原目标路线，搜索结束恢复，不改变预约或其他角色导航。 */
  private repathAroundCustomers(actor: any): void {
    const goal = actor.path?.at(-1);

    if (!goal) return;

    this.routingCustomer = actor;

    try {
      const path = this.game.findPath(actor, goal);

      if (path.length && distance(path.at(-1), goal) < 1e-6) actor.path = path;
    } finally {
      this.routingCustomer = null;
    }
  }

  /** 在原路点附近连续侧行避让；双方优先向各自右侧绕开，对向行走不会互相停在中心线。 */
  private customerStep(actor: any, toward: Point, length: number, spacing: number): boolean {
    const dx = toward.x - actor.x;
    const dz = toward.z - actor.z;
    const heading = Math.atan2(dz, dx);
    const angles = [0, -Math.PI / 6, Math.PI / 6, -Math.PI / 3, Math.PI / 3];

    angles.push(-Math.PI / 2, Math.PI / 2, (-2 * Math.PI) / 3, (2 * Math.PI) / 3, Math.PI);

    let selected: Point | null = null;
    let bestScore = Infinity;

    for (const [index, angle] of angles.entries()) {
      const next = {
        x: actor.x + Math.cos(heading + angle) * length,
        z: actor.z + Math.sin(heading + angle) * length,
      };

      if (
        !this.game._clearLine(actor, next) ||
        !this.customerSegmentClear(actor, next, actor, spacing)
      )
        continue;

      const score = distance(next, toward) + Math.abs(angle) * 0.05 + index * 1e-5;

      if (score < bestScore) {
        bestScore = score;
        selected = next;
      }
    }

    if (!selected) return false;

    actor.yaw = Math.atan2(selected.x - actor.x, selected.z - actor.z);
    actor.x = selected.x;
    actor.z = selected.z;

    return true;
  }

  /** 只为显式开启净距的顾客拆分移动；静止、购物、收银及离店者均保留真实占地。 */
  private walkSpacedCustomer(actor: any, dt: number, speed: number, spacing: number): boolean {
    let remaining = Math.max(0, dt * speed);
    let moved = false;

    actor.customerRepathElapsed = (actor.customerRepathElapsed || 0) + dt;

    if (
      actor.customerRepathElapsed >= 0.5 &&
      actor.path?.length > 1 &&
      this.game.state.customers.some(
        /** 旧拐点被购物或排队者长期占住时，不能只在净距圆边缘反复侧移。 */
        (other) => other !== actor && !other.remove && distance(actor.path[0], other) < spacing,
      )
    ) {
      actor.customerRepathElapsed = 0;
      this.repathAroundCustomers(actor);
    }

    while (remaining > 1e-8) {
      const overlap = this.game.state.customers.find(
        /** 已存在的旧档重叠按角色自身步速疏开，检查包括尚未移动的角色。 */
        (other) => other !== actor && !other.remove && distance(actor, other) < spacing - 1e-6,
      );

      if (overlap) {
        const dx = actor.x - overlap.x;
        const dz = actor.z - overlap.z;
        const exact = Math.hypot(dx, dz) < 1e-7;

        const away = {
          x: actor.x + (exact ? (String(actor.id) < String(overlap.id) ? -1 : 1) : dx),
          z: actor.z + (exact ? 0 : dz),
        };

        const length = Math.min(0.5, remaining);

        if (!this.customerStep(actor, away, length, spacing)) break;

        remaining -= length;
        moved = true;
        continue;
      }

      if (!actor.path?.length) break;

      // 侧行后视线可能已越过原静态拐点；跳过可直连的中间点，避免绕着被顾客占住的旧拐点打转。
      while (
        actor.path.length > 1 &&
        this.game._clearLine(actor, actor.path[1]) &&
        this.customerSegmentClear(actor, actor.path[1], actor, spacing)
      )
        actor.path.shift();

      const point = actor.path[0];
      const d = distance(actor, point);

      if (d < 1e-8) {
        actor.path.shift();
        continue;
      }

      if (!this.game._clearLine(actor, point)) {
        const goal = actor.path[actor.path.length - 1];

        actor.path = this.game.findPath(actor, goal);

        if (!actor.path.length || !this.game._clearLine(actor, actor.path[0])) break;

        continue;
      }

      const length = Math.min(0.5, d, remaining);

      if (!this.customerStep(actor, point, length, spacing)) break;

      remaining -= length;
      moved = true;

      if (distance(actor, point) < 1e-8) actor.path.shift();
    }

    actor.moving = moved;

    return (
      !actor.path?.length &&
      !this.game.state.customers.some(
        /** 尚未恢复净距时不能触发取货或收银到站，下一帧继续正常步行脱离。 */
        (other) => other !== actor && !other.remove && distance(actor, other) < spacing - 1e-6,
      )
    );
  }

  /** 按速度消耗本帧路程并精确经过路点；路线受新障碍阻断时重新寻路。 */
  walk(actor: any, dt: number, speed: number) {
    const game = this.game;

    if (game.config.customerMinDistance > 0 && game.state.customers.includes(actor))
      return this.walkSpacedCustomer(actor, dt, speed, game.config.customerMinDistance);

    if (!actor.path?.length) return true;

    let remaining = dt * speed;

    // 不提前丢弃路点：即使只抄近 0.3 单位，也可能切入半径为 3 的门口转角。
    while (actor.path.length && remaining > 0) {
      let point = actor.path[0];

      if (!game._clearLine(actor, point)) {
        const goal = actor.path[actor.path.length - 1];

        actor.path = game.findPath(actor, goal);

        if (!actor.path.length) return false;

        point = actor.path[0];

        if (!game._clearLine(actor, point)) return false;
      }

      const d = distance(actor, point);

      if (d < 1e-8) {
        actor.x = point.x;
        actor.z = point.z;
        actor.path.shift();
        continue;
      }

      const n = Math.min(d, remaining);

      actor.yaw = Math.atan2(point.x - actor.x, point.z - actor.z);

      if (n >= d) {
        actor.x = point.x;
        actor.z = point.z;
        actor.path.shift();
      } else {
        actor.x += ((point.x - actor.x) / d) * n;
        actor.z += ((point.z - actor.z) / d) * n;
      }

      remaining -= n;
    }

    return !actor.path.length;
  }

  /** 合并关卡基础障碍与启用设施的矩形近似，并为交易站位保留角色净空。 */
  buildObstacles() {
    const game = this.game,
      stations = game.state.stations;

    const b = /** 统一构造平面矩形障碍，供设施包围范围加入导航数据。 */ (id, x1, z1, x2, z2) => ({
      id,
      x1,
      z1,
      x2,
      z2,
    });

    const a = copy(game.levelDefinition.navigation.obstacles).filter(
      /** 新院落的初始分隔墙随对应真实扩张拆除，旧关未配置时保留碰撞。 */
      (obstacle) =>
        (!obstacle.disabledAfterStage ||
          !game.state.unlockedStages.includes(obstacle.disabledAfterStage)) &&
        (!obstacle.enabledAfterStage ||
          game.state.unlockedStages.includes(obstacle.enabledAfterStage)),
    );

    for (const s of stations) {
      if (!s.active) continue;

      if (s.navigationObstacles) {
        for (const [index, rectangle] of s.navigationObstacles.entries())
          a.push({
            id: rectangle.id ?? `${s.id}:obstacle:${index}`,
            ...this.fitAuthoredObstacle(s, rectangle),
          });

        continue;
      }

      // 旧关卡未提供原导航盒的作物仍只作为采集触发点，不阻挡角色移动。
      if (s.kind === 'plant') continue;

      // 过宽的货架矩形会挡住已核对的站位；将近似障碍收在原始交易点内侧，
      // 同时为角色身体保留净空。
      let scale = 1;

      const anchors =
        s.kind === 'shelf'
          ? [...s.customerSlots, s.usePoint]
          : s.kind === 'cashier'
            ? [...s.queueSlots, s.usePoint]
            : [];

      const clear = /** 检查指定缩放后的设施矩形是否避开全部交易站位，用于二分收缩障碍。 */ (
        factor,
      ) =>
        anchors.every(
          /** 验证每个交易站位与设施矩形之间保留角色半径及小幅余量。 */ (point) => {
            const cx = clamp(point.x, s.x - (s.width * factor) / 2, s.x + (s.width * factor) / 2),
              cz = clamp(point.z, s.z - (s.depth * factor) / 2, s.z + (s.depth * factor) / 2);

            return Math.hypot(point.x - cx, point.z - cz) >= game.config.radius + 0.05;
          },
        );

      if (anchors.length && !clear(1)) {
        let lo = 0,
          hi = 1;

        for (let iteration = 0; iteration < 30; iteration++) {
          const mid = (lo + hi) / 2;

          if (clear(mid)) lo = mid;
          else hi = mid;
        }

        scale = lo;
      }

      a.push(
        b(
          s.id,
          s.x - (s.width * scale) / 2,
          s.z - (s.depth * scale) / 2,
          s.x + (s.width * scale) / 2,
          s.z + (s.depth * scale) / 2,
        ),
      );
    }

    return a;
  }

  /** 原设施盒保留真实中心与偏移，只对货架和柜台按当前圆形角色半径预留交易点净空。 */
  private fitAuthoredObstacle(station: any, rectangle: any) {
    if (station.preserveNavigationObstacles) return rectangle;

    const customerAnchors =
      station.kind === 'shelf'
        ? station.customerSlots || []
        : station.kind === 'cashier'
          ? station.queueSlots || []
          : [];

    const anchors = customerAnchors.map(
      /** 顾客站位按顾客原烘焙半径保留净空，不套用玩家或员工的较小半径。 */ (point: any) => ({
        point,
        radius: this.game.config.customerNavigationRadius ?? this.game.config.radius,
      }),
    );

    if (station.kind === 'shelf' || station.kind === 'cashier')
      anchors.push({ point: station.usePoint, radius: this.game.config.radius });

    for (const point of station.navigationAccessPoints || [])
      anchors.push({ point, radius: this.game.config.radius });

    const x = (rectangle.x1 + rectangle.x2) / 2;
    const z = (rectangle.z1 + rectangle.z2) / 2;
    const width = rectangle.x2 - rectangle.x1;
    const depth = rectangle.z2 - rectangle.z1;

    const clear = /** 检查候选收缩盒与所有真实站位之间能否容纳角色身体。 */ (scale: number) =>
      anchors.every(
        /** 每个交易点都必须在碰撞盒外保有相应角色半径及数值余量。 */ ({ point, radius }) =>
          Math.hypot(
            point.x - clamp(point.x, x - (width * scale) / 2, x + (width * scale) / 2),
            point.z - clamp(point.z, z - (depth * scale) / 2, z + (depth * scale) / 2),
          ) >=
          radius + 0.05,
      );

    let scale = 1;

    if (anchors.length && !clear(1)) {
      let low = 0;
      let high = 1;

      for (let iteration = 0; iteration < 30; iteration++) {
        const middle = (low + high) / 2;

        if (clear(middle)) low = middle;
        else high = middle;
      }

      scale = low;
    }

    return {
      x1: x - (width * scale) / 2,
      z1: z - (depth * scale) / 2,
      x2: x + (width * scale) / 2,
      z2: z + (depth * scale) / 2,
    };
  }
}
