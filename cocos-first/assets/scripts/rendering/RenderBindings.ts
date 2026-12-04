import type { RestaurantVisualBindings } from './RestaurantRenderer';
import type { ClinicAuthoring } from '../authoring/ClinicAuthoring';
import type { VideoCourtyardAuthoring } from '../authoring/VideoCourtyardAuthoring';
import type { RitualAuthoring } from '../authoring/RitualAuthoring';
import type { Mat4, Node } from 'cc';

/** 由 LevelAuthoring 实现的结构接口，使渲染模块无需依赖编辑器组件。 */
export interface RenderSceneBindings {
  /** 餐馆只显隐本场景保存的餐盘和垃圾，不在运行时重建作者地图。 */
  getRestaurantAuthoring?(): RestaurantVisualBindings | null;
  /** 医馆只同步持久床位、房态和疗养进度，不在运行时补造六房地图。 */
  getClinicAuthoring?(): ClinicAuthoring | null;
  /** 视频全院使用持久原生节点，扩张只改变已保存分隔墙显隐。 */
  getVideoCourtyard?(): VideoCourtyardAuthoring | null;
  /** 祭台动态表现只读取本场景已保存的作者模型。 */
  getRitualAuthoring?(): RitualAuthoring | null;
  /** 按 APK 源路径取得编辑器中的持久网格节点，以其变换为准。 */
  getSourceNode(sourcePath: string): Node | null;
  /** 枚举编辑器持久源节点与 APK 索引的对应关系。 */
  getSourceBindings?(): Array<{
    node: Node;
    sourcePath: string;
    sourceIndex: number;
  }>;
  /** 取得设施的可编辑根节点，供差量变换查询使用。 */
  getFacilityNode?(id: string): Node | null;
  /** 返回编辑后设施相对原始 APK 空间的差量矩阵。 */
  getFacilityDelta?(id: string): Mat4;
  /** 按地贴标识及类型取得可编辑的建造或雇佣锚点。 */
  getMarkerNode?(id: string, kind?: 'build' | 'hire'): Node | null;
}
