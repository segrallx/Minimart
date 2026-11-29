# My Mini Mart 首关经营状态机

唯一源码：`../cocos-first/assets/scripts/Game.ts`。本目录 `Game.ts` 为软链接，供独立测试使用。

运行测试：`node --experimental-strip-types test-game.mjs`（Node 22+）。

## API

- `new Game({onEvent,config})`：创建模拟；`state` 是可序列化经营状态。
- `update(dt,{x,z})`：每帧最多推进 0.1 秒；方向输入自动归一化；无输入时继续点击寻路。
- `moveTo(x,z)`、`cancelMove()`、`findPath(from,to)`、`teleport(x,z)`。
- `station(id)`、`state.stations`：31 个设施，`active/unlocked` 决定是否显示及参与生产、碰撞、购买。
- `unlocks`（同 `expansions`）：34 个包内默认建设垫，含 `id,name,cost,paid,remaining,x,z,available,unlocked,complete,nodeName,stations,requires`。`unlock(id)` 全额支付可用建设；靠近垫站定也会逐币支付。
- `jobs`：6 个岗位，字段同建设垫并含 `hired,role`。`hire(id)` 招聘；也可站垫逐币招聘。
- `upgrades`：容量、速度；`upgrade(id)`。玩家容量、四移动员工容量/速度及六生产设施容量/速度使用APK默认原生规则；升级类别、ownerId、type、nextForOwner与价格均在选项中提供。
- `serialize()` / `load(stringOrObject)`；`save(storage,key?)` / `restore(storage,key?)`：使用传入的 localStorage 或同形接口，不依赖浏览器。
- `reset()` 重开；`state.paused=true/false` 暂停。
- `snapshot()` 获取深拷贝。

`state.player` 有 `x,z,yaw,moving,inventory,capacity`；顾客与员工亦有 `x,z,yaw,inventory,moving`（顾客购物篮在 `basket`）。`state.cashPickups` 是落地金币，只有玩家进入对应收银台拾取区域才增加钱包。`state.money` 钱包，`earned` 已收金币，`checkoutRevenue` 顾客结算额，`served` 已结账顾客数，`completed` 原场景下一超市入口解锁。

## 设施与动作

- 架：`tomatoShelf,eggShelf,sauceShelf,wheatShelf,flourShelf,breadShelf,milkShelf`；玩家补货点 `usePoint`，顾客点 `customerPoint`。
- 生产：`blender,mill,oven,chicken1,chicken2,cow`；`inputPoint` 投料，`outputPoint/usePoint` 取货，`recipe`、`inputs`、`stock`、`processingProgress`。
- 农田：`tomato1..4,wheat1..12`；`usePoint` 采集，库存再生。
- 收银：`cashierA,cashierB`；`usePoint` 员工侧，`customerPoint` 顾客侧；`queue`。

原配方：番茄喂鸡产蛋、番茄搅拌出酱、小麦磨粉、小麦喂牛产奶、面粉加蛋烤面包。原岗位：ShelfA 补番茄/蛋/酱；ShelfB 补麦/粉/面包/奶；ChefA 给搅拌机/磨坊/烤箱投料；FarmerA 给双鸡舍/牛舍投料；CashierA/B 自动结账。员工按任务服务计数公平调度，避免只照顾一个持续缺货的货架导致其他生产链饥饿。

## 证据与重建边界

布局、31设施坐标、配方、玩家速度23、初始容量3、拾放间隔0.05秒、新档钱包0+10张地面纸钞、34建设垫的分支依赖/位置/费用、6岗位及雇佣费用采用本地 `com.KisekiGames.smart` 1.89.5 的提取数据与同伴只读核对结果。原始场景：`minimart-all/工作资料/提取/level1.json`。解锁链来自 APK `MatActivateController` / `MatUnlockUpgradeController`；运行时远端变体可能改变包内默认价格。

商品售价、生长加工基础时长、容量与升级规则按APK核验。默认收银按出现/逐件装箱/取箱/付款/落款/释放原生时序运行；普通顾客按原七个解锁名额补位，首批使用原位置和一秒启动。简化A*、碰撞与员工任务优先级仍为重写逻辑，Tween曲线未逐帧移植。`state.stage` 仅表示已建设垫数量，不能用作线性阶段或建筑显示判断。

原版下一超市入口在烤箱建成后以100金币解锁，因此通关不强加额外收入或“必须所有可选农田建完”的条件。可在通关后继续扩建、雇佣及经营。

## 验证

6项状态机端到端测试：初始10金币三步建设；对角移动归一化与点击路径碰撞；真实采集→补货→顾客购买→玩家收银→落地金币拾取；逐分支建设并招聘全部6岗位、开放全部31设施；无直接注入物品的360秒自动经营验证7种商品上架与5条加工产出、自动收银；部分投币存档续建、存取一致、非法文本拒绝与重开。
