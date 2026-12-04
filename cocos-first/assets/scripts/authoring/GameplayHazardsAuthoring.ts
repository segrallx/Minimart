import { _decorator, Component, Node } from 'cc';
import { EDITOR } from 'cc/env';
import type { WorkerFatigueDefinition } from '../simulation/WorkerFatigueSystem';
import type { CarryDecayDefinition } from '../simulation/CarryDecaySystem';
import type { ThiefDefinition, ThiefRegionDefinition } from '../simulation/ThiefSystem';
import type { Point } from '../simulation/SimulationTypes';
import { FacilityAuthoring } from './FacilityAuthoring';
import { InteractionPointAuthoring } from './InteractionPointAuthoring';

const { ccclass, property, menu } = _decorator;

export interface GameplayHazardDefinitions {
  workerFatigue?: WorkerFatigueDefinition | false;
  carryDecay?: CarryDecayDefinition | false;
  thief?: ThiefDefinition | false;
}

interface HazardLayoutConfig {
  spawnPoint?: Point;
  entryPoint?: Point;
  patrolBounds?: { minX: number; maxX: number; minZ: number; maxZ: number };
}

/** 复用已有章节组件的持久入口引用，不在危险机制另造一套顾客门或位置数据。 */
interface ChapterEntranceAuthoring extends Component {
  spawnPoint: Node | null;
  exitPoint: Node | null;
  entranceNode?: Node | null;
  boundsCorners?: Node[];
}

/** 三种通用机制显式存于作者组件，旧关不挂组件便不新增危险与费用。 */
@ccclass('GameplayHazardsAuthoring')
@menu('MiniMart/员工工资、背负衰减与小偷')
export class GameplayHazardsAuthoring extends Component {
  @property({ displayName: '启用员工疲劳与工资' })
  workerFatigueEnabled = true;
  @property({ min: 1, step: 1, displayName: '工作几轮后休息' })
  workerCyclesPerPayment = 10;
  @property({ min: 1, step: 1, displayName: '每次复工金币' })
  workerWage = 20;
  @property({ min: 0.1, displayName: '付工资半径' })
  workerPayRadius = 3;
  @property({ min: 0.1, displayName: '讨薪感知半径' })
  workerSpeechRadius = 6;
  @property({ min: 0.01, displayName: '逐枚工资间隔' })
  workerPayInterval = 0.1;
  @property({ min: 0, displayName: '付工资前驻留秒数' })
  workerPayDwell = 0.45;
  @property({ min: 0.01, displayName: '工资金币飞行秒数' })
  workerArrivalSeconds = 0.35;
  @property({ min: 0.01, displayName: '讨薪话泡冷却秒数' })
  workerSpeechCooldown = 4;
  @property({ min: 0.01, displayName: '讨薪话泡显示秒数' })
  workerSpeechDuration = 1.8;

  @property({ displayName: '启用玩家背负衰减' })
  carryDecayEnabled = true;
  @property({ min: 0, displayName: '背负多久开始警告' })
  carryHoldSeconds = 30;
  @property({ min: 0, displayName: '闪烁警告秒数' })
  carryWarningSeconds = 3;
  @property({ min: 0.01, displayName: '每份掉落间隔秒数' })
  carryDropInterval = 1.5;
  @property({ min: 0.01, displayName: '衰减掉落消失秒数' })
  carryDropLifetime = 1.2;

  @property({ displayName: '启用门口进入的小偷' })
  thiefEnabled = true;
  @property({ type: Node, displayName: '小偷门口出生点' })
  thiefSpawnPoint: Node | null = null;
  @property({ type: Node, displayName: '小偷入院点' })
  thiefEntryPoint: Node | null = null;
  @property({ type: Node, displayName: '偷币参考 · 原生领币地面点' })
  thiefStealPoint: Node | null = null;
  @property({ type: Node, displayName: '巡游及逃跑范围 · 最小角' })
  thiefPatrolMin: Node | null = null;
  @property({ type: Node, displayName: '巡游及逃跑范围 · 最大角' })
  thiefPatrolMax: Node | null = null;
  @property({ min: 0, displayName: '首次出现秒数' })
  thiefFirstSpawnSeconds = 55;
  @property({ min: 0.01, displayName: '再次出现最短秒数' })
  thiefRespawnMinSeconds = 45;
  @property({ min: 0.01, displayName: '再次出现最长秒数' })
  thiefRespawnMaxSeconds = 65;
  @property({ min: 1, step: 1, displayName: '每次最多偷走金币' })
  thiefMaxLoot = 20;
  @property({ min: 0.01, displayName: '偷每枚金币间隔' })
  thiefStealInterval = 0.12;
  @property({ min: 0, displayName: '偷后巡游秒数' })
  thiefWanderSeconds = 12;
  @property({ min: 0, displayName: '吃惊停顿秒数' })
  thiefSurpriseSeconds = 0.4;
  @property({ min: 0.01, displayName: '逃跑持续秒数' })
  thiefFleeSeconds = 10;
  @property({ min: 0.1, displayName: '发现玩家半径' })
  thiefNoticeRadius = 6;
  @property({ min: 0.1, displayName: '玩家追上半径' })
  thiefCatchRadius = 1.8;
  @property({ min: 0.01, displayName: '逃跑掉币间隔' })
  thiefDropInterval = 0.8;
  @property({ min: 0.1, displayName: '沿途金币拾取半径' })
  thiefPickupRadius = 3;
  @property({ min: 0.01, displayName: '沿途金币拾取间隔' })
  thiefPickupInterval = 0.1;
  @property({ min: 0.1, displayName: '小偷巡游速度' })
  thiefWalkSpeed = 10;
  @property({ min: 0, displayName: '小偷逃跑速度 · 零继承玩家速度九成' })
  thiefFleeSpeed = 0;
  @property({ displayName: '小偷开放前置阶段' })
  thiefRequiredStageId = 'build-142';
  @property({ displayName: '小偷开放前置员工' })
  thiefRequiredJobId = 'worker-4';

  /** 世界位置转回游戏逻辑平面，拖动原生锚点后每次编译都读取最新结果。 */
  private point(node: Node | null, label: string): Point {
    if (!node?.isValid) throw new Error('危险机制作者引用缺失：' + label);

    const position = node.worldPosition;

    return { x: position.x, y: position.y, z: -position.z };
  }

  /** 各章入口从已保存的实际门与患者路径编译，移动作者节点后下次预览立即采用新世界坐标。 */
  private compileRegions(regions: ThiefRegionDefinition[]): ThiefRegionDefinition[] {
    return regions.map(
      /** 第一章使用小偷原门，餐厅使用原门楼，医馆沿患者实际出生及离院路径。 */
      (region) => {
        if (region.id === 'chapter-1') {
          const min = this.point(this.thiefPatrolMin, '第一章范围最小角');
          const max = this.point(this.thiefPatrolMax, '第一章范围最大角');

          return {
            ...region,
            spawnPoint: this.point(this.thiefSpawnPoint, '第一章出生门'),
            entryPoint: this.point(this.thiefEntryPoint, '第一章入院门'),
            exitPoint: this.point(this.thiefSpawnPoint, '第一章逃离门'),
            patrolBounds: {
              minX: Math.min(min.x, max.x),
              maxX: Math.max(min.x, max.x),
              minZ: Math.min(min.z, max.z),
              maxZ: Math.max(min.z, max.z),
            },
          };
        }

        const type =
          region.id === 'chapter-2'
            ? 'RestaurantAuthoring'
            : region.id === 'chapter-3'
              ? 'ClinicAuthoring'
              : undefined;

        if (!type) return { ...region };

        const author = this.node.scene.getComponentInChildren<ChapterEntranceAuthoring>(type);

        if (!author) throw new Error('小偷章节缺少原生作者组件：' + type);

        const result = {
          ...region,
          spawnPoint: this.point(author.spawnPoint, region.id + '真实顾客出生'),
          entryPoint: this.point(
            type === 'RestaurantAuthoring' ? author.entranceNode || null : author.spawnPoint,
            region.id + '真实入场门',
          ),
          exitPoint: this.point(author.exitPoint, region.id + '真实顾客离开'),
        };

        if (type === 'ClinicAuthoring' && author.boundsCorners?.length) {
          const corners = author.boundsCorners.map(
            /** 诊所边界已由原生角点保存，父层级平移旋转缩放后重新投影到逻辑平面。 */
            (node) => this.point(node, '医馆边界'),
          );

          result.patrolBounds = {
            minX: Math.min(
              ...corners.map(/** 取变换后所有角点的横向下界。 */ (corner) => corner.x),
            ),
            maxX: Math.max(
              ...corners.map(/** 取变换后所有角点的横向上界。 */ (corner) => corner.x),
            ),
            minZ: Math.min(
              ...corners.map(/** 取变换后所有角点的纵向下界。 */ (corner) => corner.z),
            ),
            maxZ: Math.max(
              ...corners.map(/** 取变换后所有角点的纵向上界。 */ (corner) => corner.z),
            ),
          };
        }

        return result;
      },
    );
  }

  /** 编译当前作者参数，显式关闭保留false，不能被派生关默认值重新启用。 */
  getDefinitions(base: GameplayHazardDefinitions = {}): GameplayHazardDefinitions {
    const workerFatigue = this.workerFatigueEnabled
      ? {
          ...(base.workerFatigue || {}),
          cyclesPerPayment: this.workerCyclesPerPayment,
          wage: this.workerWage,
          payRadius: this.workerPayRadius,
          speechRadius: this.workerSpeechRadius,
          payInterval: this.workerPayInterval,
          payDwell: this.workerPayDwell,
          arrivalSeconds: this.workerArrivalSeconds,
          speechCooldown: this.workerSpeechCooldown,
          speechDuration: this.workerSpeechDuration,
        }
      : false;

    const carryDecay = this.carryDecayEnabled
      ? {
          ...(base.carryDecay || {}),
          holdSeconds: this.carryHoldSeconds,
          warningSeconds: this.carryWarningSeconds,
          dropInterval: this.carryDropInterval,
          dropLifetime: this.carryDropLifetime,
        }
      : false;

    let thief: ThiefDefinition | false = false;

    if (this.thiefEnabled) {
      const min = this.point(this.thiefPatrolMin, '巡游最小角');
      const max = this.point(this.thiefPatrolMax, '巡游最大角');

      thief = {
        ...(base.thief || {}),
        ...(base.thief && base.thief.regions
          ? { regions: this.compileRegions(base.thief.regions) }
          : {}),
        spawnPoint: this.point(this.thiefSpawnPoint, '门口出生点'),
        entryPoint: this.point(this.thiefEntryPoint, '入院点'),
        stealPoint: this.point(this.thiefStealPoint, '地面偷币参考'),
        patrolBounds: {
          minX: Math.min(min.x, max.x),
          maxX: Math.max(min.x, max.x),
          minZ: Math.min(min.z, max.z),
          maxZ: Math.max(min.z, max.z),
        },
        firstSpawnSeconds: this.thiefFirstSpawnSeconds,
        respawnMinSeconds: this.thiefRespawnMinSeconds,
        respawnMaxSeconds: this.thiefRespawnMaxSeconds,
        maxLoot: this.thiefMaxLoot,
        stealInterval: this.thiefStealInterval,
        wanderSeconds: this.thiefWanderSeconds,
        surpriseSeconds: this.thiefSurpriseSeconds,
        fleeSeconds: this.thiefFleeSeconds,
        noticeRadius: this.thiefNoticeRadius,
        catchRadius: this.thiefCatchRadius,
        dropInterval: this.thiefDropInterval,
        pickupRadius: this.thiefPickupRadius,
        pickupInterval: this.thiefPickupInterval,
        walkSpeed: this.thiefWalkSpeed,
        ...(this.thiefFleeSpeed > 0 ? { fleeSpeed: this.thiefFleeSpeed } : {}),
        requiredStageId: this.thiefRequiredStageId,
        requiredJobId: this.thiefRequiredJobId,
      };

      // 面板填零代表重新继承玩家速度，不能残留基础定义里此前写死的逃跑速度。
      if (this.thiefFleeSpeed <= 0) delete thief.fleeSpeed;
    }

    return { workerFatigue, carryDecay, thief };
  }

  /** 仅在Editor幂等保存门口与范围锚点，偷币点直接引用已有设施地面节点，不重复造入口。 */
  buildLayout(configJson = '{}') {
    if (!EDITOR) throw new Error('危险机制锚点只能在Creator中建立并保存');

    const config = JSON.parse(configJson) as HazardLayoutConfig;

    /** 已有引用和位置全部保留，重跑生成脚本不能覆盖用户后续地编调整。 */
    const anchor = (current: Node | null, name: string, point: Point): Node => {
      if (current?.isValid) return current;

      const existing = this.node.getChildByName(name);

      if (existing) return existing;

      const node = new Node(name);

      this.node.addChild(node);
      node.setWorldPosition(point.x, point.y || 0, -point.z);

      return node;
    };

    this.thiefSpawnPoint = anchor(
      this.thiefSpawnPoint,
      '01 小偷门口出生点 · 只从门内进入',
      config.spawnPoint || { x: 16, y: 0, z: 40 },
    );

    this.thiefEntryPoint = anchor(
      this.thiefEntryPoint,
      '02 小偷沿门进入院内点',
      config.entryPoint || { x: 16, y: 0, z: 36 },
    );

    const bounds = config.patrolBounds || { minX: 0, maxX: 70, minZ: -2, maxZ: 35 };

    this.thiefPatrolMin = anchor(this.thiefPatrolMin, '03 巡游与逃跑范围 · 最小角', {
      x: bounds.minX,
      y: 0,
      z: bounds.minZ,
    });

    this.thiefPatrolMax = anchor(this.thiefPatrolMax, '04 巡游与逃跑范围 · 最大角', {
      x: bounds.maxX,
      y: 0,
      z: bounds.maxZ,
    });

    if (!this.thiefStealPoint?.isValid) {
      const altar = this.node.scene.getComponentsInChildren(FacilityAuthoring).find(
        /** 绑定真实祭台设施，避免引用同名装饰节点或其它柜台的现金。 */
        (facility) => facility.stationId === 'u145',
      );

      const cash = altar?.node.getComponentsInChildren(InteractionPointAuthoring).find(
        /** 地面领币点与玩家真实拾取入口共用，祭台移动会同步小偷目标。 */
        (point) => point.kind === 'cashApproachPoint' && point.index === 0,
      );

      if (!cash) throw new Error('缺少祭台cashApproachPoint，请先保存原生地面领币入口');

      this.thiefStealPoint = cash.node;
    }

    return {
      definitions: this.getDefinitions(),
      anchors: 4,
      stealReference: this.thiefStealPoint.uuid,
    };
  }
}
