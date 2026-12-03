# Unity MiniMart → Cocos Creator

双击 `scripts/import_unity_map.command`：默认读取
`~/Documents/MiniMart-UnityImport/Packages/MinimartEgypt1201.zip`，
打开当前 worktree 的 Creator 3.8.6，并导入/打开 `Store1201_Egypt`。
重复导入同一包保留已保存的地编修改。不同源包不得覆盖同名资源，需使用新名称。
本轮源包 SHA256：`758309355febb62772989e2c94f873d7a463c3b78d3c012188233392f3f43bc8`。

## 两种模式

默认 `egypt1201` 模式包含已适配的普通经营：采集、加工、补货、排队、收银、领取现金、建设、招聘。
用户明确省略木乃伊/尸体搬运；原祭台使用普通收银逻辑。
棉田按后续要求映射为镰刀挥割：命中后直接飞料，不进背包；只在已建织布机间轮询均分。
挥割周期0.325秒（比第一版快一倍）；每刀最多3片，25片棉花独立再生，命中消失、6秒后原位再生。
入口和成品容量各9999，每侧显示16层、每层4槽（其余库存计数保留），按原加工速率产出。
镰刀为本轮轻量程序网格，挥割通过持物基础动作叠加肩臂变形，不依赖外部模型安装。

静态地图导入示例：

```sh
zsh scripts/import_unity_map.command --package /绝对路径/UnityMap.zip \
  --mode static --template mm_egypt_environment1201_layout \
  --name imported-egypt-layout --scene ImportedEgyptLayout
```

`static` 生成可编辑原生模型、材质、UV、完整变换和 LevelAuthoring 场景，
不会把 Unity C#/Lua 自动翻译成 Cocos 玩法。其他地图要可玩，需要单独适配交互/导航/经营规则。
输入是 AssetLab 导出的 `unity-export.json`、`geometry-audit.json`、`textures/` 格式资产包，
并非直接拖任意 Unity 工程或 `.unity` 文件。1201 还需 `source/*.lua`、`source-icons.json`。
只读取已导出包，不执行包中的脚本。可用 `--check-only` 先检查路径、包哈希和 Creator 身份。

## 原生编辑与限制

场景位于 `cocos-first/assets/scenes/Store1201_Egypt.scene`；模型、碰撞、出生点、镜头、
互动点与区域可在 Creator 编辑保存，运行优先使用作者结果。
构建入口为关卡菜单「Unity 埃及1201」，独立存档键不影响旧关卡，旧默认关卡保留。

环境根非均匀缩放、父子旋转及剪切已处理；Unity→Cocos 采用10倍坐标、渲染Z反射、
反转三角绕序与UV纵轴。人物复用 Cocos 原角色动画，按源实例测量身高校准。
所有货架使用完整可见 mesh 占地。右柜台源现金槽与 Collect 反侧，适配时保留槽间距并移到领取区；
右队列保留源队首和7单位间距，在店内转弯绕开货架。灰色无贴图代理隐藏，恢复原有带纹理桌体。
这几项是已记录的普通经营适配，不声称逐字移植 Unity 玩法。

## 源工程与产物

DP5 新入口 `Documents\MiniMart-AssetLab\Export-MiniMartForCocos.ps1`：
默认在既有隔离复制件运行导出；`-CheckPathsOnly` 验路径，`-PackageOnly` 重打已有导出。
本轮复验了后两种入口，不重复完整 Unity 导出；源快照更新需要在 SVN 外单独准备。

DP5 原 SVN 工程 `C:\1011422_minimart\UnityPrj` 只读；
隔离复制件、C#导出器、低模样本、日志和 ZIP 均位于
`C:\Users\zhuoyikang\Documents\MiniMart-AssetLab`。
Mac 缓存/包位于 `~/Documents/MiniMart-UnityImport`。守卫拒绝 SVN 路径、符号链接及越界 ZIP。
不会自动写入原 Unity 工程，不提交 SVN，不公开资产。
内网传输沿用用户已授权方式，接收后核对 SHA256 并删除 Web 临时源文件。

当前模型为保真迁移，未批量减面；旧 AssetLab 减面样本独立保留。
文件/三角数变少不能替代帧率实测。

## 验收入口

- `node --test gameplay/test-unity1201.mjs`：非均匀祖先变换、所有货架与收银业务点。
- `node scripts/run_unity1201_flow.mjs`：原开局自然移动/驻留，完成全建设及五类商品首售。
- `node scripts/validate_unity1201_browser.mjs`：真实浏览器出生人物、触控、经营、存档和屏幕比例。
- `node scripts/validate_unity1201_authoring.mjs apply/restore`：作者点位保存和预览生效验证，成对执行。

原始证据留在 `temp/unity1201/`，归纳记录见 `fidelity-audit/unity1201/verification.json`。
