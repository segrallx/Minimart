# 原包镜头与开局审计

原包 APK SHA256: `f0cd327af3c6fe454ddc0739ef0e88f15a123d65a3d9dec4d9f6ccf9937fd5a7`。

## 已证实主要差异

- 原正交半高35；当前45、手机56.25。仅缩放就使手机人物高度约为原来的62.2%。
- 原俯角38.423°、yaw -13.988°；当前俯角57.995°、yaw0。当前更近俯视且丢失横向斜角，空间前后关系会明显改变。
- 原主Cinemachine Transposer offset=(77.38,253.93,-310.62)，WorldSpace，damping全0；Follow/LookAt都指PlayerFollower，后者只跟随玩家XZ，Y保持0。
- Cocos basis已反射Z，正确复现应为镜头pos=(player.x+77.38,253.93,-player.z+310.62)，lookAt=(player.x,0,-player.z)，orthoHeight35。
- 原ProgressManager有10个独立InitialCash对象，位置是X=[1.6,3.4,5.2,7,8.8] × Z=[-24.6,-22.3]，Y=1.1。当前直接钱包10，没有拾初始现金过程。钱包默认0尚未由序列化/LoadData证明，但实体现金过程确证。
- 当前HUD和6×5黄方块地贴由程序自造，没有复用原世界UI与原初始引导表现。其差异需参考视频确定准确样式。

## Conditional layout

原版确有MartAlternateLayout.Awake，符合多重远端开关时会读取Resources `Layout/<name>` 的JSON并修改物体位置旋转缩放。该机制存在已证实，但本次首关是否启动未证实。不要以其存在断言视频用了另布局；本地包内未找到对应TextAsset。

所有raw组件、Cinemachine值表与相关原生函数反汇编位于此目录。未修改Cocos源或操作UI。
