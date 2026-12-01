import { _decorator, Component, Node } from 'cc';
import { EDITOR } from 'cc/env';

const { ccclass, property, menu } = _decorator;

/** 在地编中保存原设计名称，标签锚点随作者节点及其父设施一起移动。 */
@ccclass('RegionLabelAuthoring')
@menu('MiniMart/区域设计标牌')
export class RegionLabelAuthoring extends Component {
  @property({ displayName: '标牌 ID' })
  labelId = '';

  @property({ displayName: '原设计名称', tooltip: '例如绷带架；运行时始终优先显示原设计含义。' })
  title = '';

  @property({
    displayName: '替代资源备注',
    tooltip: '仅保留作者备注兼容；游戏标牌只显示原设计名称。',
  })
  subtitle = '';

  @property({
    displayName: '区域分类',
    tooltip: 'production / service / offering / landmark，仅影响标牌侧边颜色。',
  })
  category = 'production';

  @property({ min: 0, displayName: '标牌离地高度' })
  anchorHeight = 7;

  @property({ displayName: '拥挤时排布优先级', tooltip: '数值越大越优先保留靠近原锚点的位置。' })
  priority = 0;

  @property({
    displayName: '显示所需阶段',
    tooltip: '留空时始终允许显示；例如 area2 表示二区解锁后显示。',
  })
  requiresStage = '';

  @property({
    displayName: '完成后隐藏阶段',
    tooltip: '例如 area2 可让待解锁提示在二区开放后自动消失。',
  })
  hideAfterStage = '';

  /** 显式把区域说明生成为原生作者节点，运行预览不会重新创建或覆盖作者已保存的位置。 */
  buildLabels(json: string): { count: number } {
    if (!EDITOR) throw new Error('区域标牌只能在 Creator 编辑器显式生成');

    const definitions = JSON.parse(json) as Array<{
      labelId: string;
      title: string;
      subtitle?: string;
      category?: string;
      x: number;
      y?: number;
      z: number;
      anchorHeight?: number;
      priority?: number;
      requiresStage?: string;
      hideAfterStage?: string;
    }>;

    if (!Array.isArray(definitions)) throw new Error('标牌定义必须为数组');

    const ids = new Set<string>();

    for (const definition of definitions) {
      if (
        !definition.labelId ||
        ids.has(definition.labelId) ||
        !definition.title ||
        !Number.isFinite(definition.x) ||
        !Number.isFinite(definition.z)
      )
        throw new Error('区域标牌需要唯一 ID、名称与有限坐标');

      ids.add(definition.labelId);
    }

    for (const child of [...this.node.children]) child.destroy();

    for (const definition of definitions) {
      const node = new Node(`${definition.labelId} · ${definition.title}`);

      this.node.addChild(node);
      node.setPosition(definition.x, definition.y || 0, definition.z);
      const author = node.addComponent(RegionLabelAuthoring);

      author.labelId = definition.labelId;
      author.title = definition.title;
      author.subtitle = definition.subtitle || '';
      author.category = definition.category || 'production';
      author.anchorHeight = definition.anchorHeight ?? 7;
      author.priority = definition.priority || 0;
      author.requiresStage = definition.requiresStage || '';
      author.hideAfterStage = definition.hideAfterStage || '';
    }

    return { count: definitions.length };
  }
}
