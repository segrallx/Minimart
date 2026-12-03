import {
  assetManager,
  BoxCollider,
  Camera,
  Color,
  Material,
  Mesh,
  MeshRenderer,
  Node,
  Quat,
  Vec3,
} from 'cc';
import { FacilityAuthoring } from './FacilityAuthoring';
import { StaticSourceAuthoring } from './StaticSourceAuthoring';
import { UnlockPadAuthoring, UnlockPadKind } from './UnlockPadAuthoring';
import { SpawnMarker, SpawnRole } from './SpawnMarker';
import { ObstacleAuthoring } from './ObstacleAuthoring';
import { DeliveryTaskAuthoring } from './DeliveryTaskAuthoring';
import type { LevelAuthoring } from './LevelAuthoring';

export { buildFacilityInteractions } from './InteractionLayoutBuilder';

const loadAsset =
  /** 按 Creator 资源 UUID 异步加载原生资源，供编辑场景持久引用。 */
  <T>(uuid: string): Promise<T> =>
    new Promise(
      /** 把引擎资源回调封装为可等待的加载任务。 */
      (resolve, reject) =>
        assetManager.loadAny(
          uuid,

          /** 加载失败时透传错误，成功时返回指定类型的资源。 */
          (error, asset) => (error ? reject(error) : resolve(asset as T)),
        ),
    );

/** 从原始层级路径识别设施归属，保证模型与逻辑设施使用同一父节点。 */

function sourceStation(path: string): string | null {
  const name = path.split('/')[2];

  const names: Record<string, string> = {
    CashierDesk: 'cashierA',
    CashierDesk2: 'cashierB',
    Shelf02_Tomato: 'tomatoShelf',
    Shelf03_Egg_Small: 'eggShelf',
    Shelf01_TomatoSauce: 'sauceShelf',
    Shelf07_Wheat: 'wheatShelf',
    Shelf04_FlourBag: 'flourShelf',
    Shelf06_Bread: 'breadShelf',
    Shelf05_Fridge: 'milkShelf',
    Machine_Blender: 'blender',
    Machine_WheatMill: 'mill',
    Machine_Oven_Tabletop: 'oven',
    Animal_Chicken: 'chicken1',
    Animal_Chicken2: 'chicken2',
    Animal_Cow: 'cow',
    Plant_Tomato: 'tomato1',
  };

  if (names[name]) return names[name];

  if (/^Plant_Tomato\d+$/.test(name)) return `tomato${name.replace('Plant_Tomato', '')}`;

  if (/^Plant_Wheat\d+$/.test(name)) return `wheat${name.replace('Plant_Wheat', '')}`;

  return null;
}

/** 在 Creator 场景进程内建立默认编辑层级，节点与引用由编辑器负责保存。 */

export async function buildDefaultLevel(authoring: LevelAuthoring, map: any) {
  const defaults = authoring.getDefaultDefinition();

  authoring.levelId = defaults.id;
  authoring.initialUnlockedStages = [...(defaults.initialUnlockedStages || [])];
  authoring.minX = defaults.navigation.bounds.minX;
  authoring.maxX = defaults.navigation.bounds.maxX;
  authoring.minZ = defaults.navigation.bounds.minZ;
  authoring.maxZ = defaults.navigation.bounds.maxZ;

  for (const child of [...authoring.node.children]) child.destroy();

  authoring.editorOnlyNodes = [];

  const makeNode =
    /** 创建具名节点并挂到指定父节点，统一维护可读层级。 */
    (name: string, parent: Node) => {
      const n = new Node(name);

      parent.addChild(n);

      return n;
    };

  const environment = makeNode('01 地形与装饰（子模型可独立拖动）', authoring.node);
  const facilityRoot = makeNode('02 设施（移动父节点同步交互与货物槽）', authoring.node);
  const padRoot = makeNode('03 解锁地贴（Inspector 编辑前置链）', authoring.node);
  const spawnRoot = makeNode('04 玩家与 NPC 出生点', authoring.node);
  const cashRoot = makeNode('05 开局现金位置', authoring.node);
  const collisionRoot = makeNode('06 场景碰撞（可编辑范围）', authoring.node);

  authoring.editorOnlyNodes.push(collisionRoot);
  const wrappers = new Map<string, Node>();

  for (const station of defaults.stations) {
    const node = makeNode(`${station.id} · ${station.name}`, facilityRoot);

    node.setPosition(station.x, station.y || 0, -station.z);
    const component = node.addComponent(FacilityAuthoring);

    component.stationId = station.id;
    component.baselinePosition.set(node.position);
    wrappers.set(station.id, node);
  }

  const cache = new Map<string, any>();

  const cached =
    /** 复用本轮构建已加载的资源，避免同一材质或网格重复加载。 */
    async <T>(uuid: string): Promise<T> => {
      if (!cache.has(uuid)) cache.set(uuid, await loadAsset<T>(uuid));

      return cache.get(uuid);
    };

  const mesh =
    /** 给节点绑定原生网格和按子网格顺序排列的材质。 */
    async (node: Node, binding: any) => {
      const renderer = node.addComponent(MeshRenderer);

      renderer.mesh = await cached<Mesh>(binding.meshUuid);
      const ids = binding.materialUuids || [binding.materialUuid];

      renderer.sharedMaterials = await Promise.all(
        ids.map(
          /** 按资源 UUID 加载或复用对应材质。 */
          (uuid: string) => cached<Material>(uuid),
        ),
      );
    };

  const editorMarker =
    /** 创建可见定位模型并登记为只在编辑器中显示的标记。 */
    async (parent: Node, binding: any) => {
      const node = makeNode('仅编辑器可见的定位标记', parent);

      await mesh(node, binding);
      authoring.editorOnlyNodes.push(node);
    };

  for (const binding of map.nodes) {
    const id =
        binding.facilityId || binding.extras?.facilityId || sourceStation(binding.sourcePath),
      parent = id ? wrappers.get(id) || environment : environment;

    const node = makeNode(binding.sourcePath.split('/').slice(-1)[0], parent);
    const position = binding.translation || [0, 0, 0];

    // 只消费原 Native 的新版视觉门；未来待解锁设施仍在 Editor 完整显示。
    node.active = binding.extras?.runtimeVisible !== false;

    node.setPosition(
      position[0] - parent.worldPosition.x,
      position[1] - parent.worldPosition.y,
      position[2] - parent.worldPosition.z,
    );

    if (binding.rotation)
      node.setRotation(new Quat(...(binding.rotation as [number, number, number, number])));

    if (binding.scale) node.setScale(...(binding.scale as [number, number, number]));

    const source = node.addComponent(StaticSourceAuthoring);

    source.sourcePath = binding.sourcePath;
    source.sourceIndex = binding.sourceIndex;

    if (id && parent.getComponent(FacilityAuthoring))
      parent.getComponent(FacilityAuthoring)!.sourcePath =
        binding.sourceRoot ||
        binding.extras?.sourceRoot ||
        map.facilityRoots?.[id] ||
        binding.sourcePath.split('/').slice(0, 3).join('/');

    await mesh(node, binding);
  }

  if (map.ground) {
    const ground = makeNode('原始多色地形 · 可编辑 Transform', environment);
    const source = ground.addComponent(StaticSourceAuthoring);

    source.sourcePath = '__originalGround';
    source.sourceIndex = -1;
    await mesh(ground, map.ground);
  }

  const tasks = new Map<string, Node>();

  if (defaults.deliveryTasks?.length) {
    const taskRoot = makeNode('08 商品提交任务（拖动同步触发与显示）', authoring.node);

    for (const definition of defaults.deliveryTasks) {
      const node = makeNode(`提交 · ${definition.id} · ${definition.name}`, taskRoot);

      node.setPosition(definition.x, definition.y || 0, -definition.z);
      const task = node.addComponent(DeliveryTaskAuthoring);

      task.taskId = definition.id;
      task.label = definition.name;
      task.product = definition.product;
      task.amount = definition.amount;
      task.radius = definition.radius ?? 4;
      task.requires = [...definition.requires];
      task.unlocks = [...(definition.unlocks || [])];
      task.reward = definition.reward || 0;
      task.requiredForCompletion = !!definition.requiredForCompletion;
      tasks.set(task.key, node);
      await editorMarker(node, map.editorPad);
    }
  }

  const pads = new Map<string, UnlockPadAuthoring>();

  for (const [kind, definitions] of [
    [UnlockPadKind.Build, defaults.stages],
    [UnlockPadKind.Hire, defaults.jobs],
  ] as const) {
    for (const definition of definitions) {
      const node = makeNode(
        `${kind === UnlockPadKind.Hire ? '招聘' : '建造'} · ${definition.id} · ${definition.name}`,
        padRoot,
      );

      // 0.08 只供 Editor 定位模型离地，不能覆盖 Big 原 MatRoot 的非零世界高度。
      node.setPosition(definition.x, (definition.y || 0) + 0.08, -definition.z);
      const pad = node.addComponent(UnlockPadAuthoring);

      pad.unlockId = definition.id;
      pad.kind = kind;
      pad.label = definition.name;
      pad.cost = definition.cost;
      pad.originalNodeName = definition.nodeName || '';
      pad.baselinePosition.set(node.position);
      pad.stationIds = 'stations' in definition ? [...definition.stations] : [];
      pad.workerRole = 'role' in definition ? definition.role : '';
      pad.hasSectionGate = !!definition.sectionGate;
      pad.sectionGateSectionId = definition.sectionGate?.sectionId || 0;
      pad.sectionGateExpansionId = definition.sectionGate?.expansionId || 0;
      pads.set(pad.key, pad);
      await editorMarker(node, map.editorPad);
    }
  }

  for (const definition of [...defaults.stages, ...defaults.jobs]) {
    const key = 'role' in definition ? `job:${definition.id}` : definition.id;

    pads.get(key)!.prerequisites = definition.requires.map(
      /** 把前置 ID 还原成普通场景节点引用，支持 Inspector 拖放编辑。 */
      (id) => tasks.get(id) || pads.get(id)!.node,
    );

    pads.get(key)!.prerequisitesAny = (
      (definition as { requiresAny?: string[] }).requiresAny || []
    ).map(
      /** Big 地贴入边为任一满足，不可合并进全部前置而变成错误的同时解锁。 */
      (id) => tasks.get(id) || pads.get(id)!.node,
    );
  }

  const addSpawn =
    /** 创建出生或现金标记，保留用途、顺序、激活条件和默认高度。 */
    async (
      name: string,
      role: SpawnRole,
      index: number,
      position: any,
      id = '',
      stage = '',
      value = 1,
      customerGroupId = '',
    ) => {
      const node = makeNode(name, role === SpawnRole.InitialCash ? cashRoot : spawnRoot);

      node.setPosition(position.x, position.y || 0, -position.z);
      const marker = node.addComponent(SpawnMarker);

      marker.role = role;
      marker.index = index;
      marker.markerId = id;
      marker.activationStage = stage;
      marker.cashValue = value;
      marker.customerGroupId = customerGroupId;
      await editorMarker(node, map.editorSpawn);

      return node;
    };

  const player = await addSpawn('玩家出生点', SpawnRole.Player, 0, defaults.playerSpawn, 'player');

  for (let i = 0; i < defaults.customerActivationSlots.length; i++) {
    const slot = defaults.customerActivationSlots[i];

    await addSpawn(
      `首次顾客 ${i + 1} · ${slot.stage}`,
      SpawnRole.InitialCustomer,
      i,
      slot.initialPosition,
      slot.id,
      slot.stage,
      1,
      slot.customerGroupId || '',
    );
  }

  for (let i = 0; i < defaults.customerSpawns.length; i++)
    await addSpawn(
      `后续顾客入口 ${i + 1}`,
      SpawnRole.CustomerReplacement,
      i,
      defaults.customerSpawns[i],
      '',
      '',
      1,
      defaults.customerGroups?.[i]?.id || '',
    );

  for (let i = 0; i < defaults.customerExits.length; i++)
    await addSpawn(
      `顾客离场点 ${i + 1}`,
      SpawnRole.CustomerExit,
      i,
      defaults.customerExits[i],
      '',
      '',
      1,
      defaults.customerGroups?.[i]?.id || '',
    );

  for (let i = 0; i < defaults.jobs.length; i++) {
    const job = defaults.jobs[i];

    const position =
      job.spawnPoint ||
      (job.role === 'cashier'
        ? defaults.stations.find(
            /** 收银岗位可显式关联设施；不要求新数据包的岗位与设施使用同一 ID。 */
            (s) => s.id === job.id || job.stations?.includes(s.id),
          )?.usePoint || job
        : job);

    await addSpawn(`员工出生 · ${job.name}`, SpawnRole.Worker, i, position, job.id);
  }

  for (let i = 0; i < defaults.initialCash.length; i++) {
    const cash = defaults.initialCash[i];

    await addSpawn(`开局现金 ${i + 1}`, SpawnRole.InitialCash, i, cash, cash.id, '', cash.value);
  }

  for (const obstacle of defaults.navigation.obstacles) {
    const node = makeNode(obstacle.id, collisionRoot);

    node.setPosition((obstacle.x1 + obstacle.x2) / 2, 0, -(obstacle.z1 + obstacle.z2) / 2);
    const author = node.addComponent(ObstacleAuthoring);

    author.obstacleId = obstacle.id;
    author.disabledAfterStage = obstacle.disabledAfterStage || '';
    author.enabledAfterStage = obstacle.enabledAfterStage || '';
    author.size.set(obstacle.x2 - obstacle.x1, 2, obstacle.z2 - obstacle.z1);
    const collider = node.addComponent(BoxCollider);

    collider.size.set(author.size);
  }

  const cameraNode = makeNode('07 游玩镜头（直接编辑此 Camera）', authoring.node);
  const offset = defaults.camera!.offset;

  cameraNode.setPosition(
    player.worldPosition.x + offset.x,
    player.worldPosition.y + offset.y,
    player.worldPosition.z + offset.z,
  );

  cameraNode.lookAt(player.worldPosition);
  const camera = cameraNode.addComponent(Camera);

  camera.projection = Camera.ProjectionType.ORTHO;
  camera.orthoHeight = defaults.camera?.orthoHeight || 35;
  camera.near = Number(defaults.camera?.near ?? 0.1);
  camera.far = Number(defaults.camera?.far ?? 1000);
  camera.clearColor = new Color(126, 188, 100, 255);
  camera.visibility = 0xffffffff;
  authoring.camera = camera;

  return {
    sourceNodes: map.nodes.length + (map.ground ? 1 : 0),
    facilities: wrappers.size,
    pads: pads.size,
    spawnMarkers: authoring.node.getComponentsInChildren(SpawnMarker).length,
    errors: authoring.validate(),
    camera: camera.node.uuid,
  };
}
