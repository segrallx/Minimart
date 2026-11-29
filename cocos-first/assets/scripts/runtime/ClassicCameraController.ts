import type { Game } from '../Game';
import type { UnlockCameraDirector } from './UnlockCameraDirector';
import { StoreCameraController } from './StoreCameraController';
import { ClassicTutorialCamera } from './ClassicTutorialCamera';
import { resolveProgressionPlan, progressionPlanSignature } from './ProgressionPlan';

/** 普通小店只注入自己的原版任务，建设与升级的通用规则仍维护唯一实现。 */
export class ClassicCameraController extends StoreCameraController {
  /** 经典店沿用已核验的建设表及原片首货架特例，不把这些教程传给大店。 */
  constructor(game: Game, director: UnlockCameraDirector) {
    const configured = game.levelDefinition.progressionPlan;
    const plan = configured ? resolveProgressionPlan(game.levelDefinition) : null;
    const signature = plan ? progressionPlanSignature(plan) : undefined;

    super(game, director, {
      progressionPlan: plan,
      createTutorial: /** 每次重开建立新任务实例，并重绑当前店铺的经营状态。 */ (currentGame) =>
        new ClassicTutorialCamera(currentGame, { progressionPlan: plan, signature }),
    });
  }
}
