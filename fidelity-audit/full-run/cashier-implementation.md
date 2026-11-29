# 默认收银与普通顾客名额：原生证据及实现

日期：2026-11-29。原包：My Mini Mart 1.89.5。原生反汇编、序列化与Tween字段交叉核验；不使用参考视频估算秒数。

## 默认可见收银状态

原 `CashierController` 序列化 `speedMultiplier=3` 是加速目标。构造函数在RVA0x2070334读取常量0xb5c6f8 `[3.0,1.0]` 写入speedMultiplier/currentSpeedMultiplier，因此默认当前倍率是1。柜台引用 sharedassets1 的 PackagingBasket（BoxController24371），其 `packingRate=0.30000001192092896`。

| 状态 | 默认时长/触发 | 本地状态 |
|---|---|---|
| 出现购物篮 | 0.25/currentSpeedMultiplier秒 | appearing |
| 逐件放入 | 每0.3000000119/currentSpeedMultiplier秒从携带列表末尾取一件，每件飞行0.5/currentSpeedMultiplier秒；飞行可重叠 | packing |
| 空列表结束检查 | 最后一件取走后仍等一次packingRate，再空GetObject触发关篮 | packing→closing |
| 关篮等待 | 0.75秒 | closing |
| 取篮 | 箱子沿路径移动0.5秒到顾客手中 | pickup |
| 等待支付 | 取篮到手后再0.5秒，转身Tween的OnStart回调付款 | payment-wait |
| 支付/离场 | 此刻记收入与服务数，顾客开始离开，普通客名额立即补位 | cash-flight |
| 纸钞飞行完成 | 付款后0.349999994秒才GiveObject成为可拾纸钞 | cash-flight.cashLanded |
| 释放柜台队首 | 付款后0.5秒，员工转待机，后方顾客前进 | 释放checkout |

3件商品在理想帧划分下：3.2秒付款、3.55秒纸钞可拾、3.7秒释放队首。Unity逐帧量化会带来帧级偏差。源码使用Float32累计与小容差，避免raw .3000000119在双精度比较下凭空多等一帧。

服务只在开始时要求就绪队首与玩家/员工在岗。开始后原BoxController.Update只看shouldStartPacking，不再检查玩家站位。因此玩家离开仍会继续完成；玩家和员工同时在岗共用一笔服务，不可叠加加速或重复计钱。

付款总价在开始时固定。原MatCustomer.ReduceInput逐件移除携带商品，但calculatedRewardAmount不减；本地basket保存购买记录，`checkoutPacked`控制可见待装商品递减，避免最后空篮结算为0。

纸钞只在.35秒落地时加入cashPickups，`coinPickupDelay=0`，没有旧版额外.25秒的重复等待。关闭屏外钱币飞行动画的原优化分支未按相机可见性分叉，本地统一保持默认可见飞行时序。

## 呈现接口

- `station.checkout`：customerId、phase、timer、duration、packed、items、total、startedAt、lastPackedAt、lastProduct、transfers、cashLanded、paymentRecorded、multiplier、packingRate。
- `transfers`：每项product/index/startedAt/duration，支持0.5秒飞行互相重叠，顺序LIFO。
- `customer.phase`：queue→checkout→exit；`checkoutPhase`同步细分阶段；`checkoutPacked`递增。
- 中途保存保留checkout及已付款/已落地标志。恢复后不重复收费、落钱或丢失待落款。
- 队首到位和开始服务时朝向柜台，不保留寻路末段的侧向。

## 普通顾客生成

已取消自设每6秒最多10个顾客。APK CustomerManager.Update只有VIP、车辆、盗贼生成逻辑，普通客按解锁名额激活并在付款/空手返回时补位：番茄架1、番茄田1追加为2、番茄田2追加为3、鸡舍1追加为4、小麦田1追加为5、tile2追加为6、收银台B追加为7。

首次激活采用原场景对应代理位置并等待原1秒后找货架；以后替换从原4随机出生点直接接下一需求。退出者可与新补位者同时可见，但不占购物名额。旧档超额顾客保留物品、服务进度和收入，停止补新直到自然降至名额；测试override maxCustomers0仍禁自动顾客。

相关证据见 `customer-spawn-evidence.json`、`customer-manager-decoded.json`、`customer-spawn-native.txt` 与 `CustomerSpawnRules.ts`。

## 回归

`test-checkout-native.mjs` 5项：完整3件时序、LIFO、离开不取消、重复调用不推进、玩家/员工不重复收费、packing中保存恢复、付款后待落款恢复、普通名额立即补位及旧顾客退出共存。

原玩法25项＋交互8项＋升级6项＋普通客名额4项＋收银5项，共48项相关回归通过。

额外CLI全关经营：从新档钱包0、地面原10纸钞出发，仅普通寻路/停留/送货输入，无注入货币、商品或解锁。`test-full-playthrough.mjs`通过，游戏内8029.9秒，31设施、6雇员、34建设垫、1064位顾客服务、earned8132/spent8140/money2，7种商品均补货，路径超时0。此为仿真经营验证；主任务另执行同版浏览器全流程。

## 证据文件

- `cashier-box-serialized.json`、三个对应typetree与 `decode_cashier_assets.py`：原组件完整解码。
- `cashier-timing-findings.json`、`cashier-timing-native.txt`、`cashier-give-cash-native.txt`、`cashier-cash-flight-native.txt`：时间链与回调。
- `cashier-timing-fields.json`：Tween.delay/onStart/onComplete原生字段，避免把回调顺序猜错。
- `cashier-box-anchors.json`：原柜台箱槽世界位置与矩阵。槽worldscale3不能直接施加到最终篮子；原出现Tween最终scale为1。

## 后续默认现金领取修正

上述差分/全关数字为当时快照。后续已从原GetCash独立确认并修正<=9每.1秒一张、10..20每帧一张、21+每帧两张及同帧防重。新6组现金回归和相关31个TAP项通过；本次唯一自然全关8257.7游戏秒、1008服务、earned8130/spent8140/wallet0、31/6/34、7商品全补、0路径超时。证据见 `../full-run/cash-pickup-implementation.md`、`../full-run/cash-pickup-natural-playthrough.json`。主线程追加的事件目的地yaw/rootY仅用于飞行动画；当前源文件hash追加在core-refactor-validation.json的currentFiles，历史files不覆盖。
