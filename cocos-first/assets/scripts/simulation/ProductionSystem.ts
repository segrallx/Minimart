import type { SimulationContext } from './SimulationTypes.ts';
import { PRODUCTS } from '../level/LevelDefaults.ts';

/** 独立于渲染器和引擎的作物生长与配方生产规则。 */
export class ProductionSystem {
  game: SimulationContext;

  /** 接入共享模拟状态，使生长与加工进度不依赖画面帧的表现实现。 */
  constructor(game: SimulationContext) {
    this.game = game;
  }

  /** 推进启用设施的生长和加工；满仓暂停补产，配方齐备后扣料并完成单次产出。 */
  updateProduction(dt: number) {
    const game = this.game;

    for (const s of game.state.stations) {
      if (!s.active) continue;

      if (s.kind === 'plant') {
        if (s.stock < s.capacity) {
          s.regrow += dt;

          if (
            s.regrow >= (s.product === 'wheat' ? game.config.wheatRegrow : game.config.plantRegrow)
          ) {
            s.regrow = 0;
            s.stock++;
          }
        } else s.regrow = 0;
      } else if (s.recipe) {
        if (
          !s.processing &&
          s.stock < s.capacity &&
          Object.entries(s.recipe).every(
            /** 确认每种原料都达到配方数量，避免部分扣料后无法开工。 */ ([p, n]) =>
              s.inputs[p] >= n,
          )
        ) {
          for (const [p, n] of Object.entries(s.recipe)) s.inputs[p] -= Number(n);

          s.processing = true;
          s.processingProgress = 0;
        }

        if (s.processing) {
          s.processingProgress += dt / s.duration;

          if (s.processingProgress >= 1) {
            s.stock++;
            s.processingProgress = 0;
            s.processing = false;
            game.state.stats.produced++;

            game._emit('produced', `${PRODUCTS[s.product].name} 完成`, {
              product: s.product,
              to: s,
            });
          }
        }
      }
    }
  }
}
