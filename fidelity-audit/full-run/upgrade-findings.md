# 首关升级补全核验

来源：本地 `com.KisekiGames.smart` 1.89.5 APK 的 level1 序列化组件、global-metadata.dat 与 ARM64 libil2cpp.so。参考视频仅证明面板与交互缺项，不用于猜价格或速度。

## 已确认缺项与修复

旧实现只有玩家容量升级；原菜单还包含四名流动员工，以及搅拌机、磨坊、烤箱、两处鸡舍和牛舍的 Stack / Speed 升级。当前已由 `UpgradeRules.ts` 提供完整21项配置、11个主人，未解锁主人保留锁定卡占位；固定收银员没有容量/速度升级。

| 主人 | 容量级数 | 速度级数 | 升级价格 |
|---|---|---|---|
| Player | 3→4→5→6→7 | 没有永久速度升级 | 15 / 50 / 250 / 999 |
| Shelver A/B、Chef、Farmer | 3→4→5→6 | 9→11→13→15 | 容量：原招聘费用×1.2/1.5/1.8；速度：×1.4/1.7/2，原生float32乘后向上取整 |
| 三台机器、两鸡舍、牛舍 | 输入与产出各4→6→8；烤箱每种输入独立应用 | 原生产速度倍数1→1.2→1.4→1.6→1.8 | 容量：原建造费用×1.6/2.2；速度：×1.8/2.1/2.4/3，原生float32乘后向上取整 |

菜单各主人显示Stack/Speed两行进度，只有一个现金购买按钮。APK新版 `WorkerSlotUI.GetCashPrice/UpgradeItem` 和 `FactorySlotUI.GetCashPrice/UpgradeItem` 均在等级相等时选择速度，不相等时选择容量；选中项到顶后回退到另一项。Web通过 `nextForOwner` 保留这一行为，未依据视频版本造两个独立购买按钮。

生产升级保留已累计的生产秒数，再按新工时换算进度。容量/速度等级保存到对应设施/员工，读档按原规则重建衍生值，不删除已经持有的超上限旧库存。场景动画可读取 `station.animationSpeed` 连续加速；不直接用全局time乘新倍率，避免升级瞬间动画跳相位。

## 关键原生证据

- `MatActivateController.CheckIfUnlocked` 在RVA `0x20865f0`、`ActivateObjects` 在 `0x2087f00` 读取 `objectTypeReq@0x7c`（原支付金额），随后调用虚表slot6（偏移 `0x198`）。metadata虚表解析证明员工slot6为 `PlayerWorkerAgentController.UpdateUpgradePrice@0x20a9968`，写入 `workerPriceForUpgrade@0x44`；机器/动物slot6为 `FactoryInputProduceController.UpdateUpgradePrice@0x207da5c`，写入 `factoryPriceForUpgrade@0x198`。因此升级基础价不是自造常量，而是原始招聘/建造费用。
- `PlayerController.CalculateStackUpgradePrice@0x20995cc`、`CalculateSpeedUpgradePrice@0x20994e0`：读取原基础价、当前等级，SCVTF、FMUL及FRINTP/FCVTPS得到现金价格。达到3级返回不可买哨兵。
- `FactoryInputProduceController.CalculateStackUpgradePrice@0x207db20`、`CalculateSpeedUpgradePrice@0x207dbf8`：容量两次、速度四次的系数与截止分支。
- `FactoryController.UpdateAnimatorAndProductionSpeed@0x207b068`：speed等级1..4读取 `0xbac710` 处float32表 `[1.2,1.4,1.6,1.8]`；`UpdateSpeed@0x207af28` 把原工时除以该倍数。首关序列化额外速度乘数为0，没有叠加猜测的加成。
- `PlayerWorkerAgentController.UpdateWorkerStack@0x20abbc4`：容量等于3+当前等级，上限6；`UpdateWorkerSpeed@0x20abbf8`：9/11/13/15，上限3级。
- `FactorySlotUI`容量pins=2、速度pins=4；`WorkerSlotUI`两者pins均3。新版菜单直接检查主人解锁状态，未调用旧rank门槛；包内默认StarPath关闭，与既有玩家核验一致。

float32语义不可忽略：25×2.4在原生float32路径上先得到60.0000038，向上取整为61；750×1.2得到900.000061，价格901。JavaScript若直接用float64小数乘法再ceil会得到不同结果。helper明确使用 `Math.fround`，未用epsilon“修正”原包价格。

## 证据文件与验证

- `upgrade-native.txt`：完整相关ARM64反汇编。
- `upgrade-rules-evidence.json`：10个非玩家主人的原组件ID、原始数据SHA256、基础价、全部现金价表、虚表解析与原生常数。
- `export_upgrade_evidence.py`：从本地原APK重新生成上述证据。
- `gameplay/test-upgrade-rules.mjs`：6项通过，包含未解锁主人、原生float32价格、原UI升级顺序、员工容量/速度、双输入设施容量、升级中保留生产秒数、旧库存保护、读档和实际扣款一次。
- `gameplay/test-apk-numbers.mjs`：10项原有APK数值/订单回归全部通过，玩家费用/容量、永久速度缺席等保持兼容。

本轮未启用广告、优惠券、临时加速、付费或远端覆盖；它们不伪装成APK离线默认数值。实际浏览器完整试玩与升级UI点击由主Agent继续整体验证。
