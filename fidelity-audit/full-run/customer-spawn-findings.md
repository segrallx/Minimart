# 首关普通顾客速度、名额与生成节奏核验

来源：原APK `com.KisekiGames.smart` 1.89.5。没有用参考视频猜速度、数量或生成间隔。

## 可确认结论

**速度10是原包值。** 首关8个场景顾客的NavMeshAgent都序列化 `m_Speed=10`、radius=3、acceleration=100、angularSpeed=1000。`CustomerAgentController.SynchroniseSpeedAnim@0x20717bc`读取导航速度并把 `speed/23` 写入动画参数；没有在此改写导航速度。角色代理已独立追到 Walking/WalkingCarry 的参数绑定，并据此修正步频。普通客10无需改成视频估测数值。

**固定每6秒新建顾客和最多10个可见角色并非原默认生成规则。** `CustomerManager.Update@0x2074e58`只处理电话车、VIP和盗贼的计时，不生成普通顾客。完整CustomerManager反序列化没有普通生成间隔字段；默认 `numberOfCustomerForTesting=0`、`currentNumberOfCustomers=0`、`forCPIVideo=false`、`allowVIPOnGame=false`。

原首关普通顾客名额随建造激活，最多有以下7个确定名额：

| 建造完成 | 原顾客对象 | 原激活组件 | 第一次出现的世界坐标X/Z |
|---|---|---:|---|
| 番茄架 | _CustomerAgent_1 | 24414，MatSpecialConditionActivateController | −37.9 / 10.4 |
| 番茄田1 | _CustomerAgent_2 | 24361 | −15.4 / 57.8 |
| 番茄田2 | _CustomerAgent_3 | 24243 | −52.3 / −8.6 |
| 鸡舍1 | _CustomerAgent_4 | 24382 | 23.1 / 71 |
| 小麦田1 | _CustomerAgent_5 | 24517 | −80.4 / −2.6 |
| 第二地块扩建 | _CustomerAgent_6 | 24249 | −15.9 / 76.83 |
| 收银台B | _CustomerAgent_7 | 24500 | 54.6 / 70.4 |

每行都直接校验了 `objectToActivateList` 中的原顾客GameObject引用，JSON包含组件ID、原始数据SHA256和完整float32坐标。名额的原 `ActivateObject@0x2071228` 增加manager的持久化 `currentNumberOfCustomers@0x7c`；这个数是已激活名额数，不是含退场人物的场上总数。

首关还放了一个inactive `_CustomerAgent_8` 作为储备。扫描全部level1 MonoBehaviour引用后，只找到自身/附属数据及EasySave数据引用，没有找到建造激活引用，因此不能把“场景里有8个预留对象”解释成默认第8个普通名额。

## 补位时点

- 第一次激活原场景顾客：`CustomerAgentController.Start@0x20716ec` 在 `0x2071798` 使用1秒延迟，并在 `0x20717b4` 调用Invoke。名字已按原元数据解析为 `GetTheNextObjectTypeAndGo`（StringLiteral7461），不是猜测的函数名。
- 正常结账：包装盒动作的 `<PickUpBox>b__79_3@0x20739c4` 在 `0x2073a3c` 调用 `SpawnNewCustomer`，随后才做收入生成、笑脸和离场目标。这时旧顾客仍可见。
- 空手放弃：`TurnBack@0x2073204` 在 `0x207323c` 补新顾客，随后旧顾客沿出口路径离开。
- 重新使用的池中顾客：`SpawnNewCustomer@0x207342c`重置后在四个原随机出生点中选一点，`0x20734f0`直接启动下一个目标，没有固定6秒的全局等待。
- 旧顾客走到出口后，由 `CompletedLoop@0x2071f6c`隐藏/归还池。出店旧客与补位新客可以同时存在，因此7个普通业务名额不等于“全场最多7个人”，更不是全场最多10个人。

## 实施接口

已新增 `CustomerSpawnRules.ts`：原7名额映射与初始坐标，`customerTargetCount(state)`、`activeCustomerSlotIds(state)`、`isCustomerExiting(customer)`、`activeCustomerCount(state)`、`customerReplacementCount(state,maxOverride=null)`。Game Agent独占Game.ts并负责接入checkout状态机。

默认按已解锁名额数补足非exit顾客；多个解锁在同一帧完成可各自激活名额，循环补齐合理。测试显式传入有限 `maxCustomers` 时可降低名额，0可关闭自动生成；默认null没有额外硬上限。旧存档若活客超过当前名额，保留其物品、交易与收入，暂停额外新客直到数量自然回落；不能删掉真实用户顾客来强行对齐。

已通过 `gameplay/test-customer-spawn.mjs` 4项helper/原APK数据映射回归。真实收银回调补位和浏览器完整经营仍由主Agent整合后验证。

## 边界

额外付费顾客、临时boost顾客、VIP和远端覆盖可以另增人物，不能混入原离线普通名额。当前证据确认的是包内无这些外部加成的首关默认流程。Unity对象池、原NavMesh加减速和第一次激活位置仍须在Cocos实现等价行为；不能用猜测的固定生成计时遮盖差异。

证据：`customer-spawn-evidence.json`、`customer-spawn-native.txt`、`customer-manager-decoded.json`、`customer-manager-typetree.json`；原导航数值还可复核 `camera-state/navmesh-agent-numerics.json`。
