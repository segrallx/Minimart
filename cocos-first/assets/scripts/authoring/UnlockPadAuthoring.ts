import { _decorator, CCString, Component, Enum, Node, Vec3 } from 'cc';

const { ccclass, property, menu } = _decorator;

export enum UnlockPadKind {
  Build = 0,
  Hire = 1,
}

/** 前置条件采用普通节点引用，可在 Inspector 中手动拖放编辑。 */

@ccclass('UnlockPadAuthoring')
@menu('MiniMart/解锁地贴')
export class UnlockPadAuthoring extends Component {
  @property({ displayName: '地贴 ID' })
  unlockId = '';

  @property({ type: Enum(UnlockPadKind), displayName: '类型' })
  kind = UnlockPadKind.Build;

  @property({ displayName: '显示名称' })
  label = '';

  @property({ min: 0, step: 1, displayName: '解锁价格' })
  cost = 0;

  @property({
    displayName: '覆盖原版节点镜头',
    tooltip: '在 Inspector 调整下面两项时启用；编排面板会自动维护此开关。',
  })
  focusOverride = false;

  @property({
    displayName: '地贴出现时镜头聚焦',
    tooltip: '面板勾选后覆盖本节点原有自动镜头设置。',
  })
  focusOnAppear = false;

  @property({
    displayName: '对应物品解锁后镜头聚焦',
    tooltip: '建设完成聚焦设施，招聘完成聚焦员工。',
  })
  focusOnUnlock = false;

  @property({
    type: [Node],
    displayName: '前置地贴',
    tooltip: '把其他解锁地贴节点拖到此数组。所有前置均完成后开放；不允许循环。',
  })
  prerequisites: Node[] = [];

  @property({
    type: [Node],
    displayName: '任一前置地贴',
    tooltip: '此组任意一个前置完成即可；仍需同时满足上面的全部前置。留空表示不增加此限制。',
  })
  prerequisitesAny: Node[] = [];

  @property({
    displayName: '区域前置 · 启用',
    tooltip: 'Big 原生区域门槛，与全部／任一前置同时生效；关闭可为自定义关卡移除此限制。',
  })
  hasSectionGate = false;

  @property({ min: 0, step: 1, displayName: '区域前置 · Section ID' })
  sectionGateSectionId = 0;

  @property({ min: 0, step: 1, displayName: '区域前置 · Expansion ID' })
  sectionGateExpansionId = 0;

  @property({
    type: [CCString],
    displayName: '解锁设施 ID',
    tooltip: '此地贴解锁的设施，可填多个。扩地地贴保持原有列表。',
  })
  stationIds: string[] = [];

  @property({
    displayName: '员工职责',
    tooltip: '招聘地贴使用 cashier（收银）/ shelf（补货）/ feed（饲养或加工），默认保持 APK 值。',
  })
  workerRole = '';

  @property({ visible: false })
  originalNodeName = '';

  @property({ visible: false })
  baselinePosition = new Vec3();

  /** 给招聘 ID 加前缀，避免与同名建造地贴冲突。 */

  get key(): string {
    return this.kind === UnlockPadKind.Hire ? `job:${this.unlockId}` : this.unlockId;
  }
}
