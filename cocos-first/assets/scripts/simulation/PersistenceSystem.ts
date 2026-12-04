import { copy, clamp } from './SimulationMath.ts';
import type { SimulationContext, SimulationState, Worker } from './SimulationTypes.ts';
import { normalizeOwnerUpgrades, FACTORY_SPEEDS } from '../UpgradeRules.ts';

interface StorageAdapter {
  setItem(key: string, value: string): void;
  getItem(key: string): string | null;
}

/** 保存动态经营进度，并按当前关卡重建静态布局和依赖关系。 */
export class PersistenceSystem {
  game: SimulationContext;

  /** 接入当前关卡的共享模拟状态，使存档可重绑编辑后的静态配置。 */
  constructor(game: SimulationContext) {
    this.game = game;
  }

  /** 按当前岗位的显式设施清单或分区回退核对旧任务，规则与员工正常选任务保持一致。 */
  private workerStationAllowed(
    worker: Worker,
    stationId: string | undefined,
    side: 'source' | 'target',
  ) {
    const station = this.game.station(stationId);

    if (!station) return false;

    const ids =
      side === 'source' ? worker.sourceStations : (worker.targetStations ?? worker.stations);

    return ids
      ? ids.includes(station.id)
      : !worker.sectionId || station.sectionId === worker.sectionId;
  }

  /** 岗位职责变更时中止越界旧任务，合法携货重定向本岗目标，无归属实物交回玩家且不重复生成。 */
  private constrainWorkerBindings(worker: Worker): void {
    const game = this.game;

    const allowed = /** 员工未限制商品时继续保留原全店搬运范围。 */ (product: string) =>
      !worker.products || worker.products.includes(product);

    const inventory = worker.inventory || [];

    for (const product of inventory)
      if (!allowed(product) && game.products[product]) game.state.player.inventory.push(product);

    worker.inventory = inventory.filter(
      /** 只移走本岗已不再负责的商品，其他实物仍留给该员工续送。 */ (product) => allowed(product),
    );

    const taskInvalid =
      worker.task &&
      (!allowed(worker.task.product) ||
        !this.workerStationAllowed(worker, worker.task.dest, 'target') ||
        (worker.task.phase === 'fetch' &&
          !this.workerStationAllowed(worker, worker.task.source, 'source')));

    const deliveryInvalid =
      worker.delivery && !this.workerStationAllowed(worker, worker.delivery.id, 'target');

    if (taskInvalid) worker.task = null;

    if (deliveryInvalid) worker.delivery = null;

    if (worker.inventory.length && !worker.delivery && (taskInvalid || deliveryInvalid)) {
      const product = worker.inventory[0];

      const destination = game.state.stations.find(
        /** 当前已建且职责允许的对应货架或投料口优先接收旧背包，禁止继续跨区交付。 */
        (station) =>
          station.active &&
          this.workerStationAllowed(worker, station.id, 'target') &&
          (worker.role === 'shelf'
            ? station.kind === 'shelf' && station.product === product
            : Object.prototype.hasOwnProperty.call(station.recipe || {}, product)),
      );

      if (destination)
        worker.delivery = {
          id: destination.id,
          point: copy(destination.kind === 'shelf' ? destination.usePoint : destination.inputPoint),
        };
      else {
        // 当前没有合法接货设施时返还真实携货，避免员工带着无目标背包永久卡住。
        for (const item of worker.inventory)
          if (game.products[item]) game.state.player.inventory.push(item);

        worker.inventory = [];
        worker.task = null;
      }
    }

    if (taskInvalid || deliveryInvalid) {
      worker.target = null;
      worker.path = [];
      worker.clock = 0;
    }
  }

  /** 序列化动态进度、随机序列和布局指纹，以便确定性继续经营。 */
  serialize(): string {
    const game = this.game;

    return JSON.stringify({
      format: 'minimart-first-cocos',
      version: 1,
      levelId: game.levelDefinition.id,
      layoutHash: this.layoutHash(),
      state: game.state,
      random: game._seed,
      nextId: game._nextId,
      nextCoinId: game._nextCoinId,
      spawnClock: game._spawnClock,
      config: game.config,
    });
  }

  /** 通过存储适配器写入存档；不可用或写入失败时返回失败而不中断游戏。 */
  save(storage: StorageAdapter, key: any = 'minimart-first-cocos-v1'): boolean {
    if (!storage?.setItem) return false;

    try {
      storage.setItem(key, this.serialize());

      return true;
    } catch {
      return false;
    }
  }

  /** 对影响寻路和任务绑定的静态布局计算指纹，不把库存等经营进度纳入。 */
  private layoutHash(): string {
    const definition = this.game.levelDefinition;

    const json = JSON.stringify({
      navigation: definition.navigation,
      deliveryTasks: definition.deliveryTasks,
      agentRadius: this.game.config.radius,
      customerNavigationRadius: this.game.config.customerNavigationRadius,
      facilityTransforms: definition.facilityTransforms,
      interactionAreas: definition.interactionAreas,
      customerExits: definition.customerExits,
      customerActivationSlots: definition.customerActivationSlots,
      customerGroups: definition.customerGroups,
      restaurant: definition.restaurant,
      clinic: definition.clinic,
      stations: definition.stations.map(
        /** 提取设施位置与交互槽位，检测编辑器布局变化对旧路径的影响。 */ (station) => ({
          id: station.id,
          x: station.x,
          z: station.z,
          width: station.width,
          depth: station.depth,
          use: station.usePoint,
          input: station.inputPoint,
          output: station.outputPoint,
          customer: station.customerSlots,
          queue: station.queueSlots,
          queueEntryPoint: station.queueEntryPoint,
          lookAtPoints: station.lookAtPoints,
          navigationObstacles: station.navigationObstacles,
        }),
      ),
      jobs: definition.jobs.map(
        /** 提取岗位职责和设施绑定，检测旧员工任务是否需要重新绑定。 */ (job) => ({
          id: job.id,
          role: job.role,
          products: job.products,
          stations: job.stations,
          sourceStations: job.sourceStations,
          targetStations: job.targetStations,
          visualRole: job.visualRole,
          cashierStationId: job.cashierStationId,
          sectionId: job.sectionId,
        }),
      ),
    });

    let hash = 2166136261;

    for (let i = 0; i < json.length; i++)
      hash = Math.imul(hash ^ json.charCodeAt(i), 16777619) >>> 0;

    return hash.toString(16);
  }

  /** 先校验存档结构与标识，再恢复动态进度并以当前关卡重建静态布局和依赖。 */
  load(data: unknown): boolean {
    const game = this.game,
      definition = game.levelDefinition;

    try {
      const save = typeof data === 'string' ? JSON.parse(data) : (data as any);
      const state = save?.state;

      if (
        save?.format !== 'minimart-first-cocos' ||
        save.version !== 1 ||
        !state ||
        !Array.isArray(state.stations)
      )
        return false;

      const retiredStages = new Set(definition.retiredStageIds || []);
      const retiredJobs = new Set(definition.retiredJobIds || []);

      if (
        definition.customerDemand?.openingOrders &&
        state.openingDemandIndex !== undefined &&
        (!Number.isInteger(state.openingDemandIndex) || state.openingDemandIndex < 0)
      )
        return false;

      if (
        !Number.isFinite(state.money) ||
        state.money < 0 ||
        !Number.isInteger(state.stage) ||
        state.stage < 0 ||
        state.stage > definition.stages.length + retiredStages.size
      )
        return false;

      if (!Array.isArray(state.player?.inventory)) return false;

      if (
        !['unlockedStages', 'hired', 'customers', 'workers', 'cashPickups', 'upgradePads'].every(
          /** 确认后续恢复流程依赖的集合均为数组，拒绝缺损存档。 */ (key) =>
            Array.isArray(state[key]),
        ) ||
        !state.upgrades ||
        !state.stats
      )
        return false;

      if (
        !Number.isFinite(state.player.x) ||
        !Number.isFinite(state.player.z) ||
        !Number.isFinite(state.player.capacity) ||
        state.player.capacity < 1
      )
        return false;

      const taskProgress = state.deliveryTaskProgress || {};

      for (const task of definition.deliveryTasks || []) {
        const amount = taskProgress[task.id] ?? 0;

        if (!Number.isInteger(amount) || amount < 0) return false;
      }

      const products = new Set(Object.keys(game.products));

      if (
        state.player.inventory.some(
          /** 拒绝背包中当前规则不支持的商品，避免恢复后出现未知库存。 */ (product: string) =>
            !products.has(product),
        )
      )
        return false;

      if (
        state.unlockedStages.some(
          /** 查找存档中既不属于当前关卡也不属于已声明退役别名的解锁阶段。 */ (id: string) =>
            !retiredStages.has(id) &&
            !definition.stages.some(
              /** 按标识核对当前关卡仍存在该解锁阶段。 */ (stage) => stage.id === id,
            ),
        ) ||
        new Set(state.unlockedStages).size !== state.unlockedStages.length ||
        state.stage !== state.unlockedStages.length
      )
        return false;

      if (
        state.hired.some(
          /** 查找当前关卡已不再提供的已雇佣岗位。 */ (id: string) =>
            !retiredJobs.has(id) &&
            !definition.jobs.some(/** 按标识核对当前关卡仍存在该岗位。 */ (job) => job.id === id),
        )
      )
        return false;

      const expected = new Set(
        definition.stations.map(
          /** 收集当前设施标识，作为存档设施完整性校验的待匹配集合。 */ (station) => station.id,
        ),
      );

      if (
        state.stations.some(
          /** 逐项消耗合法设施标识，重复或未知标识都会使存档无效。 */ (station: { id: string }) =>
            !expected.delete(station.id),
        )
      )
        return false;

      if (expected.size) {
        const restaurant = definition.restaurant;

        const additions = new Set(
          restaurant
            ? [
                restaurant.kitchenStationId,
                ...(restaurant.cashStationId ? [restaurant.cashStationId] : []),
                restaurant.tomatoFieldId,
                ...restaurant.eggStationIds,
                ...restaurant.tables.map(
                  /** 只有第二章显式声明的新设施可以补入旧第一章存档。 */ (table) =>
                    table.stationId,
                ),
              ]
            : [],
        );

        const firstChapterUpgrade =
          !state.restaurant &&
          [...expected].every(
            /** 第一章旧档可补入已声明的新章节设施，但不能接受未知设施缺失。 */ (id) =>
              additions.has(id) ||
              (!!definition.clinic && !state.clinic && id.startsWith('clinic-')),
          );

        const cashStationUpgrade =
          !!restaurant?.cashStationId &&
          expected.size === 1 &&
          expected.has(restaurant.cashStationId);

        const clinicUpgrade =
          !!definition.clinic &&
          !state.clinic &&
          [...expected].every(
            /** 同时兼容更早餐馆现金台升级与新增医馆，但不接受其它旧设施缺损。 */
            (id) =>
              id === restaurant?.cashStationId ||
              definition.stations.some(
                /** 本章设施使用稳定独立前缀，不误认原餐馆或祭祀设施。 */
                (station) => station.id === id && station.id.startsWith('clinic-'),
              ),
          );

        if (
          save.levelId !== definition.id ||
          (!firstChapterUpgrade && !cashStationUpgrade && !clinicUpgrade)
        )
          return false;

        state.stations = [
          ...state.stations,
          ...game
            ._createStations()
            .filter(
              /** 新设施按当前锁定开局补齐，不注资、不改第一章库存或已扣款。 */ (station: {
                id: string;
              }) => expected.has(station.id),
            ),
        ];
      }

      const layoutChanged =
        save.layoutHash !== undefined
          ? save.layoutHash !== this.layoutHash()
          : state.stations.some(
              /** 兼容无布局指纹的旧存档，比较关键位置来判断是否必须重建路线。 */ (
                previous: any,
              ) => {
                const next = definition.stations.find(
                  /** 为旧存档设施找到同标识的当前静态定义。 */ (station) =>
                    station.id === previous.id,
                );

                return (
                  next.x !== previous.x ||
                  next.z !== previous.z ||
                  JSON.stringify(next.usePoint) !== JSON.stringify(previous.usePoint) ||
                  JSON.stringify(next.customerSlots) !== JSON.stringify(previous.customerSlots)
                );
              },
            );

      const rebindWorkers: any[] = [];

      game.state = copy(state);
      const loaded = game.state;

      // 原供需列表在读档后按当前设施重新登记，不能沿用编辑前的商品候选缓存。
      delete loaded.proceduralSupplyProducts;
      delete loaded.proceduralSupplyUpdatedAt;

      if (Number.isFinite(game.config.customerNavigationRadius)) {
        for (const customer of loaded.customers)
          customer.navigationRadius = game.config.customerNavigationRadius;
      }

      // 剩余初始现金保留身份，位置和金额使用当前编辑配置。
      const remainingCash = new Set(
        Array.isArray(state.initialCash)
          ? state.initialCash.map(
              /** 保留未领取初始现金的身份，不沿用存档中可能过期的摆放参数。 */ (cash: {
                id: string;
              }) => cash.id,
            )
          : [],
      );

      loaded.initialCash = definition.initialCash
        .filter(
          /** 仅恢复尚未领取的初始现金，金额和位置仍以当前关卡定义为准。 */ (cash) =>
            remainingCash.has(cash.id),
        )
        .map(/** 复制当前现金定义，避免领取时修改关卡源数据。 */ (cash) => ({ ...cash }));

      loaded.upgradePads = [];

      loaded.playerLevelXP = Number.isFinite(loaded.playerLevelXP)
        ? Math.max(0, loaded.playerLevelXP)
        : 0;

      // 玩家轨道在挂载状态后按当前场景配置统一归一化，自定义速度等级不能被旧迁移清零。
      loaded.currentDemandIndex = loaded.currentDemandIndex || 0;
      loaded.temporaryDemandIndex = loaded.temporaryDemandIndex || 0;

      if (definition.customerDemand?.openingOrders?.length) {
        const assigned = Math.max(
          Number.isInteger(save.nextId) ? save.nextId - 1 : 0,
          Math.max(loaded.served || 0, loaded.currentDemandIndex) +
            loaded.customers.filter(
              /** 老档持单顾客和累计顾客编号共同补足历史消费，离场弃单也不能重放新手订单。 */
              (customer) =>
                customer.phase !== 'exit' && !customer.remove && customer.demand?.length,
            ).length,
        );

        loaded.openingDemandIndex = Math.min(
          definition.customerDemand.openingOrders.length,
          loaded.openingDemandIndex ?? assigned,
        );
      }

      if (retiredJobs.size) {
        for (const worker of loaded.workers) {
          if (!retiredJobs.has(worker.jobId)) continue;

          // 员工退场时把真实携货交还玩家；可暂时超容量，交付后自然恢复容量约束。
          for (const product of worker.inventory || [])
            if (products.has(product)) loaded.player.inventory.push(product);
        }

        loaded.hired = loaded.hired.filter(
          /** 仅移除明确退役岗位，保留其他员工的身份和雇佣历史。 */ (id) => !retiredJobs.has(id),
        );

        loaded.workers = loaded.workers.filter(
          /** 退休员工不再进入AI与渲染更新，携货已在上一步迁回玩家。 */
          (worker) => !retiredJobs.has(worker.jobId),
        );

        for (const id of retiredJobs) {
          if (loaded.jobPaid) delete loaded.jobPaid[id];

          if (loaded.progressionCompletedAt) delete loaded.progressionCompletedAt[`job:${id}`];
        }
      }

      loaded.unlockedStages = Array.from(
        new Set([
          ...loaded.unlockedStages.filter(
            /** 读档时移除已合并退役的旧阶段别名，避免污染当前建设进度与地贴。 */ (id: string) =>
              !retiredStages.has(id),
          ),
          ...definition.initialUnlockedStages,
        ]),
      );

      if (loaded.expansionPaid) {
        for (const id of retiredStages) delete loaded.expansionPaid[id];
      }

      if (Array.isArray(loaded.padCashInFlight)) {
        loaded.padCashInFlight = loaded.padCashInFlight.filter(
          /** 丢弃指向已退役阶段或岗位的遗留在途款，历史支出保留且不重复退款。 */ (bill: {
            id: string;
            isJob?: boolean;
          }) => (bill.isJob ? !retiredJobs.has(bill.id) : !retiredStages.has(bill.id)),
        );
      }

      loaded.stage = loaded.unlockedStages.length;
      const recordedStartingMoney = loaded.stats.startingMoney;

      // 仅对早于开局本金机制的历史旧档做一次幂等补足，防止新增首田/首架费用导致零元死锁。
      if ((definition.startingMoney ?? 0) > 0 && loaded.stats.startingMoney === undefined) {
        const unlockedSet = new Set<string>(loaded.unlockedStages);

        const shelfStationIds = new Set(
          definition.stations
            .filter(
              /** 收集所有销售货架以识别首个可产生客流营收的阶段。 */ (s) => s.kind === 'shelf',
            )
            .map(/** 仅保留设施标识供阶段匹配。 */ (s) => s.id),
        );

        const firstShelfStageIndex = definition.stages.findIndex(
          /** 定位首座销售货架所属阶段，避免缺首架时无客流可赚取建设费。 */ (stage) =>
            stage.stations.some(
              /** 阶段内任一设施属于销售货架即计入首次营业门槛。 */ (id) => shelfStationIds.has(id),
            ),
        );

        let neededCapital = 0;

        for (let index = 0; index < definition.stages.length; index++) {
          const stage = definition.stages[index];

          if (unlockedSet.has(stage.id) || stage.cost <= 0) continue;

          const beforeFirstShelf = firstShelfStageIndex >= 0 && index <= firstShelfStageIndex;

          const blocksUnlockedLater = definition.stages.some(
            /** 找出夹在已解锁后期阶段之前、本次新拆分出来的付费缺口。 */ (later) =>
              unlockedSet.has(later.id) && later.requires.includes(stage.id),
          );

          if (beforeFirstShelf || blocksUnlockedLater) {
            neededCapital += Math.max(0, stage.cost - (loaded.expansionPaid?.[stage.id] || 0));
          }
        }

        const grant = Math.min(definition.startingMoney!, neededCapital);

        loaded.money += grant;
        loaded.stats.startingMoney = grant;
      }

      // 价格上调后仅补未营业旧档的实际开局缺口，已付与在途纸币及可拾现金不能重复计算。
      if (
        Number.isFinite(recordedStartingMoney) &&
        recordedStartingMoney >= 0 &&
        recordedStartingMoney < (definition.startingMoney ?? 0)
      ) {
        const firstShelfIndex = definition.stages.findIndex(
          /** 首次销售货架建好后即视为已经营业，不再通过此分支赠送新版本本金差额。 */
          (stage) =>
            stage.stations.some(
              /** 用当前作者设施类型定位首个营业节点，而非写死文兄阶段名称。 */ (id) =>
                definition.stations.some(
                  /** 阶段内存在销售货架即属于首次可营业门槛。 */ (station) =>
                    station.id === id && station.kind === 'shelf',
                ),
            ),
        );

        if (
          firstShelfIndex >= 0 &&
          !loaded.unlockedStages.includes(definition.stages[firstShelfIndex].id)
        ) {
          const required = definition.stages.slice(0, firstShelfIndex + 1).reduce(
            /** 只统计开业前尚未建成设施的未支付金额，扣除已扣钱包但尚未飞抵的纸币。 */
            (sum, stage) => {
              if (loaded.unlockedStages.includes(stage.id)) return sum;

              const inFlight = (loaded.padCashInFlight || []).reduce(
                /** 招聘纸币不属于建设本金门槛，也不能替代首田首架付款。 */ (amount, bill) =>
                  amount + (!bill.isJob && bill.id === stage.id ? bill.amount : 0),
                0,
              );

              return (
                sum + Math.max(0, stage.cost - (loaded.expansionPaid?.[stage.id] || 0) - inFlight)
              );
            },
            0,
          );

          const cash = [...loaded.cashPickups, ...loaded.initialCash].reduce(
            /** 可领取现金仍属于原有开局资产，不能因为暂时没捡就再补一份。 */ (sum, note) =>
              sum + Math.max(0, note.value || 0),
            0,
          );

          const grant = Math.max(
            0,
            Math.min(
              definition.startingMoney! - recordedStartingMoney,
              required - loaded.money - cash,
            ),
          );

          loaded.money += grant;
          loaded.stats.startingMoney = recordedStartingMoney + grant;
        }
      }

      const activated = new Set(loaded.unlockedStages);

      for (const station of definition.stations) {
        const owner = definition.stages.find(
          /** 根据可编辑的设施归属关系查找解锁阶段，不依赖阶段和设施同名。 */ (stage) =>
            stage.stations.includes(station.id),
        );

        if (owner && activated.has(owner.id)) activated.add(station.id);
      }

      if (!Array.isArray(loaded.customerActivatedSlots))
        loaded.customerActivatedSlots = definition.customerActivationSlots
          .filter(
            /** 筛选所属阶段或设施已经激活的顾客出生槽。 */ (slot) => activated.has(slot.stage),
          )
          .map(/** 记录已激活出生槽的标识，用于兼容旧存档的顾客解锁进度。 */ (slot) => slot.id);

      const defaults = game._createStations();

      for (const station of loaded.stations) {
        const source = defaults.find(
          /** 为存档设施找到重建后的默认设施，以覆盖旧静态配置并保留动态字段。 */ (candidate: {
            id: string;
          }) => candidate.id === station.id,
        );

        const dynamic: Record<string, any> = {};

        for (const key of [
          'stock',
          'regrow',
          'autoFeedCursor',
          'cropPatches',
          'inputs',
          'processing',
          'processingProgress',
          'queue',
          'progress',
          'currentFactoryLevel',
          'currentFactorySpeedLevel',
          'checkout',
          'deliveryPhase',
          'deliveryPhaseClock',
          'deliveryCycleClock',
          'deliveryDropClock',
          'deliveryLoad',
          'deliveryLoadCapacity',
        ]) {
          if (station[key] !== undefined) dynamic[key] = copy(station[key]);
        }

        if (source.cropPatches) {
          dynamic.cropPatches = source.cropPatches.map(
            /** 作者位置以当前场景为准，存档只保留每片再生截止时间。 */
            (patch) => ({
              ...copy(patch),
              readyAt:
                dynamic.cropPatches?.find(
                  /** 稳定片编号允许移动场景后继续保留收割进度。 */
                  (saved: any) => saved.id === patch.id,
                )?.readyAt || 0,
            }),
          );
        }

        Object.assign(station, copy(source), dynamic);

        if (
          station.id === definition.restaurant?.kitchenStationId &&
          Number.isSafeInteger(station.stock) &&
          Number.isSafeInteger(source.capacity) &&
          source.capacity >= 0 &&
          station.stock > source.capacity
        ) {
          // 成品台缩容只搬移旧存档的真实余货，不丢餐、不发钱，也不重新扣除加工原料。
          const excess = station.stock - source.capacity;

          for (let index = 0; index < excess; index++)
            loaded.player.inventory.push(definition.restaurant.product);

          // 旧档背包已满时仍完整归还，暂时超容量并由后续正常送餐自然释放空间。
          station.stock = source.capacity;
        }

        station.active = station.unlocked =
          definition.stages.some(
            /** 依据当前设施归属及已解锁阶段恢复启用状态，兼容手动编辑的解锁链。 */ (stage) =>
              stage.stations.includes(station.id) && loaded.unlockedStages.includes(stage.id),
          ) ||
          (!definition.stages.some(
            /** 识别当前未归属任何解锁阶段的设施，使其沿用关卡默认启用状态。 */ (stage) =>
              stage.stations.includes(station.id),
          ) &&
            !!source.active);

        // 归一化前先按当前基础配置推导有效升级时长，
        // 使正在加工的进度保留已消耗秒数，而不沿用旧存档的过期时长。
        if (station.recipe)
          station.duration = Math.fround(
            source.duration /
              Math.fround(
                FACTORY_SPEEDS[clamp(Math.trunc(station.currentFactorySpeedLevel || 0), 0, 4)],
              ),
          );
      }

      for (const worker of loaded.workers) {
        const job = definition.jobs.find(
          /** 按岗位标识读取当前职责配置，覆盖旧存档中的岗位静态字段。 */ (candidate) =>
            candidate.id === worker.jobId,
        );

        if (job) {
          const bindingKeys = [
            'products',
            'stations',
            'sourceStations',
            'targetStations',
            'sectionId',
          ];

          const previousBindings = JSON.stringify(
            bindingKeys.map(
              /** 在覆盖岗位前保留旧职责指纹，未改职责的原关卡不执行额外任务清理。 */
              (key) => worker[key],
            ),
          );

          for (const key of [
            'name',
            'role',
            'products',
            'stations',
            'sourceStations',
            'targetStations',
            'visualRole',
            'cashierStationId',
            'sectionId',
          ])
            if (job[key] !== undefined) worker[key] = copy(job[key]);

          // 新绑定可在 Editor 中删除，读档时不能继续保留旧存档的分区或柜台。
          for (const key of [
            'products',
            'stations',
            'cashierStationId',
            'sectionId',
            'sourceStations',
            'targetStations',
            'visualRole',
          ])
            if (job[key] === undefined) delete worker[key];

          const explicitlyBound = bindingKeys.some(
            /** 只在作者明确保存商品、设施或分区职责时约束旧任务。 */ (key) =>
              job[key] !== undefined,
          );

          const nextBindings = JSON.stringify(
            bindingKeys.map(/** 使用与旧职责相同的字段顺序比较。 */ (key) => worker[key]),
          );

          if (explicitlyBound && previousBindings !== nextBindings)
            this.constrainWorkerBindings(worker);
        }

        if (worker.role === 'cashier') {
          delete worker.capacity;
          delete worker.speed;
          delete worker.currentStackLevel;
          delete worker.currentSpeedLevel;
        } else {
          worker.currentStackLevel = clamp(Math.trunc(worker.currentStackLevel || 0), 0, 3);
          worker.currentSpeedLevel = clamp(Math.trunc(worker.currentSpeedLevel || 0), 0, 3);
          worker.capacity = Math.min(worker.currentStackLevel + 3, 6);
          worker.speed = [9, 11, 13, 15][worker.currentSpeedLevel];
        }

        if (layoutChanged) {
          worker.target = null;
          worker.path = [];
          rebindWorkers.push(worker);
        }

        if (worker.delivery) {
          const destination = game.station(worker.delivery.id);

          if (destination)
            worker.delivery.point = copy(
              destination.kind === 'shelf' ? destination.usePoint : destination.inputPoint,
            );
          else worker.delivery = null;
        }
      }

      game._seed = save.random >>> 0;
      game._nextId = save.nextId || 1;
      game._nextCoinId = save.nextCoinId || 1;
      game._spawnClock = save.spawnClock || 1;
      game._resetTransientState();
      game.obstacles = game.navigation.buildObstacles();

      if (!game.isWalkable(loaded.player.x, loaded.player.z)) {
        const safe = game._nearestFree(loaded.player);

        loaded.player.x = safe.x;
        loaded.player.z = safe.z;
      }

      for (const worker of loaded.workers)
        if (!game.isWalkable(worker.x, worker.z)) {
          const safe = game._nearestFree(worker);

          worker.x = safe.x;
          worker.z = safe.z;
        }

      for (const worker of rebindWorkers) {
        if (worker.task) {
          const source = game.station(worker.task.source),
            destination = game.station(worker.task.dest);

          if (!destination || (worker.task.phase === 'fetch' && !source)) worker.task = null;
          else {
            worker.task.point = copy(
              worker.task.phase === 'fetch'
                ? source.usePoint
                : destination.kind === 'shelf'
                  ? destination.usePoint
                  : destination.inputPoint,
            );

            if (worker.task.phase === 'fetch')
              worker.task.delivery = copy(
                destination.kind === 'shelf' ? destination.usePoint : destination.inputPoint,
              );

            game._go(worker, game._nearestFree(worker.task.point));
          }
        }
      }

      if (
        !definition.restaurant &&
        !loaded.stations.some(
          /** 确认至少有启用货架可供购物，否则清理失去经营场所的顾客。 */ (station) =>
            station.active && station.kind === 'shelf',
        )
      ) {
        loaded.customers = [];

        for (const station of loaded.stations.filter(
          /** 找出需要清空失效顾客队列和结账状态的收银台。 */ (station) =>
            station.kind === 'cashier',
        )) {
          station.queue = [];
          station.progress = 0;
          station.checkout = null;
        }

        loaded.temporaryDemandIndex = loaded.currentDemandIndex;
      }

      for (const customer of loaded.customers)
        if (!customer.restaurant && !customer.clinic)
          game.customerAI.restoreCustomerGroup(customer);

      const restaurantCash =
        definition.restaurant?.cashStationId && game.station(definition.restaurant.cashStationId);

      if (restaurantCash) {
        const oldTableIds = new Set(
          definition.restaurant!.tables.map(
            /** 只迁移本餐馆旧桌上的金币，不影响第一章祭祀或其他收银收入。 */
            (table) => table.stationId,
          ),
        );

        for (const coin of loaded.cashPickups)
          if (oldTableIds.has(coin.cashierId)) coin.cashierId = restaurantCash.id;

        // 入口现金台只存币和领币，既有金币保留编号、面额与成熟时间，不恢复普通排队服务。
        restaurantCash.queue = [];
        restaurantCash.checkout = null;
        game._cashSlotLayout(restaurantCash);
      }

      for (const cashier of loaded.stations.filter(
        /** 统一现金台不接普通结账队列，其余柜台沿用原恢复逻辑。 */
        (station) =>
          station.kind === 'cashier' && station.id !== definition.restaurant?.cashStationId,
      )) {
        const overflow = cashier.queue.splice(cashier.queueSlots.length);

        for (const id of overflow) {
          const customer = loaded.customers.find(
            /** 找到溢出排队槽的顾客，使其重新等待空位。 */ (customer) => customer.id === id,
          );

          if (customer) {
            customer.phase = 'checkout-wait';
            customer.wait = 0;
            customer.path = [];
          }
        }

        game._cashSlotLayout(cashier);
      }

      for (const table of definition.restaurant?.tables || []) {
        const station = game.station(table.stationId);

        // 餐桌复用现金堆但不是收银台，只重排出钞槽，不套用结账队列恢复。
        if (station) game._cashSlotLayout(station);
      }

      for (const customer of loaded.customers) {
        if (customer.clinic && definition.clinic) {
          if (layoutChanged) {
            customer.path = [];
            customer.target = null;
          }

          continue;
        }

        if (customer.restaurant && definition.restaurant) {
          if (layoutChanged) {
            customer.target = null;
            customer.path = [];

            const table = definition.restaurant.tables.find(
              /** 已入座的顾客跟随当前作者座位，等位和离场者重新寻路。 */ (entry) =>
                entry.id === customer.restaurantTableId,
            );

            if (table && ['restaurant-food', 'restaurant-eat'].includes(customer.phase))
              Object.assign(customer, copy(table.seatPoint));
          }

          continue;
        }

        if (customer.phase === 'browse' || (layoutChanged && customer.phase === 'waiting'))
          game._selectShelf(customer);
        else if (customer.phase === 'queue') {
          customer.target = null;
          game._queueTarget(customer, game.station(customer.cashier));
        } else if (layoutChanged && customer.phase === 'checkout') {
          const cashier = game.station(customer.cashier),
            slot = cashier?.queueSlots[0];

          if (slot) {
            customer.x = slot.x;
            customer.z = slot.z;
            customer.path = [];
            customer.target = null;
          }
        } else if (layoutChanged && customer.phase === 'exit')
          game._go(customer, game._exitPoint(customer));
        else if (layoutChanged && customer.phase === 'entering') {
          const slot = definition.customerActivationSlots.find(
            /** 为正在入场的顾客找到当前出生槽，跟随编辑后的初始位置。 */ (slot) =>
              slot.id === customer.populationSlot,
          );

          if (slot) {
            customer.x = slot.initialPosition.x;
            customer.z = slot.initialPosition.z;

            if (slot.initialPosition.y !== undefined) customer.y = slot.initialPosition.y;
          }
        }
      }

      game.deliveryTaskSystem.restoreProgress();
      game.unlockSystem.restoreCompletion();
      game.clinicSystem?.afterLoad();
      game._restoreVideoOpeningGuide();
      normalizeOwnerUpgrades(game);
      game._syncUpgradePads();

      if (!definition.restaurant) game.customerAI.restoreCustomerArrivalState();

      return true;
    } catch {
      return false;
    }
  }

  /** 读取指定存档并走统一校验恢复流程，存储异常时安全返回失败。 */
  restore(storage: StorageAdapter, key: any = 'minimart-first-cocos-v1'): boolean {
    try {
      return this.load(storage?.getItem(key));
    } catch {
      return false;
    }
  }

  /** 深拷贝状态、交互和配置供诊断使用，防止调用方直接修改运行状态。 */
  snapshot(): SimulationState {
    return copy({
      ...this.game.state,
      interaction: this.game.interaction,
      config: this.game.config,
    });
  }
}
