# Big_Store_1 商品与生产表现资源核验

来源：APK 1.89.5 的 `level21`、真实生产/货架组件及原 Addressables。
实际商品集合与 `scene21-business-components.json` 的生产输入、输出及含继承类的货架字段逐项相等。

## 商品清单

| 运行时 ID | 原枚举 | 原网格名 | 顶点 | 三角形 | 原 Sprite |
| --- | ---: | --- | ---: | ---: | --- |
| `tomato` | 1 | `veg_Tomato` | 47 | 68 | `tomatoIcon` |
| `wheat` | 0 | `veg_Wheat` | 38 | 52 | `wheatIcon` |
| `egg` | 10 | `egg` | 114 | 224 | `eggIcon` |
| `milk` | 12 | `milk` | 94 | 48 | `milkIcon` |
| `sauce` | 3 | `tomatoSauce` | 113 | 102 | `tomatoSauceIcon` |
| `flour` | 2 | `flourBag` | 152 | 200 | `flourBagIcon` |
| `bread` | 6 | `bread` | 106 | 92 | `breadIcon` |
| `pizza` | 7 | `pizzaSlice` | 89 | 132 | `pizzaSliceIcon` |
| `coffee` | 9 | `coffeeBean` | 256 | 226 | `coffeeBeanIcon` |
| `carrot` | 13 | `veg_Carrot` | 70 | 124 | `carrotIcon` |
| `coffeeBag` | 20 | `coffeeBag` | 110 | 80 | `coffeeBagIcon` |
| `coffeeCup` | 21 | `coffeeCup` | 146 | 144 | `coffeeCupIcon` |
| `butter` | 75 | `butterBlock` | 56 | 36 | `butterIcon` |
| `waterBottle` | 77 | `waterBottle` | 178 | 188 | `waterIcon` |
| `ketchup` | 78 | `ketchup` | 138 | 162 | `ketchupIcon` |
| `mozzarella` | 135 | `Mozzerella_Input` | 98 | 192 | `mozzerella_input` |
| `cola` | 59 | `cola` | 220 | 246 | `colaIcon` |

17 类商品均使用原始局部顶点、法线、UV、三角形及原调色板；未平移重心或调整尺寸。
新商品按原子网格绑定材质，资源缺失时会明确报错。普通旧店继续沿用原 `mm/` 资源分支。

## 生产与结账

- 63 个真实生产 Animator，另含原配送车双 Animator，逐一保存原设施世界姿态、完整来源路径及 `stationId`。
- 依据各 AnimatorController 的实际片段导出 `idleClip` / `workClip`。
- 胡萝卜为 `Plant_Root_*`，黄油机为 `Machine_ButterChurner_*`，咖啡磨为 `CoffeeGrinder_*`。
- 水泵工作为 `waterPump_Work`，奶酪机为 `machine_work`；奶酪机空闲原时长为 0，仅一帧。
- 水泵控制器复用 `Plant_Idle` 的九条植物轨道，无对应水泵骨骼，空闲保留原静止姿态。
- 保留 5 个收银台 `boxTransformSlot` 的真实世界位置与完整旋转，共用原打包箱网格。
- 双原料机器按导出的 `productId` / `objectType` 选择各自输入槽；货物飞行共用同一选择规则。

配送车按原半秒延迟、两秒车程和 InCirc/OutCirc 曲线移动，生产时隐藏，返程显露。
新版车身使用 Animator 31433，旧货槽保留 Animator 31537 的空闲姿态；原初始化没有重挂货槽父级。
回程车身动画沿用控制器 `MoveBackward` 的 -10 播放速率和 0.25 秒过渡。
18 个车厢原槽位独立于路边可取库存显示。

## 核验与复现

运行脚本按顺序：

```sh
python3 scripts/inspect_big_product_registry.py
python3 scripts/export_big_products.py
python3 character-tools/export_big_props.py
python3 character-tools/export_big_checkout_anchors.py
python3 scripts/audit_big_render_resources.py
```

`resource-audit.json` 保存每种商品的 Mesh/Sprite PathID、每台生产设施的动作绑定及资源哈希。
审计检查所有产品顶点、法线、UV、索引和材质，所有姿态帧坐标有限且叶路径存在于场景编排源中。
`gameplay/test-big-store-render.mjs` 覆盖新商品实例、跨分区同名设施、扩建显隐、
独立生产动作、双输入槽、五台收银取箱锚点和显式员工外观；关联回归已包含完整 Big 资源加载、车厢随车移动、原车缓动与旧店兼容。

经营价格以独立关卡定义的 APK RemoteConfig 数据为准。审计中 `serializedPrefabPrice` 仅记录原预制值。
