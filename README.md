# My Mini Mart · Cocos 首关本地复刻

本地 Cocos Creator 3.8.6 工程，使用 My Mini Mart 1.89.5 提取的首关场景、调色板、商品、角色和动作。基于提供的 `SheJianShouCheng.rar` 的 Creator 版本与项目配置建立独立首关工程。全部资源本地加载，无账号、广告或外部服务要求。

手机版视觉以用户随后提供的 `mmm-mobile.mp4` 为准；先前 `MINIMART(1).mp4` 已确认不是手机版，仅保留为历史辅助参考。经营数值与原生动画时序继续以 APK 1.89.5 为准。
手机版首关场景和开局配置需由 APK 关卡表、场景注册及实际存档交叉确认；MuMu 当前画面同时用来核对动作和 UI，不能仅凭外观判断首店身份。

当前工程保留两套独立还原：`Store01_Classic` 为普通店，`Store01_Big` 为 APK 默认选关配置对应的大店。入口、资源根和存档分开，命名及新增场景方法见 [场景目录](SCENES.md)。本轮已完成两店镜头规则、原版音频与手机预览，并通过大店97建设、27岗位、17商品的零资金自然经营验收，见 [大店完整经营记录](fidelity-audit/big-store-acceptance/full-run.json) 与 [小店镜头验收](fidelity-audit/small-store-camera/acceptance.json)。旧的 [本轮交付核验](fidelity-audit/本轮交付核验.md) 仍只描述当时的普通店版本。

埃及1201当前设计以 [视频节奏还原方案](PLANNING_EGYPT1201_VIDEO_PACING.md) 为入口，
记录首轮收入后棉田出现、连续招聘和扩张的前期节拍，目前仅保存设计，尚未实施。
[普通首关参考方案](PLANNING_EGYPT1201_TASKS_UPGRADES.md) 保留作对照。

## 试玩

双击 `启动第一关.command`，Mac 打开小店第一关 `http://127.0.0.1:8768/?scene=store01-classic`，终端同时显示同一 Wi-Fi 手机可访问的局域网地址。也可运行 `scripts/preview.command`。手机横放或竖放均可打开 `http://192.168.0.36:8768/?scene=store01-classic`；更换网络后以启动脚本显示的新地址为准。

大店预览入口为 `http://127.0.0.1:8768/?scene=store01-big`；手机同 Wi-Fi 打开 `http://192.168.0.36:8768/?scene=store01-big`。设置内可以同页切店，保持全屏，各店进度独立。发布版已重建，两店横屏、缩放、声音及往返切换见 [浏览器核验](fidelity-audit/big-store-acceptance/browser-verification.json)。

- WASD / 方向键按屏幕方向移动；点击地面自动寻路；在画布上按住拖动显示移动摇杆。
- 新档先拾取地面10张纸钞；跟随黄色箭头，站在白色四角地贴上逐币建造，离开保留已投入进度。
- 靠近自动采集、投料、取货、补货、收银与拾取金币。
- 左侧紫色齿轮打开设置和辅助设施导航；绿色按钮打开角色与员工面板。
- 默认开启 APK 原版背景音乐与经营音效；手机首次触碰画面后开始播放。设置内可分别开关音乐和音效，自动保存偏好；暂停或切到后台时停声。
- 解锁和招聘只按各店原版配置展示目标，不是每次都拉镜头。展示时暂时锁定玩家移动与自动交互，生产、员工和既有收银继续；升级聚焦时菜单隐去2.5秒后恢复。小店任务按钮可聚焦当前任务，大店默认不启用旧教程。
- 菜单中可查看设施、分支扩建、容量升级和员工招聘；需要时可清空误采物品。主角永久加速并非APK默认功能，不再提供。
- 横竖屏自动适配；手机横屏默认拉近镜头，双指张开拉近、合拢拉远。电脑滚轮缩放。右下角全屏按钮从用户点击直接调用浏览器 Fullscreen API，保持进入时的设备方向，并支持在全屏内旋转手机；可再次点击退出。
- 默认单指拖动为浮动摇杆移动。右侧“视角”按钮开启后，拖动改为调整镜头朝向和俯仰；关闭后恢复移动。“恢复默认”只还原镜头朝向，保留当前缩放及 Editor 基准。双指缩放在两种模式都可使用。
- 自动保存至当前浏览器 localStorage；暂停菜单可重新开店。全图按钮切换总览。

## 工程与构建

在 Creator 3.8.6 中打开 `cocos-first/`，场景 `assets/scenes/Store01_Classic.scene`。原模型、设施、出生点、地贴和镜头已经持久保存为编辑器节点。展开“关卡编辑 · Level”，直接调整 Transform；地贴 Inspector 的“前置地贴”数组可拖入其他地贴。移动设施父节点会同步动画、交互点、库存槽和设施碰撞。详见 [场景编辑说明](cocos-first/EDITOR_GUIDE.md)。

小店可通过 **Extension → MiniMart → 解锁编排** 拖动节点与连线、自动排列，并同步编辑教程和镜头。
草稿明确应用后才修改场景，试玩使用独立测试存档；教程与镜头关联先检查再复核，详见
[解锁编排说明](cocos-first/UNLOCK_EDITOR.md)。

`authoring/` 把节点编译为关卡数据，`level/` 保存原包默认值和数据契约，`ai/` 分离顾客与员工决策，`simulation/` 分离生产、收银、现金、移动与存档，`progression/` 管理解锁和升级，`rendering/` 管理场景与动态显示，`runtime/` 管理镜头、输入、世界图标和全屏。`MiniMart.ts` 与 `Game.ts` 负责组装和调度，不内嵌整个场景与 NPC 实现。

运行 `scripts/build.command`：Cocos CLI 输出至 `cocos-first/build/web-desktop/`，随后处理全屏 HTML 外壳。该目录是完整静态 HTML 运行包，必须通过 HTTP 服务加载，不能使用 file:// 双击直接打开。可复制整目录到任何静态 Web 服务器，无需 Node 或后端。构建命令遵循 Cocos 官方 CLI 文档：<https://docs.cocos.com/creator/3.8/manual/en/editor/publish/publish-in-command-line.html>。

唯一维护源码位于本目录；`gameplay/Game.ts` 是 `cocos-first/assets/scripts/Game.ts` 的软链接。

代码统一使用 Prettier/Ruff 排版，VS Code 保存时自动格式化。所有函数和回调使用中文说明意图与作用，长期规则位于 [AGENTS.md](AGENTS.md)，安装与命令见 [开发规范](DEVELOPMENT.md)。运行 `npm run verify` 可统一检查排版、行宽、中文注释、类型与回归。

## 普通店已实现

- 原版完整首关布局：4 番茄田、12 麦田、2 鸡舍、1 牛舍、3 机器、7 货架和 2 收银，共 31 经营设施。
- 原包 34 建造地贴、分支依赖、默认费用、两次地块扩建；新档钱包0，拾取原位10张纸钞获得开店资金。
- 番茄→鸡蛋/番茄酱；小麦→牛奶/面粉；面粉＋鸡蛋→面包。
- 原七个解锁客流名额、首批原位置/1秒启动、后续即时补位；顾客购物、排队、逐件装箱、取箱、付款、落款、离场；收银后地面金币、玩家靠近收取。
- 6 岗位：双收银、双理货、厨师、饲养员；原Workers/Machines/Animals升级面板、玩家容量、员工容量/速度、机器与动物容量/生产速度升级；解锁下一超市入口后首关完成并可继续营业。
- 9种原顾客配色、正确职业外观、原手托/推车/包装槽和尘粒反馈；原角色骨骼烘焙动作：待机、跑步、搬运待机/跑步、收银。角色原始骨骼与8动作 GLB/FBX另存 `character-export/`。
- 原鸡/牛动作；原机器工作与待机、作物采摘形变。Web 播放按原骨骼顶点烘焙的实际时间戳逐帧插值，不依赖 Unity 运行库；动作切换与循环接缝连续过渡，帽子同步身体，动画网格持续复用。
- 原七商品动态库存与搬运；门接近开合；键鼠/触屏；独立本地存档；原版 BGM 与经营音效。

## 还原范围

场景、模型、贴图、角色、骨骼动作、近场地形、库存与交互槽来自原包。镜头恢复原 Cinemachine 配置；售价、基础生产时长、库存上限、出生位置、初始现金、容量升级和订单数据已逐项核对 APK 序列化与原生代码。用户参考视频仅用于核对布局与画面，不替代 APK 参数。

Cocos 材质、描边和光影仍是视觉近似，未直接移植 Unity Toon Shader；导航、员工调度、广告和远端AB变体没有逐指令移植。旧版rank代码不属于默认新升级菜单的有效门槛；新菜单StarPath配置在本APK默认关闭。原生默认收银与客流规则已补齐；Tween轨迹、临时boost、节日帽子偏好及未确认特殊运行分支在审计报告中明确区分。本轮修正经过 [修正核验](fidelity-audit/修正核验.md)；旧原型运行包不应继续当作还原版。

本版本使用独立的浏览器存档键，保留旧原型进度，不覆盖它。

角色与头顶图标流畅度修复记录见 [动画流畅度核验](fidelity-audit/动画流畅度核验.md)。头顶图标按角色复用，每渲染帧同步投影，避免重复创建图片。

完整参考视频审查及从零资金经营至全31设施/6岗位的核验记录见 [完整首关核验](fidelity-audit/full-run/完整首关核验.md)。QA独立存档使用 `?qaSlot=full-run`；重复经营可用 `qaSpeed=1..64` 固定步长快进，正常网址仍按原速度运行，不改变玩法配置。

## 检查与证据

```sh
node gameplay/test-game.mjs
node gameplay/test-navigation.mjs
node gameplay/test-slot-fidelity.mjs
node gameplay/test-apk-numbers.mjs
node gameplay/test-customer-patience.mjs
node --test gameplay/test-animation-playback.mjs
node gameplay/test-world-labels.cjs
node gameplay/test-full-run-interactions.mjs
node gameplay/test-upgrade-rules.mjs
node gameplay/test-upgrade-ui.mjs
node gameplay/test-character-presentation.mjs
node gameplay/test-puff-pool.cjs
node gameplay/test-full-playthrough.mjs
node gameplay/test-mobile-input.cjs
```

前者覆盖开局 4＋3＋3、移动碰撞、人工采集到收款、全分支31设施/6岗位、无直接注入商品的360秒自动生产与补货、部分投币存档续建和重开。后者回归左门擦角及4出生点20名顾客购物→收银→离场。

资源可复现脚本在 `scripts/` 和 `character-tools/`；`scene-export/`、`character-export/` 保留提取与验证数据。`template/` 是用户模板参考副本；旧拆包工作资料仍使用已有软链接。
