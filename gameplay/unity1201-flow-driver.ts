import { YiquanFlowDriver } from './yiquan-flow-driver.ts';

/** 使用同一普通行走驱动验证 Unity 1201，按原解锁依赖支付建设与招聘。 */
export class Unity1201FlowDriver extends YiquanFlowDriver {
  /** 保留源配置的直接建设链，招聘不会被跳过或注入免费状态。 */
  buildOrder(_game: any) {
    return [
      'build-11',
      'build-140',
      'build-142',
      'build-118',
      'build-117',
      'job:worker-4',
      'build-141',
      'job:worker-3',
      'build-121',
      'build-2',
      'build-31',
      'build-6',
      'build-136',
      'build-137',
      'build-32',
      'build-8',
      'job:worker-5',
      'build-33',
      'build-9',
    ];
  }

  /** 员工可能先取走待取产物；空仓且未加工时重新安排投料，避免验收者占住空机器。 */
  missionComplete(game: any, mission: any) {
    const station = mission.station && game.station(mission.station);

    if (mission.kind === 'fetch' && station?.autoFeedTargets) {
      return game.state.time - mission.started > 3;
    }

    if (
      mission.kind === 'fetch' &&
      station?.recipe &&
      !station.stock &&
      !station.processing &&
      game.state.time - mission.started > 5
    )
      return true;

    return super.missionComplete(game, mission);
  }

  /** 开局先步行拾取源关的十元现金，后续仅依靠实际营业所得。 */
  plan(game: any) {
    const initial = game.state.initialCash.find(
      /** 仅拾取尚未消费的正式初始现金，不生成额外经济来源。 */
      (cash: any) => cash.value > 0,
    );

    if (initial) return { kind: 'initial', point: initial };

    return super.plan(game);
  }
}
