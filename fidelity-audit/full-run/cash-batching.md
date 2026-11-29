# 大量未拾取纸钞的渲染合并

日期：2026-11-29。仅改变SceneView渲染，不修改Game经济或现金槽位计算。

## 实测前提

主任务已实际完成全部31设施、6岗位、34个建造垫。继续经营约23游戏分钟后，存档有1679张未拾取现金。原实现每张纸钞有独立Node、body MeshRenderer和outline MeshRenderer，渲染场景共3897个models。

同机原实现120 RAF的mean16.6675ms、P95 17.6ms、P99 17.7ms，仍约60FPS。本次优化针对模型/提交负担，不能据此声称原实现已经帧率崩溃。

## 修改

- 按 `cashierId` 分组，初始纸钞单列 `initial` 组；每个原现金材质只保留一个body和一个outline MeshRenderer。
- 对每张原现金网格应用与旧独立Node相同的Y90旋转及 `[cash.x,cash.y ?? 2.45,-cash.z]` 平移。每张原UV和三角形索引保留，不减少纸钞数量，不改变层数、间距、高度。
- 原vertex colors仍按现金原局部normals计算shadedGeometry亮度，随后才旋转positions/normals；描边先按局部normal扩展.045，再施加相同刚体变换。
- 使用Uint32索引。每组顶点/索引缓冲容量按纸钞数量的2幂增长，新增现金未超过容量时复用Mesh/Node/缓冲；减少现金不缩容重分配。
- 每帧只比较ID、数量、x/y/z的标量快照；age等非绘制字段变化不上传网格。拾取导致原槽位重排时更新位置/索引绘制范围与包围盒。
- 组消失或SceneView销毁时，先解除MR mesh引用，再销毁动态Mesh和节点。

1679张现金分两台收银、每张原网格164顶点时，单组可超过65535顶点，已走Uint32路径。预期现金模型由3358降为4；最终浏览器实测由主任务记录，不能以理论数量代替实际结果。

## 验证

`node --test gameplay/test-cash-batch.mjs`：3项通过。

1. 新档原10张纸钞的全部顶点、UV、法线和原局部亮度逐项一致。
2. 将1679张纸钞交给原Game._cashSlotLayout排位，合并后的body和outline每个顶点与原逐钞变换一致；Uint32最高索引超过65535且没有回绕；联合包围盒高度与原布局一致。
3. age变化不触发布局失效；取走一张并调用原槽位重排后正确失效、更新几何及索引绘制数量，同时Float32/Uint32缓冲身份保持。

`node gameplay/test-puff-pool.cjs`：SceneView TypeScript转译仍通过，原尘粒复用测试通过。

测试顶点比较容差0.00015世界单位，仅容纳Float32最终位置存储误差；没有修改游戏坐标。
