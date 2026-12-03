import type { SimulationContext } from './SimulationTypes.ts';

/** 独立于渲染器和引擎的作物生长与配方生产规则。 */
export class ProductionSystem {
  game: SimulationContext;

  /** 接入共享模拟状态，使生长与加工进度不依赖画面帧的表现实现。 */
  constructor(game: SimulationContext) {
    this.game = game;
  }

  /** 复现可乐车免费循环：首次等一秒、出车计入生产期、固定回程和逐件卸货，满地面槽暂停。 */
  private updateDelivery(station: any, dt: number): void {
    if (!station.deliveryPhase) {
      station.deliveryPhase = 'hold';
      station.deliveryPhaseClock = 0;
      station.deliveryCycleClock = 0;
      station.deliveryDropClock = 0;
      station.deliveryLoad = 0;
      station.deliveryLoadCapacity ??= 8 + 2 * (station.currentFactoryLevel || 0);
    }

    const phase = station.deliveryPhase;

    station.deliveryPhaseClock += dt;

    if (phase === 'hold' || phase === 'departure' || phase === 'producing')
      station.deliveryCycleClock += dt;

    if (phase === 'hold' && station.deliveryPhaseClock + 1e-7 >= 1) {
      station.deliveryPhase = 'departure';
      station.deliveryPhaseClock -= 1;
    } else if (phase === 'departure' && station.deliveryPhaseClock + 1e-7 >= 2.5) {
      station.deliveryLoad = station.deliveryLoadCapacity;
      station.deliveryPhase = 'producing';
      station.deliveryPhaseClock = 0;
    } else if (phase === 'return' && station.deliveryPhaseClock + 1e-7 >= 2.5) {
      station.deliveryPhase = 'ready';
      station.deliveryPhaseClock = 0;
      station.deliveryDropClock = 0;
    } else if (phase === 'ready') {
      if (station.deliveryLoad > 0 && station.stock < station.capacity) {
        station.deliveryDropClock += dt;

        if (station.deliveryDropClock + 1e-7 >= Math.fround(0.2)) {
          station.deliveryDropClock = 0;
          station.deliveryLoad--;
          station.stock++;
          this.game.state.stats.produced++;

          this.game._emit('produced', `${this.game.product(station.product).name} 到货`, {
            product: station.product,
            to: station,
          });
        }
      } else station.deliveryDropClock = 0;

      if (station.deliveryLoad === 0) {
        station.deliveryPhase = 'departure';
        station.deliveryPhaseClock = 0;
        station.deliveryCycleClock = 0;
      }
    }

    if (
      (station.deliveryPhase === 'departure' || station.deliveryPhase === 'producing') &&
      station.deliveryCycleClock + 1e-7 >= station.duration
    ) {
      station.deliveryPhase = 'return';
      station.deliveryPhaseClock = 0;
    }
  }

  /** 推进启用设施的生长和加工；满仓暂停补产，配方齐备后扣料并完成单次产出。 */
  updateProduction(dt: number) {
    const game = this.game;

    for (const s of game.state.stations) {
      if (!s.active) continue;

      // 餐馆双料加工由真实工作位驱动，不能在通用生产分支自动开工。
      if (s.id === game.levelDefinition.restaurant?.kitchenStationId) continue;

      if (s.kind === 'delivery') {
        this.updateDelivery(s, dt);
      } else if (s.kind === 'plant') {
        if (s.cropPatches) {
          for (const patch of s.cropPatches) {
            if (patch.readyAt > 0 && patch.readyAt <= game.state.time) {
              patch.readyAt = 0;
            }
          }

          s.stock = s.cropPatches.filter(
            /** 就绪片数是库存权威来源，兼容分片功能加入前的旧存档。 */
            (patch) => patch.readyAt <= game.state.time,
          ).length;

          continue;
        }

        if (s.stock < s.capacity) {
          s.regrow += dt;

          if (
            s.regrow >=
            (s.regrowDuration ??
              (s.product === 'wheat' ? game.config.wheatRegrow : game.config.plantRegrow))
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

            game._emit('produced', `${game.product(s.product).name} 完成`, {
              product: s.product,
              to: s,
            });
          }
        }
      }
    }
  }
}
