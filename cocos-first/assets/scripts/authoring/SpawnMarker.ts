import { _decorator, Component, Enum } from 'cc';

const { ccclass, property, menu } = _decorator;

export enum SpawnRole {
  Player = 0,
  InitialCustomer = 1,
  CustomerReplacement = 2,
  CustomerExit = 3,
  InitialCash = 4,
  Worker = 5,
}

@ccclass('SpawnMarker')
@menu('MiniMart/出生与现金位置')
export class SpawnMarker extends Component {
  @property({ type: Enum(SpawnRole), displayName: '用途' })
  role = SpawnRole.Player;

  @property({ min: 0, step: 1, displayName: '顺序' })
  index = 0;

  @property({ displayName: '唯一 ID' })
  markerId = '';

  @property({ displayName: '激活地贴 ID', tooltip: '首次顾客出生点对应的解锁地贴 ID。' })
  activationStage = '';

  @property({
    displayName: '顾客分区 ID',
    tooltip: '分区关卡的首次顾客、补员入口及出口使用同一客群 ID；普通旧关留空。',
  })
  customerGroupId = '';

  @property({ min: 1, step: 1, displayName: '现金面值' })
  cashValue = 1;
}
