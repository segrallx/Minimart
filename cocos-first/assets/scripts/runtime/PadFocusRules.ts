import type { Game } from '../Game';
import type { UnlockCameraEvent, UnlockCameraTarget } from './UnlockCameraDirector';
import { unlockCameraTargets } from './UnlockCameraDirector';
import type { LevelDefinition } from '../level/LevelDefinition';

/** 节点不在表中时继承原版；显式配置分别控制首次可见出现与完成后的对象展示。 */
export type PadFocusDefinition = Record<string, { appear: boolean; unlock: boolean }>;

/** 默认勾选只描述原版已有自动展示，不把原事件时序转换成统一出现调度。 */
export function buildPadFocusDefaults(definition: LevelDefinition): PadFocusDefinition {
  const result: PadFocusDefinition = {};

  for (const stage of definition.stages) result[stage.id] = { appear: false, unlock: false };

  for (const job of definition.jobs) result[`job:${job.id}`] = { appear: false, unlock: false };

  const classic = !definition.datasetRoot || definition.datasetRoot === 'mm';
  const highlights = definition.cameraHighlights ?? (classic ? undefined : {});

  for (const key of Object.keys(result)) {
    const event: UnlockCameraEvent = key.startsWith('job:')
      ? { type: 'hire', jobId: key.slice(4) }
      : { type: 'unlock', stageId: key };

    const targets =
      classic && definition.progressionPlan
        ? definition.progressionPlan.cameraEvents[key]?.targets || []
        : unlockCameraTargets(event, highlights);

    for (const target of targets) {
      if (target.kind === 'pad' && result[target.id]) result[target.id].appear = true;

      if (
        (target.kind === 'worker' && key === `job:${target.id}`) ||
        (target.kind === 'facility' &&
          definition.stages.some(
            /** 只有本节点解锁的设施属于完成后展示，不能把下一建设地贴混作完成对象。 */
            (stage) => stage.id === key && stage.stations.includes(target.id),
          )) ||
        ((target.kind === 'pad' || target.kind === 'landmark') && target.id === key)
      )
        result[key].unlock = true;
    }
  }

  // 原片小店首架后展示番茄田是教程特例，序列化建设映射本身没有这条引用。
  if (classic) {
    const firstShelf = definition.progressionPlan?.firstShelf;

    if (definition.progressionPlan) {
      for (const target of firstShelf?.cue.targets || [])
        if (target.kind === 'pad' && result[target.id]) result[target.id].appear = true;

      for (const task of definition.progressionPlan.tasks)
        for (const cue of [task.auto, task.reminder?.cue])
          for (const target of cue?.targets || [])
            if (target.kind === 'pad' && result[target.id]) result[target.id].appear = true;
    } else if (result.tomato1) result.tomato1.appear = true;
  }

  for (const [key, rule] of Object.entries(definition.padFocus || {}))
    if (result[key]) result[key] = { ...rule };

  return result;
}

/** 镜头只记录已经安排过的节点，不把相机位置或渲染计时写入经营存档。 */
export interface PadFocusCheckpoint {
  version: 1;
  appeared: string[];
  unlocked: string[];
}

/** 在所有店铺共用真实经营状态判断地贴边沿，避免根据前置事件猜测地贴出现时机。 */
export class PadFocusController {
  private state: Game['state'] | null = null;
  private checkpoint: PadFocusCheckpoint | null = null;

  /** 绑定时先恢复去重标记，旧档首次接入只补齐历史状态，不重放已出现的地贴。 */
  constructor(private readonly game: Game) {
    this.syncState();
  }

  /** 只读取本关显式节点，缺省不能意外关闭另一店铺的原版教程与建设镜头。 */
  private get rules(): PadFocusDefinition {
    return this.game.levelDefinition.padFocus || {};
  }

  /** 用建设在前、招聘在后的稳定顺序读取真实可见状态；锁分区和余额不足不改变地贴首次出现。 */
  private entries() {
    return [
      ...this.game.expansions.map(
        /** 建设与招聘使用独立命名空间，避免同名柜台和收银员共用去重记录。 */
        (entry) => ({
          key: entry.id,
          complete: entry.unlocked,
          visible: entry.visible ?? entry.available,
        }),
      ),
      ...this.game.jobs.map(
        /** 分区门槛仅限制付款；地贴已经渲染时即按出现处理，兼容旧接口缺少 visible。 */
        (entry) => ({
          key: `job:${entry.id}`,
          complete: entry.hired,
          visible: entry.visible ?? entry.available,
        }),
      ),
    ];
  }

  /** 经营重开或读档替换 state 后重新绑定；有效检查点保持原顺序且不依赖当前配置哈希。 */
  private syncState(): void {
    if (this.state === this.game.state) return;

    this.state = this.game.state;
    const saved = this.state.padFocusCheckpoint;

    const valid =
      saved?.version === 1 && Array.isArray(saved.appeared) && Array.isArray(saved.unlocked);

    const checkpoint: PadFocusCheckpoint = valid
      ? {
          version: 1,
          appeared: saved.appeared.filter(
            /** 使用数组去重，兼容 Creator 松散 ES5 转译时不展开原生 Set 的限制。 */
            (key: unknown, index: number, keys: unknown[]) =>
              typeof key === 'string' && keys.indexOf(key) === index,
          ),
          unlocked: saved.unlocked.filter(
            /** 建设与招聘历史只接纳去重后的字符串身份。 */
            (key: unknown, index: number, keys: unknown[]) =>
              typeof key === 'string' && keys.indexOf(key) === index,
          ),
        }
      : { version: 1, appeared: [], unlocked: [] };

    for (const entry of this.entries()) {
      if (entry.complete || (!valid && this.state.time > 0 && entry.visible))
        if (!checkpoint.appeared.includes(entry.key)) checkpoint.appeared.push(entry.key);

      if (entry.complete && !checkpoint.unlocked.includes(entry.key))
        checkpoint.unlocked.push(entry.key);
    }

    this.checkpoint = checkpoint;
    this.state.padFocusCheckpoint = checkpoint;
  }

  /** 原版自动镜头让出显式节点的控制权；手动任务聚焦由调用方绕过此过滤。 */
  filterLegacyTargets(targets: readonly UnlockCameraTarget[]): UnlockCameraTarget[] {
    return targets.filter(
      /** 地贴按自身开关控制，设施和员工按负责解锁它们的节点控制。 */
      (target) => {
        if (target.kind === 'pad' || target.kind === 'landmark')
          return !Object.prototype.hasOwnProperty.call(this.rules, target.id);

        if (target.kind === 'worker')
          return !Object.prototype.hasOwnProperty.call(this.rules, `job:${target.id}`);

        if (target.kind === 'facility')
          return !this.game.levelDefinition.stages.some(
            /** 同一设施存在多个建设入口时，任一显式作者节点都拥有自己的自动展示规则。 */
            (stage) =>
              stage.stations.includes(target.id) &&
              Object.prototype.hasOwnProperty.call(this.rules, stage.id),
          );

        return true;
      },
    );
  }

  /** 返回空数组表示显式关闭或已经播放，空值表示由原版继续处理该事件。 */
  onEvent(event: UnlockCameraEvent): UnlockCameraTarget[] | null {
    this.syncState();

    const key =
      event.type === 'unlock'
        ? event.stageId
        : event.type === 'hire' && event.jobId
          ? `job:${event.jobId}`
          : undefined;

    if (!key || !Object.prototype.hasOwnProperty.call(this.rules, key)) return null;

    if (this.checkpoint!.unlocked.includes(key)) return [];

    this.checkpoint!.unlocked.push(key);

    if (!this.checkpoint!.appeared.includes(key)) this.checkpoint!.appeared.push(key);

    if (!this.rules[key].unlock) return [];

    if (event.type === 'hire')
      return [{ kind: 'worker', id: event.jobId!, includeCompleted: true }];

    const stage = this.game.levelDefinition.stages.find(
      /** 展示当前关真实设施清单，禁止借用另一店同名场景引用。 */
      (entry) => entry.id === key,
    );

    const stations =
      stage?.stations.filter(
        /** 没有运行设施的扩区或下一店地贴使用其自身作为位置回退。 */
        (id) => !!this.game.station(id),
      ) || [];

    return stations.length
      ? stations.map(
          /** 一个建设节点解锁多个设施时依照作者清单逐个展示。 */
          (id) => ({ kind: 'facility' as const, id, includeCompleted: true }),
        )
      : [{ kind: 'pad', id: key, includeCompleted: true }];
  }

  /** 仅处理首次可见边沿，不因暂停、存档恢复、切换可见条件或镜头结束而重复安排。 */
  update(): UnlockCameraTarget[][] {
    this.syncState();
    const shots: UnlockCameraTarget[][] = [];

    for (const entry of this.entries()) {
      if (!entry.visible || entry.complete || this.checkpoint!.appeared.includes(entry.key))
        continue;

      this.checkpoint!.appeared.push(entry.key);

      if (this.rules[entry.key]?.appear)
        shots.push([{ kind: 'pad', id: entry.key, includeCompleted: true }]);
    }

    return shots;
  }
}
