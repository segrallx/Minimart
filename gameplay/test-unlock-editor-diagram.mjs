import assert from 'node:assert/strict';
import test from 'node:test';
import diagram from '../cocos-first/extensions/minimart-unlock-editor/diagram.cjs';
import { createDefaultLevelDefinition } from './Game.ts';

const EPSILON = 0.000001;

/** 构造最小关系图，图形测试只使用纯数据，不启动或改写 Creator。 */
function graph(keys, pairs) {
  return {
    nodes: keys.map(
      /** 默认卡片尺寸由实际图模块决定，避免测试硬编码排版坐标。 */
      (key) => ({ key }),
    ),
    edges: pairs.map(
      /** 每条测试边带独立身份，便于验证路由不会重排或丢失连线。 */
      ([from, to], index) => ({ id: `edge-${index}`, from, to, kind: 'all' }),
    ),
  };
}

/** 独立判断线段穿过矩形内部，避免测试仅复述路由输出字段。 */
function crossesNode(a, b, node) {
  const left = node.x + EPSILON;
  const right = node.x + node.width - EPSILON;
  const top = node.y + EPSILON;
  const bottom = node.y + node.height - EPSILON;

  if (Math.abs(a.x - b.x) < EPSILON) {
    return a.x > left && a.x < right && Math.max(a.y, b.y) > top && Math.min(a.y, b.y) < bottom;
  }

  return a.y > top && a.y < bottom && Math.max(a.x, b.x) > left && Math.min(a.x, b.x) < right;
}

/** 验证所有交付路线正交、真实避障且 SVG 与公开折点一致。 */
function assertRouted(result) {
  for (const edge of result.edges) {
    assert(edge.points.length >= 2, `连线未能路由：${edge.id}`);
    assert.match(edge.path, /^M[-\d.]+ [-\d.]+(?: L[-\d.]+ [-\d.]+)+$/);
    assert.equal(edge.path.match(/[ML]/g).length, edge.points.length);

    const source = result.nodes.find(
      /** 端点必须仍然附着在原节点，而不是绕行后丢失身份。 */
      (node) => node.key === edge.from,
    );

    const target = result.nodes.find(
      /** 目标引用使用完整键，招聘与同名建设分别验证。 */
      (node) => node.key === edge.to,
    );

    assert.equal(edge.points[0].x, source.x + source.width);
    assert.equal(edge.points.at(-1).x, target.x);

    for (let index = 1; index < edge.points.length; index++) {
      const a = edge.points[index - 1];
      const b = edge.points[index];

      assert(Math.abs(a.x - b.x) < EPSILON || Math.abs(a.y - b.y) < EPSILON);

      for (const node of result.nodes) {
        assert.equal(crossesNode(a, b, node), false, `${edge.id} 穿过节点 ${node.key}`);
      }
    }
  }
}

/** 自动布局不允许卡片互相压住，边界接触以外的相交均判失败。 */
function assertNoOverlaps(nodes) {
  for (let left = 0; left < nodes.length; left++) {
    for (let right = left + 1; right < nodes.length; right++) {
      const a = nodes[left];
      const b = nodes[right];

      const overlap =
        a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

      assert.equal(overlap, false, `节点重叠：${a.key} / ${b.key}`);
    }
  }
}

test(
  '经典店真实主线与并行分支自动排列零交叉且没有节点重叠',
  /** 使用当前运行关卡表覆盖四十个地贴，避免只在人工小图上宣称改善。 */
  () => {
    const definition = createDefaultLevelDefinition();

    const pads = [
      ...definition.stages.map(
        /** 建造节点保留实际稳定 ID。 */
        (pad) => ({ ...pad, key: pad.id }),
      ),
      ...definition.jobs.map(
        /** 招聘前置可与建造混连，但不能丢失招聘命名空间。 */
        (pad) => ({ ...pad, key: `job:${pad.id}` }),
      ),
    ];

    const input = {
      nodes: pads.map(
        /** 使用面板真实卡片尺寸验证走线和间距。 */
        (pad) => ({ key: pad.key, width: 204, height: 104 }),
      ),
      edges: pads.flatMap(
        /** 原版全部前置直接转成图边，不为测试裁掉难画的长支线。 */
        (pad) =>
          pad.requires.map(
            /** 同一目标的每条条件边都保留实际来源。 */
            (from, index) => ({ id: `${pad.key}:${index}`, from, to: pad.key, kind: 'all' }),
          ),
      ),
    };

    const before = JSON.stringify(input);
    const result = diagram.autoLayoutDiagram(input);

    assert.equal(result.nodes.length, 40);
    assert.equal(result.edges.length, 39);
    assert.equal(result.crossings, 0);
    assertNoOverlaps(result.nodes);
    assertRouted(result);
    assert.equal(JSON.stringify(input), before);
    assert.deepEqual(diagram.autoLayoutDiagram(input), result);
  },
);

test(
  '分叉汇合图按层展开且重复自动排列完全确定',
  /** 菱形汇合不是树，通用重心排序与正交路由仍须正确处理。 */
  () => {
    const input = graph(
      ['A', 'B', 'C', 'D'],
      [
        ['A', 'B'],
        ['A', 'C'],
        ['B', 'D'],
        ['C', 'D'],
      ],
    );

    const result = diagram.autoLayoutDiagram(input);

    assert.equal(result.crossings, 0);
    assert.equal(result.nodes[0].width, 220);
    assert.equal(result.nodes[0].height, 100);
    assert(result.nodes[0].x < result.nodes[1].x);
    assert(result.nodes[1].x < result.nodes[3].x);
    assert.deepEqual(diagram.autoLayoutDiagram(input), result);
    assertNoOverlaps(result.nodes);
    assertRouted(result);
  },
);

test(
  '合法 OR 侧循环、自环与独立节点都能有限完成并避开卡片',
  /** 排布通过强连通分量处理回边，不把图形布局当作解锁条件校验。 */
  () => {
    const input = graph(
      ['root', 'choice', 'cycle', 'end', 'isolated', 'self'],
      [
        ['root', 'choice'],
        ['choice', 'cycle'],
        ['cycle', 'choice'],
        ['cycle', 'end'],
        ['self', 'self'],
      ],
    );

    input.edges[2].kind = 'any';
    const result = diagram.autoLayoutDiagram(input);

    assert.equal(result.nodes.length, input.nodes.length);
    assert.equal(result.edges[2].kind, 'any');
    assert(Number.isInteger(result.crossings) && result.crossings >= 0);
    assertNoOverlaps(result.nodes);
    assertRouted(result);
  },
);

test(
  '人工移动只重算路线，挡在中间的节点不被穿过也不被自动移动',
  /** 端点水平对齐时直线会穿过障碍，路由必须真实绕行。 */
  () => {
    const input = {
      nodes: [
        { key: 'A', x: 40, y: 100 },
        { key: 'B', x: 700, y: 100 },
        { key: 'blocker', x: 350, y: 85, width: 180, height: 160 },
      ],
      edges: [{ id: 'A|B|any', from: 'A', to: 'B', kind: 'any' }],
    };

    const result = diagram.routeDiagram(input);

    assert.deepEqual(
      result.nodes.map(
        /** 人工坐标必须逐项保留，不能以消交叉为由改动布局。 */
        ({ key, x, y }) => ({ key, x, y }),
      ),
      input.nodes.map(
        /** 尺寸缺省值不属于用户人工位置，因此只比较身份与坐标。 */
        ({ key, x, y }) => ({ key, x, y }),
      ),
    );

    assert(result.edges[0].points.length >= 4);
    assert.equal(result.edges[0].id, 'A|B|any');
    assertRouted(result);
    const moved = JSON.parse(JSON.stringify(input));

    moved.nodes[1].y = 400;
    const rerouted = diagram.routeDiagram(moved);

    assert.notEqual(rerouted.edges[0].path, result.edges[0].path);
    assert.equal(rerouted.nodes[1].y, 400);
    assertRouted(rerouted);
  },
);

test(
  '非平面图透明返回实际交叉数而不伪称所有图都能零交叉',
  /** 完全二分图无法总能平面嵌入，输出真实非零计数供界面提示。 */
  () => {
    const input = graph(['A', 'B', 'C', 'X', 'Y', 'Z'], []);

    input.edges = ['A', 'B', 'C'].flatMap(
      /** 每个左侧节点都连接右侧全部三个节点，形成真实非平面关系。 */
      (from) =>
        ['X', 'Y', 'Z'].map(
          /** 每条边有独立 ID，不能合并为一条线逃避交叉统计。 */
          (to) => ({ id: `${from}-${to}`, from, to }),
        ),
    );

    const result = diagram.autoLayoutDiagram(input);

    assert(result.crossings > 0);
    assertRouted(result);
    assertNoOverlaps(result.nodes);
  },
);

test(
  '可变尺寸与空图保持有效，人工重叠时保留节点而不交付穿卡片假连线',
  /** 无法避障的人工位置可以继续编辑，空路径明确表示该边未能路由。 */
  () => {
    assert.deepEqual(diagram.autoLayoutDiagram({ nodes: [], edges: [] }), {
      nodes: [],
      edges: [],
      width: 480,
      height: 320,
      crossings: 0,
    });

    const input = graph(
      ['wide', 'small', 'tall'],
      [
        ['wide', 'small'],
        ['wide', 'tall'],
      ],
    );

    Object.assign(input.nodes[0], { width: 370, height: 140 });
    Object.assign(input.nodes[2], { width: 190, height: 230 });
    const result = diagram.autoLayoutDiagram(input);

    assertNoOverlaps(result.nodes);
    assertRouted(result);
    assert.equal(result.nodes[0].width, 370);
    assert.equal(result.nodes[2].height, 230);

    const overlapping = diagram.routeDiagram({
      nodes: [
        { key: 'A', x: 0, y: 0 },
        { key: 'B', x: 100, y: 0 },
      ],
      edges: [{ id: 'overlap', from: 'A', to: 'B' }],
    });

    assert.equal(overlapping.nodes[1].x, 100);
    assert.deepEqual(overlapping.edges[0].points, []);
    assert.equal(overlapping.edges[0].path, '');

    const narrow = diagram.routeDiagram({
      nodes: [
        { key: 'A', x: 0, y: 0 },
        { key: 'B', x: 230, y: 0 },
      ],
      edges: [{ id: 'narrow', from: 'A', to: 'B' }],
    });

    assertRouted(narrow);
  },
);
