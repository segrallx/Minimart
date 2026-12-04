import { VideoMeshInstancing } from './rendering/VideoMeshInstancing';
import { RestaurantRenderer } from './rendering/RestaurantRenderer';
import { ClinicRenderer } from './rendering/ClinicRenderer';
import type { VideoCourtyardAuthoring } from './authoring/VideoCourtyardAuthoring';
import { RitualRenderer } from './rendering/RitualRenderer';
import { CarryDecayRenderer } from './rendering/CarryDecayRenderer';
import { Node, Mesh, Material, Mat4 } from 'cc';
import { RenderAssets } from './rendering/RenderAssets';
import { RenderSpace } from './rendering/RenderSpace';
import type { RenderSceneBindings } from './rendering/RenderBindings';
import { RenderableFactory } from './rendering/RenderableFactory';
import { StaticSceneRenderer } from './rendering/StaticSceneRenderer';
import { PropRenderer } from './rendering/PropRenderer';
import { StockRenderer } from './rendering/StockRenderer';
import { ActorRenderer } from './rendering/ActorRenderer';
import { CheckoutRenderer } from './rendering/CheckoutRenderer';
import { CashRenderer } from './rendering/CashRenderer';
import { CropCutRenderer } from './rendering/CropCutRenderer';
import { CashierZoneRenderer } from './rendering/CashierZoneRenderer';
import { MarkerRenderer } from './rendering/MarkerRenderer';
import { PuffRenderer } from './rendering/PuffRenderer';
import { InteractionTransferRenderer } from './rendering/InteractionTransferRenderer';
import { createShape, sourceFacilityId } from './rendering/RenderPrimitives';

export { loadResource, flatMaterial } from './rendering/RenderPrimitives';
export type { RenderSceneBindings } from './rendering/RenderBindings';

/** 组织独立渲染模块与帧同步顺序；规则和关卡数据由 Game 与 LevelAuthoring 维护。 */
export class SceneView {
  readonly assets: RenderAssets;
  readonly meshInstancing: VideoMeshInstancing;
  readonly space: RenderSpace;
  readonly factory: RenderableFactory;
  readonly staticRenderer: StaticSceneRenderer;
  readonly propRenderer: PropRenderer;
  readonly stockRenderer: StockRenderer;
  readonly actorRenderer: ActorRenderer;
  readonly checkoutRenderer: CheckoutRenderer;
  readonly cashRenderer: CashRenderer;
  readonly markerRenderer: MarkerRenderer;
  readonly cashierZones: CashierZoneRenderer;
  readonly crops: CropCutRenderer;
  readonly ritual: RitualRenderer;
  readonly carryDecayRenderer: CarryDecayRenderer;
  readonly restaurant: RestaurantRenderer;
  readonly clinic: ClinicRenderer;
  readonly courtyard: VideoCourtyardAuthoring | null;
  readonly puffRenderer: PuffRenderer;
  readonly interactionRenderer: InteractionTransferRenderer;
  private lastTime: number | null = null;

  /** 组装各独立渲染器并共享资源与坐标空间，关卡规则仍由 Game 和 LevelAuthoring 维护。 */
  constructor(
    parent: Node,
    bindings?: RenderSceneBindings,
    datasetRoot = 'mm',
    archiveLayout = false,
  ) {
    this.assets = new RenderAssets(datasetRoot, 1, archiveLayout);
    this.space = new RenderSpace(parent, bindings);
    this.meshInstancing = new VideoMeshInstancing(datasetRoot);
    this.factory = new RenderableFactory(this.assets);
    this.staticRenderer = new StaticSceneRenderer(this.assets, this.space);
    this.propRenderer = new PropRenderer(this.assets, this.space);

    this.stockRenderer = new StockRenderer(
      this.assets,
      this.space,
      this.factory,
      this.propRenderer,
    );

    this.puffRenderer = new PuffRenderer(this.assets, this.space);

    this.actorRenderer = new ActorRenderer(
      this.assets,
      this.space,
      this.factory,
      this.puffRenderer,
    );

    this.checkoutRenderer = new CheckoutRenderer(
      this.assets,
      this.space,
      this.actorRenderer,
      this.factory,
    );

    this.cashRenderer = new CashRenderer(this.assets, this.space);
    this.markerRenderer = new MarkerRenderer(this.assets, this.space);
    this.cashierZones = new CashierZoneRenderer(this.assets, this.space);
    this.ritual = new RitualRenderer(bindings?.getRitualAuthoring?.());
    this.restaurant = new RestaurantRenderer(bindings?.getRestaurantAuthoring?.());
    this.clinic = new ClinicRenderer(bindings?.getClinicAuthoring?.(), this.actorRenderer.actors);
    this.courtyard = bindings?.getVideoCourtyard?.() || null;
    this.crops = new CropCutRenderer(this.assets, this.staticRenderer);

    this.interactionRenderer = new InteractionTransferRenderer(
      this.assets,
      this.space,
      this.factory,
      this.actorRenderer,
      this.stockRenderer,
    );

    this.carryDecayRenderer = new CarryDecayRenderer(
      this.assets,
      this.space,
      this.factory,
      this.actorRenderer,
    );
  }

  /** 先载入静态世界资源，再绑定编辑器场景节点。 */
  async load(): Promise<void> {
    await this.assets.loadWorld();
    this.staticRenderer.initialize();
    this.meshInstancing.initialize(this.space.root.scene || this.space.root);
  }

  /** 载入角色资源后建立烟雾池，确保反馈使用有效共享网格。 */
  async loadCharacters(): Promise<void> {
    await this.assets.loadCharacters();
    this.puffRenderer.initialize();
  }

  /** 载入设施动画数据后建立各设施的动态显示实例。 */
  async loadProps(): Promise<void> {
    await this.assets.loadProps();
    this.propRenderer.initialize();
  }

  /** 准备角色附件与包装资源，实例由后续角色和结账同步按需创建。 */
  async loadAccessories(): Promise<void> {
    await this.assets.loadAccessories();
  }

  /** 按依赖顺序同步一帧；门使用独立渲染时差，库存和飞行仍使用模拟时间。 */
  sync(state: any, game: any, renderDt?: number): void {
    const dt = this.lastTime === null ? 0 : Math.max(0, Math.min(0.05, state.time - this.lastTime));

    this.lastTime = state.time;
    this.space.refresh(game.levelDefinition);
    this.interactionRenderer.beforeSync(state.time);
    this.puffRenderer.update(dt);
    this.propRenderer.sync(state, game, dt);
    this.staticRenderer.sync(state, game, renderDt ?? dt);
    this.crops.sync(state);
    this.stockRenderer.sync(state);
    this.actorRenderer.sync(state, dt, game.carryDecaySystem?.warning);
    this.carryDecayRenderer.sync(state);
    this.interactionRenderer.sync(state);
    this.checkoutRenderer.sync(state);
    this.ritual.sync(state, game);
    this.courtyard?.sync(state);
    this.restaurant.sync(state, game);
    this.clinic.sync(state, game);

    this.cashRenderer.sync(
      [...(state.initialCash || []), ...(state.cashPickups || [])],
      this.checkoutRenderer.cashFlightNotes,
    );

    this.markerRenderer.sync(state, game);
    this.cashierZones.sync(state, game);
  }

  /** 按真实交互分发飞币和反馈；最终工资到账的复工事件读取员工站位，不自行结算。 */
  feedback(event: any): void {
    this.carryDecayRenderer.feedback(event);

    if (event.type === 'worker-fatigue-resumed') {
      const worker = this.actorRenderer.actors.get(String(event.workerId));

      if (!worker?.node || worker.node.isValid === false) return;

      const point = worker.node.worldPosition;

      this.puffRenderer.feedback({
        ...event,
        from: { x: point.x, y: point.y, z: -point.z },
      });

      return;
    }

    if (event.type === 'delivery-task-progress') {
      const transfer = {
        ...event,
        type: 'stock',
        to: { ...event.to, id: `delivery-task:${event.taskId}`, stock: 1 },
      };

      this.puffRenderer.feedback(transfer);
      this.interactionRenderer.feedback(transfer);

      return;
    }

    if (event.type === 'delivery-task-complete' && event.to) {
      this.puffRenderer.emitPuff(event.to.x, (event.to.y || 0) + 1, -event.to.z, 1.8, 0.5);

      return;
    }

    this.puffRenderer.feedback(event);
    this.interactionRenderer.feedback(event);
  }

  /** 为世界标签及原始资源锚点提供设施差量矩阵。 */
  getFacilityDelta(id: string): Mat4 {
    return this.space.delta(id);
  }

  /** 将原始资源点转换为编辑后位置，复用统一坐标转换约定。 */
  transformSourcePoint(id: string, position: number[]): number[] {
    return this.space.point(id, position);
  }

  // 保留现有诊断和 QA 入口，具体状态仍由各独立渲染器持有。
  /** 提供运行时视觉根，供诊断与外部挂载使用。 */
  get root() {
    return this.space.root;
  }

  /** 提供角色实例索引，兼容既有诊断入口。 */
  get actors() {
    return this.actorRenderer.actors;
  }

  /** 提供库存商品实例索引，便于检查槽位显示。 */
  get stock() {
    return this.stockRenderer.stock;
  }

  /** 提供地贴锚点索引，便于定位可用解锁位置。 */
  get markers() {
    return this.markerRenderer.markers;
  }

  /** 提供原始静态节点绑定记录，便于核对编辑器资源。 */
  get sourceNodes() {
    return this.staticRenderer.sourceNodes;
  }

  /** 提供设施动画实例记录，便于核对生产动作。 */
  get props() {
    return this.propRenderer.props;
  }

  /** 提供纸币合批记录，便于诊断批次及网格状态。 */
  get cashBatches() {
    return this.cashRenderer.cashBatches;
  }

  /** 返回静态可领取纸币数量，保持统计与模拟库存一致。 */
  get cashBillCount() {
    return this.cashRenderer.cashBillCount;
  }

  /** 提供结账飞行纸币记录，供反馈与诊断读取。 */
  get cashFlightNotes() {
    return this.checkoutRenderer.cashFlightNotes;
  }

  /** 提供当前物品转移记录，便于检查领取和补货表现。 */
  get interactionTransfers() {
    return this.interactionRenderer.transfers;
  }

  /** 提供结账包装与交接视觉状态，兼容既有诊断入口。 */
  get checkoutVisuals() {
    return this.checkoutRenderer.checkoutVisuals;
  }

  /** 提供烟雾池记录，便于核对对象复用和寿命。 */
  get puffs() {
    return this.puffRenderer.puffs;
  }

  /** 返回烟雾池复用游标，供反馈诊断使用。 */
  get puffCursor() {
    return this.puffRenderer.puffCursor;
  }

  /** 提供 APK 原始交互槽位数据，供外部锚点查询。 */
  get slots() {
    return this.assets.slots;
  }

  /** 提供共享静态场景网格，保持资源所有权在仓库内。 */
  get meshes() {
    return this.assets.sceneMeshes;
  }

  /** 提供共享场景材质，供诊断读取而不转移销毁责任。 */
  get materials() {
    return this.assets.sceneMaterials;
  }

  /** 提供已由烘焙动画接管的源路径集合，供静态显示核对。 */
  get animatedPaths() {
    return this.assets.animatedPaths;
  }

  /** 提供原始商品几何数据，兼容资源诊断入口。 */
  get productData() {
    return this.assets.productData;
  }

  /** 提供共享商品网格索引，避免调用方重复加载。 */
  get productMeshes() {
    return this.assets.productMeshes;
  }

  /** 提供备用商品材质索引，兼容自定义商品显示。 */
  get productMaterials() {
    return this.assets.productMaterials;
  }

  /** 提供原版商品调色板材质，保持纹理资源共享。 */
  get originalProductMaterial() {
    return this.assets.originalProductMaterial;
  }

  /** 提供各角色原始动画数据，供动作与拓扑诊断。 */
  get characterData() {
    return this.assets.characterData;
  }

  /** 提供角色共享调色板材质，保持统一外观。 */
  get characterMat() {
    return this.assets.characterMat;
  }

  /** 提供角色挂载点与表现参数，供原始资源对照。 */
  get presentation() {
    return this.assets.presentation;
  }

  /** 提供附件原始数据，便于查询挂载变换和纸币拓扑。 */
  get accessories() {
    return this.assets.accessories;
  }

  /** 提供附件共享材质索引，便于实例创建与诊断。 */
  get accessoryMaterials() {
    return this.assets.accessoryMaterials;
  }

  /** 提供附件共享网格索引，避免重复创建静态几何。 */
  get accessoryMeshes() {
    return this.assets.accessoryMeshes;
  }

  /** 提供原始结账模型数据，便于检查包装状态。 */
  get checkoutData() {
    return this.assets.checkoutData;
  }

  /** 提供开箱与封箱共享模型组，供包装工厂复用。 */
  get checkoutModels() {
    return this.assets.checkoutModels;
  }

  /** 提供统一轮廓材质，保持外扩轮廓的正面剔除规则。 */
  get outlineMat() {
    return this.assets.outlineMat;
  }

  /** 提供共享阴影备用材质，兼容既有显示入口。 */
  get shadowMat() {
    return this.assets.shadowMat;
  }

  /** 复用原始路径到设施标识的映射，避免调用方重复维护规则。 */
  sourceId(path: string) {
    return sourceFacilityId(path);
  }

  /** 通过统一基础工厂创建共享资源节点，保留既有辅助入口。 */
  shape(name: string, mesh: Mesh, material: Material, position: number[], scale = [1, 1, 1]) {
    return createShape(name, mesh, material, position, scale);
  }

  /** 委托工厂创建商品实例，保持原版网格与备用几何策略一致。 */
  makeProduct(id: string) {
    return this.factory.product(id);
  }

  /** 委托工厂创建附件实例，保留推车原始挂载轴心。 */
  makeAccessory(id: string) {
    return this.factory.accessory(id);
  }

  /** 委托工厂创建可切换开箱与封箱的包装实例。 */
  makeCheckoutPackage() {
    return this.factory.package();
  }

  /** 委托包装工厂切换模型显隐，不改变挂载及空间变换。 */
  setPackageClosed(node: Node, closed: boolean) {
    this.factory.setPackageClosed(node, closed);
  }

  /** 将角色局部挂载点转换为世界位置，供交互表现定位。 */
  actorPoint(actor: any, local: number[]) {
    return this.actorRenderer.actorPoint(actor, local);
  }

  /** 按角色原始包装槽挂载结账箱，复用统一尺寸和位置约定。 */
  mountCheckoutPackage(actor: any, node: Node) {
    this.actorRenderer.mountCheckoutPackage(actor, node);
  }

  /** 委托角色渲染器更新单个实体，兼容诊断与局部同步入口。 */
  syncActor(entity: any, time: number, dt: number) {
    this.actorRenderer.syncActor(entity, time, dt);
  }

  /** 委托设施渲染器推进生产动画，保持独立模块的状态所有权。 */
  syncProps(state: any, game: any, dt: number) {
    this.propRenderer.sync(state, game, dt);
  }

  /** 委托结账渲染器同步包装与交接表现。 */
  syncCheckouts(state: any) {
    this.checkoutRenderer.sync(state);
  }

  /** 合并静态纸币与结账飞行纸币显示，金额仍由模拟层维护。 */
  syncCash(cash: any[]) {
    this.cashRenderer.sync(cash, this.checkoutRenderer.cashFlightNotes);
  }

  /** 转发库存槽位同步参数，保持库存实例由 StockRenderer 管理。 */
  syncProductSlots(...args: Parameters<StockRenderer['syncSlots']>) {
    this.stockRenderer.syncSlots(...args);
  }

  /** 转发指定位置的烟雾反馈，复用固定对象池。 */
  emitPuff(x: number, y: number, z: number, size = 0.8, life = 0.3) {
    this.puffRenderer.emitPuff(x, y, z, size, life);
  }

  /** 委托反馈池推进寿命与位置，兼容独立诊断调用。 */
  updatePuffs(dt: number) {
    this.puffRenderer.update(dt);
  }

  /** 委托角色渲染器释放单个角色的实例与动态资源。 */
  destroyActor(actor: any) {
    this.actorRenderer.destroyActor(actor);
  }

  /** 按依赖顺序释放交互、角色、场景实例及共享资源，最后移除视觉根。 */
  destroy(): void {
    this.interactionRenderer.destroy();
    this.checkoutRenderer.destroy();
    this.cashRenderer.destroy();
    this.carryDecayRenderer.destroy();
    this.actorRenderer.destroy();
    this.propRenderer.destroy();
    this.stockRenderer.destroy();
    this.markerRenderer.destroy();
    this.cashierZones.destroy();
    this.puffRenderer.destroy();
    this.crops.destroy();
    this.meshInstancing.destroy();
    this.staticRenderer.destroy();
    this.space.root.destroy();
    this.assets.destroy();
  }
}
