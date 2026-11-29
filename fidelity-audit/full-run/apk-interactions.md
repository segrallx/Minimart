# 首关完整试玩配套 APK 交互审查

核验日期：2026-11-29。来源：本地 `com.KisekiGames.smart` 1.89.5 原序列化资产、ARM64 `libil2cpp.so`、现有导出与本轮新反汇编。此任务没有控制浏览器；浏览器全流程验证由主任务执行。未用录像猜费用或速度。

## 已实施且可复核的差异

| 项目 | 原实现问题 | 本轮修复及 APK 证据 |
|---|---|---|
| 早期顾客永等 | 所需货架未解锁后进入 `waiting`；该状态没有耐心计时，顾客永久占满10人池。旧存档出现多名愤怒顾客在同一货架点重叠 | 将“未解锁商品”与“已解锁但槽满”分开处理。无可用货架的等待者走现有3+10秒商品耐心；已耗尽耐心且无可购商品时，保留已拿商品去收银或空手离场。活动但暂时没库存的货架仍正常等待。原 GoToNext/TurnBack/CloseAngryFacePopUp 见下文边界 |
| 等待者占位 | `_selectShelf` 一进入就释放旧货架；waiting还站在货架旁却被其他顾客当作空位 | 有实物站位的 waiting 保留占位，取得下一个目标或去收银/离场再释放。旧档无slot字段但仍处于槽中心的waiting也暂时占位 |
| 不可满足订单压力 | 未实现原包帮助订单抽取；随机尾部可以持续抽到未解锁商品 | `SetNextCustomerDemand` 在不可实现订单比例≥0.4且 `currentDemandIndex>24` 时，抽原前34个基础订单并标记帮助订单；帮助订单结账不推进正常订单完成计数。判定保留原包 tomato/egg 特殊豁免。其余商品要求工厂和货架均激活 |
| 顾客拿货频率 | 自设0.65秒 | 改为序列化 `pickupRate=0.5`；`CustomerAgentController.Update` 累加deltaTime并与0x124比较后取一件，随后清计时器。证据 `interaction-methods.txt` RVA0x207251c–0x20726cc |
| 顾客皮肤 | `random()*6`，且先前渲染未使用颜色 | `ChangeSkin` 原生按 `customerMeshList.Length` 随机（RVA0x20713d4）；原序列化长度9，改随机0…8。原UV实际渲染由角色审查任务接入 |
| 员工搬运 | 每次永远只拿1件；携带容量升级无实际效果。货架最多只补到自设10件 | 按自身容量与目的地空位装货，可在同类田块间继续收集；按实际货架容量补货。`DonePickingUp` 原生比较 carryingCount 与 carryingLimit / GetShelfRemainingSpot，厨师/饲养员也与目标输入剩余量比较 |
| 员工取放节奏 | 自设0.2秒完成一次整段工作 | 使用原序列化 `pickupRate=dropOffRate=0.019999999552965164`，逐件拿放，每次任务完成后休息原 `pauseAfterCompletingJob=0.5` 秒。每仿真帧最多处理一件，保持原Update计时重置方式 |
| 员工目标临时满 | 把手持商品瞬移回任意一个生产者产出库存 | 保留员工手中商品，在原目的地有空位时继续逐件卸货；避免丢货/远距离瞬移。目标失效、调度及避障仍是本地重写实现 |
| 收银员工常驻工作动作 | 不论有无到位顾客都播 Work_Cashier | Game输出 `worker.working`，仅真实队首到位/结账处理中为true，SceneView按此切工作/待机。原 `StartPackingToPaymentProcess` RVA0x206f788调用 AnimateWorking，`FinishDroppingOffCash` RVA0x206fef8调用AnimateIdle |
| 永久怒脸 | 一次耐心耗尽后，下一商品、排队、付款后仍永远 angry | 切换到新活动商品或去收银时关闭怒脸；空手转身保留。原 GoToNext 有货/下一商品分支调用 CloseAngryFacePopUp；空手末商品分支直接 TurnBack |
| 升级未接入经营 | 只有玩家容量，无法按原Workers/Machines/Animals菜单升级 | Game已接入独立 `UpgradeRules.ts`，实际影响员工速度/容量、工厂速度/容量；保存等级并按原参数恢复。完整数值与原生float32取整另见 `upgrade-findings.md`、`upgrade-rules-evidence.json` |

## 附加原生参数与角色表现证据

- 顾客跑步动画速度：`CustomerAgent.SynchroniseSpeedAnim` RVA0x20717bc，`NavMeshAgent.speed / 23` 后传给 Animator.SetFloat。
- 玩家/流动员工：`PlayerController.SynchroniseSpeedAnimation` RVA0x2099b9c，`finalSpeed / 23`，与角色任务对齐，避免9速员工仍用23速腿频。
- 推车空篮：`CheckWalkingAnimation` 在 `byHand=false` 时直接 WalkingCarry；`CheckIdleAnimation` 同样使用 IdleCarry。不能只看当前basket长度决定是否摆臂。
- 玩家/员工商品叠高：通用 `Input_Item` prefab objectHeight=1.2999999523162842，详见 `product-heights.json`。顾客采用另一套MatCustomer槽与1.5层高，由角色任务独立导出。
- 出口选择：`CustomerManager.GetExitPoint` RVA0x207351c遍历出口点并取欧氏距离最近者；当前最近出口选择与原生一致。

## 证据边界

原包 `GetShelfControllerForObjectType` 默认路径会过滤未解锁货架；未激活货架返回null后的全部Unity事件/协程语义未逐指令移植。因此“没有可用货架时也开始3+10计时”是本地缺失触发器的有界恢复，不声称这一进入时机与Unity逐指令相同。保留原计时参数、原有物品和实际交易结果，避免重建版产生永久死锁。

默认可见收银时序与普通顾客名额随后已追完并移植，见 `cashier-implementation.md`；员工0.2字段不再被当作整个收银推进周期。屏外钱币省略动画分支未按可见性分叉，本地统一采用可见飞行默认时点。员工选任务与网格寻路仍是重写实现，不将其描述为原NavMesh行为。

## 本地回归

本轮修改后以下39项通过：

- `node gameplay/test-game.mjs`：6项。
- `node gameplay/test-apk-numbers.mjs`：10项。
- `node gameplay/test-navigation.mjs`：2项。
- `node gameplay/test-slot-fidelity.mjs`：4项。
- `node gameplay/test-customer-patience.mjs`：3项。
- `node --test gameplay/test-full-run-interactions.mjs`：8项，包含1200秒空置开局不堵客池、旧档waiting恢复、锁定需求耐心、等待占位、3/6件跨田搬运、目的地满后商品守恒、收银working、0.5秒拿货、帮助订单、9皮肤。
- `node --test gameplay/test-upgrade-rules.mjs`：6项，包含所有升级主人/价格float32取整/真实效果/在制时间与恢复。

- `node --test gameplay/test-customer-spawn.mjs`：4项。
- `node --test gameplay/test-checkout-native.mjs`：5项。

额外 `test-full-playthrough.mjs` 无注入全关经营通过，细节见 `cashier-implementation.md`。

这些是本地仿真回归。实际浏览器游玩记录由主任务另行补充，未把单位测试视为已经完整玩过一遍。
