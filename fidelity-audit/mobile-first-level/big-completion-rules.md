# Big 首店完成、建设 100% 与下一店入口

核验对象：原 APK 1.89.5，`level21 / Big_Store_1`。只读原生、场景组件和已过滤 RC 配置，没有修改游戏源码、MuMu UI 或用户存档。

## 可供实现的确定规则

**原商店完成事件由支付 `Mat_Activate_Mat_NextMart` 并激活 `Mat_NextMart` 触发，不要求建设进度先达到 100%。** `completionStageId` 应绑定组件 40707 对应的稳定 stage ID，不能沿用旧首店字符串，也不能拿最后一个数组元素代替。

| 项目 | 原值 |
| --- | --- |
| 激活地贴 | `Mat_Activate_Mat_NextMart`，组件 40707，GO 10294，Transform 17151 |
| 位置路径 | `/BigMart01/Section_4/S4_Expansion_2/mat_activates/Mat_Activate_Mat_NextMart` |
| 真实运行时成本 | Cash 2000（RC sourceIndex 32；APK fallback 占位价为 4） |
| 区域门槛 | section 4 / expansion 2，即 Cafe Level 2 |
| 单独完成检查列表 | 空；不含“所有 124 张地贴”的检查 |
| 使该地贴出现的上游 | `Mat_Activate_S4_Expansion_1`，RC sourceIndex 92 |
| 激活目标 | `Mat_NextMart`，`MatNextStore` 组件 39514，GO 1340，Transform 14971 |
| 下一店入口交互计时 | 原序列化 `timer=1.5` 秒 |

Cafe Level 1 扩地可先激活这张地贴，但它仍受 Cafe Level 2 锁，不能提前付款。`MatNextStore.ActivateObject @0x208c9b4` 在 `0x208cc98` 调用 `SendMartCompleteEvent`；后者取实际所属场景名和 `TotalMartTime`，最终在 `0x208d000` 调用 `MartCompletionHistoryManager.SetCompleteMart`。这里没有读取 `GetCompletionRate` 或要求 100%。

## 建设百分比的原生分母是 124

`ProgressManager.Start @0x20b6cc8` 的收集方式不是按 RC 总条目数计算：

1. 先取自身子树的 `GetComponentsInChildren<MatActivateController>(true)`。
2. 若为空，再取全场景 `FindObjectsOfType<MatActivateController>(true)`。
3. fallback 只保留 `GetComponentInParent<GameManager>() == null` 的地贴。

泛型类型和过滤谓词已解码到 `big-completion-generic-symbols.json`；过滤 lambda 的原生地址是 `0x20b8968`。

scene21 的 ProgressManager 在 `/PROGRESS MANAGER`，其子树没有上述地贴，因此走 fallback。全场景有 141 张：124 张现金地贴在 `/BigMart01/...`，17 张 CityMap 地贴在 `/CORE/GameManager/Map...`，后者被 GameManager 祖先过滤。**所以加载时权威重算集合为 124 张，包含招聘与下一店激活地贴，不包含工厂升级级数、库存或 CityMap 付款。**

`CheckPlayerProgress @0x20b6bb8` 的分母是该集合长度，分子逐项累加 `isCompletedAndShouldBeTurnedOff (+0xd9)`；`UpdateCompletionRate(total, completed)` 对虚拟首店写 `mart1CompletionMax (+0x38c)` 和 `mart1Completion (+0x3e4)`。`GetCompletionRate(1) @0x209f9d0` 返回 `min(completed / total, 1)`。首店百分比记录路径使用 `floor(rate * 100)`。

因此存档 `mart1Completion=16` 表示完成 16 项，不是完成 16%；PM 的 `currentLevel`、`currentMatUnlockLevel`、`lastMatActivateUnlockedIndex` 也不能代替这个分母。124 个保留组件与 17 个排除组件完整列于 JSON。

## CityMap 不是本轮现金通关条件

17 张 CityMap 的原 `objectType=120 (BluePrint)`，不是 `11 (Cash)`。它们不在上述权威建设集合，也不是 `MatNextStore` 激活或下一场景加载所要求的检查项。可将其作为单独城市功能；本轮首店可玩闭环不需要把这 17 项做成地面现金付款。

必须保留一个原生边界：CityMap 继承 `MatActivateController.AfterReceiveInput`，完成时也会走 `PM.NextLevel`。该函数调用 `PlayerHuman.IncreaseNumberOfProgressLevel(1,false)`，会增加当前虚拟商店的实时完成计数。因此不能从“加载时被过滤”推导“绝不改变当前会话的计数”。加载重算依据依然是 124 个完成位。这是原计数路径的边界，不应人为将 17 张加入首店分母来掩盖。

## 离开商店是后续独立动作

入口已激活后，踩入口计时 1.5 秒或确认下一店菜单会进入 `MatNextStore.FillUpCompleted @0x208d134`。首次 SagaMap 功能分支可先打开地图；普通分支让玩家消失、播放车辆离开动画，回调 `b__20_2 @0x208d670` 调 `CanvasManager.GoToNextMart @0x206ad70`，再根据 `RC_MartOrder` 当前商店索引选择下一项并加载。

这条路径没有 CityMap 17 项全部支付的条件。原“商店完成事件”“下一店入口已开放”“实际离店切场景”和“建设 100%”应分别表达；若产品只用一个完成标记，应采用原商店完成事件对应的 2000 现金地贴。

原生与机器证据见 `big-completion-rules.json`、`big-completion-progress-native.txt`、`big-completion-start-native.txt`、`big-completion-increment-native.txt`、`big-completion-rate-native.txt`，以及独立的 `big-completion-citymap.md/.json`。
