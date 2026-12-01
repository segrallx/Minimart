'use strict';

let latest = { selection: [], facilities: [] };

/** 只获取当前场景及实际注册的作者组件，脚本未就绪时保留空结果。 */
function context() {
  const { director, js, MeshRenderer } = require('cc');

  return {
    scene: director.getScene(),
    Facility: js.getClassByName('FacilityAuthoring'),
    Point: js.getClassByName('InteractionPointAuthoring'),
    Area: js.getClassByName('InteractionAreaAuthoring'),
    MeshRenderer,
  };
}

/** 递归收集节点并保持 UUID 身份，不以名称推断业务归属。 */
function collectNodes(node, nodes = new Map()) {
  if (!node) return nodes;

  nodes.set(node.uuid, node);

  for (const child of node.children) collectNodes(child, nodes);

  return nodes;
}

/** 判断选择是否落在某个作者显示子树内，用于提升选择及同设施持续高亮。 */
function belongsTo(node, root) {
  if (!root) return false;

  for (let current = node; current; current = current.parent) if (current === root) return true;

  return false;
}

/** 多边形顶点和胶囊端点都属于真实可编辑区域手柄，缺失引用不参与显示。 */
function areaHandles(marker) {
  return [...(marker.vertices || []), marker.capsuleStart, marker.capsuleEnd].filter(Boolean);
}

/** 点击辅助网格时改选业务节点，使原生移动工具实际编辑可运行的点或区域。 */
function editableNode(node, points, areas) {
  for (const point of points) if (belongsTo(node, point.visual)) return point.node;

  for (const area of areas) {
    for (const vertex of areaHandles(area)) if (belongsTo(node, vertex)) return vertex;

    if (belongsTo(node, area.visual)) return area.node;
  }

  return node;
}

/** 返回点位和区域专属显示网格，设施本身的真实模型绝不受高亮开关影响。 */
function visualRenderers(marker, MeshRenderer) {
  const nodes = [marker.visual, ...areaHandles(marker)];
  const renderers = new Set();

  for (const node of nodes)
    if (node?.isValid)
      for (const renderer of node.getComponentsInChildren(MeshRenderer)) renderers.add(renderer);

  return [...renderers];
}

/** 返回纯坐标以跨进程检查，避免把引擎向量实例或只读字段传给 MCP。 */
function vector(position) {
  return position ? { x: position.x, y: position.y, z: position.z } : null;
}

/** 检查实际网格开关、有效显示及持久材质引用，而非仅返回作者组件数量。 */
function inspectMarker(marker, MeshRenderer) {
  const renderers = visualRenderers(marker, MeshRenderer);

  return {
    nodeUuid: marker.node.uuid,
    name: marker.node.name,
    kind: marker.kind || marker.side,
    index: marker.index,
    rendererCount: renderers.length,
    enabledCount: renderers.filter(
      /** Renderer 被启用与父节点是否可见分开报告，便于预览隐藏核对。 */
      (renderer) => renderer.enabled,
    ).length,
    activeCount: renderers.filter(
      /** 只有实际处于启用层级中的模型才会在视口产生显示。 */
      (renderer) => renderer.enabled && renderer.node.activeInHierarchy,
    ).length,
    renderers: renderers.map(
      /** 材质引用丢失时保留 null，不能用运行时默认材质冒充持久资源。 */
      (renderer) => ({
        nodeUuid: renderer.node.uuid,
        enabled: renderer.enabled,
        activeInHierarchy: renderer.node.activeInHierarchy,
        meshUuid: renderer.mesh?.uuid || null,
        materialUuids: (renderer.sharedMaterials || []).map(
          /** 逐槽记录材质，多个子网格也必须拥有有效持久引用。 */
          (material) => material?.uuid || null,
        ),
      }),
    ),
  };
}

/** 沿父级查找所属设施，选中业务点、顶点或真实模型时均保持该设施的高亮。 */
function owner(node, Facility) {
  for (let current = node; current; current = current.parent) {
    const facility = current.getComponent(Facility);

    if (facility) return facility;
  }

  return null;
}

/** 通过只开关专属 Renderer 显示高亮，保留节点启用状态及所有可编辑 Transform。 */
function syncSelection(selection = []) {
  const { scene, Facility, Point, Area, MeshRenderer } = context();

  if (!scene || !Facility) return { selection, facilities: [] };

  const facilities = scene.getComponentsInChildren(Facility);
  const points = Point ? scene.getComponentsInChildren(Point) : [];
  const areas = Area ? scene.getComponentsInChildren(Area) : [];
  const nodes = collectNodes(scene);
  const preview = cce.SceneFacadeManager?.queryMode?.() === 'preview';

  const selectedNodes = selection
    .map(
      /** 失效选择会自然丢弃，不允许将已删除 UUID 绑定到另一节点。 */
      (uuid) => nodes.get(uuid),
    )
    .filter(Boolean);

  const editable = selectedNodes.map(
    /** 使用作者引用提升显示层选择，避免按固定名称层级误选。 */
    (node) => (preview ? node : editableNode(node, points, areas)),
  );

  const selectedFacilities = new Set(
    editable
      .map(
        /** 支持多选设施，每个业务节点只属于最近的设施父节点。 */
        (node) => owner(node, Facility),
      )
      .filter(Boolean),
  );

  let changed = false;

  for (const marker of [...points, ...areas]) {
    const visible = !preview && selectedFacilities.has(owner(marker.node, Facility));

    for (const renderer of visualRenderers(marker, MeshRenderer))
      if (renderer.enabled !== visible) {
        renderer.enabled = visible;
        changed = true;
      }
  }

  if (changed) cce.Camera.refresh();

  latest = {
    scene: { name: scene.name, uuid: scene.uuid },
    preview,
    editorMessagingAvailable:
      typeof Editor !== 'undefined' && typeof Editor.Message?.send === 'function',
    selection: [
      ...new Set(
        editable.map(
          /** 多个显示网格可能属于同一业务节点，提升选择后去重。 */
          (node) => node.uuid,
        ),
      ),
    ],
    facilities: facilities.map(
      /** 返回可核对的作者引用及显示数量，避免仅凭图片宣称高亮生效。 */
      (facility) => ({
        stationId: facility.stationId,
        nodeUuid: facility.node.uuid,
        selected: selectedFacilities.has(facility),
        points: points.filter(
          /** 只统计此设施自己的点位。 */
          (point) => owner(point.node, Facility) === facility,
        ).length,
        areas: areas.filter(
          /** 只统计此设施自己的交互区域。 */
          (area) => owner(area.node, Facility) === facility,
        ).length,
        markerVisuals: [...points, ...areas]
          .filter(
            /** 检查同设施的实际显示对象，不包含真实货架或柜台模型。 */
            (marker) => owner(marker.node, Facility) === facility,
          )
          .map(
            /** 各点与各区域独立报告，使局部显示缺失也可以定位。 */
            (marker) => inspectMarker(marker, MeshRenderer),
          ),
      }),
    ),
  };

  return latest;
}

exports.methods = {
  syncSelection,

  /** 对比区域真实顶点与线段网格的世界端点，定位内置网格尺寸导致的边界过冲。 */
  meshBounds() {
    const { scene, Facility, Area, MeshRenderer } = context();
    const { Vec3 } = require('cc');
    const state = syncSelection(cce.Selection.query());

    const selected = new Set(
      state.facilities
        .filter(
          /** 只输出正在检查的设施，避免全关多边形诊断淹没目标。 */
          (facility) => facility.selected,
        )
        .map(
          /** 以真实设施 UUID 限定区域归属。 */
          (facility) => facility.nodeUuid,
        ),
    );

    const meshes = new Map();

    const areas =
      scene && Area
        ? scene.getComponentsInChildren(Area).filter(
            /** 按当前选中设施筛选区域，若未选择则返回空区域。 */
            (area) => selected.has(owner(area.node, Facility)?.node.uuid),
          )
        : [];

    return {
      areas: areas.map(
        /** 每条边同时保留理论顶点和实际模型端点，检查线宽、长度与完整世界变换。 */
        (area) => ({
          nodeUuid: area.node.uuid,
          name: area.node.name,
          edges: (area.visual?.children || []).map(
            /** 内置 cylinder 沿本地 Y 轴延伸，包围盒的 Y 端点代表真实线段两端。 */
            (edge, index) => {
              const renderer = edge.getComponent(MeshRenderer);
              const mesh = renderer?.mesh;
              const minimum = mesh?.struct?.minPosition;
              const maximum = mesh?.struct?.maxPosition;

              if (mesh)
                meshes.set(mesh.uuid, {
                  uuid: mesh.uuid,
                  minPosition: vector(minimum),
                  maxPosition: vector(maximum),
                });

              /** 将内置模型轴心端点转换到世界空间，与作者真实顶点直接对比。 */
              const worldEnd = (y) =>
                vector(
                  Vec3.transformMat4(
                    new Vec3(),
                    new Vec3((minimum.x + maximum.x) / 2, y, (minimum.z + maximum.z) / 2),
                    edge.worldMatrix,
                  ),
                );

              return {
                nodeUuid: edge.uuid,
                scale: vector(edge.scale),
                worldScale: vector(edge.worldScale),
                worldPosition: vector(edge.worldPosition),
                expectedStart: vector(area.vertices[index]?.worldPosition),
                expectedEnd: vector(
                  area.vertices[(index + 1) % area.vertices.length]?.worldPosition,
                ),
                renderedStart: minimum && maximum ? worldEnd(minimum.y) : null,
                renderedEnd: minimum && maximum ? worldEnd(maximum.y) : null,
              };
            },
          ),
        }),
      ),
      meshes: [...meshes.values()],
    };
  },

  /** 通过官方场景选择管理器定位设施，供 MCP 验收且同步到原生层级面板。 */
  selectFacility(stationId) {
    const { scene, Facility } = context();

    const facility =
      scene &&
      Facility &&
      scene.getComponentsInChildren(Facility).find(
        /** 设施 ID 是持久业务身份，不能把两个同名模型误当同一设施。 */
        (entry) => entry.stationId === stationId,
      );

    if (!facility) throw new Error(`当前场景没有设施：${stationId}`);

    cce.Selection.clear();
    cce.Selection.select(facility.node.uuid);

    const nativeSelectionRequested =
      typeof Editor !== 'undefined' && typeof Editor.Message?.send === 'function';

    // 原生层级选择由主进程维护；只发送异步消息，避免当前场景调用等待主进程再回调场景而死锁。
    if (nativeSelectionRequested)
      Editor.Message.send('minimart-interaction-editor', 'select-facility', stationId);

    return { ...syncSelection([facility.node.uuid]), nativeSelectionRequested };
  },

  /** 从当前场景实时读取设施，兼顾脚本热重载后首次选择尚未刷新的情况。 */
  inspect() {
    return syncSelection(cce.Selection.query());
  },

  /** 取消所有辅助显示，不删除、停用或修改任意业务节点。 */
  hideAll() {
    return syncSelection([]);
  },
};
