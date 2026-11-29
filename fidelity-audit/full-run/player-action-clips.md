# 原玩家/员工是否缺少拾取、上架或捡钱骨骼动作

原包：`com.KisekiGames.smart` 1.89.5。直接读取首关Animator、其引用的AnimatorController以及全部AnimationClip；没有从动作名称相似度推断用途，也没有改产品TypeScript。

## 原控制器引用链

| 角色 | level1 Animator | 实际AnimatorController |
|---|---:|---|
| Player | 19542 | sharedassets1.assets:1182，StickmanMainPlayer |
| Shelver | 19384 | sharedassets0.assets:64，Stickman |
| Cashier | 19434 | 同上Stickman |
| Chef | 19441 | 同上Stickman |
| Farmer | 19378 | 同上Stickman |

两个控制器均只有以下9个状态、8个不同片段。Idle与IdleState共用同一Idle_Happy片段。

| 状态 | 实际片段 | 用途范围 |
|---|---|---|
| Idle / IdleState | Idle_Happy | 空手待机 |
| Walking | Run | 空手移动 |
| Idle_Carry | Idle_Happy_Carry | 持物待机 |
| WalkingCarry | Run_Carry | 持物移动 |
| Cashier | Work_Cashier | 收银工作 |
| RunningWithNet | Run_Net | 追贼持网移动 |
| CatchThief | Catch_Net | 网捕 |
| GotCaught | Sit_Caught | 被捕 |

8个片段均来自sharedassets0.assets:39–46。原5个普通经营片段已在运行版player-play等文件中；其余3个是网捕/被捕动作，不是拾货或上架。全部8个AnimationClip的m_Events数组也都是空。

## 参数与状态切换

- 两个控制器共同的trigger：Idle、Walking、IdleCarry、WalkingCarry、Working_Cashier、Running_Net、CatchThief、GotCaught。
- 两者都有float PlayerSpeedMultiplier。
- 玩家控制器额外有bool isWalking、isCarrying、isIdle；NPC控制器没有这3个bool。
- 全部参数和状态图中没有Pickup、Place、Coin、Harvest或对应专用骨骼状态。
- Walking、Idle_Carry、WalkingCarry、IdleState的AnyState过渡时长是float32约0.1秒，fixedDuration=true、hasExitTime=false。
- Cashier、RunningWithNet、CatchThief、GotCaught的过渡时长是0.25秒，fixedDuration=true、hasExitTime=false。不能把所有动作统一假设成0.1秒。

## 对本次修复的意义

在原首关正常玩家/员工控制器范围内，未发现被漏导出的专门“拾起商品”“放上货架”“拾取现金”骨骼片段。用户所见的动作反馈缺失应重点恢复原物体Tween、原起终槽、持握状态和物资堆栈的连续更新，再按原isCarrying/Walking状态播放持物姿势。

Work_Cashier确为收银trigger对应片段，不应因为它包含手臂动作就拿它替代所有采集、搬运或投料。物品转移的跳跃/飞行时长和缩放参数由父Agent独立追原生Tween调用，本报告不以推测补参数。

## 可复核文件

- `player-action-clips.json`：两个控制器完整状态/参数/AnyState过渡、各片段引用、原始字节SHA256、时长与事件数组。
- `export_player_action_clips.py`：从原本地Unity文件重新生成JSON。

边界：本结论限定于首关正常玩家/员工Animator引用链，不声称APK里其他小游戏、角色或控制器均没有特殊拾取片段。
