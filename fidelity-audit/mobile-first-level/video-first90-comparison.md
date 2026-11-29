# 手机视频前90秒与两种第一店场景的只读对照

视频 `mmm-mobile.mp4` 与当前 MuMu 实际第一店必须分开识别。视频前90秒的两根木质种植床、收银台和首番茄架相对结构，强匹配当前普通 `Store`（scene1）；MuMu 存档与 Remote Config 则指向另一个 `Big_Store_1`（scene21）。视频本身没有显示scene索引或版本号，不能把视觉匹配写成读取了视频内部场景ID。

## 关键原帧

- [0秒原帧](../mobile-landscape-20261129/pads/original-000.000.jpg)：收银台已经建好，钱包6；右后方为Tomato Shelf3，店外有两根同尺寸平行长木床。这不是未买收银台的全新起点。
- [8秒原帧](../mobile-landscape-20261129/pads/original-008.000.jpg)：番茄架已建，第一根木床左端显示Tomato Plant3，另一根木床仍空；店墙玻璃门在货架后方。
- [12秒原帧](../mobile-landscape-20261129/pads/original-012.000.jpg)：首番茄已建、钱包0，第一床另一端显示Tomato Plant10；新增植株不能被误认成换了一张地图。
- [40秒原帧](../mobile-landscape-20261129/pads/original-040.000.jpg)：顾客走向首番茄架，没有观察到地图结构替换。
- [75秒原帧](../mobile-landscape-20261129/pads/original-075.000.jpg)：收银台仍在番茄架左前方；首番茄在店外前右，第二木床仍空，玻璃门左边有绿色垃圾桶。90秒定点复核同一结构（额外定位帧仅保留/tmp）。

## 可区分的几何指纹

| 项目 | 普通Store／当前旧版 | Big_Store_1／MuMu已启用分支 |
|---|---|---|
| APK场景索引 | 1 | 21 |
| 根层级 | ENVIRONMENT / PROGRESS MANAGER | BigMart01 / Section_* / Expansion_* |
| 番茄田基座 | 两根长木床，render中心(21,25)、(21,37)，单床长14、宽约2.01 | 四个TomatoRows，2×2排列；Unity中心(-29.706,-54.05)、(-21.466,-54.049)、(-29.706,-67.81)、(-21.466,-67.81) |
| 首收银 | render(5,0,3) | Unity(-24.48,.016,20.105) |
| 首番茄架 | render(16.5,0,-18.5) | Unity(-25.426,.016,-6.580) |
| 玩家初始 | 旧默认逻辑(5,-45)，render(5,45) | Unity(-42.9,.224,49.7) |
| 与新视频前90秒关系 | 两木床／收银台／货架结构强匹配 | 不能由当前视频直接认定为同图，需依实际运行分支单独还原 |

表中坐标明确区分：render为Cocos坐标，Unity转换时需要翻转Z符号。Scene21坐标来自同组几何代理对原Transform的读取，证据为本目录scene21-transforms.json；scene1来自原scene.json及scene01-transforms.json。上述四床拓扑和设施间距差异不能仅靠旋转、缩放或镜头拉远解释。

原0秒整帧还做了粗粒度颜色分割：两床木材像素质心约(1020.77,1878.30)与(891.41,2201.68)，像素面积55267与55334，仅差0.12%，支持其为同尺寸平行两床。该值是屏幕像素测量，不是已完成摄像机标定的世界坐标。

## 后续约束

依用户最新要求，旧MiniMart.scene、旧LevelDefaults和旧resources完整保留；另建BigStore1.scene及独立数据包/存档入口。不能用参考视频的普通Store部分覆盖已确认的BigStore1布局，也不能用MuMu另一个分支反写旧场景。新Editor场景待scene21完整设施、交互槽、地贴费用与前置链合并后，通过Creator/MCP生成保存。本轮只读，没有修改Builder、场景或meta。
