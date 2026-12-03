import type { Node } from 'cc';

/** 地编持久保存的餐厅模型与表现节点，由作者组件负责坐标、引用和区域显隐。 */
export interface RestaurantVisualBindings {
  tableIds: string[];
  mealNodes: Node[];
  trashNodes: Node[];
  updateVisibility(state: any): void;
}

/** 餐桌上的饭菜与垃圾跟随真实经营状态切换，模型及位置始终取已保存作者结果。 */
export class RestaurantRenderer {
  /** 只接收可选的本关作者引用，其他场景没有餐馆组件时保持原有画面。 */
  constructor(readonly authoring?: RestaurantVisualBindings | null) {}

  /** 先按解锁结果显露设施，再同步就餐和脏桌状态，读档不会额外生成收入或库存。 */
  sync(state: any, game: any): void {
    const author = this.authoring;

    if (!author || !game.levelDefinition.restaurant) return;

    author.updateVisibility(state);
    const tables = state.restaurant?.tables || [];

    for (let index = 0; index < author.tableIds.length; index++) {
      const table = tables.find(
        /** 稳定标识允许作者调整层级顺序，饭菜不会显示到相邻餐桌。 */
        (entry: any) => entry.id === author.tableIds[index],
      );

      if (author.mealNodes[index]) author.mealNodes[index].active = table?.phase === 'eating';

      if (author.trashNodes[index])
        author.trashNodes[index].active = table?.phase === 'dirty' || table?.phase === 'cleaning';
    }
  }
}
