# 原 APK 第一关拾货、上架、收钱动作证据

本次只审计原 APK 1.89.5 的 Unity 序列化、IL2CPP metadata 与 ARM64 实现，没有修改产品 TypeScript。原生常量保留 float32 值于 `player-transfer-evidence.json`；下表小数作便于阅读的简写。没有用视频估算参数，也不把静态默认值说成已观测到的在线远端配置。

## 玩家并没有漏导出的拾货/放货/捡钱骨骼片段

沿首关玩家及四类员工的 Animator 引用查到两个 Controller，合计仅八个不同 AnimationClip：普通经营五种 Idle_Happy、Run、Idle_Happy_Carry、Run_Carry、Work_Cashier，外加网捕/被捕三种。没有 Pickup、Place、Coin 专属状态/trigger，八个 clip 的事件数组全部为空。普通持物/走路状态过渡固定约 0.1 秒，收银/网捕状态约 0.25 秒。

因此本次缺失的主要反馈是**真实货物和现金在原槽之间的 Tween，以及持续持物姿态**。Work_Cashier 不应该替代采集、投料或上架。完整 Controller/Clip 证据在 `player-action-clips.json` / `.md`。

## 货物拾起与放置

| 动作 | 原方法/目标 | 原动画 |
|---|---|---|
| 玩家拾货 | PlayerController.PickUp → MoveLocallyForPlayer；先挂到 carryingSlot，保留世界位置 | DOLocalMove 到 `(0,stackCount*previousHeightObject,0)`，0.15 秒；DOLocalRotate 到 0，同为 0.15 秒 |
| 员工拾货 | MoveLocallyForWorker 普通物品且可见分支 | 同样 0.15 秒本地位移/旋转；不可见分支直接设姿态 |
| 玩家拾货缩放 | MoveLocallyForPlayer 的 scaleSequence | 与位移并行，先绝对缩放到 `(1.5,1.5,1.5)` 0.075 秒，再回 vectorOne `(1,1,1)` 0.25 秒；回程显式 OutQuad，已有序列 Restart，无无限 loop |
| 机器/动物投料 | MatInputController.ReceiveInput / ReceivingAnimation | 挂到真实下一个空闲 SlotController，DOLocalJump 到槽 localZero，跳高 3、一次、0.35 秒；同步 DORotate 到槽**世界 Euler**，0.35 秒 |
| 货架上架 | MatShelfController.ReceiveInput / ReceivingAnimation | 同样真实空槽，跳高按首关序列化覆盖值、一次、0.35 秒；同步旋转到槽世界 Euler，0.35 秒 |
| 无跳高的牛奶架 | MatShelf jumpHeight=0 分支 | DOLocalMove 到槽 localZero 0.35 秒；旋转到槽世界 Euler 为 0.5 秒 |

首关普通商品类型 0/1/2/3/6/10/12 均走普通拾货分支。类型 17 的特殊拾货跳跃不适用这些商品，不能混入首关普通货物。

货架序列化跳高：wheat=7、tomato=5、flour=1、sauce=1、bread=1、egg=3、milk=0。MatShelf 构造默认虽为 5，场景覆盖值才是各架实际值；MatInput 的跳高 3 和时长 0.35 则来自构造默认，非 TypeTree 字段缺失即 0。货物不可见时原生直接设位置/旋转，后续恢复 originalScale。

原玩家 carryingSlotTransform：Transform 12599 `StackingSlot_Single`，local `(0,2.3,1.35)`，local quaternion `(0,1,0,0)`，父 12630 Vehicle 的 local position/rotation 为零/identity，再上层为玩家 12600 Player_Chef。因此挂到 carryingSlot 后的本地拾货会随玩家移动。

## 新现金动画是 APK 序列化默认

原资源 `90cc0aab4653640efb10fef7da16950c`:1 为 `RC_GeneralConfig`，`isOverrideTestConfig=false`，六个 rcGeneralConfigData bool 全 true，包含 **isNewCashAnimationActive=true**。MyObjectController.Start 和 MatCashOutputController.Start 从该配置赋值缓存 flag。不能因字段初始分配为 false 而采用旧分支。

| 现金动作 | 默认新分支 | 坐标/终点 |
|---|---|---|
| 捡初始地上钱 | MoveInitialCashTo：DOJump 高 8、一次、0.35 秒 | 解除父级，世界目标为当次读取的 player cashSlot 世界位置 |
| 领取柜台钱 | MatCashOutputController.GetCash → NewMoveCashTo：DOJump 高 8、一次、0.5 秒 | 同上；不是旧 HumanPickUpCash → MoveCashTo 的 0.2 秒直飞 |
| 向地贴交钱 | MatActivateController.ReceivingAnimation：DOLocalJump 高 8、一次、0.45 秒 | 新建现金从 player cashSlot 起飞，挂到地贴，目标 local `(0,-1,0)` |

这三个新分支均并发 DORotate `(360,360,0)`，RotateMode.WorldAxisAdd=2，持续时间与跳跃相同，显式 `SetEase(Linear=1)`。没有新现金分支的缩小 Tween。现金世界目标是创建 Tween 时采样的 Vector3，不是逐帧追踪移动中的玩家；这与货物本地挂载语义不同。

原 cashSlotTransform 为 Transform 12507 `CashSlot`，local `(0,1.8,0.11)`、identity rotation，父级同 Vehicle。渲染应使用该真实锚点，不延用旧原型的 2.4 高度描述。

柜台调用路径已用原生交叉调用核实：`MatCashOutputController.GetCash @0x2089ff0` 在 `0x208a12c` 调 `MyObjectController.NewMoveCashTo @0x20942fc`。旧 `MoveCashTo @0x209492c` 的调用来自 HumanPickUpCash。旧路径为 0.2 秒 DOMove + Ease.OutQuart=12，并有 0.1 秒缩小、延迟 0.1 秒，不能与默认新动画混用。

额外已交给 Game 逻辑代理的原生证据：GetCash 防同帧重复调用；剩余钱 <=9 时最小取钱间隔 0.1 秒；剩余钱 >=21 时每次取 2，否则取 1。此次没有擅自修改经济或 Game 状态机。

## 曲线和单位

metadata 枚举确认为 Ease.Linear=1、Ease.OutQuad=6、Ease.OutQuart=12，RotateMode.WorldAxisAdd=2，LoopType.Yoyo=1。先前代理消息里一次把 Ease1 写成 OutQuad，已明确纠正。

DOTween..cctor `0x2153400` 在 `0x21534e8` 装载 6，`0x21534fc` 写 defaultEaseType 的静态偏移 0x54；所以未显式覆写的普通 Tween 原生默认是 OutQuad。完整证据 `dotween-defaults-native.txt`、枚举 `dotween-enums.json`。

DOJump / DOLocalJump 原 helper 的 X/Z 子 Tween 为 Linear。垂直子 Tween 是 relative jumpHeight，以 `duration/(numJumps*2)` 为每段时间，OutQuad，numJumps*2 次 Yoyo 往返；外层 Sequence 仍用 defaultEaseType，现金再覆写为 Linear。不能把它概括成所有动作同一条 sin 曲线。完整实现留在 `dotween-jump-helper-native.txt`。

位置、跳高和锚点是原 Unity 世界/本地单位；应沿当前原模型和场景转换，不另乘按视频猜测的比例。

## 证据文件与验证边界

- `player-transfer-evidence.json`：参数、方法地址、字段/槽映射、原 binary 与 metadata SHA256。
- `player-transfer-native.txt`：Player、PlayerHuman、MatInput、MatShelf、MatActivate 等原生调用。
- `object-transfer-tweens-native.txt`：MyObject 各拾取/现金方法。
- `matcash-output-pickup-native.txt`：柜台默认取钱实际调用。
- `transfer-default-constructors-native.txt`：输入跳高/时长、货架默认与地贴终点。
- `transfer-mat-serialized.json`：首关输入/货架的真实序列化覆盖。
- `general-config-serialized.json`：原 RC_GeneralConfig 数据。
- `player-action-clips.json`：原玩家/员工 Animator 和所有 Clip。

以上是静态原包审计结论。浏览器物体显示、遮挡、转移连续性和完整第一关可玩性，由主线程及 transfer renderer 代理继续实测，不在本报告冒称已通过。
