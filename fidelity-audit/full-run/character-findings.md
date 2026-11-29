# 首关角色外观、动作与搬运核验

日期：2026-11-29。本子任务不操作浏览器；最终浏览器复核由主任务负责。录像为用户提供的 `MINIMART(1).mp4`；资源和参数以 APK My Mini Mart 1.89.5 为准。

## 已确定并修复

| 问题 | 原始证据 | 修改 |
|---|---|---|
| 所有顾客只有紫色 | CustomerAgent.customerMeshList 原9个mesh：sharedassets0:24/29/28/20/27/16/33/19/23；ChangeSkin RVA0x20713d4按原列表Length随机选择 | 原9网格逐顶点核验：positions/joints/weights/indices完全一致，每种只有一个不同的原UV采样点。因此复用真实动画几何，按顾客color选择原UV；不做任意RGB染色。Game侧由主任务的APK代理把color范围改成9 |
| 收银、理货员职业服装反了 | 原Worker_CashierA.Animator=19434，对应export worker2；ShelfA.Animator=19384，对应export worker1；见worker-serialized-decoded.json | SceneView改cashier→worker2、shelf→worker1；chef worker3、farmer worker4保持 |
| NPC速度慢而腿频和玩家一样 | Customer.SynchroniseSpeedAnim RVA0x20717bc、PlayerController.SynchroniseSpeedAnimation RVA0x2099b9c均用finalSpeed/23设置动画系数 | Run/Run_Carry按顾客10/23、员工speed/23递进时钟；待机/收银保持原片段时长 |
| 空车顾客仍放手走路 | Customer.CheckWalking/Idle：byHand=false直接Carry；为手提且物品数0才用普通Walking/Idle | 已拥有推车的顾客空篮也使用Run_Carry/Idle_Carry；订单因耐心缩短时仍保留已有推车 |
| 收银员无客也不停收银 | Cashier.StartPackingToPaymentProcess RVA0x206f548调用AnimateWorking；FinishDroppingOffCash调用AnimateIdle | 只有Game提供worker.working=true时播放Work_Cashier；空闲回Idle。没有原生证据支持强制玩家收银动作，玩家保持原持物/待机规则 |
| 托举位置前伸过远、手和商品分离 | 原StackingSlot12599=[0,2.3,1.35]；customer HandSlots14234=[0,2.36,1.45]（已转规范模型根） | 替换旧统一[0,2,1.7]，原旋转一并还原 |
| 推车顾客的货物仍托在手中 | MatCustomer.slotTrolleyList原4槽，来自14394/10693/10980/10867；相对模型根为x±.75，y1.64，z2.690003/4.110003 | 商品按4列原车内槽位摆放；手提使用单手槽 |
| 所有商品层间距仅.9 | player/worker：通用Input_Item(sharedassets1:18144) objectHeight=1.299999952；SetType不更改该值。customer：MatCustomer.ReceiveInput在0x20260c0固定1.5 × _slotHeight；EnableHand/Trolley设置_slotPerHeight=1/4 | 玩家/员工1.3、顾客1.5；按对应列数上叠 |
| 付款后篮子位置与原槽不符 | 原BoxTransformSlot11131转规范根位置[-.450001,2.15,1.86]、yaw90 | 包装篮使用原槽位和旋转 |
| 升级后机器动画速度未联动 | 升级代理提供station.animationSpeed，原speed倍数[1,1.2,1.4,1.6,1.8] | 每个场景动画独立clipTime按dt*animationSpeed递进，升级时不因全局时间乘法跳相位 |
| 前2顾客固定裸头、后续序号轮换7帽 | HatManager24416原普通池包含Hat_Empty与7普通帽，AssignRandomCustomerHat没有前2例外 | 取消序号特判；优先Game保存的hatVariant，旧档用稳定ID哈希选择普通8池，不在render调用随机数 |
| 走动及采集完全没有视频中的烟雾反馈 | 原SmokePuff组件sharedassets1:9380，其renderer9443引用mesh697 puff_Small、材质Toon_Puff36与原palette | 使用原20顶点puff_Small网格和原白色UV/蓝色描边，32节点池复用；走动尘粒和pickup/customer-pickup/stock/input反馈。Cocos发射时间与缩放曲线为近似，没有声称逐模块移植Unity ParticleSystem |

原网格UV、模型根坐标转换与携带槽见 `character-export/character-presentation.json`；运行资源 `mm/characters/presentation.json`。可复现导出脚本为 `character-tools/export_character_presentation.py`。

## 帽子斑块排查结论

7款帽子的原PNG哈希与运行PNG相同，UV数量与顶点数一致，导出已flip V、Cocos不二次flip。草帽UV在原palette仅采到米黄和亮黄，不可能直接采出紫色。

主任务在浏览器进行隔离：只隐藏该顾客自身身体，斑块仍存在；再隐藏其他顾客，仅保留该帽子，呈完整纯黄色。并发现两名顾客同处x9.4999995,z18.499993。结论是重叠顾客的头穿入帽子，主任务修复等待/槽位占用；本子任务没有乱翻UV或改变帽子尺寸。

## 自动验证

- `node --test gameplay/test-character-presentation.mjs`：6项通过，覆盖原职业Animator映射、9色原UV、跑步物理步幅、空车/收银状态与原槽及分角色叠高、帽子池/存档稳定性。
- `node --test gameplay/test-animation-playback.mjs`：原7项动画插值/循环/帽子同步/缓冲复用仍通过。
- `node gameplay/test-puff-pool.cjs`：SceneView TypeScript转译通过；连续2000次发射保持32个节点身份，运动/缩放值有限，寿命结束全部隐藏，非相关事件不发射。
- 原9个网格几何/骨骼/索引逐项相同核验见 `character-presentation-validation.json`；帽子与搬运原生调用见 `customer-skin-hat-native.txt`、`customer-cargo-native.txt`。

## 明确边界

- Shader仍为Cocos unlit与轮廓近似，未逐项移植Unity Toon Shader。
- 原HatManager(level1:24416)帽子列表含Hat_Empty、7种普通帽和2种复活节帽，另有偏好/活动分支；本轮普通8池纳入裸头并取消前2例外。未完整移植节日/偏好分支，不报告为APK严格一致。
- 本子任务未独立完整游玩首关；主任务正在以新档实际走通并对照视频，最终成功与否以主任务实际新画面/日志为准。

动画控制器额外核验：`animation-controller-speed-parameters.json` 记录原Stickman仅Walking/WalkingCarry绑定PlayerSpeedMultiplier；Idle/Idle_Carry/Cashier不绑定。故NPC仅跑步应用speed/23符合原控制器。主角Idle_Carry另绑定该参数，但默认23/23=1。

## 原生收银补充适配

先前只使用开放包装篮的离场呈现现已由原PackagingBasket open/closed两状态替代；封闭mesh538、270顶点。新收银阶段的逐件飞入、原柜台箱、缩车、拿箱和付款飞钞完整记录见 `checkout-presentation.md`。该更新保持cashbatch优化和交易购买记录。
