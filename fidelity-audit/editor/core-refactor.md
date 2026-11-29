# 纯模拟模块与可编辑关卡定义

2026-11-29。本轮将原始Game的大段布局数据和行为拆离；不改APK默认经营节奏。所有新增核心模块均不导入 `cc`，可直接用Node运行，不依赖Editor。

## 模块职责

| 文件 | 职责 |
|---|---|
| `Game.ts` | 状态所有权、系统装配、固定更新顺序；保留现有公开及underscore兼容API |
| `level/LevelDefaults.ts` | 原APK默认商品、参数、34地贴、6岗位、31设施、原槽位、出生/出口/镜头/导航边界数据 |
| `level/LevelDefinition.ts` | 关卡数据契约、默认解析、完整设施矩阵delta、引用与循环校验 |
| `ai/CustomerAI.ts` | 顾客名额、订单、占位、购物、耐心、收银队列 |
| `ai/WorkerAI.ts` | 员工选任务、寻路、批量取货、逐件送货、收银在岗状态 |
| `simulation/CheckoutSystem.ts` | 原生6阶段结账、LIFO装箱、付款与落钱时点 |
| `simulation/ProductionSystem.ts` | 田块恢复、输入消耗、机器/动物生产 |
| `simulation/Navigation.ts` | 导航障碍、网格A*、扫掠圆碰撞、角色路径跟随 |
| `simulation/CashSystem.ts` | 初始现金、纸钞槽位、拾款触发与事件 |
| `simulation/PlayerInteractionSystem.ts` | 玩家移动输入、近场交互优先级、逐件采集/投料/补货 |
| `progression/UnlockSystem.ts` | 依赖、地贴投币、雇佣、升级调用、目标提示 |
| `simulation/PersistenceSystem.ts` | 动态存档、当前关卡静态数据重建、布局变更后的任务/路径重绑 |
| `simulation/SimulationTypes.ts` / `SimulationMath.ts` | 引擎无关领域类型与几何小函数 |

现有Renderer/HUD/测试仍可使用 `Game`，包括 `_pay`、`_walk` 等已存在的兼容入口；业务规则由对应系统实现。代码已统一格式化，核心没有tsnocheck。

## 关卡数据语义

入口：`new Game({ levelDefinition })`。不传时保持原APK首关。`createDefaultLevelDefinition()`返回可JSON序列化的默认定义，`resolveLevelDefinition()`生成独立运行副本。

- 数组（stages/jobs/stations/spawns/exits/populationSlots）完整替换；缺失则使用默认数组。已知station id可只提供局部字段补齐默认。
- 每块地贴的 `requires` 是地贴id或 `job:<id>`；`stations` 可绑定任意已有设施，不要求地贴id等于设施id。
- `initialUnlockedStages`定义初始激活；`completionStageId`可指定自定义关卡终点。
- 员工招聘地贴和员工 `spawnPoint` 分开。固定收银若出生在远处，按原NavMesh速度9先走到岗位，到岗前不隔空服务。
- `facilityTransforms[stationId]`是列主序Cocos render-world原位置→编辑位置delta矩阵。逻辑坐标用 `(x,y,-z)` 进出矩阵；设施交互点、顾客/队列/库存/现金槽和拾款区域统一变换，原位旋转和缩放均可用。Renderer对原资源使用同一delta，角色使用已解析的模拟坐标，避免二次变换。
- 只改station.x/z时，未单独改写的默认交互点和槽自动平移。`transformsApplied`防止已解析数据再次应用delta。
- 纸钞层叠沿变换后的 `cashStackStep`，不强制沿原世界Y；拾款区域使用变换后的有限凸多边形。
- 玩家、顾客、员工出生点可保留可选Y；行走与寻路仍是原重建中的XZ平面系统。旋转设施的碰撞使用经过槽位安全间隙约束的轴对齐投影近似，并非新建3D NavMesh。

## 存档

存档保留钱、背包、库存、生产进度、升级等级、已解锁/招聘与结账状态。设施静态位置、槽、尺寸及地贴成本/依赖来自当前definition。

布局签名相同则保留默认行为；布局变化后为顾客与员工重算路径、送货目标，避免在旧坐标隔空操作。设施激活按当前 `stage.stations` 关联重建。初始现金按剩余id使用当前作者位置。旧已投款高于新成本时remaining夹为0，站回地贴即可完成，无额外扣币。未知引用和依赖环会报出具体错误。

## 验证

- 57项核心相关回归通过；具体数量与源文件哈希见 `core-refactor-validation.json`。
- `test-level-definition.mjs` 9项直接消费真实Editor导出的修改前/后定义，覆盖地贴依赖和成本、设施旋转后实际补货、玩家/顾客/员工出生和出口、镜头、非31设施关卡、跨id激活、布局变更存档及worker任务重绑、拾款区域/纸钞轴、已投款降价、固定收银远出生点和无效依赖。
- 对重构前Game连续7200帧差分，含第2400帧存档恢复；1373条事件及42名顾客服务的所有动态状态相同，仅比较时排除新增静态metadata字段。
- 默认入口和实际Editor scene编译入口都通过无注入自然全关，结果严格一致：8029.9游戏秒、1064服务、earned8132/spent8140/wallet2、31设施/6雇员/34地贴，7商品均补货、路径超时0。主任务采集数据见 `natural-authored-playthrough.json`。

## 后续默认现金领取修正

上述差分/全关数字为当时快照。后续已从原GetCash独立确认并修正<=9每.1秒一张、10..20每帧一张、21+每帧两张及同帧防重。新6组现金回归和相关31个TAP项通过；本次唯一自然全关8257.7游戏秒、1008服务、earned8130/spent8140/wallet0、31/6/34、7商品全补、0路径超时。证据见 `../full-run/cash-pickup-implementation.md`、`../full-run/cash-pickup-natural-playthrough.json`。主线程追加的事件目的地yaw/rootY仅用于飞行动画；当前源文件hash追加在core-refactor-validation.json的currentFiles，历史files不覆盖。
