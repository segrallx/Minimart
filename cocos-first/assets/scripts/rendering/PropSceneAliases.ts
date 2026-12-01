interface PropSourceNode {
  extras?: {
    facilityId?: string | null;
    sourceStationId?: string;
    sourceRoot?: string;
    originalSourceRoot?: string;
  };
}

interface PropTopology {
  sourcePath: string;
  [key: string]: unknown;
}

interface PropItem {
  stationId?: string;
  sourcePath?: string;
  topology: PropTopology[];
  [key: string]: unknown;
}

interface FacilityAlias {
  facilityId: string;
  sourceStationId: string;
  sourceRoot: string;
  originalSourceRoot: string;
}

/** 统一源路径的首尾分隔符，输出仍遵循动画拓扑无前导斜杠的原资源约定。 */
function rootPath(value: string): string {
  return value.replace(/^\/+|\/+$/g, '');
}

/** 只替换完整设施根，不能把同名前缀的其他设施动画绑定到当前实例。 */
function aliasPath(value: string | undefined, alias: FacilityAlias): string | undefined {
  if (!value) return value;

  const path = rootPath(value);
  const original = rootPath(alias.originalSourceRoot);

  if (path !== original && !path.startsWith(original + '/'))
    throw new Error(`设施动画路径不属于原设施：${alias.facilityId} / ${value}`);

  return rootPath(alias.sourceRoot) + path.slice(original.length);
}

/** 仅为当前场景保留动画，并将同一原模型实例化为各自独立的业务与作者源路径。 */
export function propsForScene<T extends { items: PropItem[] }>(
  props: T,
  nodes: PropSourceNode[],
): T {
  const selected = new Set(
    nodes.map(
      /** 无别名旧包保留原筛选语义，包括没有显式设施身份的历史道具。 */
      (node) => node.extras?.facilityId,
    ),
  );

  const aliases = new Map<string, FacilityAlias>();

  for (const node of nodes) {
    const extras = node.extras;
    const id = extras?.facilityId;

    if (!id) continue;

    if (!extras.sourceStationId || !extras.sourceRoot || !extras.originalSourceRoot) continue;

    const alias: FacilityAlias = {
      facilityId: id,
      sourceStationId: extras.sourceStationId,
      sourceRoot: extras.sourceRoot,
      originalSourceRoot: extras.originalSourceRoot,
    };

    const previous = aliases.get(id);

    if (
      previous &&
      (previous.sourceStationId !== alias.sourceStationId ||
        previous.sourceRoot !== alias.sourceRoot ||
        previous.originalSourceRoot !== alias.originalSourceRoot)
    )
      throw new Error(`同一设施存在冲突的动画来源：${id}`);

    aliases.set(id, alias);
  }

  const bySource = new Map<string, FacilityAlias[]>();

  for (const alias of aliases.values()) {
    const entries = bySource.get(alias.sourceStationId) || [];

    entries.push(alias);
    bySource.set(alias.sourceStationId, entries);
  }

  const items: PropItem[] = [];

  for (const item of props.items) {
    const targets = item.stationId ? bySource.get(item.stationId) : undefined;

    if (selected.has(item.stationId) && (!item.stationId || !aliases.has(item.stationId)))
      items.push(item);

    for (const alias of targets || [])
      items.push({
        ...item,
        stationId: alias.facilityId,
        sourceStationId: item.stationId,
        sourcePath: aliasPath(item.sourcePath, alias),
        topology: item.topology.map(
          /** 路径元数据按实例复制；只读顶点与动作帧仍共享，播放缓冲由渲染器独立创建。 */
          (topology) => ({
            ...topology,
            sourcePath: aliasPath(topology.sourcePath, alias)!,
          }),
        ),
      });
  }

  return { ...props, items };
}
