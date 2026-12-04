import {
  _decorator,
  assetManager,
  Component,
  Material,
  Mesh,
  MeshRenderer,
  Node,
  Quat,
  Vec3,
} from 'cc';
import { EDITOR } from 'cc/env';
import { TrashBinAuthoring } from './TrashBinAuthoring';
import type { TrashBinDefinition, RestaurantDefinition } from '../simulation/RestaurantSystem';
import type { Point, SimulationState } from '../simulation/SimulationTypes';
import { FacilityAuthoring } from './FacilityAuthoring';
import { InteractionPointAuthoring } from './InteractionPointAuthoring';
import { InteractionAreaAuthoring } from './InteractionAreaAuthoring';
import { InteractionCueAuthoring } from './InteractionCueAuthoring';
import { ObstacleAuthoring } from './ObstacleAuthoring';
import { UnlockPadAuthoring, UnlockPadKind } from './UnlockPadAuthoring';
import { SpawnMarker, SpawnRole } from './SpawnMarker';
import { LevelAuthoring } from './LevelAuthoring';

const { ccclass, property, menu } = _decorator;
const builtin = '1263d74c-8167-4928-91a6-4e2672411f47';

/** 载入真实导入资源，使鸡窝、田株和加工台在保存重开后仍有持久网格与材质。 */
async function persistent<T>(uuid: string): Promise<T> {
  return new Promise(
    /** 加载错误直接中止补建，避免以缺引用的空场景覆盖原作者结果。 */
    (resolve, reject) =>
      assetManager.loadAny(
        uuid,
        /** 资源原样返回，不在运行时重新拼装模型。 */
        (error, value) => (error ? reject(error) : resolve(value as T)),
      ),
  );
}

/** 取作者节点世界位置并统一转换为经营逻辑使用的反向 Z 坐标。 */
function point(node: Node): Point {
  const position = node.worldPosition;

  return { x: position.x, y: position.y, z: -position.z };
}

/** 只追加第二章餐馆作者层级，原祭祀、织布、棉田与镜头均保持已有保存结果。 */
@ccclass('RestaurantAuthoring')
@menu('MiniMart/第二章餐馆地编')
export class RestaurantAuthoring extends Component {
  @property({ min: 0.1, displayName: '入座等餐耐心（秒）' })
  mealWaitSeconds = 30;

  @property({ type: Node, displayName: '餐馆西门与门洞' })
  entranceNode: Node | null = null;
  @property({ type: Node, displayName: '顾客出生（西门外入场侧）' })
  spawnPoint: Node | null = null;
  @property({ type: Node, displayName: '顾客出口（同一西门离场侧）' })
  exitPoint: Node | null = null;
  @property({ type: [Node], displayName: '门内等位点（按顺序）' })
  waitingPoints: Node[] = [];
  @property({ type: Node, displayName: '双原料加工桌设施' })
  kitchenNode: Node | null = null;
  @property({ type: Node, displayName: '入口统一金币存放台' })
  cashNode: Node | null = null;
  @property({ type: [Node], displayName: '餐馆真实操作地面框与箭头' })
  interactionCues: Node[] = [];
  @property({ type: [TrashBinAuthoring], displayName: '各章附加垃圾桶（独立开放阶段）' })
  additionalTrashBins: TrashBinAuthoring[] = [];
  @property({ type: Node, displayName: '餐馆边侧垃圾桶' })
  trashBinNode: Node | null = null;
  @property({ type: Node, displayName: '逐件丢弃非金币物品站位' })
  discardPoint: Node | null = null;
  @property({ type: Node, displayName: '丢弃物品桶内落点' })
  discardDropPoint: Node | null = null;
  @property({ type: InteractionAreaAuthoring, displayName: '丢弃物品真实范围' })
  discardArea: InteractionAreaAuthoring | null = null;
  @property({ type: Node, displayName: '番茄田设施' })
  fieldNode: Node | null = null;
  @property({ type: [Node], displayName: '可逐个解锁的自然产蛋鸡窝' })
  coopNodes: Node[] = [];
  @property({ type: [Node], displayName: '餐桌设施（与餐桌ID同序）' })
  tableNodes: Node[] = [];
  @property({ type: [Node], displayName: '餐桌座位' })
  seatPoints: Node[] = [];
  @property({ type: [Node], displayName: '餐桌送餐站位' })
  servicePoints: Node[] = [];
  @property({ type: [Node], displayName: '餐桌清理站位' })
  cleanPoints: Node[] = [];
  @property({ type: [Node], displayName: '餐桌走廊侧金币位置' })
  cashPoints: Node[] = [];
  @property({ type: [Node], displayName: '桌上大餐模型' })
  mealNodes: Node[] = [];
  @property({ type: [Node], displayName: '桌上垃圾模型' })
  trashNodes: Node[] = [];
  @property({ type: [Node], displayName: '番茄作物片模型' })
  patchNodes: Node[] = [];
  @property({ type: [Node], displayName: '番茄投料工作位、鸡蛋投料工作位' })
  ingredientPoints: Node[] = [];
  @property({ type: [Node], displayName: '番茄与鸡蛋库存槽（先番茄后鸡蛋）' })
  ingredientSlots: Node[] = [];
  @property({ type: [Node], displayName: '成品大餐库存槽' })
  outputSlots: Node[] = [];
  @property({ visible: false })
  tableIds: string[] = [];
  @property({ visible: false })
  patchIds: string[] = [];
  @property({ visible: false })
  ingredientSlotCount = 20;

  /** 编译玩家可拖动的餐桌、出入口和投料节点，保存后的布局是游戏的坐标来源。 */
  getDefinition(base: RestaurantDefinition): RestaurantDefinition {
    if (!this.spawnPoint || !this.exitPoint || this.tableNodes.length !== base.tables.length)
      throw new Error('第二章餐馆作者节点不完整，请先在 Creator 补建并保存');

    if (base.trashBin && (!this.discardPoint || !this.discardDropPoint || !this.discardArea))
      throw new Error('餐馆缺少已保存的垃圾桶站位或范围');

    if ((base.trashBins?.length || 0) !== this.additionalTrashBins.length)
      throw new Error('附加垃圾桶数量与原生作者引用不一致，请在Creator补建并保存');

    return {
      ...base,
      mealWaitSeconds: this.mealWaitSeconds,
      trashBins: this.additionalTrashBins.map(
        /** 附加桶只编译原生引用，开局可用性来自各自保存的阶段字段。 */
        (bin) => bin.getDefinition(),
      ),
      ...(this.discardPoint && this.discardDropPoint && this.discardArea
        ? {
            trashBin: {
              point: point(this.discardPoint),
              dropPoint: point(this.discardDropPoint),
              area: this.discardArea.vertices.map(
                /** 垃圾范围只取已保存顶点，不在运行时扩充到金币区域。 */
                (node) => point(node),
              ),
            },
          }
        : {}),
      spawnPoint: point(this.spawnPoint),
      exitPoint: point(this.exitPoint),
      waitingPoints: this.waitingPoints.map(
        /** 排队位置由实际作者顺序决定，移动门时可独立调整等位区域。 */
        (node) => point(node),
      ),
      tables: base.tables.map(
        /** 餐桌父节点带动座位、送餐、清理及金币，避免模型移走而业务点留在旧处。 */
        (table, index) => ({
          ...table,
          seatPoint: point(this.seatPoints[index]),
          servicePoint: point(this.servicePoints[index]),
          cleanPoint: point(this.cleanPoints[index]),
          cashPoint: point(this.cashPoints[index]),
        }),
      ),
    };
  }

  /** 为厨房补充独立双原料落点，特殊库存按作者世界坐标读取，避免重叠或重复平移。 */
  compileKitchen(station: Record<string, any>): void {
    station.restaurantInputPoints = {
      tomato: point(this.ingredientPoints[0]),
      egg: point(this.ingredientPoints[1]),
    };

    /** 每个库存槽保留实际渲染需要的世界位置以及反向逻辑坐标。 */
    const slot = (node: Node) => {
      const value = point(node);

      return { ...value, position: [value.x, value.y || 0, -value.z] };
    };

    station.restaurantInputSlots = {
      tomato: this.ingredientSlots.slice(0, this.ingredientSlotCount).map(slot),
      egg: this.ingredientSlots.slice(this.ingredientSlotCount).map(slot),
    };
  }

  /** 所有未来模型在 Editor 完整显示，游玩时仅已建的设施和成熟作物可见。 */
  updateVisibility(state: SimulationState): void {
    if (EDITOR) return;

    const expanded = state.unlockedStages.includes('video-expansion');

    if (this.entranceNode) this.entranceNode.active = expanded;

    if (this.trashBinNode) this.trashBinNode.active = expanded;

    for (const bin of this.additionalTrashBins) bin.updateVisibility(state.unlockedStages);

    for (const root of [
      this.kitchenNode,
      this.fieldNode,
      this.cashNode,
      ...this.coopNodes,
      ...this.tableNodes,
    ]) {
      const id = root?.getComponent(FacilityAuthoring)?.stationId;

      if (root && id)
        root.active =
          expanded &&
          !!state.stations.find(
            /** 可见性与真实解锁状态共用设施ID，不把已摆好的未来模型提前开放。 */
            (station) => station.id === id,
          )?.active;
    }

    this.syncFeedCoverVisibility();

    const field = state.stations.find(
      /** 作物片再生状态使用真实经营库存，割掉后不留可重复收割的可见植株。 */
      (station) => station.id === 'video-tomato-field',
    );

    for (const [index, node] of this.patchNodes.entries()) {
      const patch = field?.cropPatches?.find(
        /** 稳定片ID允许保存和重开后继续各片独立再生。 */
        (entry) => entry.id === this.patchIds[index],
      );

      node.active = !!patch && patch.readyAt <= state.time;
    }
  }

  /** 按实际角色通行半径调整凳位及投料面，只迁移本章节点并保持保存后的可达站位。 */
  refineLayout(): void {
    if (!EDITOR) throw new Error('只能在 Creator 调整第二章工作面');

    for (const [index, root] of this.tableNodes.entries()) {
      const center = root.worldPosition;
      const seat = this.seatPoints[index];

      seat.setWorldPosition(center.x - 4.5, 0, center.z);
      const model = root.getChildByName(`餐桌组 ${index + 1}`);

      if (model) {
        for (const child of [...model.children]) {
          if (!(child.name === '蓝色圆凳' || child.name === '凳脚')) continue;

          if (child.worldPosition.x > center.x) {
            child.removeFromParent();
            child.destroy();
          } else child.setWorldPosition(center.x - 4.5, child.worldPosition.y, center.z);
        }
      }
    }

    const level = this.node.parent?.getComponent(LevelAuthoring);
    const courtyard = level?.getVideoCourtyard();

    if (courtyard) {
      courtyard.landmarks = courtyard.landmarks.filter(
        /** 被餐馆替换的旧装饰从引用表移除，后续编辑工具不再访问已销毁节点。 */
        (node) => !!node?.isValid && !!node.parent,
      );

      courtyard.blockerNodes = courtyard.blockerNodes.filter(
        /** 碰撞列表只保留仍挂在场景中的实体，旧祭台和西金字塔不残留隐形障碍。 */
        (node) => !!node?.isValid && !!node.parent,
      );

      courtyard.fieldPlots = courtyard.fieldPlots.filter(
        /** 西侧新田已有独立设施，移除被替换占位田的悬空引用。 */
        (node) => !!node?.isValid && !!node.parent,
      );
    }

    const kitchen = this.kitchenNode;

    if (kitchen && Math.abs(kitchen.worldPosition.z + 16) < 0.01) {
      const position = kitchen.worldPosition;

      kitchen.setWorldPosition(position.x, position.y, -12);
      kitchen.getComponent(FacilityAuthoring)!.baselinePosition.set(kitchen.worldPosition);
    }

    const kitchenPad = level?.node.getComponentsInChildren(UnlockPadAuthoring).find(
      /** 建造站位在未来模型前沿之外，建成不会把付款玩家包进加工桌碰撞。 */
      (pad) => pad.unlockId === 'build-video-kitchen',
    );

    if (kitchenPad && Math.abs(kitchenPad.node.worldPosition.z + 10) < 0.01) {
      kitchenPad.node.setWorldPosition(-48, kitchenPad.node.worldPosition.y, -6);
      kitchenPad.baselinePosition.set(kitchenPad.node.worldPosition);
    }

    if (kitchen && this.ingredientPoints.length === 2) {
      const center = kitchen.worldPosition;

      this.ingredientPoints[0].setWorldPosition(center.x - 8.5, 0, center.z);
      this.ingredientPoints[1].setWorldPosition(center.x + 8.5, 0, center.z);
      kitchen.getChildByName('番茄原料木箱')?.setWorldPosition(center.x - 4, 1.1, center.z);
      kitchen.getChildByName('鸡蛋原料木箱')?.setWorldPosition(center.x + 4, 1.1, center.z);

      const input = kitchen.getComponentsInChildren(InteractionPointAuthoring).find(
        /** 通用输入点与番茄单独投料面使用同一可达位置，不能留在原木箱内。 */
        (entry) => entry.kind === 'inputPoint',
      );

      input?.node.setWorldPosition(this.ingredientPoints[0].worldPosition);
    }
  }

  /** 相邻长网格的饲料端与下一窝黄巢相叠时隐藏该盖板，避免把已解锁鸡窝也盖住。 */
  private syncFeedCoverVisibility(): void {
    for (const root of this.coopNodes) {
      const nest = root.getChildByName('MiniMart原生鸡窝');
      const cover = nest?.getChildByName('自然产蛋 · 关闭原番茄投料坑');

      if (!cover) continue;

      const feed = cover.worldPosition;

      const occupied = this.coopNodes.some(
        /** 原长网格局部Z正端是黄巢；只对实际已显露的相邻巢保留其原模型可见面。 */
        (other) => {
          if (other === root || !other.active) return false;

          const otherNest = other.getChildByName('MiniMart原生鸡窝');

          if (!otherNest) return false;

          const center = Vec3.transformMat4(
            new Vec3(),
            new Vec3(0, 0.15, 4.35),
            otherNest.worldMatrix,
          );

          return Math.hypot(center.x - feed.x, center.z - feed.z) < 4;
        },
      );

      cover.active = !occupied;
    }
  }

  /** 自然生蛋鸡窝没有投料行为，按原鸡窝网格的饲料端局部范围统一遮住废弃入口。 */
  async ensureFeedCovers() {
    if (!EDITOR) throw new Error('只能在 Creator 补建鸡窝饲料口遮挡板');

    const level = this.node.parent?.getComponent(LevelAuthoring);

    const ground = level?.getVideoCourtyard()?.futureRegion?.children.find(
      /** 使用同一片院落地表材质，薄板不会像可交互的原料槽或新增设施。 */
      (node) => node.name.startsWith('未来西区地面'),
    );

    const material = ground?.getComponent(MeshRenderer)?.sharedMaterials[0];

    if (!material) throw new Error('找不到餐馆院落地表材质，不能猜测遮挡板颜色');

    const mesh = await persistent<Mesh>(`${builtin}@a804a`);
    const report = [];

    for (const root of this.coopNodes) {
      const nest = root.getChildByName('MiniMart原生鸡窝');

      if (!nest) throw new Error('自然鸡窝缺少真实原模型');

      let cover = nest.getChildByName('自然产蛋 · 关闭原番茄投料坑');

      if (!cover) {
        cover = new Node('自然产蛋 · 关闭原番茄投料坑');
        nest.addChild(cover);
      }

      // 原chicken_Nest网格局部饲料坑位于Z负端，黄窝位于Z正端；沿原旋转与缩放随窝一起保存。
      cover.setPosition(0.02, 0.29, -4.35);
      cover.setScale(7.45, 0.08, 6.25);
      const renderer = cover.getComponent(MeshRenderer) || cover.addComponent(MeshRenderer);

      renderer.mesh = mesh;
      renderer.sharedMaterials = [material];

      report.push({
        stationId: root.getComponent(FacilityAuthoring)!.stationId,
        sourcePath: '/PROGRESS MANAGER/Animal_Chicken/chicken_Nest',
        localFeedRange: { minX: -3.622839, maxX: 3.675285, minZ: -7.061615, maxZ: -1.2 },
        center: point(cover),
      });
    }

    this.syncFeedCoverVisibility();

    return {
      covers: report,
      addedCollision: false,
      inputEnabled: false,
      preserveOverlappingNest: true,
    };
  }

  /** 恢复本轮追加前已保存的第一段辅助线材质，只接受审计列出的原节点身份。 */
  async restoreGuideMaterials(configJson: string) {
    if (!EDITOR) throw new Error('只能在 Creator 恢复原作者辅助线材质');

    const config = JSON.parse(configJson) as { nodeIds: string[]; materialUuid: string };
    const ids = new Set(config.nodeIds);
    const material = await persistent<Material>(config.materialUuid);
    const level = this.node.parent?.getComponent(LevelAuthoring);
    let restored = 0;

    for (const renderer of level?.node.getComponentsInChildren(MeshRenderer) || []) {
      if (!ids.has(renderer.node.uuid)) continue;

      renderer.sharedMaterials = [material];
      restored++;
    }

    if (restored !== ids.size) throw new Error(`原辅助线材质恢复数量不符：${restored}/${ids.size}`);

    return { restored, materialUuid: config.materialUuid };
  }

  /** 成熟番茄片补原商品红果，并将厨房实体降低到可看见角色加工动作的桌面高度。 */
  async polishChapterVisuals(configJson: string) {
    if (!EDITOR) throw new Error('只能在 Creator 补齐餐馆持久美术');

    const config = JSON.parse(configJson) as { meshUuid: string; materialUuid: string };
    const mesh = await persistent<Mesh>(config.meshUuid);
    const material = await persistent<Material>(config.materialUuid);
    let fruits = 0;

    for (const patch of this.patchNodes) {
      for (const [index, position] of [
        [-0.48, 0.8, 0.15],
        [0.42, 1.35, -0.15],
        [0.12, 1.9, 0.3],
      ].entries()) {
        const name = '成熟红番茄 · 原商品 ' + (index + 1);
        let node = patch.getChildByName(name);

        if (!node) {
          node = new Node(name);
          patch.addChild(node);
        }

        node.setPosition(position[0], position[1], position[2]);
        node.setScale(0.95, 0.95, 0.95);
        const renderer = node.getComponent(MeshRenderer) || node.addComponent(MeshRenderer);

        renderer.mesh = mesh;
        renderer.sharedMaterials = [material];
        fruits++;
      }
    }

    const table = this.kitchenNode?.getChildByName('埃及原生低长加工桌');

    if (!table) throw new Error('缺少已保存的厨房桌体');

    // 原桌网格最高3.632253646850586，保留水平尺寸，仅把真实台面降到2.5。
    table.setScale(table.scale.x, 2.5 / 3.632253646850586, table.scale.z);

    for (const name of ['番茄原料木箱', '鸡蛋原料木箱']) {
      const box = this.kitchenNode?.getChildByName(name);

      if (box) {
        box.setScale(3.2, 2.1, 3.2);
        box.setWorldPosition(box.worldPosition.x, 1.05, box.worldPosition.z);
      }
    }

    for (const [index, node] of this.ingredientSlots.entries()) {
      const layer = Math.floor((index % this.ingredientSlotCount) / 4);

      node.setWorldPosition(node.worldPosition.x, 2.6 + layer * 0.75, node.worldPosition.z);
    }

    for (const node of this.outputSlots)
      node.setWorldPosition(node.worldPosition.x, 2.6, node.worldPosition.z);

    return {
      fruits,
      originalProduct: 'mm/products.json:tomato',
      kitchenTop: 2.5,
      stockBase: 2.6,
      planeLayoutUnchanged: true,
    };
  }

  /** 新增第二章旧单桶时复用同一作者装配，保留原字段与扩张门控以兼容已有场景。 */
  async ensureTrashBin(configJson: string) {
    if (!EDITOR) throw new Error('只能在 Creator 补建餐馆垃圾桶');

    if (this.trashBinNode) return { preserved: true, native: true };

    const config = JSON.parse(configJson);
    const defaults = this.node.parent?.getComponent(LevelAuthoring)?.getDefaultDefinition();
    const definition = defaults?.restaurant?.trashBin;

    if (!definition) throw new Error('缺少餐馆垃圾桶规则定义');

    const bin = await this.buildTrashBin(
      { id: 'restaurant-trash-bin', requiresStage: 'video-expansion', ...definition },
      config.trashMeshes,
      '边侧垃圾桶 · 丢弃物品不含金币',
    );

    this.trashBinNode = bin.node;
    this.discardPoint = bin.interactionPoint;
    this.discardDropPoint = bin.dropPoint;
    this.discardArea = bin.area;

    return { native: true, ...bin.getDefinition(), stationAdded: false };
  }

  /** 在第一章角落补建已配置垃圾桶，复用原模型与逐件丢弃业务，不迁移或覆盖第二章旧桶。 */
  async ensureOpeningTrashBin(configJson: string) {
    if (!EDITOR) throw new Error('只能在 Creator 补建第一章垃圾桶');

    const config = JSON.parse(configJson);
    const id = config.id || 'video-opening-trash-bin';

    const existing = this.additionalTrashBins.find(
      /** 同ID重跑只保留作者已调整的节点，不重复建桶或重置位置。 */
      (bin) => bin.binId === id,
    );

    if (
      !config.materials?.blue ||
      !config.materials?.white ||
      !config.materials?.gold ||
      !config.materials?.red
    )
      throw new Error('补建垃圾桶操作框需要既有蓝、白、金、红材质UUID');

    if (existing) {
      await this.ensureRestaurantInteractionCues(configJson);

      return { preserved: true, native: true, ...existing.getDefinition() };
    }

    const defaults = this.node.parent?.getComponent(LevelAuthoring)?.getDefaultDefinition();

    const definition = defaults?.restaurant?.trashBins?.find(
      /** 定义与作者保存使用同一稳定ID，不凭调用顺序混淆两个章节的桶。 */
      (bin) => bin.id === id,
    );

    if (!definition) throw new Error('缺少第一章垃圾桶规则定义：' + id);

    const bin = await this.buildTrashBin(definition, config.trashMeshes, '第一章角落垃圾桶');

    this.additionalTrashBins.push(bin);
    await this.ensureRestaurantInteractionCues(configJson);

    return { native: true, ...bin.getDefinition(), stationAdded: false };
  }

  /** 各章垃圾桶共用原生装配：真实模型、可编辑站位/桶口/多边形及同阶段实体碰撞。 */
  private async buildTrashBin(
    definition: TrashBinDefinition,
    trashMeshes: Array<{
      sourcePath: string;
      meshUuid: string;
      materialUuids: string[];
      rotation?: number[];
    }>,
    name: string,
  ): Promise<TrashBinAuthoring> {
    if (!Array.isArray(trashMeshes) || !trashMeshes.length)
      throw new Error('垃圾桶必须绑定已导入的原模型网格和材质');

    const root = new Node(name);

    this.node.addChild(root);
    root.setWorldPosition(definition.dropPoint.x, definition.point.y || 0, -definition.dropPoint.z);
    const bin = root.addComponent(TrashBinAuthoring);

    bin.binId = definition.id;
    bin.requiresStage = definition.requiresStage || '';

    for (const binding of trashMeshes) {
      const node = new Node(binding.sourcePath.split('/').pop());

      root.addChild(node);
      node.setScale(0.85, 0.85, 0.85);

      if (binding.rotation)
        node.setRotation(new Quat(...(binding.rotation as [number, number, number, number])));

      const renderer = node.addComponent(MeshRenderer);

      renderer.mesh = await persistent<Mesh>(binding.meshUuid);

      renderer.sharedMaterials = await Promise.all(
        binding.materialUuids.map(
          /** 垃圾桶及桶口沿用已导入的原MiniMart材质，不生成替代外观。 */
          (uuid) => persistent<Material>(uuid),
        ),
      );
    }

    /** 原生站位和范围顶点独立可拖动，运行只读取保存后的世界坐标。 */
    const marker = (label: string, position: Point, parent = root) => {
      const node = new Node(label);

      parent.addChild(node);
      node.setWorldPosition(position.x, position.y || 0, -position.z);

      return node;
    };

    bin.interactionPoint = marker('丢弃非金币物品站位', definition.point);
    bin.dropPoint = marker('桶内物品落点', definition.dropPoint);
    const areaNode = marker('丢弃物品真实范围', definition.point);
    const area = areaNode.addComponent(InteractionAreaAuthoring);

    area.side = 'discard';
    area.product = '';

    area.sourceJson = JSON.stringify({
      contactId: definition.id,
      product: '',
      corners: definition.area,
    });

    area.vertices = definition.area.map(
      /** 判定顶点与可见框共用同一组原生节点，不额外扩大操作范围。 */
      (value, index) => marker('丢弃范围顶点 ' + (index + 1), value, areaNode),
    );

    bin.area = area;
    const collision = new Node('碰撞 · 原MiniMart垃圾桶实体');

    root.addChild(collision);
    const obstacle = collision.addComponent(ObstacleAuthoring);

    obstacle.obstacleId = definition.id;
    obstacle.enabledAfterStage = definition.requiresStage || '';
    obstacle.size.set(3.41, 1, 3.45);

    return bin;
  }

  /** 将本轮逐级递增的建设招聘费用同步到现有作者地贴，不改运行存档的已付款或已解锁状态。 */
  syncRestaurantCosts() {
    if (!EDITOR) throw new Error('只能在 Creator 同步第二章地贴费用');

    const level = this.node.parent?.getComponent(LevelAuthoring);
    const defaults = level?.getDefaultDefinition();
    const report = [];

    for (const pad of level?.node.getComponentsInChildren(UnlockPadAuthoring) || []) {
      if (!(pad.unlockId.startsWith('build-video-') || pad.unlockId.startsWith('restaurant-')))
        continue;

      const source = [...defaults!.stages, ...defaults!.jobs].find(
        /** 只更新本章稳定ID对应费用，第一段地贴和保存的前置节点引用保持原样。 */
        (entry) => entry.id === pad.unlockId,
      );

      if (!source) throw new Error('找不到本章地贴费用：' + pad.unlockId);

      pad.cost = source.cost;
      report.push({ id: pad.unlockId, cost: pad.cost });
    }

    return { costs: report, runtimeSaveModified: false };
  }

  /** 显式补齐鸡舍扩产地贴和二十件原料槽，保留已有节点位置与运行存档。 */
  upgradeEggSupplyAndIngredientSlots() {
    if (!EDITOR) throw new Error('只能在 Creator 升级餐馆供给作者节点');

    const level = this.node.parent?.getComponent(LevelAuthoring);

    if (!level || !this.kitchenNode) throw new Error('缺少餐馆作者入口');

    const defaults = level.getDefaultDefinition();

    const kitchen = defaults.stations.find(
      /** 原料扩容只修改本章厨房，不影响首章织布或其它关卡。 */
      (station) => station.id === defaults.restaurant!.kitchenStationId,
    )!;

    const oldCount = this.ingredientSlotCount;
    const nextSlots: Node[] = [];

    for (const [productIndex, product] of ['tomato', 'egg'].entries()) {
      const positions = kitchen.restaurantInputSlots[product];

      const existing = this.ingredientSlots.slice(
        productIndex * oldCount,
        (productIndex + 1) * oldCount,
      );

      if (existing.length > positions.length)
        throw new Error('原料槽超出本次目标，拒绝删除作者节点');

      for (const [index, value] of positions.entries()) {
        let node = existing[index];

        if (!node) {
          node = new Node(`${product}原料库存槽 ${index + 1}`);
          this.kitchenNode.addChild(node);
          node.setWorldPosition(value.x, value.y || 0, -value.z);
        }

        nextSlots.push(node);
      }
    }

    this.ingredientSlots = nextSlots;
    this.ingredientSlotCount = kitchen.restaurantInputSlots.tomato.length;
    let visibleEggSlots = 0;

    for (const coop of this.coopNodes) {
      for (const slot of coop.getComponentsInChildren(InteractionPointAuthoring)) {
        if (slot.kind !== 'outputSlots') continue;

        const root = coop.worldPosition;

        // 原模型黄巢在鸡的左侧；蛋底高于巢底，避免与白鸡重叠而看不清库存。
        slot.node.setWorldPosition(
          root.x - 6 + (slot.index % 3) * 1.4,
          1.3,
          root.z - 1.5 + Math.floor(slot.index / 3) * 1.5,
        );

        visibleEggSlots++;
      }
    }

    const pads = level.node.getComponentsInChildren(UnlockPadAuthoring);
    const updated = [];

    for (const id of [
      'build-video-coop-1',
      'build-video-coop-2',
      'build-video-coop-3',
      'clinic-expansion',
      'build-clinic-room-02',
      'job:clinic-housekeeper',
    ]) {
      const pad = pads.find(
        /** 建设和招聘都复用已有作者对象，不能用同名ID误绑另一种地贴。 */
        (entry) => entry.key === id,
      );

      const stage = id.startsWith('job:')
        ? defaults.jobs.find(
            /** 招聘阶段去掉业务键前缀后查独立岗位。 */
            (entry) => entry.id === id.slice(4),
          )
        : defaults.stages.find(
            /** 前置取同源定义，作者与运行时同步变更。 */ (entry) => entry.id === id,
          );

      if (!pad || !stage) throw new Error('缺少待升级地贴：' + id);

      pad.label = stage.name;
      pad.cost = stage.cost;

      if (id === 'job:clinic-housekeeper') {
        const markers = pad.node.getComponentsInChildren(SpawnMarker).map(
          /** 地贴移离南墙时保留真实员工出生位置，不能把岗位随付款框拖进病房。 */
          (marker) => ({ node: marker.node, position: marker.node.worldPosition.clone() }),
        );

        pad.node.setWorldPosition(-48, pad.node.worldPosition.y, 104);
        pad.baselinePosition.set(pad.node.worldPosition);

        for (const marker of markers) marker.node.setWorldPosition(marker.position);
      }

      pad.prerequisites = (stage.requires || []).map(
        /** 绑定真实原生地贴引用，医馆仍要求餐厅四桌全部建好。 */
        (required) => {
          const prerequisite = pads.find(
            /** 只定位所需直接前置。 */ (entry) => entry.key === required,
          );

          if (!prerequisite) throw new Error('缺少前置地贴：' + required);

          return prerequisite.node;
        },
      );

      updated.push({ id, requires: stage.requires, cost: pad.cost });
    }

    return {
      ingredientSlots: nextSlots.length,
      slotsPerProduct: this.ingredientSlotCount,
      visibleEggSlots,
      pads: updated,
    };
  }

  /** 显式升级餐区布局时同步设施、原生交互及槽位，不重建第一段或已有地形。 */
  async upgradeRestaurantLayout(configJson: string) {
    if (!EDITOR) throw new Error('只能在 Creator 调整餐馆原生布局');

    const config = JSON.parse(configJson);
    const level = this.node.parent?.getComponent(LevelAuthoring);

    if (!level || !this.kitchenNode) throw new Error('缺少餐馆作者入口');

    const defaults = level.getDefaultDefinition();
    const restaurant = defaults.restaurant!;
    const box = await persistent<Mesh>(`${builtin}@a804a`);
    const stone = await persistent<Material>(config.materials.stone);
    const gold = await persistent<Material>(config.materials.gold);

    /** 原生点位按同一世界坐标设置，所有保存的点仍支持后续独立拖动。 */
    const place = (node: Node, value: Point) =>
      node.setWorldPosition(value.x, value.y || 0, -value.z);

    /** 保留现有点组件身份，仅更新用户本次要求的工作面及落点。 */
    const stationPoint = (root: Node, kind: string, value: Point, index = 0) => {
      let component = root.getComponentsInChildren(InteractionPointAuthoring).find(
        /** 稳定用途和顺序用于精确更新，不碰其它设施与作者范围。 */
        (entry) => entry.kind === kind && entry.index === index,
      );

      if (!component) {
        const node = new Node(kind + ' · ' + (index + 1));

        root.addChild(node);
        component = node.addComponent(InteractionPointAuthoring);
        component.kind = kind;
        component.index = index;
      }

      place(component.node, value);
      component.sourceJson = JSON.stringify(value);

      return component.node;
    };

    /** 区域顶点直接对应实际原生触发多边形，地面标识随后引用同一组顶点。 */
    const stationArea = (root: Node, side: string, index: number, value: any) => {
      let component = root.getComponentsInChildren(InteractionAreaAuthoring).find(
        /** 每个商品的输入区保持独立组件，不能把双原料合成一个大范围。 */
        (entry) => entry.side === side && entry.index === index,
      );

      if (!component) {
        const node = new Node(side + '真实范围 · ' + index);

        root.addChild(node);
        component = node.addComponent(InteractionAreaAuthoring);
        component.side = side;
        component.index = index;
      }

      component.product = value.product;
      component.sourceJson = JSON.stringify(value);

      while (component.vertices.length < value.corners.length) {
        const vertex = new Node('真实边界顶点 ' + (component.vertices.length + 1));

        component.node.addChild(vertex);
        component.vertices.push(vertex);
      }

      for (const [vertexIndex, vertex] of component.vertices.entries()) {
        if (vertexIndex < value.corners.length) place(vertex, value.corners[vertexIndex]);
      }

      component.refreshVisual();
    };

    /** 同名实体原位更新，确保重放升级不会复制第二张金币台或重叠碰撞。 */
    const part = (
      name: string,
      root: Node,
      position: Point,
      size: number[],
      material: Material,
    ) => {
      let node = root.getChildByName(name);

      if (!node) {
        node = new Node(name);
        root.addChild(node);
      }

      place(node, position);
      node.setScale(size[0], size[1], size[2]);
      const renderer = node.getComponent(MeshRenderer) || node.addComponent(MeshRenderer);

      renderer.mesh = box;
      renderer.sharedMaterials = [material];

      return node;
    };

    for (const [index, table] of restaurant.tables.entries()) {
      const root = this.tableNodes[index];

      const station = defaults.stations.find(
        /** 新桌距同时应用到真实模型、凳、餐盘、垃圾和业务站位。 */
        (entry) => entry.id === table.stationId,
      )!;

      place(root, station);
      root.getComponent(FacilityAuthoring)!.baselinePosition.set(root.worldPosition);
      place(this.seatPoints[index], table.seatPoint);
      place(this.servicePoints[index], table.servicePoint);
      place(this.cleanPoints[index], table.cleanPoint);
      place(this.cashPoints[index], table.cashPoint);
      const oldCashPad = root.getChildByName('金币放置石垫');

      if (oldCashPad) {
        oldCashPad.removeFromParent();
        oldCashPad.destroy();
      }

      for (const area of root.getComponentsInChildren(InteractionAreaAuthoring)) {
        if (area.side === 'service')
          stationArea(
            root,
            area.side,
            area.index,
            defaults.interactionAreas![station.id].service[0],
          );
      }
    }

    const kitchen = defaults.stations.find(
      /** 厨房缩小仅作用于本设施，保留现有通路与十二秒配方参数。 */
      (entry) => entry.id === restaurant.kitchenStationId,
    )!;

    const kitchenRoot = this.kitchenNode;
    const model = kitchenRoot.getChildByName('埃及原生低长加工桌')!;

    model.setScale(8.4 / 17.820667266845704, 2.5 / 3.632253646850586, 3.5 / 8.011008262634278);

    const collider = kitchenRoot.getComponentsInChildren(ObstacleAuthoring).find(
      /** 真实桌体碰撞与缩小后的模型一起回收，不保留挡人的旧大包围盒。 */
      (entry) => entry.obstacleId === 'restaurant-kitchen-table',
    );

    collider?.size.set(8.4, 1, 3.5);
    stationPoint(kitchenRoot, 'staffPoint', kitchen.staffPoint!);
    stationPoint(kitchenRoot, 'usePoint', kitchen.usePoint);
    stationPoint(kitchenRoot, 'inputPoint', kitchen.inputPoint!);
    stationPoint(kitchenRoot, 'outputPoint', kitchen.outputPoint!);

    for (const [productIndex, product] of ['tomato', 'egg'].entries()) {
      place(this.ingredientPoints[productIndex], kitchen.restaurantInputPoints[product]);
      const positions = kitchen.restaurantInputSlots[product];

      const centerX =
        positions.reduce(
          /** 原料箱中心与实际库存槽中心相同，不再让货物浮在箱外。 */
          (total: number, value: Point) => total + value.x,
          0,
        ) / positions.length;

      const crate = kitchenRoot.getChildByName(
        product === 'tomato' ? '番茄原料木箱' : '鸡蛋原料木箱',
      )!;

      crate.setWorldPosition(centerX, 1.05, -12);
      crate.setScale(2.3, 2.1, 2.3);

      for (const [slotIndex, value] of positions.entries())
        place(this.ingredientSlots[productIndex * this.ingredientSlotCount + slotIndex], value);
    }

    while (this.outputSlots.length > kitchen.outputSlots!.length) {
      const node = this.outputSlots.pop()!;

      node.removeFromParent();
      node.destroy();
    }

    for (const [index, value] of kitchen.outputSlots!.entries()) {
      const node = stationPoint(kitchenRoot, 'outputSlots', value, index);

      this.outputSlots[index] = node;
    }

    for (const side of ['input', 'output', 'service'] as const)
      for (const [index, area] of defaults.interactionAreas![kitchen.id][side].entries())
        stationArea(kitchenRoot, side, index, area);

    const cashStation = defaults.stations.find(
      /** 新现金台是单独设施，顾客餐费、旧档金币迁移与领币都绑定相同身份。 */
      (entry) => entry.id === restaurant.cashStationId,
    )!;

    if (!cashStation) throw new Error('缺少入口统一金币台定义');

    if (!this.cashNode) {
      this.cashNode = level.getFacilityNode(cashStation.id);

      if (!this.cashNode) {
        this.cashNode = new Node('video-restaurant-cash · 餐馆入口金币存放');
        this.node.addChild(this.cashNode);
      }

      const cashFacility =
        this.cashNode.getComponent(FacilityAuthoring) ||
        this.cashNode.addComponent(FacilityAuthoring);

      cashFacility.stationId = cashStation.id;
    }

    place(this.cashNode, cashStation);

    this.cashNode
      .getComponent(FacilityAuthoring)!
      .baselinePosition.set(this.cashNode.worldPosition);

    part(
      '入口金币石台',
      this.cashNode,
      { x: cashStation.x, y: 0.65, z: cashStation.z },
      [3, 1.3, 3],
      stone,
    );

    part(
      '入口金币存放金色台面',
      this.cashNode,
      { x: cashStation.x, y: 1.35, z: cashStation.z },
      [3.2, 0.15, 3.2],
      gold,
    );

    stationPoint(this.cashNode, 'cashPoint', cashStation.cashPoint!);
    stationPoint(this.cashNode, 'cashApproachPoint', cashStation.cashApproachPoint!);

    for (const [index, value] of cashStation.customerSlots!.entries())
      stationPoint(this.cashNode, 'customerSlots', value, index);

    for (const [index, value] of cashStation.cashOutputSlots!.entries())
      stationPoint(this.cashNode, 'cashOutputSlots', value, index);

    for (const [index, area] of defaults.interactionAreas![cashStation.id].cash.entries())
      stationArea(this.cashNode, 'cash', index, area);

    let cashCollision = this.cashNode.getComponentInChildren(ObstacleAuthoring);

    if (!cashCollision) {
      const node = new Node('碰撞 · 入口金币台');

      this.cashNode.addChild(node);
      cashCollision = node.addComponent(ObstacleAuthoring);
    }

    place(cashCollision.node, cashStation);
    cashCollision.obstacleId = 'restaurant-entrance-cash';
    cashCollision.enabledAfterStage = 'build-video-table-1';
    cashCollision.size.set(3.5, 1, 3);

    for (const pad of level.node.getComponentsInChildren(UnlockPadAuthoring)) {
      const source = defaults.stages.find(
        /** 第一桌同时开放入口金币台，原地贴节点身份和其它章节前置保持不变。 */
        (stage) => stage.id === pad.unlockId,
      );

      if (!source || !pad.unlockId.startsWith('build-video-')) continue;

      pad.stationIds = [...source.stations];
      place(pad.node, { ...source, y: 0.28 });
      pad.baselinePosition.set(pad.node.worldPosition);
    }

    for (const pad of level.node.getComponentsInChildren(UnlockPadAuthoring)) {
      if (!pad.unlockId.startsWith('restaurant-')) continue;

      const source = defaults.jobs.find(
        /** 招聘地贴侧移同步员工出生点，避免服务员招聘贴侵入新增桌间清理通道。 */
        (job) => job.id === pad.unlockId,
      );

      if (!source) continue;

      place(pad.node, { ...source, y: 0.28 });
      pad.baselinePosition.set(pad.node.worldPosition);
      const spawn = pad.node.getComponentInChildren(SpawnMarker);

      if (spawn && source.spawnPoint) place(spawn.node, source.spawnPoint);
    }

    return {
      tables: restaurant.tables.length,
      cashStationId: cashStation.id,
      kitchenWidth: 8.4,
      kitchenDepth: 3.5,
      outputSlots: this.outputSlots.length,
    };
  }

  /** 操作标识直接引用真实投料、出餐、加工及领币区域，原生地面框与箭头随设施显隐。 */
  async ensureRestaurantInteractionCues(configJson: string) {
    if (!EDITOR) throw new Error('只能在 Creator 保存餐馆操作区域标识');

    const config = JSON.parse(configJson);
    const box = await persistent<Mesh>(`${builtin}@a804a`);
    const blue = await persistent<Material>(config.materials.blue);
    const white = await persistent<Material>(config.materials.white);
    const gold = await persistent<Material>(config.materials.gold);
    const red = await persistent<Material>(config.materials.red);
    const level = this.node.parent?.getComponent(LevelAuthoring);

    const plans = [
      {
        root: this.kitchenNode,
        side: 'input',
        index: 0,
        point: this.ingredientPoints[0],
        caption: '交番茄',
        direction: new Vec3(1, 0, 0),
      },
      {
        root: this.kitchenNode,
        side: 'input',
        index: 1,
        point: this.ingredientPoints[1],
        caption: '交鸡蛋',
        direction: new Vec3(-1, 0, 0),
      },
      {
        root: this.kitchenNode,
        side: 'output',
        index: 0,
        point: this.kitchenNode?.getComponentsInChildren(InteractionPointAuthoring).find(
          /** 出餐提示绑定真实outputPoint，而非模型或成品堆中心。 */
          (entry) => entry.kind === 'outputPoint',
        )?.node,
        caption: '领取大餐',
        direction: new Vec3(0, 0, -1),
      },
      {
        root: this.kitchenNode,
        side: 'service',
        index: 0,
        point: this.kitchenNode?.getComponentsInChildren(InteractionPointAuthoring).find(
          /** 加工提示使用厨师与玩家共用的真实工作点。 */
          (entry) => entry.kind === 'staffPoint',
        )?.node,
        caption: '加工大餐',
        direction: new Vec3(0, 0, 1),
      },
      {
        root: this.cashNode,
        side: 'cash',
        index: 0,
        point: this.cashNode?.getComponentsInChildren(InteractionPointAuthoring).find(
          /** 入口领币牌放在台旁可达站位，不能让玩家站到存钱台里面。 */
          (entry) => entry.kind === 'cashApproachPoint',
        )?.node,
        caption: '入口领金币',
        direction: new Vec3(-1, 0, 0),
      },
    ];

    if (this.trashBinNode && this.discardPoint)
      plans.push({
        root: this.trashBinNode,
        side: 'discard',
        index: 0,
        point: this.discardPoint,
        caption: '丢弃物品（不含金币）',
        direction: new Vec3(-1, 0, 0),
      });

    for (const bin of this.additionalTrashBins)
      plans.push({
        root: bin.node,
        side: 'discard',
        index: 0,
        point: bin.interactionPoint,
        caption: '丢弃物品（不含金币）',
        direction: new Vec3(-1, 0, 0),
      });

    /** 同一原生线段保留蓝底白边，不能靠渲染时虚构另一套更大的操作框。 */
    const stroke = (name: string, root: Node, material: Material, width: number) => {
      let parent = root.getChildByName(name);

      if (parent) {
        const background = parent.getChildByName('蓝色底线')?.getComponent(MeshRenderer);
        const foreground = parent.getChildByName('操作标识细线')?.getComponent(MeshRenderer);

        if (background) background.sharedMaterials = [blue];

        if (foreground) foreground.sharedMaterials = [material];

        return parent;
      }

      parent = new Node(name);
      root.addChild(parent);

      for (const [label, color, scale] of [
        ['蓝色底线', blue, width + 0.12],
        ['操作标识细线', material, width],
      ] as const) {
        const node = new Node(label);

        parent.addChild(node);
        node.setPosition(0, label === '蓝色底线' ? 0 : 0.02, 0);
        node.setScale(scale, 0.04, 1);
        const renderer = node.addComponent(MeshRenderer);

        renderer.mesh = box;
        renderer.sharedMaterials = [color];
      }

      return parent;
    };

    this.interactionCues = [];

    for (const plan of plans) {
      const area = plan.root?.getComponentsInChildren(InteractionAreaAuthoring).find(
        /** 每个提示仅匹配自己商品和用途的原生区域。 */
        (entry) => entry.side === plan.side && entry.index === plan.index,
      );

      if (!area || !plan.point) throw new Error('餐馆缺少实际工作位或区域：' + plan.caption);

      let node = area.node.getChildByName('操作标识 · ' + plan.caption);

      if (!node) {
        node = new Node('操作标识 · ' + plan.caption);
        area.node.addChild(node);
      }

      const cue =
        node.getComponent(InteractionCueAuthoring) || node.addComponent(InteractionCueAuthoring);

      cue.caption = plan.caption;
      cue.sourceArea = area;
      cue.standPoint = plan.point;
      cue.groundOffset = 0.14 - area.node.worldPosition.y;
      cue.arrowApproachDistance = 0;

      cue.arrowDirection = Vec3.transformQuat(
        new Vec3(),
        plan.direction,
        Quat.invert(new Quat(), node.worldRotation),
      );

      cue.edges = area.vertices.map(
        /** 框边严格覆盖实际三米交货区，三个操作框平面分离。 */
        (_, index) =>
          stroke('真实区域边线 ' + (index + 1), node!, plan.side === 'discard' ? red : white, 0.16),
      );

      cue.arrowParts = [0, 1, 2].map(
        /** 箭头落在实际站位内，清楚提示靠近对应原料的一侧。 */
        (index) => stroke('方向箭头 ' + (index + 1), node!, gold, 0.22),
      );

      cue.refresh();
      this.interactionCues.push(node);
    }

    void level;

    return {
      cues: plans.map(
        /** 保存文字与业务位置便于验收，不显示冗余实现说明。 */
        (plan) => ({ caption: plan.caption, point: plan.point && point(plan.point) }),
      ),
    };
  }

  /** 输出真实作者引用及持久模型的完整性，供保存后的Editor验收记录。 */
  getAuthoringAudit() {
    const references = [
      this.entranceNode,
      this.spawnPoint,
      this.exitPoint,
      this.kitchenNode,
      this.fieldNode,
      this.cashNode,
      this.trashBinNode,
      this.discardPoint,
      this.discardDropPoint,
      this.discardArea?.node || null,
      ...this.additionalTrashBins.flatMap(
        /** 附加桶必须同时保存根和全部业务引用，防止只交付装饰空桶。 */
        (bin) => [bin.node, bin.interactionPoint, bin.dropPoint, bin.area?.node || null],
      ),
      ...this.interactionCues,
      ...this.waitingPoints,
      ...this.coopNodes,
      ...this.tableNodes,
      ...this.seatPoints,
      ...this.servicePoints,
      ...this.cleanPoints,
      ...this.cashPoints,
      ...this.mealNodes,
      ...this.trashNodes,
      ...this.patchNodes,
      ...this.ingredientPoints,
      ...this.ingredientSlots,
      ...this.outputSlots,
    ];

    const renderers = this.node.getComponentsInChildren(MeshRenderer);

    return {
      references: references.length,
      validReferences: references.filter(
        /** 可编辑节点必须仍挂在本场景中，不将已经销毁的占位引用视为有效。 */
        (node) => !!node?.isValid && !!node.parent,
      ).length,
      persistentRenderers: renderers.length,
      missingMeshes: renderers.filter(
        /** 每个可见部件必须有真实持久网格，不以空节点冒充原生地编完成。 */
        (renderer) => !renderer.mesh,
      ).length,
      tables: this.tableNodes.length,
      coops: this.coopNodes.length,
      tomatoPatches: this.patchNodes.length,
      ingredientSlots: this.ingredientSlots.length,
      outputSlots: this.outputSlots.length,
      spawnPoint: this.spawnPoint && point(this.spawnPoint),
      exitPoint: this.exitPoint && point(this.exitPoint),
      kitchen: this.kitchenNode && point(this.kitchenNode),
    };
  }

  /** 首次补建只处理新餐馆分组，不清空已有作者树；重复调用直接返回现有保存节点。 */
  async buildChapter(configJson: string) {
    if (!EDITOR) throw new Error('只能在 Creator 中追加第二章作者场景');

    if (this.kitchenNode) {
      return { preserved: true, tables: this.tableNodes.length };
    }

    const config = JSON.parse(configJson);
    const level = this.node.parent?.getComponent(LevelAuthoring);

    if (!level) throw new Error('第二章组件必须挂在当前关卡作者入口下');

    const definition = level.getDefaultDefinition();
    const restaurant = definition.restaurant!;
    const box = await persistent<Mesh>(`${builtin}@a804a`);
    const sphere = await persistent<Mesh>(`${builtin}@17020`);
    const materials = new Map<string, Material>();

    for (const [key, uuid] of Object.entries(config.materials))
      materials.set(key, await persistent<Material>(uuid as string));

    /** 命名分组保留清楚的作者语义，所有点位均为可选可拖动的原生节点。 */
    const group = (name: string, parent = this.node, location?: Point): Node => {
      const node = new Node(name);

      parent.addChild(node);

      if (location) node.setWorldPosition(location.x, location.y || 0, -location.z);

      return node;
    };

    /** 持久基础网格仅用于餐盘、垃圾和门楼零件，鸡窝与番茄仍使用原 MiniMart 模型。 */
    const shape = (
      name: string,
      parent: Node,
      color: string,
      location: Point,
      size: number[],
      mesh = box,
    ) => {
      const node = group(name, parent, location);
      const renderer = node.addComponent(MeshRenderer);

      renderer.mesh = mesh;
      renderer.sharedMaterials = [materials.get(color)!];
      node.setScale(size[0], size[1], size[2]);

      return node;
    };

    /** 持久引用原模型，不复制资源字节，也不依赖运行时生成地编。 */
    const reuse = async (name: string, parent: Node, binding: any, location: Point, scale = 1) => {
      const node = group(name, parent, location);
      const renderer = node.addComponent(MeshRenderer);

      renderer.mesh = await persistent<Mesh>(binding.meshUuid);

      renderer.sharedMaterials = await Promise.all(
        binding.materialUuids.map(
          /** 多材质顺序保持原始子网格对应关系。 */
          (uuid: string) => persistent<Material>(uuid),
        ),
      );

      node.setScale(
        (binding.scale?.[0] ?? 1) * scale,
        (binding.scale?.[1] ?? 1) * scale,
        (binding.scale?.[2] ?? 1) * scale,
      );

      if (binding.rotation)
        node.setRotation(new Quat(...(binding.rotation as [number, number, number, number])));

      return node;
    };

    /** 设施父节点记录基线，后续移动同时带动模型、交互和障碍。 */
    const facility = (stationId: string): Node => {
      const station = definition.stations.find(
        /** 只创建本章明确声明的设施，不自动扩充第一段经营内容。 */
        (entry) => entry.id === stationId,
      )!;

      const node =
        level.getFacilityNode(stationId) ||
        group(`${station.id} · ${station.name}`, this.node, station);

      const component =
        node.getComponent(FacilityAuthoring) || node.addComponent(FacilityAuthoring);

      component.stationId = station.id;
      component.baselinePosition.set(node.worldPosition);
      component.sourcePath = `Restaurant/${station.id}`;

      return node;
    };

    /** 原生业务站位与库存槽交给现有关卡编译器统一保存。 */
    const interactionPoint = (
      name: string,
      parent: Node,
      location: Point,
      kind: string,
      index = 0,
    ): Node => {
      const node = group(name, parent, location);
      const component = node.addComponent(InteractionPointAuthoring);

      component.kind = kind;
      component.index = index;
      component.sourceJson = JSON.stringify(location);

      return node;
    };

    /** 碰撞按真实占地保存，并为本章设施的显露阶段设置同一解锁门槛。 */
    const obstacle = (
      name: string,
      parent: Node,
      location: Point,
      size: number[],
      stage: string,
    ) => {
      const node = group('碰撞 · ' + name, parent, location);
      const component = node.addComponent(ObstacleAuthoring);

      component.obstacleId = 'restaurant-' + name;
      component.enabledAfterStage = stage;
      component.size.set(size[0], 1, size[1]);

      return node;
    };

    /** 仅移除明确被新餐馆替换的未来区装饰和碰撞，保留第一段与东侧运棺内容。 */
    const remove = (node: Node) => {
      for (const component of node.getComponentsInChildren(ObstacleAuthoring))
        component.enabled = false;

      node.removeFromParent();
      node.destroy();
    };

    const allNodes: Node[] = [];

    /** 原生场景节点递归遍历，包含无组件的纯作者分组。 */
    const visit = (node: Node) => {
      allNodes.push(node);

      for (const child of node.children) visit(child);
    };

    visit(level.node);

    for (const node of allNodes) {
      if (!node.isValid || !node.parent) continue;

      const logicalZ = -node.worldPosition.z;

      if (
        node.name.startsWith('05 西南第二祭台') ||
        node.name.startsWith('西侧大金字塔 ·') ||
        (node.name === '靠内侧收棺入口' && node.worldPosition.x < 0) ||
        node.name === '待开发田块 西 · 25×24'
      )
        remove(node);

      if (node.name.startsWith('碰撞 · 餐桌组') || node.name === '碰撞 · 西南第二祭台')
        remove(node);

      if (node.name.includes('西侧大金字塔') && node.getComponent(ObstacleAuthoring)) remove(node);

      if (
        node.name.includes('靠内侧收棺入口') &&
        node.worldPosition.x < 0 &&
        Math.abs(logicalZ + 2) < 10
      )
        remove(node);
    }

    this.fieldNode = facility(restaurant.tomatoFieldId);

    const field = definition.stations.find(
      /** 作者田株与经营片ID一一对应，避免视觉成熟状态与可采库存分离。 */
      (station) => station.id === restaurant.tomatoFieldId,
    )!;

    shape(
      '番茄田沙土底板',
      this.fieldNode,
      'wood',
      { x: field.x, y: 0.12, z: field.z },
      [25, 0.2, 24],
    );

    for (const patch of field.cropPatches || []) {
      this.patchIds.push(patch.id);

      this.patchNodes.push(
        await reuse(
          '可挥割番茄 · ' + patch.id,
          this.fieldNode,
          config.tomato,
          { ...patch, y: 0.4 },
          1.5,
        ),
      );
    }

    for (const id of restaurant.eggStationIds) {
      const station = definition.stations.find(
        /** 三个鸡窝独立保存为设施，后续建造不会同时开放全部产能。 */
        (entry) => entry.id === id,
      )!;

      const root = facility(id);

      this.coopNodes.push(root);

      await reuse(
        'MiniMart原生鸡窝',
        root,
        config.nest,
        { x: station.x, y: 0.1, z: station.z },
        1.35,
      );

      await reuse(
        'MiniMart原生鸡',
        root,
        config.chicken,
        { x: station.x, y: 0.2, z: station.z },
        1.35,
      );

      interactionPoint('鸡蛋拾取站位', root, station.outputPoint!, 'outputPoint');
      obstacle(id, root, station, [7, 6], 'build-' + id);
    }

    this.kitchenNode = facility(restaurant.kitchenStationId);

    const kitchen = definition.stations.find(
      /** 厨房双原料与厨位分别暴露，不能用原埃及自动生产规则代替。 */
      (station) => station.id === restaurant.kitchenStationId,
    )!;

    await reuse(
      '埃及原生低长加工桌',
      this.kitchenNode,
      config.table,
      { x: kitchen.x, y: 0, z: kitchen.z },
      1.3,
    );

    interactionPoint('厨师加工站位', this.kitchenNode, kitchen.staffPoint!, 'staffPoint');
    interactionPoint('玩家加工站位', this.kitchenNode, kitchen.usePoint, 'usePoint');
    interactionPoint('成品取餐站位', this.kitchenNode, kitchen.outputPoint!, 'outputPoint');
    interactionPoint('通用原料投放站位', this.kitchenNode, kitchen.inputPoint!, 'inputPoint');

    for (const product of ['tomato', 'egg']) {
      const location = kitchen.restaurantInputPoints[product];

      this.ingredientPoints.push(
        group(product === 'tomato' ? '番茄投料站位' : '鸡蛋投料站位', this.kitchenNode, location),
      );

      shape(
        product === 'tomato' ? '番茄原料木箱' : '鸡蛋原料木箱',
        this.kitchenNode,
        'wood',
        { x: location.x, y: 1.1, z: location.z },
        [3.2, 2.2, 3.2],
      );

      for (const [index, slot] of kitchen.restaurantInputSlots[product].entries()) {
        this.ingredientSlots.push(
          group(`${product}原料库存槽 ${index + 1}`, this.kitchenNode, slot),
        );
      }
    }

    for (const [index, slot] of kitchen.outputSlots!.entries())
      this.outputSlots.push(
        interactionPoint('大餐成品槽 ' + (index + 1), this.kitchenNode, slot, 'outputSlots', index),
      );

    obstacle('kitchen-table', this.kitchenNode, kitchen, [12, 4], 'build-video-kitchen');

    for (const [index, table] of restaurant.tables.entries()) {
      const root = facility(table.stationId);

      const old = allNodes.find(
        /** 原四桌模型直接重挂，保留美术与可编辑子节点，不重建另一套重叠餐桌。 */
        (node) => node.isValid && node.name === `餐桌组 ${index + 1}`,
      );

      if (!old) throw new Error('找不到已有餐桌组 ' + (index + 1));

      old.setParent(root, true);
      this.tableIds.push(table.id);
      this.tableNodes.push(root);
      this.seatPoints.push(group('顾客入座点', root, table.seatPoint));
      this.servicePoints.push(group('服务员送餐站位', root, table.servicePoint));
      this.cleanPoints.push(group('服务员清桌站位', root, table.cleanPoint));
      this.cashPoints.push(interactionPoint('走廊侧金币堆', root, table.cashPoint, 'cashPoint'));
      interactionPoint('金币拾取站位', root, table.cashPoint, 'cashApproachPoint');

      const station = definition.stations.find(
        /** 桌边现金槽和金币落点共用同一设施，读档不会把钱归到祭台。 */
        (entry) => entry.id === table.stationId,
      )!;

      for (const [slotIndex, slot] of station.cashOutputSlots!.entries())
        interactionPoint('金币槽 ' + (slotIndex + 1), root, slot, 'cashOutputSlots', slotIndex);

      obstacle(table.stationId, root, station, [4.5, 3.8], 'build-' + table.stationId);

      const meal = group('桌上大餐 · 运行由吃饭状态显示', root, {
        x: station.x,
        y: 3.3,
        z: station.z,
      });

      const mealPoint = point(meal);

      shape('白色餐盘', meal, 'white', mealPoint, [2.6, 0.2, 2.2], sphere);

      shape(
        '番茄配菜',
        meal,
        'red',
        { x: mealPoint.x - 0.5, y: 3.6, z: mealPoint.z },
        [0.8, 0.6, 0.8],
        sphere,
      );

      shape(
        '鸡蛋主菜',
        meal,
        'gold',
        { x: mealPoint.x + 0.4, y: 3.6, z: mealPoint.z },
        [1.1, 0.45, 0.9],
        sphere,
      );

      this.mealNodes.push(meal);

      const trash = group('脏桌垃圾 · 必须清理后才能入座', root, {
        x: station.x,
        y: 3.3,
        z: station.z,
      });

      shape('脏盘', trash, 'wood', point(trash), [2.4, 0.15, 2], sphere);

      shape(
        '餐巾纸',
        trash,
        'white',
        { x: station.x + 0.6, y: 3.5, z: station.z + 0.5 },
        [0.7, 0.2, 0.7],
      );

      this.trashNodes.push(trash);
      shape('金币放置石垫', root, 'gold', { ...table.cashPoint, y: 0.1 }, [3, 0.15, 2.2]);
    }

    const padRoot = group('独立建设与三岗招聘地贴');
    const allPads = level.node.getComponentsInChildren(UnlockPadAuthoring);
    const pads = new Map<string, UnlockPadAuthoring>();

    for (const pad of allPads) pads.set(pad.key, pad);

    for (const [kind, definitions] of [
      [UnlockPadKind.Build, definition.stages],
      [UnlockPadKind.Hire, definition.jobs],
    ] as const) {
      for (const item of definitions) {
        if (!(item.id.startsWith('build-video-') || item.id.startsWith('restaurant-'))) continue;

        const root = group(
          `${kind === UnlockPadKind.Hire ? '招聘' : '建设'} · ${item.name}`,
          padRoot,
          { ...item, y: 0.28 },
        );

        const pad = root.addComponent(UnlockPadAuthoring);

        pad.kind = kind;
        pad.unlockId = item.id;
        pad.label = item.name;
        pad.cost = item.cost;
        pad.baselinePosition.set(root.worldPosition);
        pad.stationIds = 'stations' in item ? [...item.stations] : [];
        pad.workerRole = 'role' in item ? item.role : '';
        pads.set(pad.key, pad);

        const marker = shape(
          '仅编辑器显示的地贴定位',
          root,
          'blue',
          { ...item, y: 0.16 },
          [4.8, 0.12, 4.8],
        );

        level.editorOnlyNodes.push(marker);

        if ('role' in item) {
          const spawn = group('员工出生 · ' + item.name, root, item.spawnPoint || item);
          const spawnComponent = spawn.addComponent(SpawnMarker);

          spawnComponent.role = SpawnRole.Worker;
          spawnComponent.markerId = item.id;
        }
      }
    }

    for (const item of [...definition.stages, ...definition.jobs]) {
      if (!(item.id.startsWith('build-video-') || item.id.startsWith('restaurant-'))) continue;

      const key = 'role' in item ? 'job:' + item.id : item.id;

      pads.get(key)!.prerequisites = item.requires.map(
        /** 保存真实直接前置节点引用，解锁编辑器能继续编辑同一条链。 */
        (id) => {
          const prerequisite = pads.get(id);

          if (!prerequisite) throw new Error('第二章缺少前置作者节点：' + id);

          return prerequisite.node;
        },
      );
    }

    this.entranceNode = group('第二章西侧顾客门 · 原门楼位置', this.node, { x: -78, z: -2 });

    for (const z of [-9, 5]) {
      shape('西门石柱', this.entranceNode, 'stone', { x: -78, y: 4, z }, [3, 8, 2]);
      shape('西门蓝带', this.entranceNode, 'blue', { x: -78, y: 6, z }, [3.2, 0.6, 2.2]);
      obstacle('gate-pillar-' + z, this.entranceNode, { x: -78, z }, [3, 2], 'video-expansion');
    }

    shape(
      '开放门洞上方石门楣',
      this.entranceNode,
      'stone',
      { x: -78, y: 8.5, z: -2 },
      [3.5, 1.3, 16],
    );

    shape(
      '开放门洞金色腰线',
      this.entranceNode,
      'gold',
      { x: -78, y: 9.2, z: -2 },
      [3.7, 0.2, 16.4],
    );

    shape('门外步行道路', this.entranceNode, 'sand', { x: -81.5, y: 0.08, z: -2 }, [9, 0.08, 12]);
    this.spawnPoint = group('顾客入场侧 · 西门外', this.entranceNode, restaurant.spawnPoint);
    this.exitPoint = group('顾客离场侧 · 同一西门外', this.entranceNode, restaurant.exitPoint);

    this.waitingPoints = restaurant.waitingPoints.map(
      /** 等位放在门内旁侧，入口出口保持两侧通行，不让等待者封死门洞。 */
      (location, index) => group('门内等位 ' + (index + 1), this.entranceNode!, location),
    );

    this.refineLayout();
    level.minX = -85;

    return {
      stations: 9,
      tables: this.tableNodes.length,
      tomatoPatches: this.patchNodes.length,
      westGate: point(this.entranceNode),
    };
  }
}
