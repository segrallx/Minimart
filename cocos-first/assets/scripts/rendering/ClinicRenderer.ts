import { Mat4, Vec3 } from 'cc';
import type { Node } from 'cc';
import { clinicProgress, clinicRoomVisible } from '../ClinicPresentation';
import type {
  ClinicRoomPresentationDefinition,
  ClinicRoomPresentationState,
} from '../ClinicPresentation';

/** 作者节点全部持久保存，渲染层只调整可见性和进度，不临时拼床、走廊或治疗范围。 */
export interface ClinicVisualBindings {
  roomIds: string[];
  progressRoots: Node[];
  progressFills: Node[];
  cleanProgressRoots?: Node[];
  cleanProgressFills?: Node[];
  dirtyNodes: Node[];
  cleanLinenNodes?: Node[];
  mealNodes?: Node[];
  updateVisibility(state: any): void;
}

/** 直接复用角色已渲染节点，清扫条跟随真实头部和背负物，不从逻辑站位猜测高度。 */
interface ClinicActorVisual {
  node: Node;
  clinicHeadHeight?: number;
  walletCoins?: Node;
  carry?: Node;
}

/** 缓存作者的满进度位置和尺寸，填充从左端增长，重新进入房间时不会重复缩小。 */
interface ClinicProgressPose {
  position: [number, number, number];
  scale: [number, number, number];
}

/** 六房经营表现绑定保存后的作者引用，近身工作时显露原生世界进度条。 */
export class ClinicRenderer {
  private progressPoses = new WeakMap<Node, ClinicProgressPose>();
  private overheadPoint = new Vec3();
  private parentInverse = new Mat4();

  /** 接收本场景可选作者引用，未包含医馆的历史场景保持原画面。 */
  constructor(
    readonly authoring?: ClinicVisualBindings | null,
    private readonly actors?: ReadonlyMap<string, ClinicActorVisual>,
  ) {}

  /** 床侧进度条只读真实近身标识，离开暂停时隐藏，但保留模拟中累计的治疗进度。 */
  sync(
    state: {
      clinic?: { rooms?: ClinicRoomPresentationState[] };
      stations?: { id: string; active?: boolean }[];
      unlockedStages?: string[];
    },
    game: {
      levelDefinition: {
        clinic?: { requiresStage?: string; rooms?: ClinicRoomPresentationDefinition[] };
      };
    },
  ): void {
    const author = this.authoring;
    const definition = game.levelDefinition.clinic;

    if (!author || !definition) return;

    author.updateVisibility(state);

    const expanded =
      !definition.requiresStage || state.unlockedStages?.includes(definition.requiresStage);

    for (const [index, id] of author.roomIds.entries()) {
      const room = state.clinic?.rooms?.find(
        /** 作者层级可重新排序，只按稳定ID读取当前房间的治疗与清洁进度。 */
        (entry) => entry.id === id,
      );

      const roomDefinition = definition.rooms?.find(
        /** 房位和业务配置逐房对应，不能拿相邻房间的解锁资格显露床侧条。 */
        (entry) => entry.id === id,
      );

      const built = !!expanded && !!roomDefinition && clinicRoomVisible(state, roomDefinition);
      const treating = built && room?.phase === 'healing' && !!room.healingActive;
      const root = author.progressRoots[index];
      const fill = author.progressFills[index];

      if (root) root.active = treating;

      this.syncFill(fill, treating, room?.healingProgress);

      const cleanRoot = author.cleanProgressRoots?.[index];
      const cleaner = room?.cleanerId ? this.actors?.get(String(room.cleanerId)) : undefined;

      const cleaning =
        built &&
        room?.phase === 'dirty' &&
        !!room.cleaningActive &&
        clinicProgress(room.cleanProgress) > 0 &&
        !!cleaner;

      if (cleanRoot) {
        cleanRoot.active = cleaning;

        if (cleaning && cleaner) this.followCleaner(cleanRoot, cleaner);
      }

      this.syncFill(author.cleanProgressFills?.[index], cleaning, room?.cleanProgress);

      if (author.dirtyNodes[index])
        author.dirtyNodes[index].active = built && (room?.hasTrash ?? room?.phase === 'dirty');

      if (author.cleanLinenNodes?.[index])
        author.cleanLinenNodes[index].active = built && room?.linen === 'clean';
    }
  }

  /** 只缩放作者满量盒体并保持左边缘固定，停工时隐藏且不回写模拟累计值。 */
  private syncFill(fill: Node | undefined, visible: boolean, value?: number): void {
    if (!fill) return;

    let pose = this.progressPoses.get(fill);

    if (!pose) {
      pose = {
        position: [fill.position.x, fill.position.y, fill.position.z],
        scale: [fill.scale.x, fill.scale.y, fill.scale.z],
      };

      this.progressPoses.set(fill, pose);
    }

    const progress = clinicProgress(value);

    fill.active = visible && progress > 0;
    fill.setScale(pose.scale[0] * progress, pose.scale[1], pose.scale[2]);

    fill.setPosition(
      pose.position[0] - (pose.scale[0] * (1 - progress)) / 2,
      pose.position[1],
      pose.position[2],
    );
  }

  /** 原生清扫条高于操作者真实头顶和后背币柱，父节点有作者变换时仍保持世界锚点。 */
  private followCleaner(root: Node, actor: ClinicActorVisual): void {
    const position = actor.node.worldPosition;
    let top = position.y + (actor.clinicHeadHeight ?? 6) * actor.node.worldScale.y;

    for (const group of [actor.walletCoins, actor.carry]) {
      if (!group?.active) continue;

      for (const item of group.children) {
        if (item.active) top = Math.max(top, item.worldPosition.y + 1.25);
      }
    }

    this.overheadPoint.set(position.x, top + 2.5, position.z);

    if (root.parent) {
      Mat4.invert(this.parentInverse, root.parent.worldMatrix);
      Vec3.transformMat4(this.overheadPoint, this.overheadPoint, this.parentInverse);
    }

    root.setPosition(this.overheadPoint);
  }
}
