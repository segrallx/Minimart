# 柜台默认现金领取分支修正

2026-11-29。原 APK 1.89.5；数值来自本地 `libil2cpp.so` 与 RC_GeneralConfig 序列化，不按视频估算。

## 独立复核

重新运行 `.venv/bin/python work/metadata-analysis/disasm.py 37742 37746`，与 `matcash-output-pickup-native.txt` 原文一致。

- `MatCashOutputController.GetCash @0x2089ff0`：0x208a054–064 读取并比较本 output 的上次 frameCount；相同帧直接返回。只有实际通过计时检查后，0x208a0b8 写本帧，因此一次失败的早调用不会吞掉本帧后续合法调用。
- 0x208a070–080 读取 new-cash 标志并检查 list.Count；默认标志为 true，且 Count<=9 才走计时。0x208a090–094 是 `time < nextTime` 返回，等于时允许；0x208a098–0a8 成功后写 `nextTime=time+interval`。没有追帧补领，也不在大堆或空堆时重置 deadline。
- 0x208a0c0–0d8 用当前领取前 Count 分支：>=21 取构造参数2张；其他取1张。0x208a0f4–134 从 Count-1 逆序调用每张纸钞，callsite0x208a12c 确实为 `MyObjectController.NewMoveCashTo @0x20942fc`。
- 构造函数0x208a764写 `0x88=2`，0x208a76c把 `0x3dcccccd` 写进0x84，即float32(.1)。Start从默认RC读取新现金开关到0x94；`general-config-serialized.json` 原默认为true。`player-transfer-evidence.json` 区分旧 HumanPickUpCash 与此实际柜台入口。

当前旧实现确有差异：统一积累 `.0182` 秒，每次领最近一张；它既缺小堆.1秒，也缺21+双张，且顺序不是原list末端。

## 实现

仅改 `simulation/CashSystem.ts`。按柜台分别防同帧重入、保存绝对 `cashPickupNextAt`，<=9检查并更新.1秒时限，10..20每帧1张，21+每帧2张，均LIFO。确定性模拟用当前game.time作为本更新的帧标记，重复同时间调用不再领取。使用微小浮点容差，避免float32(.1)在Node双精度下额外增加一帧；不额外引入现金Tween时长作为领取冷却。

时间与帧标记保存在station动态字段，现有JSON存档及设施静态重建保留它们；跨9/10和20/21门槛、离开重入与恢复不会刷新小堆deadline。旧档没有新字段时按原构造初值nextTime0处理。原 `config.coinPickupInterval` 字段保留兼容，但不再决定默认柜台领取节奏。

每张实际纸钞分别记账并发 `coin-collected`，含原note id/XYZ与主线程追加的 `to.yaw/rootY`；双张不合并事件。保持初始现金、资金/账本、触发区域与落地后可领时点不变。多个作者拾款区域重叠时，各output独立允许本帧批次。

## 验证

新增 `test-cash-pickup-native.mjs` 6组：逐个0..9、逐个10..20、21/22/30/80双张与LIFO原位置事件、跨门槛存档、离开/补钞后deadline、两柜台独立。全部通过。

连同checkout、APK数字、slot、cash batch、InteractionRenderer、真实Editor定义相关7文件31个TAP项通过（APK/slot文件内部另含10/4个独立用例）。一次无注入自然全关通过：8257.70000002008游戏秒，1008位服务，earned8130/spent8140/wallet0，31设施/6员工/34地贴、7种商品均补货、路径超时0。完整结果见 `cash-pickup-natural-playthrough.json`。旧重构差分/旧全关数字作为当时快照保留，不再宣称与本次数值修正后完全相同。

## Creator发布编译修复

真实Creator发布浏览器验证发现取现失效：Set的数组展开被loose编译为数组拼接，不会迭代Set，柜台id查询失败。修正CashSystem的cashierIds与PersistenceSystem的unlockedStages去重两处为 `Array.from(new Set(...))`。复查纯core的Set/Map使用，没有其他直接Set/Map展开；数组与Object.entries返回的数组展开保持有效。

新增 `test-core-creator-loose.mjs` 2项，使用Creator自带TypeScript递归加载真实Game及所有纯core模块，target ES5、downlevelIteration=false，再实际执行Game.update取现0/1/9/10/20/21/40张、逐张事件、权威event.time、同帧防重，以及serialize/load解锁数组/设施激活/背包/现金deadline。此编译约束回归和相关8文件34个TAP项全部通过。没有改变任何经济参数，不重复纯模拟全关；实际发布浏览器全关由主任务重新构建后验证。

同时记录主线程新增Game._emit权威time元数据与GameEvent.time类型，当前Game/SimulationTypes/CashSystem/PersistenceSystem哈希已更新到core-refactor-validation.json的currentFiles。此前历史差分只证明当时版本重构等价，不替代本次发布验证。
