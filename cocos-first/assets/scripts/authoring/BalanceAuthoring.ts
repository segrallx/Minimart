import { _decorator, Component, Enum, Node } from 'cc';
import type { BalanceDefinition, PlayerUpgradeStep } from '../BalanceRules';
import { UnlockPadAuthoring } from './UnlockPadAuthoring';
import { DeliveryTaskAuthoring } from './DeliveryTaskAuthoring';

const { ccclass, property, menu } = _decorator;

/** 继承本关基线、启用自定义轨与关闭该升级分别保存，避免空数组被误认为继承。 */
export enum BalanceTrackMode {
  Inherit = 0,
  Custom = 1,
  Disabled = 2,
}

/** 原版人口补位与定时来客使用不同调度规则，切换必须由作者显式选择。 */
export enum BalanceArrivalMode {
  Population = 0,
  Timed = 1,
}

/** 单个模拟参数只保存本关覆盖；空数组表示继续继承基础定义。 */
@ccclass('BalanceNumberOverride')
export class BalanceNumberOverride {
  @property({
    displayName: '参数键',
    tooltip: '建议在数值面板选择参数；键名须通过运行时白名单校验。',
  })
  key = '';

  @property({ displayName: '覆盖值' })
  value = 0;

  @property({ displayName: '使用空值', tooltip: '仅顾客上限允许空值，表示按已开放人口槽数决定。' })
  useNull = false;
}

/** 商品身份来自当前关卡目录，售价以整件商品的整数金额保存。 */
@ccclass('BalanceProductPrice')
export class BalanceProductPrice {
  @property({ displayName: '商品 ID' })
  productId = '';

  @property({ displayName: '每件售价', min: 0, step: 1 })
  price = 1;
}

/** 每级效果使用绝对目标值，真实前置保存 Node 引用并随场景持久化。 */
@ccclass('BalanceUpgradeStep')
export class BalanceUpgradeStep {
  @property({ displayName: '升级后数值', min: 0 })
  value = 4;

  @property({ displayName: '升级费用', min: 0, step: 1 })
  cost = 15;

  @property({
    type: [Node],
    displayName: '全部前置',
    tooltip: '拖入建设、招聘或商品提交任务节点。',
  })
  prerequisites: Node[] = [];

  @property({
    type: [Node],
    displayName: '任一前置',
    tooltip: '非空时还需完成其中一个；前一级升级自动要求。',
  })
  prerequisitesAny: Node[] = [];

  @property({
    displayName: '最低玩家等级',
    min: 1,
    step: 1,
    tooltip: '当前没有自然经验成长；通常保留 1，使用建设或任务前置。',
  })
  minRank = 1;
}

/** 数值作者组件与面板共用同一份原生场景属性，运行时不维护另一张编辑表。 */
@ccclass('BalanceAuthoring')
@menu('MiniMart/经营数值与玩家升级')
export class BalanceAuthoring extends Component {
  @property({ type: [BalanceNumberOverride], displayName: '经营参数覆盖' })
  simulationOverrides: BalanceNumberOverride[] = [];

  @property({ type: [BalanceProductPrice], displayName: '商品售价覆盖' })
  productPrices: BalanceProductPrice[] = [];

  @property({ displayName: '覆盖开局本金' })
  overrideStartingMoney = false;

  @property({
    displayName: '开局本金',
    min: 0,
    step: 1,
    tooltip: '直接进入新档钱包，不改变场景内可拾取的初始现金。',
  })
  startingMoney = 0;

  @property({ displayName: '覆盖客流调度' })
  overrideCustomerArrival = false;

  @property({ type: Enum(BalanceArrivalMode), displayName: '来客模式' })
  arrivalMode = BalanceArrivalMode.Population;

  @property({
    displayName: '来客间隔（秒）',
    min: 0,
    tooltip: '定时模式两次成功出生的最小间隔；入口拥堵不会消耗名额。',
  })
  arrivalInterval = 2;

  @property({ displayName: '离店补员延迟（秒）', min: 0 })
  replacementDelay = 0;

  @property({ displayName: '首次来客延迟（秒）', min: 0 })
  firstArrivalDelay = 0;

  @property({ displayName: '覆盖玩家基础速度' })
  overridePlayerBaseSpeed = false;

  @property({ displayName: '玩家基础速度', min: 0.01 })
  playerBaseSpeed = 23;

  @property({ displayName: '覆盖玩家基础手持量' })
  overridePlayerBaseCapacity = false;

  @property({ displayName: '玩家基础手持量', min: 1, step: 1 })
  playerBaseCapacity = 3;

  @property({ type: Enum(BalanceTrackMode), displayName: '玩家容量升级' })
  capacityTrackMode = BalanceTrackMode.Inherit;

  @property({ type: [BalanceUpgradeStep], displayName: '容量逐级配置' })
  capacityLevels: BalanceUpgradeStep[] = [];

  @property({ type: Enum(BalanceTrackMode), displayName: '玩家速度升级' })
  speedTrackMode = BalanceTrackMode.Inherit;

  @property({ type: [BalanceUpgradeStep], displayName: '速度逐级配置' })
  speedLevels: BalanceUpgradeStep[] = [];

  /** 节点引用必须属于当前作者层级，跨关或已删除引用保留为错误而不悄悄移除。 */
  private dependencyKeys(nodes: Node[]): string[] {
    return nodes.map(
      /** 编译原生节点引用到带命名空间的稳定业务键。 */
      (node) => {
        let ancestor = node;

        while (ancestor && ancestor !== this.node) ancestor = ancestor.parent;

        const component =
          node?.isValid && ancestor
            ? node.getComponent(UnlockPadAuthoring) || node.getComponent(DeliveryTaskAuthoring)
            : null;

        return component?.key || `__missing:${node?.uuid || 'null'}`;
      },
    );
  }

  /** 两种玩家升级共用逐级编译，前一级由运行规则自动约束，不保存冗余条件。 */
  private compileSteps(steps: BalanceUpgradeStep[]): PlayerUpgradeStep[] {
    return steps.map(
      /** 只输出真实生效的条件，默认等级门槛不制造无意义的覆盖差异。 */
      (step) => ({
        value: step.value,
        cost: step.cost,
        requires: this.dependencyKeys(step.prerequisites),
        ...(step.prerequisitesAny.length
          ? { requiresAny: this.dependencyKeys(step.prerequisitesAny) }
          : {}),
        ...(step.minRank !== 1 ? { minRank: step.minRank } : {}),
      }),
    );
  }

  /** 返回稀疏覆盖；没有任何作者覆盖时返回空值并完整保留原关卡行为。 */
  compile(): BalanceDefinition | null {
    const result: BalanceDefinition = {};

    if (this.simulationOverrides.length)
      result.simulation = Object.fromEntries(
        this.simulationOverrides.map(
          /** 空值仅用于显式继承人口槽数量，数值合法性统一交由纯规则验证器。 */
          (entry) => [entry.key, entry.useNull ? null : entry.value],
        ),
      );

    if (this.productPrices.length)
      result.productPrices = Object.fromEntries(
        this.productPrices.map(
          /** 商品覆盖不修改共享 JsonAsset，也不为当前关卡创造未知商品。 */
          (entry) => [entry.productId, entry.price],
        ),
      );

    if (this.overrideStartingMoney) result.startingMoney = this.startingMoney;

    if (this.overrideCustomerArrival)
      result.customerArrival = {
        mode: this.arrivalMode === BalanceArrivalMode.Timed ? 'timed' : 'population',
        interval: this.arrivalInterval,
        replacementDelay: this.replacementDelay,
        firstDelay: this.firstArrivalDelay,
      };

    const player: NonNullable<BalanceDefinition['player']> = {};

    if (this.overridePlayerBaseSpeed) player.baseSpeed = this.playerBaseSpeed;

    if (this.overridePlayerBaseCapacity) player.baseCapacity = this.playerBaseCapacity;

    for (const [key, mode, steps] of [
      ['capacity', this.capacityTrackMode, this.capacityLevels],
      ['speed', this.speedTrackMode, this.speedLevels],
    ] as const)
      if (mode !== BalanceTrackMode.Inherit)
        player[key] = {
          enabled: mode === BalanceTrackMode.Custom,
          levels: this.compileSteps(steps),
        };

    if (Object.keys(player).length) result.player = player;

    return Object.keys(result).length ? result : null;
  }

  /** 在转为对象前检查重复项和无效枚举，避免后一个配置静默覆盖前一个。 */
  validate(): string[] {
    const errors: string[] = [];

    for (const [label, keys] of [
      ['经营参数', this.simulationOverrides.map(/** 提取原生参数身份。 */ (entry) => entry.key)],
      ['商品售价', this.productPrices.map(/** 提取原生商品身份。 */ (entry) => entry.productId)],
    ] as const)
      if (
        keys.some(
          /** 空身份与重复身份都不能进入编译结果。 */ (key, index) =>
            !key || keys.indexOf(key) !== index,
        )
      )
        errors.push(`${label}包含空 ID 或重复 ID`);

    if (![0, 1].includes(this.arrivalMode)) errors.push('来客模式无效');

    for (const mode of [this.capacityTrackMode, this.speedTrackMode])
      if (![0, 1, 2].includes(mode)) errors.push('玩家升级模式无效');

    return errors;
  }
}
