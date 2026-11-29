# Cola 货车实际启动视觉分支

scene21 的两套车身和轮子虽然均 serialized active，Awake 后只应显示新版。

RC_GeneralConfig 原资源 `90cc0aab4653640efb10fef7da16950c` / PathID1 的 `rcGeneralConfigData.isNewVisualsActive=true`。运行时 RC 缓存和 ES3 业务缓存均没有 `rc_general_config` 覆盖；`BaseScriptableRemoteConfig.CacheCurrentValue` 在查无远程值时调用 DefaultValue。

| 对象 | Transform / GameObject | 开关组件 | isNewVersion | 实际 active |
| --- | --- | --- | --- | --- |
| pickupTruck/pickupTruck_new | 19278 / 6110 | 40474 | true | true |
| pickupTruck/pickupTruck | 21832 / 6589 | 42553 | false | false |
| pickupTruck/pickupTruck_Wheels | 20619 / 5688 | 41081 | false | false |

新根下车身 SkinnedMeshRenderer31877、轮子32172 可见；旧车身31882、旧轮32220 隐藏。NewVisualObjectActivator.Awake0x1fa6b94 对新版执行 SetActive(IsNewVisualsActive())，旧版执行 SetActive(!IsNewVisualsActive())；不能在导出时只读 serialized active。

Start0x1fa6ed4 进一步将新根 Animator31433 写入 FactoryAutoHarvester.truckAnimator（0x1fa7058–7064，字段+0x1b0）。原 serialized Animator31537 位于外层父 pickupTruck14903，仍保留其 enabled 状态；新版循环命令应发给31433。

原 MatTruck_Output38892 / Transform15106 仍在旧 Rig_Car 下。这个启动方法没有 Transform.SetParent 调用，也不改写 truckTransform14903 或 matTruckOutputInstance38892。不能因为新旧骨骼同名就把货槽无证据移到新 Bone_Car_end17317。原新旧 Animator 和货槽引用应各自保留。

另已按 APK metadata 的枚举默认常量确认 DG.Tweening.Ease20=InCirc、21=OutCirc，见 dotween-ease-enum.json。出/回程的2秒、0.5秒 SetDelay 及回调绑定也有原 methodSpec 符号证据。

完整字段、引用与证据清单见 cola-truck-visual-rules.json；全部数据来自 APK 和已过滤配置键核验，不含用户个人存档。
