# ROK「救助难民迭代」复用素材库

来源：用户提供的 `ROK_PA_Applovin_救助难民迭代_20261110.html`。
整理日期：2026-12-03。源引擎 Cocos Creator 3.8.7；MiniMart 工程使用 3.8.6。

模型和骨骼动画已经拆出为自包含 GLB；原始动画、贴图、材质参数和来源索引同时保留。
本次是素材整理，没有更换 MiniMart 玩家、员工、顾客，也没有修改经营逻辑或关卡。

## 如何查看

在仓库根目录执行：

```sh
python3 -m http.server 18941 --bind 127.0.0.1 --directory asset-library/rok-refugee-20261110
```

打开 <http://127.0.0.1:18941/preview.html>。模型目录可筛选角色、预制道具、场景道具和未关联网格；
角色可切换动画、暂停和拖动时间。预览无 CDN 依赖，全部资源来自本机。
请通过本地 HTTP 打开，浏览器直接双击 HTML 时可能限制模型读取。

## 已整理内容

| 目录/文件 | 内容 | 复用方式 |
| --- | --- | --- |
| `models/characters/` | 主角、难民、NPC、小弟，共 4 个角色 GLB | 网格、贴图、骨骼和适用动作一起导入 |
| `models/props/` | 收银台、桌子、床、推车、货物/套装、罐子、树木等 | 自包含静态 GLB，按需求选用 |
| `models/scene-props/` | 原场景中的井、门、墙、锅、勺、箱桶、石头等 | 从场景中独立导出，保留原局部形状和比例 |
| `models/unreferenced-meshes/` | 6 个补存网格（5 个无引用、1 个源禁用的 ItemBag） | 几何保留；5 个无引用网格使用默认材质，ItemBag 保留原材质 |
| `animations/` | 原始 25 个 CCON 二进制动画 | 22 个骨骼片段、3 个 UI/引导片段，作为原始证据 |
| `textures/` | 71 张原始图片 | 字节原样保留，包含 3D 贴图、UI 和特效图 |
| `materials/` | 95 份材质参数、15 份编译 Effect 记录 | 用于查色值、贴图和原着色器行为 |
| `catalog.json` | GLB 列表、动作、节点数、导出警告、源 UUID | 查找和自动化复用 |
| `source-index.json` | 原始资源 UUID、用途、路径、SHA256 | 回查来源和去重 |
| `extraction-manifest.json` | HTML 哈希和全部 278 个归档条目的哈希 | 核对原包，未复制广告引擎或逻辑到素材库 |
| `browser-verification.json` | 全部 GLB 的浏览器装载与 34 个角色动作实例的实际采样 | 检查动作和页面 |
| `verification.json` | 模型格式与转换验证 | 以最终导出结果为准 |

共 43 个已加载的原始网格，整理成 41 个独立 GLB 文件；部分模型由多个网格构成，
难民与 NPC 又复用了同一套原始网格/骨架，因此文件数与网格数不同。

## 角色与动作

| 角色 | 动作 | MiniMart 可参考用途 |
| --- | --- | --- |
| `player` 主角 | `idle`、`run`、`walk`、`idle_pick`、`run_pick`、`walk_pick` | 普通移动、持物待机、搬运移动 |
| `小弟` | `idle`、`run`、`idle_bag`、`run_bag` | 普通员工和持袋搬运 |
| `难民` / `npc` | `idle`、`run`、`run_ditou`、`paozao`、`climb`、`sleep`、`sit`、`eat`、`stand`、`push`、`idle_push`、`die` | 顾客行为、坐下吃饭、休息、推车等 |

22 个唯一骨骼片段分属 3 套骨架。难民与 NPC 两个文件各自带完整的 12 个动作，方便独立使用，
这不代表存在 34 个不同的原始骨骼动作。不要直接把动作绑定到 MiniMart 现有骨架；
使用配套角色，或另做骨骼重定向。动作名表示源素材命名，实际姿势以预览为准。

## 导入 MiniMart 时

1. 从 `models/` 选择需要的 GLB，导入目标 worktree 的 Creator `assets/`；先选素材，避免把原始 UI 和编译证据一并导入。
2. 角色 GLB 已内嵌 PNG 贴图、骨架、逆绑定矩阵和动作，无需单独寻找贴图。GLB 内 PNG 来自 WebP 的无损解码，原 WebP 保留在 `textures/`。
3. 在 Creator 中检查模型实际大小、朝向、原点与动画，保存自己的预制体。原始比例差异较大；预览自动取景不会修改 GLB 的源比例。
4. 按 MiniMart 的移动与持物规则接入动画状态；货物挂点、触发区、导航和碰撞须另外配置。
5. 本次已经验证 GLB 格式及独立浏览器加载/动作播放；**尚未在 MiniMart 运行时替换角色或验收 Creator 导入后的玩法**。

GLB 保留通用材质色值、基础贴图和透明度。源项目的 HSV/自定义光照、粒子、水波、描边、
UI 动画和游戏脚本不会自动变成 glTF 行为；需要这些效果时参考 `materials/` 记录重新适配。
收银台、门、床、桌子等模型只是视觉素材，不附带经营、开门、排队或交互逻辑。

主角原场景缺少一个动画末端目标 `Bip001 L Finger1Nub`。转换跳过该缺失目标并记录警告，
没有虚构缺失节点。其余有效骨骼通道照常导出。
源动画包含裁切点之前的负时间关键帧；GLB 按片段时长裁切，并通过插值补齐边界。
源箭头的非规范切线已归一化；原动画及贴图证据仍保持原字节。
主角的 `ItemBag` 渲染器在源场景中禁用，已从角色可见几何中拆离并单独保存；
角色根节点原本处于隐藏状态，作为独立素材查看时启用，原状态保存在 GLB extras。

## 如何重新提取

原 HTML 不入库，留在用户提供的 Downloads 路径。归档拆包脚本只解析 JSON 和 Brotli 字节，不执行来源脚本。
运行时读取阶段使用隔离 Chrome，只允许本次临时回环服务，阻断广告商店、统计及其他外部请求。

需要 Node.js、Chrome、Python 3（Pillow、msgpack）；提取工具依赖可安装到本机忽略目录。
已有环境时直接选择确认能导入 Pillow/msgpack 的 Python 解释器，不必重装；以下示例创建独立环境：

```sh
npm install --prefix temp/asset-tools playwright three esbuild gltf-validator
python3 -m venv temp/asset-tools/python
temp/asset-tools/python/bin/python -m pip install Pillow msgpack
PA_PYTHON="$PWD/temp/asset-tools/python/bin/python"
node scripts/extract_rok_pa_archive.mjs \
  '/Users/yikangzhuo/Downloads/ROK_PA_Applovin_救助难民迭代_20261110.html' \
  temp/rok-pa-unpacked
node scripts/capture_rok_pa_runtime.cjs \
  '/Users/yikangzhuo/Downloads/ROK_PA_Applovin_救助难民迭代_20261110.html' \
  temp/runtime-dump.json temp/asset-tools
"$PA_PYTHON" scripts/export_rok_pa_models.py --index temp/runtime-dump.json
"$PA_PYTHON" scripts/catalog_rok_pa_assets.py
```

源码工具集中在仓库 `scripts/`，不维护第二份。预览工具及验证方法见同目录的脚本。
本次素材库内容不会自动加入 MiniMart 的构建包。
