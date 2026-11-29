# Big Store 1：扩地门槛、升级与 XP 核验

范围：原 APK 1.89.5，内置 `level21 / Big_Store_1`，只读原生和序列化审查。费用用已筛选的 MuMu 游戏 RC 配置；不包含用户存档、购买记录或账号标识。完整的 124 张地贴与 10 块扩地区域见同名 JSON。此次不修改产品源码。

## “Produce Level” 是区域扩地门槛

原代码没有名为 `ProduceLevel` 的类或生产等级数组。地贴的 `unlockSectionId` 和 `unlockExpansionLevel` 送入 `SectionCounterHelper.IsUnlocked`（`0x1fa78e4`）：

- `sectionId == 0` 或 `sectionId == 1 && expansionId == 1` 直接通过。
- 其他情况找出同一 section 中 `isUnlocked` 的 `StoreTileController` 最大 `expansionId`，达到要求才通过。
- 原场景 10 块 tile 初始全部未解锁；第一块 Produce 区域没有独立 tile，通过上述特例开放。

这与玩家 XP、机器容量等级无关。Produce / General / Pizzeria / Cafe 是原 `sectionName`。

## 地贴可见与可付款是两个状态

`MatActivateController.ActivateObject`（`0x2087278`）先检查 `matToBeCheckedList` 的全部地贴已完成，随后才将自身 `isUnlocked` 设为 true 并激活。多个上游向同一地贴发送激活事件，不代表这些上游自动构成 AND；实际 AND 只来自该检查列表。

已激活、未完成的地贴可见。若区域门槛未满足，`MatActivateNewVisual.ActivateLockedVisuals`（`0x1fc4588`）保留地贴、显示锁定外观，同时将 `DisableCashReceiving` 设为 true。原文案为 `sectionName + "\nLevel " + expansionId`。`Update` 每 1 秒重新检查区域解锁；通过后移除锁并恢复收款。地贴 OnEnable 另有 0.25 秒交互缓冲。

因此不能把所有 `available=false` 地贴隐藏，也不能让可见锁定地贴收款。124 张业务地贴只有 `Mat_Activate_CashierDesk` 初始已激活；所有运行时 RC 费用与检查列表引用均成功关联，没有缺项。

证据：`section-counter-native.txt`、`pad-availability-native.txt`、`pad-visual-section-native.txt`。

## 升级沿用共享算法，主人与基价必须重新绑定

原机器、动物、员工使用共享原生类；已审查的价格和效果算法没有 Big Mart 分支。价格采用原 float32 乘法后向上取整：

| 类型 | 各次价格倍率 |
| --- | --- |
| 员工容量 | 1.2 / 1.5 / 1.8 |
| 员工速度 | 1.4 / 1.7 / 2 |
| 工厂容量 | 1.6 / 2.2 |
| 工厂速度 | 1.8 / 2.1 / 2.4 / 3 |

基数是该主人关联激活地贴的真实解锁成本，不能沿用旧首店主人的 ID 或 APK 序列化占位价 4。员工速度各级 9/11/13/15；工厂时长除数 1/1.2/1.4/1.6/1.8。机器容量原生为 4/6/8，动物读取各主人数组，双输入设备两个输入与输出均按容量处理；货车另有车载容量与卸货状态，不能合并成普通种植。

逐主人原名、完整路径、组件 PathID、真实 RC 基价、原始时长、配方、各级容量与升级价见 `big-product-factory-rules.json`。货车见 `cola-truck-rules.json`。玩家原容量价表为 15/50/250/999，旧菜单 rank 要求为 0/2/4/6；它也不是 Produce 区域锁。

## 未发现普通经营 XP 或升级抬高单件售价

`PlayerHumanController.GetCurrentLevel`（`0x20a6938`）读取 `currentStackLevel +0x58`，不是 XP 等级。序列化确有旧 XP 阈值与 `playerXP +0x440`、`playerLevelXP +0x444` 等字段，但普通拾取、交付、收款、生产与升级路径中未找到 XP 入账；`UpdateXP` 无直接调用，检查 `0x1f00000..0x2200000` 的 ARM64 `STR W` 字段写入也没有 `+0x440` 写入。只找到 `UpdateXP` 更新 `+0x444` 的旧 UI 逻辑。

这是对所审查默认经营路径的结论，不是对所有反射、UnityEvent 或未来远程功能的绝对排除。不能因此给 Big 商品补造收入 XP 或等级锁。

原顾客结算逐商品用 `ceil(MyObjectManager.GetObjectPrize(type) * quantity)` 累加。机器容量/速度升级没有抬高 `rewardAmount` 的赋值；专属 Big Store 1 售价表与原商品序列化值一致，共 17 种，包含 Soda。`martIncomeMultiplier` 的 1/1.5/2/2.5/3 属于独立 prestige 数据与旧菜单，不是普通机器升级后的单件售价。

证据：`player-xp-and-reward-native.txt`、`player-xp-sources-native.txt`、`player-xp-field-access-native.txt`、`player-xp-store-instruction-scan.txt`、`factory-upgrade-sale-flow-native.txt`、`mart-income-multiplier-native.txt`。

## 默认 StarPath 与替代布局边界

APK 全部四套 `RC_StarPath` 的 `sceneName` 为 Store、Store_2、Store_3、Store-bigmart，默认 `IsActive` 全为 false。`MartStarPathDatabase.TryFindStarPathFor`（`0x1f98010`）精确比较实际 `SceneManager.GetActiveScene().name`，没有把 Big_Store_1 映射为 Store-bigmart。故默认 Big_Store_1 不启用这条 StarPath 规则，不能给它套入旧 Store 的星级功能锁或顾客数量。

`RC_ActionZoneRemoteConfig` 对 Big_Store_1 的原配置是 `isActive=true, useAlternateLayout=false, alternateLayoutName=""`，因此默认使用 scene21 原坐标。可读游戏外部缓存没有 ActionZone 覆盖项；此 RC 本身不使用缓存，不能把“没有读到覆盖”冒充“已读取当前进程明确 false”。

完整机器规则、核验检查与证据 SHA256 在 `big-gates-upgrades-xp.json`。全部原始用户 ES3 仍留在 `/tmp`，这里仅保存过滤后的配置与源证据。
