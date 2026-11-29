# 手机版第 1 店 Big_Store_1：原生顾客订单规则

核验对象：APK 1.89.5，`level21 / Big_Store_1`。本次仅读取原生指令与场景序列化，不修改产品源码或存档。完整机器可读规则见 `big-customer-demand-rules.json`；各断言的反汇编文件列在文末。

## 结论与实现影响

**APK 内置默认配置使首位顾客直接走程序订单。** scene21 中虽然保留 61 个旧 CustomerDemand 和 34/45/61 阈值，它们不应成为正常首店固定的前 61 单。空候选时原生才回退第 0 个旧订单，即 Tomato × 1。

`CustomerManager.SetNextCustomerDemand`（`0x2076c90`）读取的泛型配置不是猜测的 Decor 开关，而是 `RC_PatienceTimerData`。元数据使用项 `0x48db7d0` → MethodSpec 10039 → `get_Value` 方法 40159 / classInst 808 → `__Funflare.Scripts.RemoteConfigsSO.RC_PatienceTimerData`。该结构的布尔开关启用且店序号达到 `reactivePatienceStartingMart`，或者 Decor 菜单启用，均直接转 `SetProceduralDemand`。APK 默认值为 enabled=true、startingMart=1、itemWait=3 秒、itemPatience=10 秒，因此第 1 店符合条件。此结论针对 APK 内置默认配置，不声称已读取线上远端覆盖值。

## 商品候选与区域限制

`ProgressManager.GetObjectDemandAvailableList`（`0x20b7680`）要求相同 type **存在已解锁的 FactoryController 来源且存在已解锁货架**。原生没有独立检查 Section、ProduceLevel、配方数量或当前库存。Section 和地块扩建通过来源/货架的实际解锁状态间接影响候选；空货架仍可被顾客需要。

- 缓存为空或 `Time.time > expiry` 时重建，expiry 为现在 + 10 秒。
- 重建按 objectType 枚举 0～140 递增遍历并去重。
- `RegisterFactoryUnlock` 与 `RegisterShelfUnlock` 都会在另一端已解锁且 type 不重复时即时追加候选，不用等待下一次 10 秒刷新。
- 即时追加保持尾部顺序；只有完整重建重新成为枚举顺序。这会影响配额过滤中受保护的 index 0。
- 来源包括 AutoProduce、InputProduce、Animal、AutoHarvester 等 FactoryController 派生；不能把“有 recipe”当来源标准。

scene21 特别核对：Coffee9 是自动原料田；CoffeeBag20 是输入 Coffee9 的 CoffeeGrinder，不能混为自动产物。WaterBottle77 为 Plant_Water 自动来源（组件 42385）。Cola59 的 DeliveryTruck_Cola 有 `FactoryAutoHarvester` 组件 41059，确实声明 output59；早先只扫描 Produce/Animal 的 63 个组件会漏掉此继承类型。卡车生产循环与容量由 NPC 审查另行核验，本报告不推测其运输时序。

## 程序订单与需求配额

`CustomerManager.SetProceduralDemand`（`0x2075bfc`）的真实顺序如下：

1. 复制可用类型列表，记原长度 K。K=0 时直接复制旧第 0 单的 type/quantity 数组。
2. K>0 时先抽 `n=Random.Range(1,min(K,5)+1)`，即 1～5 种预定商品数。
3. 数量区间使用过滤前的 n：n=3 或 4 时每种 1～3 件，n=1、2、5 时每种 1～2 件。
4. 从候选尾部向 index 1 检查配额，**index 0 不参与过滤**。
5. 某 type 的 failedRequests 达到 6 次时，先把该 type 的 failedRequests 与 currentObjectTypeDemand 都置 0。
6. 如果该 type 当前订单计数达到 demandQuota，则移除候选并累加 failedRequests。
7. 最多抽 n 次：随机选择剩余候选中的一个，移除该 type，当前需求计数加 1，再抽该种商品数量。候选被用尽即提前结束。因此没有重复 type，但最终 type 数可少于最初 n。

数量上限存在两个指令段，必须一起读取：`0x2075d94..0x2075da4` 先令 n>=3 时上限为 4；`0x2076010..0x2076018` 再把 n==5 的上限强制改回 3。最终在 `0x20760ec` 调用整数 Random.Range（上限不包含）。只读前半段会错误地让五种商品订单每种最多 3 件。

配额统计的是“包含该 type 的订单数”，不是件数。相关 runtime enum 配额：

| type | 商品 | demandQuota |
|---:|---|---:|
| 0 | Wheat | 6 |
| 1 | Tomato | 6 |
| 2 | FlourBag | 4 |
| 3 | TomatoSauce | 4 |
| 6 | Bread | 3 |
| 7 | Pizza | 3 |
| 9 | Coffee | 6 |
| 10 | Egg | 5 |
| 12 | Milk | 5 |
| 13 | Carrot | 6 |
| 20 | CoffeeBag | 4 |
| 21 | CoffeeCup | 3 |
| 59 | Cola | 3 |
| 75 | Butter | 4 |
| 77 | WaterBottle | 5 |
| 78 | Ketchup | 4 |
| 135 | Mozzarella | 5 |

`MyObjectManager.GetDemandQuota`（`0x202abd4`）直接索引原 `myObjectList[enum]`，列表顺序来自 MyObjectManager 的 Transform 子树。**不能用 JSON 中 objectType 相等的第一行取配额**，因为废弃模板的 objectType 有重复值。`big-product-demand-quotas.json` 的 `runtimeOrderedProducts[enum]` 已按原子节点顺序恢复，并附各组件 SHA256。

## 付款、部分缺货、空手折返

`CustomerManager.CompletedDemand`（`0x2073e04`）在取箱后的付款回调调用；每个原始订单 type 需求计数减 1。`RefreshRequiredDemandCount`（`0x2026adc`）只把未满足数量改为实际取得数量，不删除 type，所以**部分缺货但成功付款仍回收全部原始 type 的订单计数**。

空手 `TurnBack` 和 `CompletedLoop` 没有调用 CompletedDemand，不应在折返时擅自清空需求计数。原生通过上述失败 6 次重置机制防止这些计数长期阻断候选。付款回收没有 max(0) 钳制；极端空候选 fallback 没有加计数但之后付款时仍会减，原生允许出现负计数。

旧脚本路径中，普通完成单推进 currentDemandIndex；help/unachievable 单不推进。unachievable 完成会减少全局未达成压力，低于 0.4 后可能将 temporaryDemandIndex 复位。这些旧阈值应保留历史 Store 行为，但不应覆盖 Big 默认程序订单分支。

## 购物顺序与选架

`MatCustomer.GetNextObjectTypeDemand`（`0x20266b4`）严格读取订单 `objectTypeList[currentDemandIndex]`；不随机挑剩余商品。对当前 type，货架筛选要求类型相同且 isUnlocked。

有多个可用货架且库存不全相等时，`RequestShelfWithTheMostItems` → `GetShelfWithTheMostItems` 选择 `shelf.storage.Count` 最多的架。只有一个架或库存全相等时，默认 `forCPIVideo=false` 的普通路径选择原序列化列表中的首个匹配且已解锁的架。库存参与目的地优先级，但不参与商品是否可出现在订单中的资格判断。

## 证据文件

- `big-demand-activation-proof.json`：泛型 MethodSpec 解析链、默认远端配置和原生 SHA256。
- `big-customer-demand-selection-native.txt`：SetProceduralDemand、SetNextCustomerDemand 全部指令。
- `big-demand-native.txt`：程序切换、需求完成、候选缓存、工厂来源判断与更新。
- `big-factory-register-native.txt`、`big-shelf-register-native.txt`：双端即时注册。
- `big-demand-completion-native.txt`：空手折返、循环完成、已收商品数量同步。
- `big-shelf-choice-native.txt`：订单顺序、选架、库存比较、type/unlocked 筛选 lambda。
- `big-product-demand-quotas.json`、`big-product-quota-native.txt`：141 个商品原字段、runtime 顺序及 GetDemandQuota。
- `big-legacy-authored-demands.json`：scene21 原 61 单，首单 Tomato × 1。

尚未核验线上 RemoteConfig 实际覆盖值；CPI 视频模式的选架覆盖不属于本次默认游戏分支。其余列出的普通订单规则均有原生或序列化证据，不以视频节奏反推参数。
