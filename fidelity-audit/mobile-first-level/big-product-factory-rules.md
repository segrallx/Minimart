# Big_Store_1 商品、生产和升级规则核验

范围：APK 1.89.5 的 level21（手机版首店）及真实运行时经营 RC。此报告不含玩家个人进度数据。

## 商品售价

17 种可售商品，其中 16 种由普通农田/工厂生产，Cola 由专属货车供应。不能沿用旧 Store 的 7 商品目录，也不能漏掉 enum59。

| 原商品名 | enum | MyObject PathID | 单价 | 订单配额 |
| --- | ---: | ---: | ---: | ---: |
| Wheat | 0 | 38434 | 1 | 6 |
| Tomato | 1 | 38372 | 1 | 6 |
| FlourBag | 2 | 38516 | 3 | 4 |
| TomatoSauce | 3 | 38504 | 3 | 4 |
| Bread | 6 | 38422 | 5 | 3 |
| Pizza | 7 | 38473 | 5 | 3 |
| Coffee | 9 | 38419 | 1 | 6 |
| Egg | 10 | 38489 | 2 | 5 |
| Milk | 12 | 38486 | 2 | 5 |
| Carrot | 13 | 38453 | 1 | 6 |
| CoffeeBag | 20 | 38314 | 3 | 4 |
| CoffeeCup | 21 | 38425 | 5 | 3 |
| Cola | 59 | 42620 | 6 | 3 |
| Butter | 75 | 41877 | 3 | 4 |
| WaterBottle | 77 | 43520 | 2 | 5 |
| Ketchup | 78 | 39240 | 3 | 4 |
| Mozzarella | 135 | 39226 | 2 | 5 |

价格来自专属 `RC_ItemPrices_Big_Store_1`，asset `36252e3dd7d6a484e816fdec5810057c`、PathID1、remote key `rc_item_prices_big_store_1`。ItemPricesAdjuster37696 → Holder_RC_ItemPrices → 此关卡配置的链路见 `item-price-source-chain.json`；完整表见 `item-price-configs.json`。运行时经营缓存无本关 ItemPrices 覆盖，因此采用 APK 专属表。

RC 的 TryFind 按 enum 取首项；不能用后续同 enum 的 Cheese/Cacao/Coupon 等重复对象替换最早原商品。

## 工厂周期、配方和费用

以下为 16 个非自动输入工厂及 1 个货车。费用是生效运行时 RC 中首次匹配 matName 的激活费用，同时作为该 owner 升级计价基数；不是原 APK 地贴统一占位费用 4。

| 原设施名 / 组件 PathID | 输入（每产出1件各消耗1） | 产出 | 基础秒数 | 激活/升级基价 |
| --- | --- | --- | ---: | ---: |
| Machine_ButterChurner / 39023 | 12 | 75 | 4.3000002 | 480 |
| Machine_Oven_Tabletop / 39402 | 2 + 10 | 6 | 5 | 320 |
| Animal_Chicken / 39439 | 1 | 10 | 2.5 | 15 |
| Machine_KetchupMaker / 39967 | 1 | 78 | 5 | 180 |
| Animal_Chicken4 / 39972 | 1 | 10 | 2.5 | 80 |
| Animal_Chicken3 / 39973 | 1 | 10 | 2.5 | 60 |
| Animal_Chicken2 / 39974 | 1 | 10 | 2.5 | 40 |
| Machine_LatteMachine / 40146 | 12 + 20 | 21 | 5 | 1300 |
| Machine_CoffeeGrinder / 40171 | 9 | 20 | 4 | 1100 |
| Machine_PizzaOven / 40455 | 2 + 3 | 7 | 5 | 700 |
| DeliveryTruck_Cola / 41059 | 无（专属货车） | 59 | 20 | 580 |
| Animal_Cow / 41954 | 0 | 12 | 3 | 60 |
| Animal_Cow03 / 41957 | 0 | 12 | 3 | 100 |
| Animal_Cow02 / 41959 | 0 | 12 | 3 | 80 |
| Machine_WheatMill / 42437 | 0 | 2 | 4 | 230 |
| Machine_Mozzarella / 42444 | 12 | 135 | 4 | 420 |
| Machine_Blender / 43500 | 1 | 3 | 4 | 280 |

自动输出保持各 owner 原值：番茄1.2000000477秒/容量3；小麦2秒/1；咖啡豆2.5秒/2；胡萝卜1.5秒/1；水3.0999999046秒/4。JSON 保留全部47个自动产物组件的原名、完整场景路径与 PathID。Plant_Coffee9 / 42365、Plant_Coffee10 / 42348 未在生效 RC 发现激活引用，保留并标为无对应激活费用，不臆造为可达节点。

普通机器 stack level0/1/2 容量由 native 直接设为4/6/8；动物读取 owner.inputAndOutputLimitList，本关全部[4,6,8]。牛 serialized raw6 在初始化更新时被 level0 的4覆盖。两种输入的工厂对每种原料都使用同一上限，输出上限也相同。若 factoryStackMultiplier>0，原生另加 floor(limit×multiplier)，本关此字段全部0。

普通非自动工厂 speed level0..4 倍率为 float32 的1/1.2/1.4/1.6/1.8，实际周期 float32(baseDuration / multiplier)。JSON 已列出每个 owner 的逐级结果。

## 升级价格

工厂容量价格系数1.6/2.2；工厂速度1.8/2.1/2.4/3；运货员工容量1.2/1.5/1.8；员工速度1.4/1.7/2。必须采用 ceil(float32(float32(RC baseCost)×float32(factor)))，不能先使用十进制乘法后取整。每个 owner 的逐级价格见 JSON。固定收银员只计雇佣费用，没有运货容量/速度升级。

| 原员工名 / 组件 PathID | 生效雇佣费/升级基价 |
| --- | ---: |
| _Worker_Chef1_Section_4 / 38282 | 1500 |
| _Worker_Chef2_Section_2 / 38283 | 200 |
| _Worker_Chef4_Section_2 / 38284 | 260 |
| _Worker_Chef1_Section_3 / 38285 | 630 |
| _Worker_Chef1_Section_2 / 38286 | 170 |
| _Worker_Chef3_Section_2 / 38287 | 230 |
| _Worker_Chef2_Section_3 / 38288 | 650 |
| _Worker_Farmer3_Section_1 / 38289 | 150 |
| _Worker_Farmer1_Section_4 / 38290 | 1400 |
| _Worker_Farmer2_Section_1 / 38291 | 100 |
| _Worker_Farmer1_Section_1 / 38292 | 50 |
| _Worker_Shelf2_Section_2 / 38293 | 170 |
| _Worker_Shelf4_Section_2 / 38294 | 220 |
| _Worker_Shelf1_Section_4 / 38295 | 1200 |
| _Worker_Shelf3_Section_2 / 38296 | 200 |
| _Worker_Shelf3_Section_1 / 38297 | 80 |
| _Worker_Shelf1_Section_2 / 38298 | 150 |
| _Worker_Shelf2_Section_1 / 38299 | 50 |
| _Worker_Shelf2_Section_4 / 38300 | 1300 |
| _Worker_Shelf1_Section_3 / 38301 | 950 |
| _Worker_Shelf2_Section_3 / 38302 | 1000 |
| _Worker_Shelf_Section_1 / 38303 | 30 |
| _Worker_Cashier2_Section_1 / 42615 | 120 |
| _Worker_Cashier3_Section_2 / 42616 | 500 |
| _Worker_Cashier5_Section_4 / 42617 | 900 |
| _Worker_Cashier4_Section_3 / 42618 | 600 |
| _Worker_Cashier_Section_1 / 44068 | 10 |

玩家 component38265 的 serialized stackUpgradePrice=[15,50,250,999]、rankRequirementForUpgrade=[0,2,4,6]。CalculateStackUpgradePrice 读取该关 serialized 数组，不是硬编码的跨关常量。

## 货车专属循环

DeliveryTruck_Cola41059 / FactoryAutoHarvester：路边容量4/6/8，车内货量8/10/12。每轮不扣钱、无原料。首次激活时车内为空，保持1秒后释放首次 hold；此1秒同时计入生产时钟。空车触发出车，移动2秒并有0.5秒延迟；出车完成一次装满车货。生产时钟20秒（速度升级后除以原倍率，含出车阶段）到达后触发回程2秒并延迟0.5秒，回程完成开始每0.2秒转移1件到路边。

路边满时暂停卸货，不溢出；玩家或员工取货后重启卸货。车内空后再次出发，允许路边仍有库存。速度升级只改20秒生产时钟，出/回程与卸货间隔保持固定。初轮相对已激活 Update 的第一件约22.7秒，另有帧调度误差。完整字段和转移条件见 `cola-truck-rules.json`，不可近似成“20秒生成1件”。

## 售价增长结论与证据边界

普通工厂升级不会提高单件售价。MyObject.GetRewardAmount0x2029210 和 MyObjectManager.GetObjectPrize0x202af34 读取 MyObject+0x60；MatCustomer.CalculateRewardAmount0x2025b60 按商品类型计算 ceil(unitPrice×quantity) 并累加。FactoryController.UpgradeFactory0x207bf0c 增加工厂等级与玩家 progress、触发镜头/表现/保存，派生类随后更新容量，没有改写商品奖励字段。普通 CustomerAgentController.GetMultiplierReward0x2071220 恒为1。

以上不等于取消 Prestige、特殊顾客或活动/广告收益路径。它们与普通工厂升一级涨单价是不同机制；Prestige 由主审查代理单独核验。本文件不对未跟踪的奖励分支作推断。

## 可复核资料

- `big-product-factory-rules.json`：17商品、64原生产组件、27员工逐一 join。
- `factory-level-price-native.txt`、`factory-upgrade-sale-flow-native.txt`、`sale-multiplier-native.txt`：容量、升级与普通结算。
- `cola-truck-native.txt`、`cola-truck-cycle-native.txt`、`cola-truck-symbols.json`：货车容量及整个循环。
- `scene21-business-components.json`、`big-store1-effective-progression.json`、`item-price-configs.json`：业务源数据；本 JSON sources 保留其 SHA256。
