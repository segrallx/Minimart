# 文兄关1交接：先修解锁链，再收尾布局与交互

> 历史交接快照，以下“未完成”“尚未验证”和累计前置描述属于当时状态，不作为当前制作指令。
> 当前规则与复用流程见 [策划关模板与文兄关经验](PLANNER_LEVEL_TEMPLATE.md)、
> [场景说明](SCENES.md) 和 `fidelity-audit/editor/` 本地验收记录。
> 本轮已修复解锁编辑器、简化直接前置，并完成原生点位保存到 HTML 的验证。

记录日期：2026-12-01。用户已要求停止当前工作，交由其他 AI 接手。
本文件按停止时的实际文件和一次只读 Creator 编译检查整理，不代表待办已经修复。

**最高优先级：用户最后反馈“解锁链条好像都烂了，优先解决”。尚未定位根因，不能宣称链条已正常。**

## 1. 工作范围与入口

- 唯一工程：`/Users/yikangzhuo/Source/MyMinimart`。先读仓库 `AGENTS.md`。
- 目标场景：`cocos-first/assets/scenes/Store01_Wenxiong.scene`。
- 场景 UUID：`006829eb-fae5-47fd-a829-d213dc70c450`。
- 运行 ID：`wenxiong1`，名字“文兄关1”，数据根 `mm/wenxiong1`。
- 用户当前在本地 Creator 预览：<http://127.0.0.1:7456/>。
- 静态本地入口：<http://127.0.0.1:8768/?scene=wenxiong1>。
  **8768 的构建未包含最后几次修改，需重新构建；7456 也要核查导入缓存和作者场景。**
- 普通存档 key：`mm-cocos-wenxiong1-v1`。
- QA key：`mm-cocos-wenxiong1-qa-v1`，历史 key：`mm-wenxiong1-history`。
- 最新授权为“修改下我本地体验即可”，**本轮不要发布 DP5**。
- 其他四店应保持原版规则，不用本自定义关覆盖它们。

仓库有大量本轮未提交的新文件及修改，未提交项目代码。不要清理、reset 或丢弃工作区。
子 Agent 均已完成或停止；本交接之后不再继续改实现。

## 2. 用户最终确认的设计约束

1. 上排设施按真实完整模型边缘靠上墙，交互朝下、朝室内；下排靠下墙，交互朝上、朝室内。
2. 房间已要求加大；墙、门、地坪、出生/出口、导航、靠墙设施及其业务锚点必须一起调整。
3. **货架保持用户确认的商品展示朝向，不要为移动玩家点把全部货架反转。**
4. 每件物品脚下的可见色 Mat 是操作区域；不能只有模型背后的隐藏点才能补货。
   玩家导航点和顾客取货/等候点都要在商品展示面前方，能看见商品且实际可达。
5. 第一台收银台的顾客买完应从柜台右侧加入、在右侧排队；不能翻到左侧或横插队首。
   队列要有明确入口、前进顺序和朝向，避开门口、搬货与离场动线。
6. 两台收银台各旋转 180°；顾客在门侧，玩家工作面在反侧。
7. 右区大解锁直接出现右收银台，后续生产、货架和加工设备继续逐项解锁。
8. 两区顾客主要买本区商品；后期可跨区购物，仍去所属收银台结整单。
9. 右区必须有独立收银员，不能只有左区员工。
10. 建设地贴逐个出现，靠近对应设施；完整图案、底部价格/剩余条及付款放大都要在墙内。
11. **不出现可见的 0 元建设**：开局给 10 元，首采集点和首货架各 5 元，逐个建设。
12. 绷带对应番茄。棉田只是平面占位，没有棉花实体；两组分别解锁，同时出现对应番茄。
13. 尸体区域、展示只标区；左“祭坛功能”其实是正式收银台。
14. 区域 UI 只标原设计名称，未解锁不显示对应顶部/悬浮 UI。
15. 初始相机沿用 Classic 原版斜视参数，不改顶视。
16. 原生 Creator 场景须可见、可编辑、可保存；设施移动要同步交互、货物、碰撞及 UI。

原飞书白板原始证据在 `temp/wenxiong-plan/source-nodes.json`、`source-board.png`。
`layout.json` 保留对象编号和资源映射。需要时再读，不必重新猜图。

## 3. 当前 JSON 的预期解锁链（尚未完成最终运行验收）

开局本金 `startingMoney=10`，初始完成 `['base', 'rightCashier']`。
`base` 只拥有左 `CashierDesk2`；`rightCashier` 是 0 元、空设施、初始完成的兼容别名，
目的是隐藏旧独立右台地贴、保留旧 stage ID。**这项兼容设计也需要重点审查。**

| 顺序 | stage ID | 价格 | 应出现的内容 |
| --- | --- | ---: | --- |
| 1 | firstHarvest | 5 | 棉田一平面及 Plant_Tomato |
| 2 | tomatoShelf | 5 | Shelf02_Tomato（绷带架） |
| 3 | secondHarvest | 10 | 棉田二平面及 Plant_Tomato2 |
| 4 | sauceMachine | 10 | Machine_Blender（枕头机） |
| 5 | sauce | 10 | Shelf01_TomatoSauce（枕头架） |
| 6 | area2 | 40 | 右区场景和 CashierDesk，一起出现 |
| 7 | milkSource | 20 | Animal_Cow（树脂） |
| 8 | milk | 10 | Shelf05_Fridge（树脂架） |
| 9 | butterMachine | 40 | Machine_ButterChurner（香膏机） |
| 10 | butter | 20 | Fridge02_Butter（香膏架） |
| 11 | mozzarellaMachine | 50 | Machine_Mozzarella（蜡烛机） |
| 12 | mozzarella | 30 | Shelf03_Mozzarella（蜡烛架） |

总建设 250。主线采用累计全部前置，意图是任何历史完成组合都只显露最早缺失的一步。
右侧三任务各交 5 个 milk / butter / mozzarella，各奖励 20，三项全完成才通关。
奶牛在本关自动产奶，没有额外小麦链。

当前岗位为左 `cashier` 30、右 `cashierRight` 30、`shelver` 40，依次招聘。
**现配置把三个岗位都放在全部主建设和三项提交任务完成之后，右区员工虽有配置，
但正常经营期间无法招聘。用户只要求独立右员工，没有确认这种过晚的时机，需重新评估。**
绑定分别为 `CashierDesk2` / `CashierDesk`；右员工从右门出生。

## 4. 先查哪些断点

### 解锁链与旧存档

- 对照实际运行的 `unlockedStages`、钱包、可见/可付地贴与当前保存的作者配置，先复现用户问题。
- 必须分别测试全新开局和当前旧档，不能只重置后宣布修好；不要未经同意清掉用户档。
- **重要疑点，未证实为根因**：前版首架开局已存在/免费，后来新增 `tomatoShelf` 并改为 5 元。
  旧档可能没有新增 stage、余额为 0；读档又按新 stage 归属关闭首架，造成没货架、没客流、
  没钱补建的死锁。`startingMoney` 目前只在新开局/重置发放，load 不重复赠送。
  应设计幂等的旧档迁移或其他兼容处理，而不是每次读档无条件发钱。
- `rightCashier` 兼容别名初始完成但又写有 area2 等前置，需要审查是否影响作者图、
  UI、完成统计、旧档以及首个可见目标。
- 不把“源 JSON 依赖看起来正确”等同于实际 Creator 场景/当前运行正常。

### 已确认的作者与源稿差异

停止前通过 Creator 只读 `compile()` 获取了当前配置：

- 初始标记和本金是 `['base','rightCashier']` / 10。
- 各阶段价格、前置和设施归属与最新 JSON 相同；未发现这几项的差异。
- **area2 地贴作者坐标为 `(0.94,-4.554)`，源 JSON 为 `(28,-12)`**。
  不确定是用户编辑还是中间变更，接手时保留并核查，不要盲目覆盖。
- 最新 JSON 有左台 `queueEntryPoint=(-28.925000267,5.94)`，当前 Editor 编译结果没有该字段。
- 个别货架顾客槽仍有差异；比较时排除微小浮点误差再判断。

现场快照：

- `temp/wenxiong-plan/handoff-editor-compiled.json`
- `temp/wenxiong-plan/handoff-source-editor-differences.json`

之前还实际发现过作者第二棉田地贴 Z=27.777，而源 JSON/旧快照仍为24，导致图案压墙。
因此地贴验收必须消费**最终保存的作者结果/实际渲染**，不能只审生成源稿。

## 5. 最新做了什么，哪些还没验证

- 扩房源已实现：逻辑房间 X `[-67.17,81.42]`，Z `[-41.8,40.54]`，南北各扩大10。
  门、墙、地坪、棉田、任务平台及相应出生/出口、导航已调整。
- 从实际 `*_Mat` 网格轮廓生成本关交互多边形，五架补货、三机输入/输出、两台工作侧覆盖。
  牛/番茄无对应可见色 Mat，保留原 native 几何；现金保留原拾钞区域。
  这些是**自定义关覆盖**，不宣称为 APK 原生触发盒还原，也未改四个旧店的数据。
- 最新五货架顾客槽重排为每架3个展示面前沿点，共15个；同步 lookAt、position/matrix。
- 左台等候点改为右侧向东延伸，首位朝柜台，后续朝前一位。
- `startingMoney` 通用可选字段已实现，缺省0；本金单列 `stats.startingMoney`，
  不算 `earned`、`coinCollected` 或 `initialCashCollected`。load 不重赠，reset恢复。
- `CustomerAI.ts` 新增仅显式 `customerSlotJitter===0` 时固定作者槽；旧店保持原累计随机表达式。
  同时修正该模式旧档缓存的背面货架目标。
- **最后新加的可选 `queueEntryPoint` 行为尚未测试**：顾客先到右侧队尾入口，再向分配槽移动；
  Checkout 仍要求真正到 `queueSlots[0]` 才收银。无此配置的旧店保持原逻辑。
  新字段也加入了设施变换，但还需类型、回归、实际动线与读档验证。
- 最近一次 `node scripts/generate_wenxiong_level.mjs` 已成功，包含队尾入口。
  **生成后尚未再次完整 reimport / 保存最终 Creator 状态 / 构建 / 跑通整关。**
- 扩房版曾做过一次原生重建（17地贴、108模型、13设施、11出生、23标牌），
  之后仍追加了前沿导航、固定扰动及队尾入口补丁。不要把这次重建当作最终全同步。
- 用户报告的番茄果子与植株错位，发生在新 JSON/slots 已刷新、旧作者叶节点未同时更新期间。
  已做过扩房模型与槽位同步保存，但**最终实际采集动画与产出位置还未核验**。

所有交互区是否完全留在墙内、默认镜头下价格条是否擦墙，也还需要最终实际截图复核。

## 6. 关键文件与生成/编辑工具

| 文件 | 用途 |
| --- | --- |
| `scripts/generate_wenxiong_level.mjs` | 设施、解锁、岗位、客群、槽位、色Mat、导航、资源映射生成源 |
| `scripts/generate_wenxiong_environment.py` | 墙、地坪、门、棉田平面、提交区及共享房间边界 |
| `scripts/check_wenxiong_pad_layout.mjs` | 源数据完整地贴与当前模型间距检查；不能代替 Editor 验收 |
| `scripts/build_wenxiong_editor.mjs` | 通过真实 Creator API 保存作者层级、标牌及编译快照 |
| `scripts/cocos_mcp.mjs` | Creator MCP 命令行适配器 |
| `cocos-first/assets/resources/mm/wenxiong1/` | 本关JSON；几何/纹理主要复用 `mm/big-store1` |
| `cocos-first/assets/scripts/ai/CustomerAI.ts` | 客群、展示面固定槽、旧目标重算、新队尾入口逻辑 |
| `cocos-first/assets/scripts/level/LevelDefinition.ts` | 本金字段及验证、设施变换包括队尾入口 |
| `cocos-first/assets/scripts/Game.ts` | reset 时的本金与单列统计 |
| `cocos-first/assets/scripts/simulation/PlayerInteractionSystem.ts` | 已有 per-level polygon 优先触发机制 |
| `cocos-first/assets/scripts/authoring/LevelAuthoring.ts` | 运行优先编译作者场景，不能只改源JSON |

Creator MCP：`http://127.0.0.1:3000/mcp`。当前打开的应是文兄关场景。
工具 schema 缓存在 `temp/wenxiong-plan/cocos-tools.json`。
Level 节点 UUID `fbuBopAJBNSZktA8V36Wj5`，组件 UUID `f8BScUSpNMDbNsEEPG3BeZ`。

```sh
node scripts/cocos_mcp.mjs cocos_scene '{"action":"get_info"}'
node scripts/cocos_mcp.mjs cocos_scene '{"action":"hierarchy"}'
```

`build_wenxiong_editor.mjs --rebuild` 会销毁并重建作者入口下的全部子节点。
**不要未经比对就运行，可能覆盖已有作者位置调整。先取快照，再决定局部修改或明确重建。**
场景/meta 必须通过 Creator API 保存，不要手写 JSON 修改 `.scene` / `.meta`。

外部改过的 TS/资源曾出现缓存陈旧，必要时明确 reimport URL，再 soft_reload。
最后新增代码重点为 `Game.ts`、`ai/CustomerAI.ts`、`level/LevelDefinition.ts`、
`simulation/SimulationTypes.ts`；同时检查本关7份JSON与实际作者状态。

## 7. 测试现状：先更新过期断言

**最新扩房、正价、可见色Mat、展示面槽、右侧队尾入口组合没有完整验证通过。**

- 本金、客群及旧现金相关定向曾15/15通过。
- `gameplay/test-customer-shelf-facing.mjs` 的8项通过记录在
  `/tmp/minimart-wenxiong-front-slots.log`，当时还没加入最后队尾入口补丁。
- 通用回归曾83文件456项通过，但针对的是较早布局，不能当最新结果。
- 早期 Creator/Web 本地97单通关、DP5通关报告均是历史版本。
- `temp/wenxiong-plan/natural-flow.json` 仍是06:53Z、960.30模拟秒、89成交的旧报告。
- `fidelity-audit/wenxiong1/local-final-validation.json` 的“local-verified”也已过期，
  指前次1024秒/97单版本，不包括当前最终补丁。

已知过期测试：

- `scripts/run_wenxiong_flow.mjs` 仍断言 area2 只有场地、rightCashier 是另一步。
  当前设计已是 area2 直接带台，rightCashier为初始完成别名。
- 同脚本资金守恒仍没加 `stats.startingMoney`；应计入正式开局本金10。
- 部分注释/测试仍说首采集免费、所有货架工作点统一北侧，需要按最终规则修正。
- `temp/wenxiong-plan/browser-flow.mjs`、`browser-ui.cjs`、`browser-farms.cjs`
  是忽略目录里的临时 Playwright 脚本；部分已加本金10/单贴/无0元断言，仍需核查。
- 独立右收银员的最终双台同时自动结算专项尚未交付，不能只因 job 存在就算通过。

建议先用 `gameplay/test-starting-money.mjs`、`test-customer-groups.mjs`、
`test-wenxiong-layout.mjs`、`test-customer-shelf-facing.mjs` 做针对性回归，
更新真实自然流程 runner 后，再跑 Creator 与本地构建实际浏览器。
原大店完整自然经营用例此前通过且耗时约25分钟；不要用重复它来拖延本关故障定位。

代码改动后按 AGENTS 执行 format、中文注释、行宽、类型及必要回归。
目前最后队列补丁之后尚未做完整格式/类型/回归检查，也没有新增队尾入口专用测试。

## 8. 布局 skill：初版已同步，后续增补尚未同步

唯一源码：`/Users/yikangzhuo/Source/codex-skills/skills/minimart-layout/SKILL.md`。
安装入口 `~/.codex/skills/minimart-layout` 是指向该源码的软链。
详则：`references/bounds-and-interaction.md`。

- 初版已验证、提交、正常推送，远端核对提交：
  `c1f1826fc346bb969f4b7081510a42c24f2506b0`，仓库 `segrallx/codex-skills`。
- 扩房联动、完整地贴视觉边界和正价本金已在本地两个文件增补，**尚未二次提交推送**。
- 最后追加的“可见色Mat即交互区”“玩家与顾客都在展示面”“收银队尾入口与货架排队点”
  尚未在技能正文中检索到完整落实，接手时还需补写，不能只把现有两文件直接推送就算完成。
- 接手后读技能仓库 `AGENTS.md`，核实这些最新条目是否齐全，
  最终关卡原则验证后运行两级校验，再只提交该技能路径并正常推送，核对远端HEAD。
- 不把本关10/250、具体间距、槽数或绝对世界右侧写成所有关卡的固定规则。

## 9. 发布与交付边界

本轮远端发布已按“仅本地体验”停止，发布终端标签关闭，临时ZIP/脚本传输软链已移除。
DP5 最后实际发布仍为历史版 `20261201T061835Z-0e110ea2c9b0`，不含上述最新修改。
不要把本地修改写成已发布。没有用户新的发布要求，就只交本地试玩。

本地构建命令为 `zsh scripts/build.command`，随后核验8768实际内容。
预览7456当前场景不要加 `?scene=wenxiong1`，Creator会误当成场景路径导致404；
静态构建8768才使用 `?scene=wenxiong1`。

## 10. 建议给接手 AI 的第一条任务

> 先读本交接文件与项目AGENTS，只处理文兄关1。优先复现并修复解锁链：比较全新开局、
> 当前旧档、源JSON和最终Creator编译结果，处理新增付费阶段与旧档可能造成的经济死锁，
> 不静默清档。然后统一最新场景/业务槽位，验证色Mat交互、展示面导航、右侧入队、
> 番茄产出对位及两区独立收银。用真实动作跑通后只交付本地预览，再完成布局skill的
> 本地增补校验和窄提交同步。历史通关报告不能冒充最新版本验收。
