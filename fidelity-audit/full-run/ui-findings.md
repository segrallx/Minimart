# 首关升级界面与辅助导航核验

证据：用户参考视频 `MINIMART(1).mp4` 01:35与24:15，原尺寸帧在 `full-run/video/reference-0095.000.jpg` 与 `reference-1455.000.jpg`。这些帧分别显示Workers和Machines页，不把视频价格当APK参数。

## 已修复

- 绿色升级入口打开独立的大幅UPGRADES面板；绿色外框、三分类Workers / Machines / Animals、分类底色、人物/设施卡、原现金图标按钮与未解锁黑剪影。设置中的辅助设施/建造导航继续保留。
- 展示全部11位owner（Player、4移动员工、3机器、双鸡舍与牛）对应APK升级条目，Stack / Speed分别显示当前等级。锁定项保持???；价格、上限、可用项全部来自`game.upgrades`，UI没有创建自己的数值表。
- `UpgradeRules`核验的APK默认新版每owner只提供下一次升级入口，而视频旧界面有Stack/Speed独立按钮。因此采用视频空间布局，但每owner仅给`nextForOwner`一个有效购买按钮；不让视频覆盖APK的实际默认分支。
- 购买后立即刷新等级/金额，可负担按钮高亮，已满MAX；内容没有变化时不重建卡片。移动端适配，按钮至少44CSS px，卡片区可滚动；Tab焦点约束、Escape关闭、左右键切换分类且不会向游戏画布传播移动键。
- 辅助“前往下一目标”收款时，导航到该收银台的原`usePoint`，不再导航到柜台现金模型中心。后者会被寻路投影到触发区外，出现走到柜台却不拾钱。原现金触发器数值保持不动。

## 原资源

`character-export/ui-upgrades/manifest.json`记录原Sprite/PathID；图标不来自视频截帧。使用原upgradeIcon、playerIcon、workerShelfIcon、workerChefIcon、workerFarmerIcon、ovenTabletopIcon、button-exit。原`LondrinaSolid-Regular`字体从sharedassets0.assets:65提取（30792字节），在HUD内嵌本地加载。

sharedassets1的Blender / Wheat Meal / Chicken / Cow等升级专用Sprite仅保留白色alpha轮廓，不能当彩色预览。已用`character-tools/render_upgrade_previews.py`按原props.json几何/UV、原调色板与原待机姿态离线正交渲染，生成这四种设施的透明PNG预览；未重画模型、未使用AI图或视频截帧。锁定状态仍显示对应轮廓的黑剪影，解锁显示原3D资产彩色缩略图。此预览的简化照明/正交角度仍是近似，不能声称逐像素复用了视频中的Unity预览。原白色Sprite、Texture2D与新预览PNG均在同目录可复核。

## 验证

`node gameplay/test-upgrade-ui.mjs`按ES5、downlevelIteration=false编译通过：真实APK选项构建器的三分类/11owner、锁定与购买入口、可负担状态、购买后立即刷新、下一项升级选择、内容相同不重建DOM、现金导航点。

Cocos构建和实际浏览器视觉/触控由主任务继续完成；上述单元验证不能替代现场画面验证。使用`ui-ux-pro-max`的现有UI保真流程，查询命中触控目标、触控间距和溢出规则，未生成新的设计风格系统。

生产构建额外修正：Creator loose spread编译会把`[...Map]`处理为`[].concat(Map)`，与ES2020原生迭代不同，曾导致升级卡片渲染时报entries[0]错误。已将Map与NodeList转数组明确写为`Array.from`，并将测试从ES2020改为生产同类的ES5 loose约束。临时恢复旧Map spread的回归敏感性验证会失败（0张卡而非5张），修正后通过。四个彩色原模型预览与原字体的SHA256、源clip/mesh/texture记录在`character-export/ui-upgrades/preview-manifest.json`。
