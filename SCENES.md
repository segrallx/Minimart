# 还原场景命名与入口

Creator 场景统一保存在 `cocos-first/assets/scenes/`，采用 `Store{两位店号}_{版本}` 命名。
店号与场景版本分开表达，避免把同一个第1店的两种布局误认为第1关和第2关。

| 场景 | 来源与用途 | 网页入口 | 数据根 |
| --- | --- | --- | --- |
| `Store01_Classic.scene` | 原 `Store` 普通店，保留本项目现有还原 | `/?scene=store01-classic` | `mm` |
| `Store01_Big.scene` | APK 默认选关会进入的 `Big_Store_1` 大店版 | `/?scene=store01-big` | `mm/big-store1` |
| `Store03_Portrait.scene` | 竖屏，原常规超市 03（`Store_3 / level3`） | `/?scene=store03-portrait` | `mm/store03` |
| `Store13_Cross.scene` | 十字超市，原常规超市 13（`Store_13 / level18`） | `/?scene=store13-cross` | `mm/store13` |

原普通店场景的 UUID 和正式存档键保持不变；重命名不清空现有进度。
大店版使用独立正式存档、QA 存档和 QA 轨迹键。切换场景只保存和读取各自进度。
无 `scene` 参数时保留普通店入口；在 Editor 直接打开大店场景预览时，不会自动跳回普通店。

唯一入口表位于 `assets/scripts/level/SceneCatalog.ts`。游戏左侧的「关卡」按钮读取该表，显示可切换的版本和当前店型；设置也可打开同一个选择器。
主组件统一处理加载与存档，HUD 不再维护第二份路由逻辑。场景公用 Game、AI、生产和渲染模块，
通过 `LevelAuthoring.baseDefinition` 与 `datasetRoot` 选择各自的关卡数据和资源。

新增还原场景时：

1. 通过 Creator 新建并保存，例如 `Store02_Big.scene`；不要手工改场景 JSON 或 `.meta`。
2. 添加独立数据目录和 `level-definition.json`，为关卡设置唯一 ID。
3. 在 `LevelAuthoring` Inspector 指定基础数据、资源根和镜头，再生成可编辑模型、设施、出生点和地贴。
4. 在 `SceneCatalog.ts` 增加入口标识、名称和独立存档键；入口标识建议使用 `store02-big`。
5. 在 `build-config.json` 的场景列表中加入 Creator 实际生成的 UUID，再构建 HTML。

尚未登记的新场景在 Editor 预览时，也会按实际场景名称使用独立临时存档，
防止复制场景试做时覆盖普通店。正式发布前仍应完成入口登记与可玩验证。

大店的身份证据见 `fidelity-audit/mobile-first-level/选关与存档核对.md`。
APK 自带回退经营配置与实际加载的配置缓存分开记录；场景数据不能从存档当前建设进度反推初始状态。


「竖屏」「十字超市」分别使用原场景模型与经营组件，恢复各自的原始锁定开局：
竖屏关包含 30 项建设、5 项招聘和 7 个顾客激活槽；十字关包含 27 项建设、6 项招聘和
5 个有效顾客激活槽。传统 Mat 与新版 CSV 分支分别读取，不能混用同一套首店配置。
原订单、程序需求阈值、商品售价与配额、队列层级顺序、注视点、出入口及交互触发盒均按
各自原数据导出；不再向生产数据注入番茄库存或全开放状态。证据与覆盖边界见
[两关原版数据修正](fidelity-audit/reference-stores/原版数据修正.md)。

原版后期店共用 `PLAYER / Player.es3` 钱包；本项目各关独立存档，独立直达的原始资金为 0。
试玩可显式点击左上现金按钮补当前解锁所需资金，不改原价或静默赠资。
旧试玩档不会被自动清空；需要核验原开局时，在「关卡」或「设置」中选择「重置本关」，
完成两次确认后清理当前存档槽及轨迹，并重新载入本关，其他关卡与音频偏好保留。
两个新 Creator 场景已保存完整原生地编节点，分别绑定各自 JSON 作为基础定义；
`MiniMart` 优先编译场景内的 `LevelAuthoring`，模型不引用已有两关的坐标，存档各自独立。
在 Editor 展开 `MiniMartEntry → 关卡编辑 · Level`，可调整地形、装饰、设施父节点、
出生点、碰撞和游玩镜头，保存后预览生效。03 解锁地贴组分别保存本关的建设、招聘及原生前置引用。

所有后续关卡均须按此地编方式交付；仅有运行入口或运行时 JSON 地图不算完成。
原始 JSON 保留来源与默认值，已保存的作者节点负责后续布局调整，不在启动时重建或覆盖。
