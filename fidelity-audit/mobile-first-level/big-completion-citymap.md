# Big_Store_1：CityMap 支付、完成度筛选与下一店入口

只读核验 APK 1.89.5 / level21；没有修改产品代码、UI 或存档。完整字段与 17 个 CityMap 垫子清单见 `big-completion-citymap.json`。

## CityMap 使用 Blueprint，17 个外部垫子不是本轮现金建造要求

scene21 的 17 个 `CityMapActivateController` 全部 `objectType=120`。MyObjectManager 原运行时 index120 是 Blueprint（组件 43621），不是现金 type11。图纸余额由 `PlayerHumanController.GetBlueprintAmount`（`0x20a0320`）读取 `+0x4ac`；`HumanDroppingBlueprints`（`0x20a712c`）生成 pooled type120、调用接收方 ReceiveBlueprints，再在 `0x20a72f4..0x20a730c` 扣同一余额字段。`CityMapActivateController.ReceiveBlueprints`（`0x202f80c`）调用基类接收并将界面更新为 `floor(currentProgress/objectTypeReq*100)%`。

17 个序列化垫子中，`Map_meta_inGame/Area1/Mart/Mat_Activate_Mart` 已标记 completed=true。其余地图装饰/建筑要求不同数量图纸；不能把 17 个组件直接当成还需要支付 17 次，更不能把它们作为额外现金垫子加入本店通关总数。

## 排除来自原生祖先筛选，不是根据 124+17 猜测

`ProgressManager.Start` 原先先在自身子树查 `GetComponentsInChildren<MatActivateController>(true)`；scene21 的 `/PROGRESS MANAGER` 子树没有店内建造垫子，因此回退全场查找。回退链为：

| usage | 原符号 |
|---|---|
| `0x48dc908` | Component.GetComponentsInChildren<MatActivateController>，MethodSpec119936 |
| `0x48d46c0` | Object.FindObjectsOfType<MatActivateController>，MethodSpec121637 |
| `0x48dc910` | ProgressManager 的 `<>c.<Start>b__114_0`，method38678 |
| `0x48d33a8` | Component.GetComponentInParent<GameManager>，MethodSpec119851 |

predicate（`0x20b8968`）的实际表达式是 `mat.GetComponentInParent<GameManager>() == null`。全部 17 个 CityMap 垫子都在 `/CORE/GameManager/...` 下，故被排除。店内 124 个位于 `/BigMart01/...`，通过筛选。因此 **CityMap 不属于权威完成度重算的分母和完成垫子集合**。这里不是按 CityMap 类名过滤，也不是靠组件数相减得到结论。精确泛型与方法定义索引已保存 `big-completion-generic-symbols.json`。

必须区分实时计数副作用：CityMap 没有 override `AfterReceiveInput`，仍继承 `MatActivateController.AfterReceiveInput`（`0x2088420`）。完成时该方法调用 `ProgressManager.NextLevelMatUnlock`（`0x2088558`）以及 `NextLevel()`（`0x20885a0`）。所以 CityMap 支付**可能通过基类事件增加当前会话的进度计数**；不能说它绝不会动分子。父审计另行核验 `IncreaseNumberOfProgressLevel` 与重载后 `CheckPlayerProgress` 的重算。此副作用不能用来把地图垫子解释成本轮必付项。

## 下一店有独立的店内解锁链

本店下一店支付垫子是组件 **40707**，`MatSpecialConditionActivateController`，路径 `/BigMart01/Section_4/S4_Expansion_2/mat_activates/Mat_Activate_Mat_NextMart`。其原场景占位价为 type11 ×4，当前有效 RC progression 的 sourceIndex32 将要求改为 **现金 2000**；应使用有效 RC 值。该支付垫子的 objectToActivateList 指向 GameObject1340，正好是组件 **39514 `MatNextStore`** 的 `/PROGRESS MANAGER/Mat_NextMart`。

这条本地引用链直接激活离店入口，已审查的 MatNextStore 方法没有“CityMap 17 垫子全部支付”的检查。Section4/扩建和特殊 Cafe2 前置由父任务单独核验，不在此用数目或路径推算。

`MatNextStore.ActivateObject`（`0x208c9b4`）会启用 collider，置 isUnlocked 与 masterIsUnlocked，调用 PlayerHumanController.UnlockVan，准备下一店 UI，并调用 SendMartCompleteEvent。后者把触发垫子与本店完成耗时写入 MartCompletionHistoryManager。也就是说，**解锁离店入口时已记录本店完成历史，真正乘车换场随后发生**。

## 踩入口与确认按钮的实际回调

- `MatUINextMart.Start`（`0x2028474`）通过 GameManager.GetNextMartName 显示目标店名称。
- `MatNextStore.ShowMenu`（`0x208d014`）创建菜单并把 matNextStore 绑定至控制器 `+0x20`。
- `MatNextMartMenucontroller.OnPressGoToNextMart`（`0x2026e0c`）调用目标对象虚表 slot16。元数据方法37842确认该 slot 是 `MatNextStore.FillUpCompleted`；之后隐藏菜单。
- 踩圈的 `MatFillUpController.Update`（`0x208afcc`）累加 timer，达到序列化 **1.5 秒**也调用相同 slot16。

`FillUpCompleted`（`0x208d134`）有首次分支：PlayerPrefs 标记未设时先写1，并读取 `get_Value<RC_ToggleSagaMap>`。若启用，先调用 `CanvasManager.OnPressMapButton`。普通离店分支隐藏玩家，车辆位移 tween 为 **1.5 秒，延迟 1 秒**；开始回调启动开车动画/声音，结束回调 `b__20_2`（`0x208d670`）调用 `CanvasManager.GoToNextMart`（`0x206ad70`）。

`GoToNextMart` 使用 `RC_MartOrder.IndexOfMartType(CanvasManager+0x860)+1`，通过 TryGetMartDataBy 取得目标并 LoadScene。下一序号缺失时尝试索引0；不是根据场景编号简单加1。上述入口方法均未扣现金或 Blueprint；实际费用由前述店内 2000 现金解锁垫子承担。

## 证据与边界

- `big-completion-citymap-native.txt`：CityMap 原生接收、进度显示、完成回调，以及菜单按钮。
- `big-completion-currency-native.txt`：Cash/Blueprint 基类接收与玩家扣 Blueprint 指令。
- `big-completion-nextmart-native.txt`：MatNextStore 全组及 PM fallback predicate。
- `big-completion-nextmart-callback-native.txt`：最终换店 callback 与 Blueprint getter。
- `big-completion-entry-timer-native.txt`：1.5 秒踩圈与 RC_MartOrder 选目标。
- `big-completion-generic-symbols.json`：泛型类型、MethodSpec、菜单/车辆 callback 和 SagaMap 配置符号。
- `big-completion-citymap-adjuster-native.txt`：CityMapAdjuster 选择地图表现与位置转换，不能据地图当前显示推定首店完成要求。

本次未读取线上配置。17 个地图垫子支付会触发基类实时进度事件，但不属于完成度重算集合；实际本轮离店条件应结合父任务的店内前置链，而不是要求完成外部地图。
