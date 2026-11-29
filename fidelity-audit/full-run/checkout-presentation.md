# 原生收银阶段的 Cocos 展示适配

2026-11-29 更正：下文是旧活动篮实现的归档，不能作为普通首店包装物件的来源结论。新核对确认 `CashierController.boxPrefab` 不是实际装箱来源；`MatCustomer.Awake` 与 `GameManager.GetPooledBox` 在普通 sceneType1 选择 `PackagingBox:24370`，只有 sceneType4 选择 `PackagingBasket:24371`。普通小店和大店现均改用原纸箱 open mesh502 / sealed mesh879，并播放原0.6秒封盖骨骼片段。独立证据见 [包装物件重新核对](../checkout-container/container-evidence.json)。下文对篮体尺寸和普通首店归属的结论已被替代；经营时序的来源独立保留。

日期：2026-11-29。只修改SceneView及纯展示辅助代码/原资源导出；Game状态机、经济与时间由独立APK审查任务维护。浏览器实测由主任务负责。

## 原模型与坐标

已从原 `sharedassets1.assets:24371 BoxController PackagingBasket` 导出两个真实状态，未以程序盒子或旧开放篮替代封箱：

- open：GameObject2734，mesh910，468顶点。
- closed：GameObject5826，mesh538，270顶点。
- 导出移除Prefab根在编辑场景中的摆放，但保留子物件原-90°旋转并转为规范右手坐标；原UV只flip一次、沿用原palette材质。
- 柜台A：Transform14500，render位置 `[10.75,2.01,2.999989]`，yaw约-90°。
- 柜台B：Transform15202，render位置 `[83.25,2.01,2.9]`，yaw约-90°。
- 飞钞起点使用原顾客CashSlotTransform10755：规范模型根局部 `[0,1.9,.32]`。保留Game付款时x/z快照，按该快照朝柜台的朝向变换槽位；不读取已经离场移动的角色位置/yaw，也不使用Game记录中展示占位y3。
- 4个箱内输入槽：原Transform8533/8315/8579/8944，箱根局部位置x±.35、y.85、z±.75。

虽然柜台BoxTransformSlot自身world scale=3，`StartPackingToPaymentProcess` 在native0x206f6c4把箱子 `SetParent(null,true)`，之后只取slot world position/rotation；0x206f850–864把箱子Tween到world scale1。因此展示不将整个篮子放大3倍。出现用原Ease.OutBack编号27、0.25秒阶段。

可复现导出：`character-tools/export_checkout_assets.py`；运行资源 `mm/characters/checkout.json`，完整归档 `character-export/checkout-assets.json`。相关原生复核为 `counter-box-spawn-native.txt`、`box-pickup-presentation-native.txt`。

## 状态与表现

SceneView读取 `station.checkout` 的稳定阶段/计时及 `transfers:[{product,index,startedAt,duration}]`：

1. appearing：原开放篮在柜台从0缩放出现。
2. packing：按LIFO从顾客手/车的原槽取对应货物，飞入原篮内槽；并行飞行动画跟随Game记录的startedAt/duration，能同时显示间隔0.3秒、各持续0.5秒的两件商品。原 `Box.AnimatePickUp` 在0x205d220给 `JumpLocallyToBox` 的jumpPower=4，展示使用此值。
3. closing：推车在原0.20000000298秒内缩至0；开放篮继续显示，最后仍在飞行的商品可飞完。
4. pickup：切换原封闭篮mesh538；0.5秒从柜台到顾客原BoxTransform槽。原局部路径中点Y=3（native0x206fca4写0x40400000），保留此真实控制点。
5. payment-wait：同一个箱节点挂到角色原BoxSlot并跟随，不重复造包。
6. cash-flight：仅显示未入账的原纸钞从付款时原CashSlot到对应原现金槽的0.35秒飞行；达到Game.cashLanded后只保留真实cash batch。0.5秒释放柜台后，封包仍由离场角色持有。

顾客的 `basket` 保留原购买记录；只有展示列表在 `phase=checkout` 时按 `checkoutPacked` 从尾部减少。手提顾客最后一件飞行结束前保持Carry动作；取包开始再次使用Carry。没有因为渲染拿走物品而重复扣货或改变售价。

未入账飞钞使用现金合并器的 `flight:cashierA/B` 临时组，真实 `cashBillCount`仍仅统计Game.cashPickups/initialCash。大量已落地现金的1679→4模型合并保持。

## 生命周期与回归

`node --test gameplay/test-checkout-presentation.mjs`：4项通过。

- 原开/封状态mesh ID、顶点数、UV及柜台/输入槽验证。
- LIFO可见货物与交易basket记录分离、箱/车姿势切换。
- 出现/商品jump/取箱路径的端点与中点连续性。
- 直接驱动真实Game新收银状态机并调用实际SceneView.syncCheckouts（节点接口模拟）：验证重叠商品飞行、封包切换、0.5秒取箱挂载、0.35秒临时纸钞→8张真实钱、0.5秒释放、包继续跟随且临时商品节点全部销毁。

同次回归：6项角色、3项cashbatch、SceneView TypeScript转译和2000次尘粒池验证均通过。没有将这些模拟节点测试当作已完成浏览器全关试玩。

## 明确边界

原模型、位置、阶段时长、原jumpPower及路径中点均来自APK。取箱样条在Cocos用通过相同中点的Catmull插值重建，未逐段移植DOTween解码器/弧长采样；飞钞路径做连续线性插值。因此不声称逐帧轨迹和Unity完全相同。该边界不改变付款/现金入账时刻，也不改变经济或槽位参数。
