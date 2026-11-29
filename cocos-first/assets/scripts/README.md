# 代码职责与编辑入口

`MiniMart.ts` 组装 Creator 场景、HUD、输入与模拟。`Game.ts` 是不依赖 Cocos 的模拟入口，负责持有状态和安排每帧调用。它们不承担各系统内部实现。

| 目录 | 职责 |
| --- | --- |
| `authoring/` | Creator Inspector 配置、真实节点绑定、依赖检查、节点到纯关卡数据的编译 |
| `level/` | APK 默认关卡、设施/出生点/碰撞/前置链定义、编辑变换 |
| `ai/CustomerAI.ts` | 客流名额、订单、购物、耐心、队列目标 |
| `ai/WorkerAI.ts` | 员工任务、批量取货、配送和工作目标 |
| `simulation/` | 生产、原生收银阶段、现金、导航、玩家交互、存档迁移 |
| `progression/UnlockSystem.ts` | 建造、招聘、前置链、投币与能力升级 |
| `rendering/` | 原资源场景、角色、动画、产品、收银与现金显示 |
| `runtime/` | 相机跟随、双指缩放、横屏近景、键鼠/触摸输入、全屏、世界图标 |
| `ui/` | 原始 HUD 素材与样式；`Hud.ts` 保留界面逻辑 |
| `qa/` | 使用普通移动和靠近操作的完整经营验证，仅测试网址开启 |

`AnimationPlayback`、`CharacterPresentation`、`CheckoutPresentation`、`CashBatchGeometry` 等是可独立测试的显示算法；原资源和槽位保存在 `assets/resources/mm/`。测试在项目根目录的 `gameplay/`。

默认运行先编译 `LevelAuthoring`，再创建 `Game`，最后恢复存档。保存的是经营进度，静态布局来自当前场景。生产配置与 NPC 决策不导入 `cc`，可以独立回归。

日常修改布局不需要改代码：打开 `assets/MiniMart.scene`，参照工程根目录的 `EDITOR_GUIDE.md`。`LevelEditorBuilder` 只用于显式重建默认场景，启动时不会覆盖手工编辑。
