# MyMinimart 发布到 DP5

「MyMinimart 发布」和本项目的「发布到 dp5」默认发布本仓库的 `cocos-first` HTML 版：重新构建，传完整包，校验后切换。此流程不适用于 Unity 项目。

最新发布：`20261201T110319Z-cbdc2ca2a10b`（2026-12-01），详情见文末。
独立一权关试玩：`20261201T104402Z-15cf35a5f6f5`，使用下方独立入口。
木乃伊三章正式版：`20261205T004933Z-9c1d6bc3c916`（2026-12-05），运行源码1ddc9e4；旧三章及前两章预览保留回滚。

## 2026-12-05 取消通关重开后恢复经营

- 原稳定入口不变：`http://10.10.128.109:8787/previews/mummy-video/?scene=unity-egypt1201-video`。
  版本`20261205T004933Z-9c1d6bc3c916`，运行源码1ddc9e4，完整验收334c635合入本地main。
- 修复已完成标志继续冻结Game.update的问题：取消任一步重开确认或Esc关闭结束提示后恢复移动、生产和顾客调度；
  完成标志、300金币终点付款及玩家主动暂停保持。下次载入仍先提示一次。
- 完整npm run verify 912/912通过、零跳过；Creator预览、最终完整包及DP5原入口正常取消/移动复核通过。
  全程使用真实通关档隔离副本，不注入假进度、不另跑完整贯通、不清旧档。
- 标准完整Web包1040文件、168908202字节，路径`.worktrees/finale-resume/output/dp5/Mummy-1ddc9e4-9c1d6bc3c916.zip`。
  SHA-256：`9c1d6bc3c916fc77f799c2ee28dca60957120b3f6a874dec5fd4e51245fb7bf7`，DP5接收一致。
- HTTP逐文件哈希/MIME全通过；556份gzip9，143625151原字节→36747537传输字节，全部解压一致，8项identity回退通过。
  旧版20261204T135428Z-2f2709febe54保留；发布器、共享首页保持，未推外部Git、未触碰DP5 Unity/SVN。
- 证据：`fidelity-audit/finale-resume-dec05/`。本轮之后用户追加Chrome通关档性能分析，另行记录。

## 2026-12-04 通关后取消重置弹窗修复

- 原稳定入口保持：`http://10.10.128.109:8787/previews/mummy-video/?scene=unity-egypt1201-video`。
  已更新为 `20261204T135428Z-2f2709febe54`，运行源码43d2819、完整验收d652537已合入本地main。
- 两步重置确认中选择“取消，保留进度”后，当前页面不再重复弹“游戏结束”，设置可正常使用。
  刷新或重新进入已完成档仍先提示一次；未更改通关记录、金币、区域4付款或清存档。
- 完整npm run verify的912项测试全通过；浏览器已复现旧问题并复核Creator预览及正式原入口。
  正式验收用真实通关档独立副本，379金币、区域4已付300保持，原档不变，零脚本错误。
- 标准脚本完整重建成功36505毫秒，1040文件、168908083字节。完整ZIP直接传输且接收哈希一致：
  `.worktrees/finale-dismiss/output/dp5/Mummy-43d2819-2f2709febe54.zip`。
  SHA-256：`2f2709febe54148baeeab14fa5e900ac579cc30130ea3cf7c8b5adfc1f199a2b`。
- DP5真实HTTP逐文件哈希/MIME全通过；556份gzip级别9，143624728原字节→36747427传输字节，
  解压全一致，8项identity回退通过。旧版20261204T091851Z-06855ec9151b保留并验证200。
- 共享首页、发布器和其他预览保持；临时传输入口已删除404，本任务Creator和发布终端退出。
  未推外部Git，未碰DP5 Unity/SVN。证据见`fidelity-audit/finale-dismiss-dec04/`。

## 2026-12-04 木乃伊三章 FPS 正式版

- 稳定入口：`http://10.10.128.109:8787/previews/mummy-video/?scene=unity-egypt1201-video`。
  运行源码 `a4c10b7`、测试适配及验收 `b559a5f` 已合入本地main，未推外部Git。
- 仅视频关共享不透明材质的GPU实例绘制，保留原作者节点、外观及品质；金币同柜台触发按单次更新复用，
  背篓同值不重复写DOM。实际同机三章19角色/488地面金币对照，绘制提交减少约60%～66%，
  第三章主线程每帧5.17→3.45毫秒；4倍CPU限速38.10→59.94FPS。此为浏览器压力测试，非真手机数据。
- 使用原贯通存档的独立压力副本，原档不变；正常点击复核打扫、治疗、20金币付薪，以及最终包两布取放与背包UI。
  当前909项测试通过，首次全量中不依赖测试替身的长经营回归也已通过（97建设、27招聘、4812成交）；
  仅修复旧材质替身缺少默认passes数组，无运行时改动，未为此重复长回归。全部检查边界见验收记录。
- 标准脚本重新完整构建成功18159毫秒，1040文件、168908088字节。ZIP：
  `.worktrees/mummy-fps/output/dp5/Mummy-a4c10b7-06855ec9151b.zip`。
  SHA-256：`06855ec9151bd1e3c4f087ad341d28f95a2a065e0b92dcd1f1bedf50ac6035b3`。
- DP5接收哈希一致，发布版本 `20261204T091851Z-06855ec9151b`；1040文件真实HTTP哈希/MIME全通过，
  556份gzip级别9，143624706原字节→36747426传输字节，解压全一致，8份identity回退通过。
  浏览器仅新入口冒烟，正确第一章、0金币/2启动布、1442个原生renderer实例绘制生效、约60游戏FPS、零脚本错误。
  未在DP5另跑通关或清理旧存档。
- Mac同步入口：`http://10.10.129.241:8897/mummy-video/?scene=unity-egypt1201-video`，
  版本 `20261204T091838Z-06855ec9151b`，同样完整HTTP/gzip还原通过。
  原版 `20261204T082637Z-80b1bd36c5fc` 保留回滚，共享首页、发布器及其他预览保持。
  临时传输链接删除后404；任务Creator和发布终端已关闭，未碰DP5 Unity/SVN。
- 证据：`fidelity-audit/mummy-fps-dec04/验收记录.md`、`performance.json`、`verification.json`、
  `release.json`、两端HTTP验证及浏览器冒烟记录与对应截图。

## 2026-12-04 木乃伊三章反馈与区域4正式版

- 稳定入口：`http://10.10.128.109:8787/previews/mummy-video/?scene=unity-egypt1201-video`。
  源码 `d7591c8` 已合入本地 main，未推外部Git；同一个原贯通档正常输入复核后发布。
- 包含提前显露鸡舍2/3、鸡窝可见存蛋、厨房番茄/鸡蛋各20件及MAX、玩家单份大餐、
  全局单只跨三章随机小偷、医馆首客与首次操作引导、保洁先于后续房间及可见200金币价格。
  最后全部建设/招聘完成后显露300金币“区域4”，无经营内容；实付342→42弹“游戏结束”，刷新保持。
- 首次来客/三步引导及未招聘保洁价格通过逻辑、DOM、原生投影及寻路专项；本轮沿用旧贯通档，
  未另开新档重播这些首次状态。最终当前894项测试通过，原已通过且依赖未变的大店长回归不重复跑；
  排版、注释、类型与作者场景检查通过，细节与边界见 `fidelity-audit/chapter-feedback-dec04/验收记录.md`。
- 标准脚本完整重建成功26102毫秒，共1040文件、168906999字节。ZIP：
  `.worktrees/chapter2-coop-pads/output/dp5/Mummy-d7591c8-80b1bd36c5fc.zip`。
  SHA-256：`80b1bd36c5fc8cace243d5b873ba2d7e7da4e905450afab9bb36d2f383338ffc`。
- DP5接收哈希一致，发布版本 `20261204T082637Z-80b1bd36c5fc`；1040文件经内网HTTP逐一核对哈希/MIME，
  556份gzip级别9，143620294原字节→36746395传输字节，解压全部一致，8份identity回退通过。
  浏览器仅入口冒烟，第一章0金币/2布/角落桶可见，零脚本错误；未在DP5另跑通关或清旧档。
- Mac同步入口：`http://10.10.129.241:8897/mummy-video/?scene=unity-egypt1201-video`，
  本地版本 `20261204T082544Z-80b1bd36c5fc`，1040文件与556份gzip还原验收通过。
- 旧正式版 `20261204T063914Z-1a635dfa3b24` 保留回滚，其他预览、共享首页及发布器保持；
  临时传输链接删除后404，Creator与本任务发布终端已关闭，未碰DP5 Unity/SVN。
  发布清单与截图位于 `fidelity-audit/chapter-feedback-dec04/`。

## 2026-12-04 木乃伊三章正式版

- 入口：`http://10.10.128.109:8787/previews/mummy-video/?scene=unity-egypt1201-video`。
  唯一Store1201_Video入口从第一章开局，经西扩经营第二章，再扩建六房医馆；没有独立跳章入口。
- 本地main已合入源码`f54aac6`，包含用户最新6秒加工、缺料/加工/用餐反馈、启动布开田前防超时及防误丢、
  医馆常驻真实目标状态。正式作者场景保持原字节，开发Editor与CLI构建实例均已退出。
- 同一Chrome隔离新档正常输入贯通三章；最终显示“第3章目标完成”、成功周转17/12、成功营业房间6/6。
  第一章西扩200使钱包200→0、下个目标番茄80；第二章末鸡舍240使708→468，医馆260使468→208、首房160。
  不注入假进度、不另开完整回归。开局防误丢分支用正式配置专项验证，未回退贯通档另跑开局；
  改后浏览器已正常采鸡蛋到桶、货物清空且132金币保持。完整`npm run verify`864/864通过，零跳过。
- 在同源worktree运行`zsh scripts/build_dp5.command output/dp5/Mummy-f54aac6.zip build mummy-video`完整重建，
  确认build success in 23399；最终1040文件、168903528字节。
  ZIP：`.worktrees/restaurant-feedback/output/dp5/Mummy-f54aac6-1a635dfa3b24.zip`，SHA-256：
  `1a635dfa3b2453ec48708ee104c6929041e060cbb3ddf6c2e81ade2332cc269c`。
- 沿用现有DP5服务、发布脚本和预览根，只更新mummy-video；DP5接收哈希一致。
  版本`20261204T063914Z-1a635dfa3b24`，1040文件经真实LAN HTTP逐一核对解码哈希与MIME通过；
  556份gzip级别9，原字节143604128、传输36742605，全部解压一致；8份identity回退通过。
  未降低贴图质量或删素材。DP5浏览器仅入口冒烟，第一章0金币/2布/角落桶可见，零脚本错误；没有再通关或清旧档。
- 前两章版`20261204T042143Z-9024cd95d41f`保留回滚，yiquan1、desert-inn-b与共享首页保留，
  共享首页前后SHA-256仍为`bb79a20da78b3624ffd8766c6303529117f5b34e441c91cb8b69c8a0473ed5ee`。
  两端发布器SHA-256仍为`ceab452867ef79ec79ab99f8090311cdcc5f24412a043ba6f3fa1957ba8b1a2f`。
  临时ZIP传输软链接删除后404；完整包保留在Mac/DP5 Web根外，未碰DP5 Unity/SVN。
- Mac LAN入口同步为`http://10.10.129.241:8897/mummy-video/?scene=unity-egypt1201-video`，
  本地版本`20261204T063539Z-1a635dfa3b24`，相同完整包也经1040文件HTTP/gzip还原验收。
  本地服务仅沿用10.10.129.241:8897，停止或换网后该Mac地址不可用；DP5入口独立运行。
- 证据：`fidelity-audit/three-chapter-release/验收记录.md`、`release.json`、`dp5-http-validation.json`、
  `dp5-browser-smoke.json`及对应截图。跨章医馆建设资金回第一章经营约14分钟，属于实测节奏边界，未擅改价格。

## 2026-12-04 木乃伊前两章局域网待审版

- 用户已于2026-12-04确认发布，已将局域网验收的前两章完整包发布到DP5独立预览。
  DP5入口：`http://10.10.128.109:8787/previews/mummy-video/?scene=unity-egypt1201-video`。
  本记录的源码为5d91451；用户随后要求补厨房反馈并正常贯通main中的三章，再发正式包。
- Mac 入口：`http://10.10.129.241:8897/mummy-video/?scene=unity-egypt1201-video`。
  同一个 `Store1201_Video` 入口由第一章正常开局，西扩后继续第二章；不提供第二章跳关入口。
  HTTP 服务只绑定本机当前局域网地址，根目录为
  `.worktrees/egypt-throughplay/output/dp5/validation-www`，
  与原 DP5 服务及旧预览隔离。Mac 更换网络地址或服务停止后需要重新提供入口。
- 最新源码提交 `5d91451`，已合入本地 main；在 `.worktrees/loom-guide-decay` 运行标准命令完整重建，
  Creator 日志确认 `build success in 56276`，完整静态包共1040文件。
- 包：`.worktrees/loom-guide-decay/output/dp5/Mummy-5d91451-9024cd95d41f.zip`，
  168851701字节，SHA-256：
  `9024cd95d41f9a94124cca7bbfb88fb5416d6abf76f7733817928c1aea67d4ea`。
  站点身份为 `mummy-video`，本机版本为 `20261204T041019Z-9024cd95d41f`。
- 新版包含每木乃伊2布、小偷第二章门控及旧档撤出、疲劳10轮、无数量动作短牌、
  抬高避让及地面连接线、第一章常开角落垃圾桶。用户取消的三次付薪满级免工资没有保留。
  原贯通存档和同浏览器独立开局在受影响处正常输入复核通过，128项专项及格式、类型、注释检查通过。
- 追加开田后投棉→首产布取布的一次性箭头教学，取布后及读档均不重播；
  货物改为最早剩余货物满30秒后整堆闪3秒，再一起下落1.2秒后消失，金币保持。
  同一规则存档正常操作验证、41件一次清空及60金币保留、下落连续帧和53项受影响专项均通过。
- 已从局域网地址实际HTTP下载1040文件核对SHA-256及MIME，零不一致；556份gzip使用级别9，
  原字节143378922、传输36537575，解压全部匹配；8项必验资源的identity原文件回退通过。
  未降低素材质量或删减资源。完整构建在Chrome打开正确第一章，钱包0、启动布2、角落桶可见，
  错误日志为空；仅核对发布入口，没有另跑第二场通关，也未清理旧存档。
  本轮证据见 `fidelity-audit/ritual-two-cloth/体验调优记录.md`、`local-http-validation.json` 和
  `local-browser-smoke.json`；最新追加验收见 `fidelity-audit/loom-guide-decay/验收记录.md`、
  `local-http-validation.json` 及 `local-browser-smoke.json`。
  前版 `20261204T034313Z-24eac2e142b9`、首次待审版及对应完整包均保留可回滚。
- 前两章同档贯通、工资飞币及金色复工星环实测和经济风险见
  `fidelity-audit/egypt-throughplay/试玩记录.md`；HTTP证据为同目录
  `local-http-validation.json`。全自动餐馆的工资摊销与逃单收支仍有风险，餐价20未擅自改变。
- 已沿用DP5既有服务发布到独立预览根
  `%USERPROFILE%\DP5-WebPreview\www\myminimart\previews`，站点 `mummy-video`，
  base URL 为 `http://127.0.0.1:8787/myminimart/previews`，保留共享首页和旧版回滚。
  通过现有Windows App远程会话运行非管理员终端，从现有Mac内网服务临时传完整ZIP；
  DP5接收哈希与本机一致，两端发布脚本SHA-256均为
  `ceab452867ef79ec79ab99f8090311cdcc5f24412a043ba6f3fa1957ba8b1a2f`，未替换脚本或服务。
  DP5发布版本 `20261204T042143Z-9024cd95d41f`，HTTP逐一验1040文件与MIME，556份gzip解压一致，
  原字节143378922、传输36695395，8项identity回退通过。内网Chrome仅载入第一章核对入口，
  钱包0、布2、角落桶可见，错误日志为空，没有在DP5另跑通关或清存档。
  共享首页发布前后SHA-256均为
  `bb79a20da78b3624ffd8766c6303529117f5b34e441c91cb8b69c8a0473ed5ee`；
  一权关、desert-inn-b及共享旧版本保留，临时ZIP传递软链接已删除，收到的完整包保留在Web根外。
  发布证据位于 `fidelity-audit/mummy-dp5-release/`。

## 当前服务

- MyMinimart 的内网入口是 `http://10.10.128.109:8787/`。Mac 已经通过现有 VPN 路由验收。它仅绑定 DP5 内网地址，未开放公网。
- 用户登录时由 Windows 任务 `DP5 Static Web Preview` 启动。DP5 的 `%USERPROFILE%\DP5-WebPreview\www` 是专用站点根目录，脚本和上传包放在其外部。
- DP5 本机发布验收使用 `http://127.0.0.1:8787/myminimart/`。内网任务 `DP5 MyMinimart LAN Preview` 仅提供 MyMinimart 目录，不影响其他项目；两者读取同一个版本入口。
- 小店、大店使用同一版本入口，附 `?scene=store01-classic` 或 `?scene=store01-big`；跳转保留查询参数和锚点。

## 从会话发起发布

1. 在 Mac 仓库根目录运行 `zsh scripts/build_dp5.command`，记录最后一行输出的 ZIP 路径、文件数和 SHA-256。必须重建，不能用 `package-only` 冒充新构建。建议避免与同一项目的 Creator 构建同时运行。
2. 通过已连接的 Mac 和 DP5 用私有文件传输交付 ZIP（例如 ChatGPT Library）；选择该次构建的精确文件。只传构建 ZIP，不传源码、凭证或 Creator 工程。不要因 SSH 别名未配置就把密码写进仓库或开放 Windows 端口。
3. 在 DP5 运行下方命令。两台机器的脚本应来自同一版本；如果 DP5 登录启动任务未运行，先核对监听和任务，不要结束别的进程。
4. 命令必须返回正确版本和 URL；核对 HTTP 首页、资源哈希与 MIME。浏览器可用时，分别打开默认场景、小店和大店，区分 HTTP 验收与实际可玩验证。

```powershell
$base = Join-Path $env:USERPROFILE 'DP5-WebPreview'
$python = Join-Path $env:APPDATA 'uv\python\cpython-3.15.2-windows-x86_64-none\python.exe'
& $python "$base\deploy_static.py" publish `
  --site myminimart --root "$base\www" --base-url http://127.0.0.1:8787 `
  --archive '<该次收到的完整 ZIP 路径>' --sha256 '<Mac 生成的 SHA-256>'
```

发布先验证 ZIP 与逐文件清单，再生成全新的版本目录。通过真实 HTTP 验证入口、配置、脚本和引擎文件后才原子替换稳定入口；已打开的旧版不会混到新版资源，校验失败不切换。旧版暂不自动清理，回退只切换本站入口：

```powershell
& $python "$base\deploy_static.py" rollback `
  --site myminimart --root "$base\www" --base-url http://127.0.0.1:8787 `
  --release '<保留的版本号>'
```

## 独立一权关试玩站点

用户要求一权关单独发包。构建命令使用第三参数登记独立站点身份：
`zsh scripts/build_dp5.command output/dp5/Yiquan1-web.zip build yiquan1`。
完整包发布到现有服务的嵌套目录，保留共享首页与各店版本历史：

- 站点为 `yiquan1`，发布 root 为 `%USERPROFILE%\DP5-WebPreview\www\myminimart\previews`。
- 发布 base URL 为 `http://127.0.0.1:8787/myminimart/previews`。
- 内网稳定入口为 `http://10.10.128.109:8787/previews/yiquan1/?scene=yiquan1`。
- 首次发布先创建 `previews` 目录；使用相同的 `deploy_static.py publish`，
  将 `--site`、`--root`、`--base-url` 替换为上述值。无需更改监听或开放新端口。
- 构建第三参数缺省仍为 `myminimart`；按本次精确 ZIP 哈希传输与验收，不能复用旧包。
- 发布前后比对共享入口 SHA-256，证明独立发布未切换其他关卡的共享版本。

### 2026-12-01 一权关首版独立发布

- 从 `codex/yiquan-level` worktree 合并最新 main 后重新完整构建，发布 925 文件。
  ZIP SHA-256 为 `15cf35a5f6f52977fdb3008dc6ee292d5d11aad6b6580fc4ab27ef9b35be9a72`，
  版本 `20261201T104402Z-15cf35a5f6f5`；DP5 接收哈希和发布器输出均核对一致。
- 入口：`http://10.10.128.109:8787/previews/yiquan1/?scene=yiquan1`。
  使用本关独立版本与存档。经现有内网临时入口交付 ZIP，传完已删除临时软链接，
  完整 ZIP 保留在 Web 根外。发布脚本及现有监听均未更换。
- 925 文件经 LAN HTTP 下载，SHA-256 和 MIME 全部匹配原包。
  517 份 gzip 响应原字节 96,545,526、传输 20,071,953，解压校验全部通过；
  8 项必验资源的 identity 回退通过，沿用级别 9 无损压缩，未降低素材质量。
- 共享入口仍为文兄版 `20261201T103240Z-27f5b056e81b`，SHA-256 为
  `0f3c6d91af7de7fe7deaded587ba69d103aeebdddf2722b0075ce0e2fb99cb7b`，
  独立发布前后保持一致。
- 线上独立新档真实浏览器完成 651.7498 模拟秒、48 次成交、五商品首售和全部建设，
  无误聘或零碎招聘付款；两区收银归属、读档、横竖屏、DPR2 和真实触控通过，
  零脚本错误与 HTTP 失败。运行时全部 20 个作者地贴的坐标与费用匹配当前正式数据。
- 证据：`fidelity-audit/yiquan1/dp5-release-validation.json`、`dp5-http-validation.json`。
  实际玩法与截图见 `dp5-final-validation.json` 及 `dp5-final-*.png`。

## HTTP 下载优化

DP5 在发布暂存阶段给可有效压缩的静态资源生成 gzip 副本。支持 gzip 的浏览器自动接收，
其他客户端仍下载原文件。解压内容和构建产物一致，不改原始素材、画质或存档。
压缩副本不加入交付 ZIP。固定入口不缓存，版本目录允许浏览器私有缓存。
已有版本可以用 `deploy_static.py compress --site myminimart --root <www> --release <版本>` 补齐，
不会切换生效版本。停用压缩可恢复升级前的服务脚本，无需重新发布游戏。

## 以后增加其他发布项目

在各项目配置自己的构建命令、静态输出目录、`--site` 和必验资源。通用脚本使用
`pack --site 项目名 --source 构建目录 --output 发布包.zip`，可重复传 `--require`，
再用上述 `publish` 对应项目名。每个项目用独立 URL 和版本历史，不覆盖 MyMinimart。
服务不接受 HTTP 上传，只发布已授权接收的完整静态产物。不默认开放 LAN 或公网。

### 2026-11-29 首次发布

- 版本：`20261129T133432Z-f63d3e00a014`（616 个文件）。
- DP5 完整包校验通过；Mac 从内网取得首页、设置、脚本和资源配置，均为 HTTP 200。未做实际玩法验收。

### iOS 全屏入口

支持原生网页全屏时直接进入；iOS 无法原生全屏时，先保存当前店铺，再进入固定地址 `?home=1`。
从该页通过 Safari 添加到主屏幕，独立窗口会打开最新版本。普通 Safari 与独立窗口的本地存档不自动迁移。
非 iOS 无法进入全屏时保留在游戏页面。

## 无损压缩验收

发布到 dp5 默认使用静态发布器生成 gzip（级别 9）和未压缩原文件，按浏览器请求协商；图片、音频等已压缩类型保持原质量。传输 ZIP 必须为 `build_dp5.command` 从完整 Web 构建生成的带哈希包。发布验收检查稳定入口、代表性脚本或资源的 `Content-Encoding: gzip`、解压后与原文件的字节一致性，并在内网浏览器实际走一遍新增交互。新关卡用独立 URL 和存档验证，不复用旧关进度。


### 2026-12-01 新关卡与投币加速发布

- 已重新运行 `zsh scripts/build_dp5.command`，发布完整 890 文件 Web 包；版本为 `20261201T032751Z-744c1631c918`，ZIP SHA-256 为 `744c1631c9188e0c1d6d34eb1f51e71fdc56279ef51cbef22415ea3eee07c887`。
- 经现有内网 HTTP 临时入口传递该 ZIP，DP5 接收哈希一致；两端 `deploy_static.py` 的 SHA-256 均为 `ceab452867ef79ec79ab99f8090311cdcc5f24412a043ba6f3fa1957ba8b1a2f`，无需替换服务脚本。传输后已清理临时入口，ZIP 保留在发布目录之外。Windows App 输入须选择“连接 → 键盘模式 → Unicode”，避免扫描码模式丢失修饰键导致命令变化。
- 发布器完成逐文件清单校验和本机 HTTP 验收后切换稳定入口；旧版本 `20261130T134025Z-ff1367356e1d` 保留可回退。
- 内网入口 `http://10.10.128.109:8787/` 已核验新版。9 份代表性页面、配置、脚本和引擎资源均为 HTTP 200，原文件与 gzip 协商响应解压后的 SHA-256 都与本次 ZIP 清单一致，MIME 正确。
- 全部 484 个 gzip 副本在 DP5 解压后逐字节匹配原文件，使用级别 9；相应原文件共 95,328,041 字节，gzip 共 19,838,293 字节。素材质量和玩法未为压缩改动。
- 实际浏览器运行新两关：竖屏关首个 140 金币地贴约 1.37 秒、十字关 3200 金币约 2.00 秒完成，钱包、支付总额和统计守恒。横竖屏的两次确认重置、取消、同关重开及其他店存档保留均通过，无浏览器运行异常。
- 默认入口、小店和大店均已在全新浏览器实际加载本次版本，无运行异常，见 `fidelity-audit/pad-payment/dp5-existing-scenes-smoke.json`。
- 构建与资源证据见 `fidelity-audit/pad-payment/dp5-release-validation.json`、`dp5-resource-validation.json`、`dp5-http-validation.json`，重置证据见 `fidelity-audit/editor/dp5-reset-http-final-20261201.json`。


### 2026-12-01 性能优化版发布

- 用户本地验证后授权发布。重新运行 `zsh scripts/build_dp5.command`，完整 890 文件包已发布为 `20261201T035936Z-d50c5f04b234`，ZIP 为 28,874,305 字节，SHA-256 为 `d50c5f04b234a0570ddf2018124748ed40ee3387e7e0a9c192016fee9f06dcd6`。
- 本次包含所有关卡共用的渲染/动画/寻路优化，以及 `finish_web.py` 的 Creator 3.8.6 Web VSync 限帧修正。DP5 接收 ZIP 的 SHA-256 与本机一致；发布脚本仍为 `ceab452867ef79ec79ab99f8090311cdcc5f24412a043ba6f3fa1957ba8b1a2f`，未替换服务或开放新端口。
- 沿用现有内网 HTTP 临时入口交付 ZIP。DP5 可用 `curl.exe --fail --silent --show-error --output <文件> <临时地址>` 下载，避免 Windows PowerShell 进度显示拖慢传输。传完已删除本机临时入口，完整 ZIP 保留在 Web 根目录外。
- 原子发布后，从 Mac 经内网 HTTP 下载全部 890 份文件，并将解压后的 SHA-256 与本次 ZIP 原字节清单逐项比对，全部通过。其中 484 份响应采用 gzip（级别 9），原大小 95,330,387 字节，压缩后 19,839,228 字节，零不一致；9 份代表资源的 identity 回退、MIME 和 gzip 协商也通过。
- 默认入口与小店、大店、竖屏、十字四个显式场景均在独立浏览器加载成功，均确认实际执行新版 Web VSync，零运行异常。
- 线上十字关店内通道连续移动约 8 秒：约 60 FPS，最长帧约 16.8 ms，485 个显示间隔对应 485 次引擎更新，漏更新 0，相机与角色偏差为 0。完整性能采样仍以此前本机对照报告为准，不把此冒烟验证扩称为各店完整性能采样。
- 旧版本 `20261201T032751Z-744c1631c918` 保留可回退。已停留旧版本路径的页面，应重新打开稳定入口 `http://10.10.128.109:8787/`，以进入本次版本。
- 证据：`fidelity-audit/performance-20261201/dp5-release-validation.json`、`dp5-all-files-validation.json`、`dp5-resource-validation.json`、`dp5-movement-validation.json`、`dp5-scenes-smoke.json`。

### 2026-12-01 首店重置后键盘修复发布

- 已按 `zsh scripts/build_dp5.command` 重新构建并发布完整 890 文件包，版本 `20261201T043125Z-c9bf7d55b1b5`，ZIP SHA-256 为 `c9bf7d55b1b5179d36c25e8cf8465574653ed55b193028e59058a9efab9b8838`。DP5 接收哈希一致，稳定入口经内网确认已切换；旧版本 `20261201T035936Z-d50c5f04b234` 保留可回退。
- 输入修复优先读取物理键位，兼容输入法 `Process` 事件；教程镜头锁控期间保留按住状态、暂停方向输出，展示结束自动恢复。菜单、失焦与松键仍清理对应输入，镜头时序未改。
- 线上独立浏览器执行第一关两次确认重置，重开后钱包为 0、设施和按键为空。用测试夹具建立截图中的收银台、首货架、剩余 3 元进度，英文 W/A/S/D 与输入法事件四方向共 8 项均实际移动，无运行异常；未把夹具验证称为完整自然游玩。
- 线上真实教程镜头期间按住 D，400 ms 内角色静止、方向为零；展示结束无额外 keydown 即恢复，250 ms 移动约 5.74 单位，松键后方向归零。
- 内网 HTTP 下载全部 890 份文件，与交付包原字节清单逐项比对全部通过。484 份 gzip 响应的原字节共 95,330,883、压缩字节共 19,839,435，零不一致；9 份代表资源的 identity 回退和 MIME 均通过。沿用原发布器的级别 9 压缩和原文件回退，未降低素材质量。
- 证据：`fidelity-audit/keyboard-20261201/validation.json`、`classic-keyboard-dp5.json`、`classic-held-dp5.json`、`dp5-all-files-validation.json` 与 `键盘修复核对.md`。请从稳定入口 `http://10.10.128.109:8787/?scene=store01-classic` 进入新版，旧版本路径刷新仍会留在旧版。

### 2026-12-01 文兄关1发布

- 重新运行 `zsh scripts/build_dp5.command`，最终完整包905文件，版本 `20261201T055032Z-50314abd25ca`，ZIP SHA-256 `50314abd25ca0858b5e72047639e7dc7f01a8571af80eb9d7e22857a1edaab88`。DP5接收哈希一致；发布器仍为 `ceab452867ef79ec79ab99f8090311cdcc5f24412a043ba6f3fa1957ba8b1a2f`，未更改服务或开放新端口。
- 独立入口：`http://10.10.128.109:8787/?scene=wenxiong1`，Creator 场景 `Store01_Wenxiong`，独立存档。原四个关卡入口保留。
- 左区原祭坛位置落实为收银台，尸体区域与展示只做标区。区域标牌只显示原设计名称；区域2以40现金整体解锁，之前隐藏内部设施、任务平台和标牌。左右门分组购物、各回所属收银台，黄油开放后25%订单可跨区。
- 新关纯Game自然经营、Creator源预览、Web构建与DP5实际浏览器均完整通过采集、补货、原料加工、两区购物收银、地贴付款、交货通关及中途读档。DP5浏览器960.12模拟秒、87次成交、7次跨区购物，三类目标各交5件，零脚本报错、零HTTP失败；未注资、造库存、直接解锁或传送。
- 905文件经内网HTTP下载，解压后SHA-256逐一与最终ZIP清单一致；498份gzip响应原字节95,732,714，压缩后19,901,972，零不一致。沿用级别9压缩与原文件回退，代表资源identity和MIME验收通过，未改变素材质量。
- 手机摇杆、双指缩放、390×844与844×390横竖屏、2倍物理画布及真实相机aspect、两次确认重置与其他存档保留均通过。Creator移动设施并保存后，预览中的设施、交互点及货物槽同步改变，验证后已恢复布局。
- 旧版本 `20261201T043125Z-c9bf7d55b1b5` 保留可回退；两份本轮接收ZIP留在Web根外。证据位于 `fidelity-audit/wenxiong1/`。

### 2026-12-01 文兄关1分步解锁与地贴调整发布

- 完整重新构建并发布905文件，版本 `20261201T061835Z-0e110ea2c9b0`，ZIP SHA-256 `0e110ea2c9b088f88b61bf1fb7b4bbac3446356a50069c4414b5959462c9c496`，DP5接收值一致。入口仍为 `http://10.10.128.109:8787/?scene=wenxiong1`。旧版 `20261201T055032Z-50314abd25ca` 保留回退，临时传输软链接已移除。
- 恢复普通首店原版斜视镜头参数。初始只开放左收银台和绷带架；两组棉田各自解锁后出现平面标区及旁边的番茄，棉田内部没有作物实体。未解锁设施的标牌和任务UI隐藏。
- 右区40现金只开放场景，再依次付费建设收银台、产奶点、货架、黄油机、黄油架、奶酪机及奶酪架；所有必需建设合计250现金。地贴按完整图案范围避开边墙、设施和同时存在的其他地贴，显示面抬到地面之上；13个有效建设/招聘地贴的间距和可达性检查通过。
- 最终DP5真实浏览器以普通寻路、采集、补货、加工、收银、地贴付款和实物提交完成1025.30模拟秒流程，91成交、4次跨区订单，三目标各5；中途读档成功，零脚本异常和HTTP失败。自然流程不注资、不造货、不传送、不直接解锁。收入275加奖励60减建设250，余额85。
- 手机触控、双指缩放、390×844及844×390横竖屏、DPR2物理画布与相机比例、双确认重置、其他存档保留、重置后键盘移动，以及四个原有场景冷加载全部通过。独立棉田显隐专项使用明确的解锁夹具，不计入自然流程。
- 全905文件经内网HTTP下载校验与原包一致，498份gzip响应原字节95,737,452、压缩后19,902,797，零不一致；9份identity回退通过。沿用级别9无损压缩与原文件回退，未调整素材质量。
- 静态格式、行宽、中文函数注释、类型和Python格式检查通过。全量验收曾因13项旧测试夹具失败，夹具已修复，其余82文件452测试随后全部通过；耗时的大店完整自然经营用例在该次全量中已通过，未重复运行。没有将先前失败的整条 `npm run verify` 写为成功。
- 证据：`fidelity-audit/wenxiong1/validation.json`、`update-dp5-browser-flow.json`、`update-dp5-ui-validation.json`、`update-dp5-farm-visibility.json`、`dp5-http-validation.json`、`pad-clearance-audit.json`。

### 2026-12-01 文兄关简化解锁与原生交互作者版发布

- 从已合并 main 的同源 worktree 重新运行 `zsh scripts/build_dp5.command`，完整包907文件。
  版本 `20261201T093356Z-0e6efb55a541`，ZIP SHA-256 为
  `0e6efb55a54168c9be0dfb584e80926b9c294d874d21c9cb02317d0453e9bf05`。
  DP5接收哈希一致，发布器返回907文件及成功版本；两端发布脚本哈希仍为
  `ceab452867ef79ec79ab99f8090311cdcc5f24412a043ba6f3fa1957ba8b1a2f`。
- 本次包含文兄关直接前置简化、招聘/任务分支修正、可保存的取货/排队/工作点和互动区域编译，
  以及凹多边形交互判定。Editor 彩色标记在游玩中隐藏；辅助编辑能力在 Creator 使用。
- 内网入口 `http://10.10.128.109:8787/?scene=wenxiong1` 已确认切换。
  实际浏览器以独立新档自然经营，1041.33模拟秒、93单成交，三个实物提交目标各5件，
  中途保存读档成功；左右顾客均回所属收银台，主线每次只开放下一块建设地贴。
  手机触控、横竖屏/DPR2画布与相机比例通过，零脚本异常、零HTTP失败。
  默认入口及普通店、大店、竖屏、十字四个显式入口均在独立浏览器冷加载成功，零运行异常。
- 从Mac经内网HTTP下载全部907文件，解压后SHA-256逐一与交付清单匹配，MIME通过。
  500份gzip响应原字节95,979,617，压缩后19,987,448，零不一致；8项必验资源的identity回退通过。
  沿用原发布器级别9压缩与原文件回退，未降低素材质量。
- 临时ZIP传输入口已移除，完整ZIP留在Web根外；旧版 `20261201T061835Z-0e110ea2c9b0` 保留回退。
  已停在旧版本目录的页面需要重新打开稳定入口。
- 证据位于 `fidelity-audit/editor/`：`dp5-validation.json`、`dp5-mobile.png`、
  `dp5-completed.png`、`dp5-http-validation.json` 和 `dp5-scenes-smoke.json`。

### 2026-12-01 文兄关布局、开局客流与分区招聘反馈版发布

- 源码已通过 `ba0f7bc` 合并 main，从保留的文兄关 worktree 重新执行
  `zsh scripts/build_dp5.command`，完整包907文件。版本 `20261201T103240Z-27f5b056e81b`，
  ZIP SHA-256 为 `27f5b056e81b472f630c28ab2381e4350d8968462f645d0a883c9c17f5bfa072`，
  DP5接收哈希一致。未包含一权关未合并的施工内容，也未操作其 Creator 3000。
- 本次恢复原区域、仅南侧稍扩；正常大小的地贴放在对应物件前方，棉田地贴避开边栏。
  首架单客，第二田后再加第二客；前10个实际订单各2番茄。树脂先架后源，
  两区共4个岗位按串行建设链穿插招聘、每岗只付费解锁一次。
- 稳定入口 `http://10.10.128.109:8787/?scene=wenxiong1` 已切换到本次版本。
  DP5真实浏览器自然经营1000.55模拟秒、140单成交，4岗各雇一次，三项实物提交各5件，
  中途保存读档、前10订单、手机触控、横竖屏/DPR2画布与相机比例通过；零脚本异常、零HTTP失败。
  默认入口及原四店独立冷加载通过。
- 经内网下载全部907文件，解压后SHA-256与本次原包逐项一致，MIME通过。
  500份gzip响应原字节95,989,072、压缩后19,989,824，零不一致；8项identity原文件回退通过。
  沿用发布器级别9无损压缩，素材质量和玩法未为压缩改变，服务与端口未更换。
- 临时ZIP传输入口已移除，完整ZIP留在Web根外；旧版 `20261201T093356Z-0e6efb55a541` 保留回退。
  停留旧版本路径的页面需重新打开稳定入口。本轮worktree与两个Creator均保留。
- 按用户要求，验收后已通过飞书私聊将稳定入口发给倪文斌，并核对发送后的消息内容及接收人。
- 证据位于 `fidelity-audit/wenxiong-feedback-20261201/`：`dp5-http-validation.json`、
  `dp5-scenes-smoke.json`、`dp5/local-html-validation.json` 及同目录实际浏览器截图。


### 2026-12-01 文兄关三客错峰与前期节奏版

- 源分支先整合当前 main（`9dd8aeb`），再按 `zsh scripts/build_dp5.command` 完整重建925文件。
  版本 `20261201T110319Z-cbdc2ca2a10b`，ZIP 29,096,513字节，SHA-256 为
  `cbdc2ca2a10b7128267197efbb7ce6844882f87b301692c363ea3fadbe605078`；DP5接收哈希一致。
- 正式稳定入口 `http://10.10.128.109:8787/?scene=wenxiong1` 已切换。
  首架3客错峰、二田后左4客、右区2客，真实角色动画包围要求下采用4.2净距和更宽取货点。
  前区首轮完整供货收银约20秒，其后各次建设/招聘约7–12秒；不宣称跨区搬运和所有地贴均十秒。
  建设190加四岗招聘80，共270，单价和成本只调整文兄关；人物移速和收银动画时序保留。
- 本次含当前main已合并的一权关源码；一权独立试玩站点未替换。
  发布后实际核对 `http://10.10.128.109:8787/previews/yiquan1/?scene=yiquan1` 仍指向
  `20261201T104402Z-15cf35a5f6f5`。未操作一权Creator 3000。
- DP5独立浏览器自然流程440.89模拟秒、76单、四岗位和三项交货完成，前10订单、中途读档、
  手机触控、横竖屏/DPR2画布和相机比例通过；每步顾客最小根距4.2，零脚本异常、零HTTP失败。
  默认入口、原四店及一权入口共6次独立冷加载全部通过。
- 全925文件经内网HTTP下载，解压SHA-256与原包逐项匹配、MIME通过。
  517份gzip响应原字节96,550,639、压缩后20,073,410，零不一致；8项identity回退通过。
  沿用级别9无损压缩与原文件，未降低素材质量；临时传输链接已移除，完整ZIP留在Web根外。
- 验收后已按用户要求通过飞书私聊把新版入口和节奏说明发给倪文斌，并核对接收人与已发送消息。
- 原版 `20261201T103240Z-27f5b056e81b` 保留回退。源码最终合并及检查记录见本轮节奏验收文档。
  证据目录：`fidelity-audit/wenxiong-pacing-20261201/`，包括 `dp5/` 实际浏览器截图/结果、
  `dp5-http-validation.json`、`dp5-scenes-smoke.json`、`customer-body-clearance.json` 和 `pacing.json`。
