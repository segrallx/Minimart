# 还原场景命名与入口

Creator 场景统一保存在 `cocos-first/assets/scenes/`，采用 `Store{两位店号}_{版本}` 命名。
店号与场景版本分开表达，避免把同一个第1店的两种布局误认为第1关和第2关。

| 场景 | 来源与用途 | 网页入口 | 数据根 |
| --- | --- | --- | --- |
| `Store01_Classic.scene` | 原 `Store` 普通店，保留本项目现有还原 | `/?scene=store01-classic` | `mm` |
| `Store01_Big.scene` | APK 默认选关会进入的 `Big_Store_1` 大店版 | `/?scene=store01-big` | `mm/big-store1` |

原普通店场景的 UUID 和正式存档键保持不变；重命名不清空现有进度。
大店版使用独立正式存档、QA 存档和 QA 轨迹键。切换场景只保存和读取各自进度。
无 `scene` 参数时保留普通店入口；在 Editor 直接打开大店场景预览时，不会自动跳回普通店。

唯一入口表位于 `assets/scripts/level/SceneCatalog.ts`。设置菜单读取该表显示“还原场景”，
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
