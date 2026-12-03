import { assetManager, Material, Mat4, Mesh, MeshRenderer, Node, Vec3 } from 'cc';
import { FacilityAuthoring } from './FacilityAuthoring';
import { InteractionPointAuthoring } from './InteractionPointAuthoring';
import { InteractionAreaAuthoring } from './InteractionAreaAuthoring';
import type { LevelAuthoring } from './LevelAuthoring';
import type { Point } from '../simulation/SimulationTypes';

const meshes = {
  sphere: '1263d74c-8167-4928-91a6-4e2672411f47@17020',
  cylinder: '1263d74c-8167-4928-91a6-4e2672411f47@8abdc',
};

const pointKinds = {
  inputSlots: { label: '物料摆放槽', color: '#4e9aff' },
  outputSlots: { label: '成品摆放槽', color: '#00e6b0' },
  customerSlots: { label: '顾客取货点', color: '#00d8ff' },
  queueSlots: { label: '收银排队点', color: '#ffd23f' },
  lookAtPoints: { label: '注视目标', color: '#d27aff' },
  usePoint: { label: '玩家工作点', color: '#42ef86' },
  staffPoint: { label: '员工收银点', color: '#42ef86' },
  shelfServiceEdge: { label: '货架正面边界', color: '#42ef86' },
  cropPatches: { label: '棉花收割片', color: '#9fef86' },
  cashOutputSlots: { label: '现金摆放槽', color: '#ffd23f' },
  inputPoint: { label: '投料工作点', color: '#4e9aff' },
  outputPoint: { label: '取货工作点', color: '#00e6b0' },
  queueEntryPoint: { label: '队尾入口', color: '#ff824a' },
};

const areaKinds = {
  input: { label: '补货或投料区域', color: '#4e9aff' },
  output: { label: '取货区域', color: '#00e6b0' },
  service: { label: '收银服务区域', color: '#ff824a' },
  cash: { label: '现金拾取区域', color: '#ffd23f' },
};

/** 加载可随场景保存的网格或材质；刷新材质时绕过旧缓存，使颜色修正立即生效。 */
async function loadAsset<T>(uuid: string, reloadAsset = false): Promise<T> {
  return new Promise(
    /** 原生资源导入失败时立即终止生成，避免保存缺失的编辑标记。 */
    (resolve, reject) =>
      assetManager.loadAny(
        uuid,
        { reloadAsset },
        /** 保留引擎返回的真实网格或加载错误。 */
        (error, asset) => (error ? reject(error) : resolve(asset as T)),
      ),
  );
}

/** 只补充尚未建立的交互作者节点，保留模型、镜头和所有已调整过的点位。 */
export async function buildFacilityInteractions(
  authoring: LevelAuthoring,
  palette: Record<string, string>,
  stationIds?: readonly string[],
) {
  const defaults = authoring.getDefaultDefinition();
  const sphere = await loadAsset<Mesh>(meshes.sphere);
  const cylinder = await loadAsset<Mesh>(meshes.cylinder);
  const materials = new Map<string, Material>();
  let pointCount = 0;
  let areaCount = 0;

  for (const [hex, uuid] of Object.entries(palette))
    materials.set(hex, await loadAsset<Material>(uuid, true));

  if (materials.size !== 7)
    throw new Error('请通过 scripts/build_interaction_editor.mjs 补齐持久材质');

  /** 使用持久资源材质引用，避免临时 Material 在保存场景后丢失。 */
  const material = (hex: string) => materials.get(hex)!;

  /** 为真实业务节点加可点击的显示子节点，运行隐藏该子节点而保留业务 Transform。 */
  const marker = (parent: Node, mesh: Mesh, color: string, scale: Vec3) => {
    const node = new Node('仅编辑器可见 · 彩色标记');

    parent.addChild(node);
    node.setScale(scale);
    const renderer = node.addComponent(MeshRenderer);

    renderer.mesh = mesh;
    renderer.sharedMaterials = [material(color)];
    renderer.enabled = false;
    authoring.editorOnlyNodes.push(node);

    return node;
  };

  for (const facility of authoring.node.getComponentsInChildren(FacilityAuthoring)) {
    if (stationIds && !stationIds.includes(facility.stationId)) continue;

    const station = defaults.stations.find(
      /** 作者设施必须引用当前关卡的稳定 ID，不能复用其他店同名模型坐标。 */
      (entry) => entry.id === facility.stationId,
    );

    if (!station) continue;

    const delta = facility.getDelta();
    const inverseParent = Mat4.invert(new Mat4(), facility.node.worldMatrix);

    /** 从原关卡坐标放到当前设施局部空间，已有父节点变换只应用一次。 */
    const localPoint = (point: Point) =>
      Vec3.transformMat4(
        new Vec3(),
        Vec3.transformMat4(new Vec3(), new Vec3(point.x, point.y || 0, -point.z), delta),
        inverseParent,
      );

    const existingPoints = facility.node.getComponentsInChildren(InteractionPointAuthoring);
    const existingAreas = facility.node.getComponentsInChildren(InteractionAreaAuthoring);

    for (const point of existingPoints) {
      const style = pointKinds[point.kind as keyof typeof pointKinds];

      if (style && point.visual)
        for (const renderer of point.visual.getComponentsInChildren(MeshRenderer))
          renderer.sharedMaterials = [material(style.color)];
    }

    for (const area of existingAreas) {
      const style = areaKinds[area.side as keyof typeof areaKinds];

      if (style)
        for (const renderer of area.node.getComponentsInChildren(MeshRenderer)) {
          // 真实游玩操作框使用独立白边、金箭头或红色垃圾提示，不能被编辑器辅助范围重染色。
          if (['蓝色底线', '操作标识细线'].includes(renderer.node.name)) continue;

          renderer.sharedMaterials = [material(style.color)];
        }
    }

    let group = facility.node.getChildByName('交互编辑 · 点位与区域');

    if (!group) {
      group = new Node('交互编辑 · 点位与区域');
      facility.node.addChild(group);
    }

    for (const [kind, style] of Object.entries(pointKinds)) {
      const value = station[kind];
      const points: Point[] = Array.isArray(value) ? value : value ? [value] : [];

      for (const [index, point] of points.entries()) {
        if (
          existingPoints.some(
            /** 再次补点只生成缺失项，绝不重置作者已拖动的位置。 */
            (entry) => entry.kind === kind && entry.index === index,
          )
        )
          continue;

        const node = new Node(`${style.label} ${String(index + 1).padStart(2, '0')}`);

        group.addChild(node);
        node.setPosition(localPoint(point));
        const component = node.addComponent(InteractionPointAuthoring);

        component.kind = kind;
        component.index = index;
        component.sourceJson = JSON.stringify(point);
        component.visual = marker(node, sphere, style.color, new Vec3(0.85, 0.85, 0.85));
        pointCount++;
      }
    }

    const interaction = defaults.interactionAreas?.[station.id];

    if (!interaction) continue;

    for (const [side, style] of Object.entries(areaKinds)) {
      const areas = interaction[side as keyof typeof areaKinds] || [];

      for (const [index, area] of areas.entries()) {
        if (
          existingAreas.some(
            /** 区域移动、缩放和顶点编辑均由保存场景负责，补点不覆盖已有边界。 */
            (entry) => entry.side === side && entry.index === index,
          )
        )
          continue;

        const node = new Node(`${style.label} ${String(index + 1).padStart(2, '0')}`);

        const center = area.corners
          .reduce(
            /** 以实际多边形中心作为缩放枢轴，不以设施中心代替独立互动区。 */
            (sum, point) => Vec3.add(sum, sum, localPoint(point)),
            new Vec3(),
          )
          .multiplyScalar(1 / Math.max(1, area.corners.length));

        group.addChild(node);
        node.setPosition(center);
        const component = node.addComponent(InteractionAreaAuthoring);

        component.side = side;
        component.index = index;
        component.product = area.product;
        component.sourceJson = JSON.stringify(area);
        const edges = new Node('仅编辑器可见 · 区域边界');

        node.addChild(edges);
        edges.setPosition(0, 0.25, 0);
        component.visual = edges;
        authoring.editorOnlyNodes.push(edges);

        for (const [vertexIndex, point] of area.corners.entries()) {
          const vertex = new Node(`边界顶点 ${String(vertexIndex + 1).padStart(2, '0')}`);

          node.addChild(vertex);
          vertex.setPosition(Vec3.subtract(new Vec3(), localPoint(point), center));
          const visual = marker(vertex, sphere, style.color, new Vec3(0.5, 0.5, 0.5));

          visual.setPosition(0, 0.25, 0);
          component.vertices.push(vertex);
          marker(edges, cylinder, style.color, new Vec3(0.12, 1, 0.12));
        }

        if (area.capsule) {
          for (const key of ['start', 'end'] as const) {
            const endpoint = new Node(key === 'start' ? '胶囊起点' : '胶囊终点');

            node.addChild(endpoint);
            endpoint.setPosition(Vec3.subtract(new Vec3(), localPoint(area.capsule[key]), center));
            marker(endpoint, sphere, style.color, new Vec3(0.65, 0.65, 0.65));

            if (key === 'start') component.capsuleStart = endpoint;
            else component.capsuleEnd = endpoint;
          }

          component.capsuleRadius = area.capsule.radius;
        }

        component.refreshVisual();
        areaCount++;
      }
    }
  }

  return { pointCount, areaCount };
}
