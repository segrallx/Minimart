# BigStore1 场景镜头接入

本轮只修改 `CameraRig.ts`、`UnlockCameraDirector.ts`，新增纯几何模块 `CameraOverview.ts`，并补相机/展示回归；没有修改 MiniMart、场景、UI 或 `.meta`。

接入接口：

```ts
new UnlockCameraDirector(resolveTarget, level.cameraHighlights);
cameraRig.setOverviewBounds(level.navigation.bounds); // 仅新大店启用
```

`cameraHighlights` 使用建设 `stage.id` 和招聘 `job:${jobId}` 作为事件键。目标支持 `pad`、`worker`、`facility`、`landmark`；Director 只选择和推进目标，位置仍由主入口动态解析。省略映射保留 Classic 原逻辑；显式 `{}` 关闭所有 Classic 默认目标，不能漏播旧店的教程或招聘展示。数组与目标均复制，播放不会消费原配置，也不共享场景状态。

全图按实际导航边界中心和当前真实相机四元数计算范围，包含用户 yaw / pitch 和作者 roll。正交相机按画幅投影拟合；作者改为透视时使用当前真实 FOV 与锁定轴计算所需距离。临时只沿相机后方向增加全图偏移，并按角点深度增大 far；返回跟随后恢复作者原 offset / far，用户 zoom 与旋转增量保留。未调用 `setOverviewBounds` 的 Classic 分支维持原中心与取景。

新店实际数据已读取验证：导航边界为 X[-165,147]、逻辑 Z[-111,92]；该范围由业务点、地贴与出入口外扩 12 得到，是新店数据提供的 A* 边界近似，不能称作 Unity NavMesh 原边界。相机数据 offset=(77.3799957,253.9299917,310.6199829)、正交高度 35、near=0.3、far=1000。Rig 保留实际传入 Editor 相机参数，不以这些数字覆盖作者修改。

全图留 5% 画幅余量属于取景可读性处理，不是推测 APK 参数。可选 `minY/maxY` 支持三维范围；只有导航 X/Z 时按地面 Y=0 拟合。本轮保持既有展示时序，未额外猜测新店专属时长或目标。

验证命令：

```sh
node --test gameplay/test-mobile-input.cjs gameplay/test-camera-orbit.mjs gameplay/test-unlock-camera.mjs
```

26 项全部通过、没有跳过，包含旧 18 项、场景事件键隔离、空表禁用默认、设施目标、配置不可变、不同朝向/俯仰/roll/屏幕比例、正交和透视裁剪、离开全图恢复，以及直接读取 BigStore1 真实边界/相机/目标元数据。使用独立矩阵逐角点验证拟合，没有用拟合公式自证。另有类型、Prettier、ESLint、物理行宽检查通过；本轮五个源码/测试文件 83 个函数或回调中文注释检查通过。

产品和测试已冻结；`CameraOverview.ts.meta` 交 Creator 正常生成，最终场景构建与实际浏览器验证由主线程执行。
