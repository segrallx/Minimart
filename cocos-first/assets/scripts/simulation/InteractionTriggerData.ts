import type { Point } from './SimulationTypes.ts';
import type { NativeHarvestArea } from './HarvestTriggerData.ts';

/** 输入、输出、收银与拾钞各自使用原 Mat 的盒，员工停靠点不参与玩家吸附范围。 */
export type InteractionSide = 'input' | 'output' | 'service' | 'cash';

export interface NativeInteractionMat {
  contactId: string;
  product: string;
  corners: readonly Point[];
  /** 视频关明确的台前领币和地面供布区可保存独立高度，其它操作仍要求设施台面高度。 */
  contactHeight?: number;
  capsule?: { start: Point; end: Point; radius: number };
}

export interface NativeInteractionStation {
  dataset: NativeHarvestArea['dataset'];
  root: Point;
  input: readonly NativeInteractionMat[];
  output: readonly NativeInteractionMat[];
  /** 收银根盒与提醒用 PlayerDetector 球分开；省略时保持旧关已验证入口。 */
  service?: readonly NativeInteractionMat[];
  /** 拾钞 Mat 与收银工作盒独立，使用原盒和玩家胶囊接触，不能套用工作站位。 */
  cash?: readonly NativeInteractionMat[];
}

/** 来自原APK工厂引用绑定的22设施44个盒与4个胶囊；双输入保留独立Mat及商品，不能按节点名猜配方。 */
export const NATIVE_INTERACTION_AREAS: Readonly<Record<string, NativeInteractionStation>> = {
  chicken1: {
    dataset: 'mm',
    root: {
      x: -11.107187271118164,
      y: 0.10000002384185791,
      z: -25.00152015686035,
    },
    input: [
      {
        contactId: 'mm:chicken1:input:25235',
        product: 'tomato',
        corners: [
          {
            x: -3.179259293247007,
            z: -20.99092470025466,
          },
          {
            x: -16.542126782650257,
            z: -18.634608053747687,
          },
          {
            x: -18.326110862282317,
            z: -28.751730001117366,
          },
          {
            x: -4.963243372879067,
            z: -31.10804664762434,
          },
        ],
      },
    ],
    output: [
      {
        contactId: 'mm:chicken1:output:25231',
        product: 'egg',
        corners: [
          {
            x: -9.92016754955488,
            z: -21.149120646328274,
          },
          {
            x: -17.798622680238612,
            z: -19.75988775990553,
          },
          {
            x: -19.515636113762568,
            z: -29.49721360858493,
          },
          {
            x: -11.637180983078835,
            z: -30.886446495007675,
          },
        ],
      },
    ],
  },
  chicken2: {
    dataset: 'mm',
    root: {
      x: -13.800000190734863,
      y: 0.10000002384185791,
      z: -35.5,
    },
    input: [
      {
        contactId: 'mm:chicken2:input:25574',
        product: 'tomato',
        corners: [
          {
            x: -6.688981056213379,
            z: -30.173622608184814,
          },
          {
            x: -20.258004188537598,
            z: -30.173622608184814,
          },
          {
            x: -20.258004188537598,
            z: -40.446826457977295,
          },
          {
            x: -6.688981056213379,
            z: -40.446826457977295,
          },
        ],
      },
    ],
    output: [
      {
        contactId: 'mm:chicken2:output:25578',
        product: 'egg',
        corners: [
          {
            x: -13.30000018195727,
            z: -31.50000101327896,
          },
          {
            x: -21.30000018195727,
            z: -31.50000101327896,
          },
          {
            x: -21.30000018195727,
            z: -41.387549459934235,
          },
          {
            x: -13.30000018195727,
            z: -41.387549459934235,
          },
        ],
      },
    ],
  },
  cow: {
    dataset: 'mm',
    root: {
      x: 76.9452896118164,
      y: 0.0,
      z: -26.781986236572266,
    },
    input: [
      {
        contactId: 'mm:cow:input:27070',
        product: 'wheat',
        corners: [],
        capsule: {
          start: {
            x: 77.37396715359999,
            y: -6.279999732971191,
            z: -29.11949311370817,
          },
          end: {
            x: 77.37396715359999,
            y: 6.279999732971191,
            z: -29.11949311370817,
          },
          radius: 8.720000267028809,
        },
      },
    ],
    output: [
      {
        contactId: 'mm:cow:output:27071',
        product: 'milk',
        corners: [
          {
            x: 83.53854859675468,
            z: -36.362121645896266,
          },
          {
            x: 88.53855866108741,
            z: -27.70186994343249,
          },
          {
            x: 79.87830695862363,
            z: -22.701859879099757,
          },
          {
            x: 74.8782968942909,
            z: -31.362111581563532,
          },
        ],
      },
    ],
  },
  blender: {
    dataset: 'mm',
    root: {
      x: 32.0,
      y: 2.0,
      z: 40.0,
    },
    input: [
      {
        contactId: 'mm:blender:input:25290',
        product: 'tomato',
        corners: [
          {
            x: 24.799999788403515,
            z: 33.00000021457672,
          },
          {
            x: 38.79999978840351,
            z: 32.99999979734421,
          },
          {
            x: 38.800000086426735,
            z: 42.99999979734421,
          },
          {
            x: 24.80000008642674,
            z: 43.00000021457672,
          },
        ],
      },
    ],
    output: [
      {
        contactId: 'mm:blender:output:25690',
        product: 'sauce',
        corners: [
          {
            x: 24.999999791383747,
            z: 33.00000020861626,
          },
          {
            x: 30.999999791383743,
            z: 33.00000002980232,
          },
          {
            x: 31.000000089406967,
            z: 43.00000002980232,
          },
          {
            x: 25.00000008940697,
            z: 43.00000020861626,
          },
        ],
      },
    ],
  },
  mill: {
    dataset: 'mm',
    root: {
      x: 34.0,
      y: 2.0,
      z: -4.400000095367432,
    },
    input: [
      {
        contactId: 'mm:mill:input:27405',
        product: 'wheat',
        corners: [
          {
            x: 27.0,
            z: -11.400000095367432,
          },
          {
            x: 41.0,
            z: -11.400000095367432,
          },
          {
            x: 41.0,
            z: -1.4000000953674316,
          },
          {
            x: 27.0,
            z: -1.4000000953674316,
          },
        ],
      },
    ],
    output: [
      {
        contactId: 'mm:mill:output:27411',
        product: 'flour',
        corners: [
          {
            x: 35.0,
            z: -9.400000095367432,
          },
          {
            x: 41.0,
            z: -9.400000095367432,
          },
          {
            x: 41.0,
            z: 0.5999999046325684,
          },
          {
            x: 35.0,
            z: 0.5999999046325684,
          },
        ],
      },
    ],
  },
  oven: {
    dataset: 'mm',
    root: {
      x: 63.0,
      y: 2.0,
      z: 17.5,
    },
    input: [
      {
        contactId: 'mm:oven:input:24664',
        product: 'flour',
        corners: [
          {
            x: 54.75,
            z: 11.5,
          },
          {
            x: 70.25,
            z: 11.5,
          },
          {
            x: 70.25,
            z: 24.5,
          },
          {
            x: 54.75,
            z: 24.5,
          },
        ],
      },
      {
        contactId: 'mm:oven:input:26752',
        product: 'egg',
        corners: [
          {
            x: 54.75,
            z: 11.5,
          },
          {
            x: 70.25,
            z: 11.5,
          },
          {
            x: 70.25,
            z: 24.5,
          },
          {
            x: 54.75,
            z: 24.5,
          },
        ],
      },
    ],
    output: [
      {
        contactId: 'mm:oven:output:26751',
        product: 'bread',
        corners: [
          {
            x: 65.0,
            z: 12.5,
          },
          {
            x: 71.0,
            z: 12.5,
          },
          {
            x: 71.0,
            z: 22.5,
          },
          {
            x: 65.0,
            z: 22.5,
          },
        ],
      },
    ],
  },
  Machine_ButterChurner: {
    dataset: 'mm/big-store1',
    root: {
      x: 72.39999389648438,
      y: 2.0,
      z: -43.560001373291016,
    },
    input: [
      {
        contactId: 'mm/big-store1:Machine_ButterChurner:input:39035',
        product: 'milk',
        corners: [
          {
            x: 65.39999389648438,
            z: -50.560001373291016,
          },
          {
            x: 79.39999389648438,
            z: -50.560001373291016,
          },
          {
            x: 79.39999389648438,
            z: -40.560001373291016,
          },
          {
            x: 65.39999389648438,
            z: -40.560001373291016,
          },
        ],
      },
    ],
    output: [
      {
        contactId: 'mm/big-store1:Machine_ButterChurner:output:39039',
        product: 'butter',
        corners: [
          {
            x: 73.39999389648438,
            z: -48.560001373291016,
          },
          {
            x: 79.39999389648438,
            z: -48.560001373291016,
          },
          {
            x: 79.39999389648438,
            z: -38.560001373291016,
          },
          {
            x: 73.39999389648438,
            z: -38.560001373291016,
          },
        ],
      },
    ],
  },
  Machine_Oven_Tabletop: {
    dataset: 'mm/big-store1',
    root: {
      x: 48.8699951171875,
      y: 2.0,
      z: -23.230003356933594,
    },
    input: [
      {
        contactId: 'mm/big-store1:Machine_Oven_Tabletop:input:38733',
        product: 'flour',
        corners: [
          {
            x: 40.6199951171875,
            z: -29.230003356933594,
          },
          {
            x: 56.1199951171875,
            z: -29.230003356933594,
          },
          {
            x: 56.1199951171875,
            z: -16.230003356933594,
          },
          {
            x: 40.6199951171875,
            z: -16.230003356933594,
          },
        ],
      },
      {
        contactId: 'mm/big-store1:Machine_Oven_Tabletop:input:41574',
        product: 'egg',
        corners: [
          {
            x: 40.6199951171875,
            z: -29.230003356933594,
          },
          {
            x: 56.1199951171875,
            z: -29.230003356933594,
          },
          {
            x: 56.1199951171875,
            z: -16.230003356933594,
          },
          {
            x: 40.6199951171875,
            z: -16.230003356933594,
          },
        ],
      },
    ],
    output: [
      {
        contactId: 'mm/big-store1:Machine_Oven_Tabletop:output:41576',
        product: 'bread',
        corners: [
          {
            x: 50.8699951171875,
            z: -28.230003356933594,
          },
          {
            x: 56.8699951171875,
            z: -28.230003356933594,
          },
          {
            x: 56.8699951171875,
            z: -18.230003356933594,
          },
          {
            x: 50.8699951171875,
            z: -18.230003356933594,
          },
        ],
      },
    ],
  },
  Animal_Chicken: {
    dataset: 'mm/big-store1',
    root: {
      x: -55.59260177612305,
      y: 0.650000061839819,
      z: -53.31999969482422,
    },
    input: [
      {
        contactId: 'mm/big-store1:Animal_Chicken:input:39438',
        product: 'tomato',
        corners: [
          {
            x: -49.14431969815057,
            z: -47.20799587375578,
          },
          {
            x: -62.62254797354934,
            z: -48.77511173356613,
          },
          {
            x: -61.43607341844871,
            z: -58.979574151892855,
          },
          {
            x: -47.95784514304994,
            z: -57.412458292082505,
          },
        ],
      },
    ],
    output: [
      {
        contactId: 'mm/big-store1:Animal_Chicken:output:39434',
        product: 'egg',
        corners: [
          {
            x: -55.55791597744026,
            z: -49.28901995113491,
          },
          {
            x: -63.50438531069143,
            z: -50.21295727191501,
          },
          {
            x: -62.36245093308067,
            z: -60.034344835962685,
          },
          {
            x: -54.4159815998295,
            z: -59.11040751518259,
          },
        ],
      },
    ],
  },
  Machine_KetchupMaker: {
    dataset: 'mm/big-store1',
    root: {
      x: 26.22411346435547,
      y: 1.9500000476837158,
      z: -20.59658432006836,
    },
    input: [
      {
        contactId: 'mm/big-store1:Machine_KetchupMaker:input:41672',
        product: 'tomato',
        corners: [
          {
            x: 19.22411346435547,
            z: -27.59658432006836,
          },
          {
            x: 33.22411346435547,
            z: -27.59658432006836,
          },
          {
            x: 33.22411346435547,
            z: -17.59658432006836,
          },
          {
            x: 19.22411346435547,
            z: -17.59658432006836,
          },
        ],
      },
    ],
    output: [
      {
        contactId: 'mm/big-store1:Machine_KetchupMaker:output:43839',
        product: 'ketchup',
        corners: [
          {
            x: 19.22411346435547,
            z: -27.59658432006836,
          },
          {
            x: 25.22411346435547,
            z: -27.59658432006836,
          },
          {
            x: 25.22411346435547,
            z: -17.59658432006836,
          },
          {
            x: 19.22411346435547,
            z: -17.59658432006836,
          },
        ],
      },
    ],
  },
  Animal_Chicken4: {
    dataset: 'mm/big-store1',
    root: {
      x: -58.57260179519653,
      y: 0.650000061839819,
      z: -89.95000076293945,
    },
    input: [
      {
        contactId: 'mm/big-store1:Animal_Chicken4:input:39982',
        product: 'tomato',
        corners: [
          {
            x: -50.2679745279658,
            z: -86.79245778391204,
          },
          {
            x: -63.31026016845492,
            z: -83.04849912683021,
          },
          {
            x: -66.14483787639408,
            z: -92.92290627798198,
          },
          {
            x: -53.10255223590495,
            z: -96.66686493506381,
          },
        ],
      },
    ],
    output: [
      {
        contactId: 'mm/big-store1:Animal_Chicken4:output:39987',
        product: 'egg',
        corners: [
          {
            x: -58.24275179630527,
            z: -85.39415880599518,
          },
          {
            x: -65.93219886308472,
            z: -83.1868024646751,
          },
          {
            x: -68.66036670856397,
            z: -92.69052501477174,
          },
          {
            x: -60.970919641784526,
            z: -94.89788135609182,
          },
        ],
      },
    ],
  },
  Animal_Chicken3: {
    dataset: 'mm/big-store1',
    root: {
      x: -56.47260284423828,
      y: 0.650000061839819,
      z: -76.54000091552734,
    },
    input: [
      {
        contactId: 'mm/big-store1:Animal_Chicken3:input:39983',
        product: 'tomato',
        corners: [
          {
            x: -48.167975577007546,
            z: -73.38245793649993,
          },
          {
            x: -61.210261217496665,
            z: -69.6384992794181,
          },
          {
            x: -64.04483892543583,
            z: -79.51290643056987,
          },
          {
            x: -51.0025532849467,
            z: -83.2568650876517,
          },
        ],
      },
    ],
    output: [
      {
        contactId: 'mm/big-store1:Animal_Chicken3:output:39988',
        product: 'egg',
        corners: [
          {
            x: -56.14275284534702,
            z: -71.98415895858307,
          },
          {
            x: -63.83219991212647,
            z: -69.77680261726299,
          },
          {
            x: -66.56036775760572,
            z: -79.28052516735963,
          },
          {
            x: -58.870920690826274,
            z: -81.4878815086797,
          },
        ],
      },
    ],
  },
  Animal_Chicken2: {
    dataset: 'mm/big-store1',
    root: {
      x: -53.44260025024414,
      y: 0.650000061839819,
      z: -65.61199188232422,
    },
    input: [
      {
        contactId: 'mm/big-store1:Animal_Chicken2:input:39981',
        product: 'tomato',
        corners: [
          {
            x: -45.91781769284756,
            z: -60.88816488884977,
          },
          {
            x: -59.44092174357882,
            z: -59.77279200271553,
          },
          {
            x: -60.285378482729925,
            z: -70.0112301894828,
          },
          {
            x: -46.762274431998655,
            z: -71.12660307561704,
          },
        ],
      },
    ],
    output: [
      {
        contactId: 'mm/big-store1:Animal_Chicken2:output:39995',
        product: 'egg',
        corners: [
          {
            x: -53.97047698886967,
            z: -61.06320758840274,
          },
          {
            x: -61.94340410019071,
            z: -60.405608069111075,
          },
          {
            x: -62.756159988377405,
            z: -70.25969595346584,
          },
          {
            x: -54.78323287705636,
            z: -70.9172954727575,
          },
        ],
      },
    ],
  },
  Machine_LatteMachine: {
    dataset: 'mm/big-store1',
    root: {
      x: 99.33999633789062,
      y: 2.0,
      z: -40.88999938964844,
    },
    input: [
      {
        contactId: 'mm/big-store1:Machine_LatteMachine:input:40676',
        product: 'coffeeBag',
        corners: [
          {
            x: 87.33999633789062,
            z: -47.88999938964844,
          },
          {
            x: 107.33999633789062,
            z: -47.88999938964844,
          },
          {
            x: 107.33999633789062,
            z: -37.88999938964844,
          },
          {
            x: 87.33999633789062,
            z: -37.88999938964844,
          },
        ],
      },
      {
        contactId: 'mm/big-store1:Machine_LatteMachine:input:43807',
        product: 'milk',
        corners: [
          {
            x: 87.33999633789062,
            z: -47.88999938964844,
          },
          {
            x: 107.33999633789062,
            z: -47.88999938964844,
          },
          {
            x: 107.33999633789062,
            z: -37.88999938964844,
          },
          {
            x: 87.33999633789062,
            z: -37.88999938964844,
          },
        ],
      },
    ],
    output: [
      {
        contactId: 'mm/big-store1:Machine_LatteMachine:output:43805',
        product: 'coffeeCup',
        corners: [
          {
            x: 101.33999633789062,
            z: -47.88999938964844,
          },
          {
            x: 107.33999633789062,
            z: -47.88999938964844,
          },
          {
            x: 107.33999633789062,
            z: -37.88999938964844,
          },
          {
            x: 101.33999633789062,
            z: -37.88999938964844,
          },
        ],
      },
    ],
  },
  Machine_CoffeeGrinder: {
    dataset: 'mm/big-store1',
    root: {
      x: 95.41000366210938,
      y: 2.0,
      z: -21.300003051757812,
    },
    input: [
      {
        contactId: 'mm/big-store1:Machine_CoffeeGrinder:input:41843',
        product: 'coffee',
        corners: [
          {
            x: 88.2100021988157,
            z: -28.300001549720815,
          },
          {
            x: 102.2100021988154,
            z: -28.30000447034801,
          },
          {
            x: 102.21000428497769,
            z: -18.30000447034823,
          },
          {
            x: 88.21000428497798,
            z: -18.300001549721035,
          },
        ],
      },
    ],
    output: [
      {
        contactId: 'mm/big-store1:Machine_CoffeeGrinder:output:43578',
        product: 'coffeeBag',
        corners: [
          {
            x: 96.41000220179575,
            z: -28.300003260373888,
          },
          {
            x: 102.41000220179562,
            z: -28.300004512071258,
          },
          {
            x: 102.4100042879579,
            z: -18.300004512071474,
          },
          {
            x: 96.41000428795803,
            z: -18.300003260374105,
          },
        ],
      },
    ],
  },
  Machine_PizzaOven: {
    dataset: 'mm/big-store1',
    root: {
      x: -119.68999862670898,
      y: 2.309999942779541,
      z: -18.63512420654297,
    },
    input: [
      {
        contactId: 'mm/big-store1:Machine_PizzaOven:input:41100',
        product: 'sauce',
        corners: [
          {
            x: -131.68999862670898,
            z: -25.63512420654297,
          },
          {
            x: -111.68999862670898,
            z: -25.63512420654297,
          },
          {
            x: -111.68999862670898,
            z: -15.635124206542969,
          },
          {
            x: -131.68999862670898,
            z: -15.635124206542969,
          },
        ],
      },
      {
        contactId: 'mm/big-store1:Machine_PizzaOven:input:44133',
        product: 'flour',
        corners: [
          {
            x: -131.68999862670898,
            z: -25.63512420654297,
          },
          {
            x: -111.68999862670898,
            z: -25.63512420654297,
          },
          {
            x: -111.68999862670898,
            z: -15.635124206542969,
          },
          {
            x: -131.68999862670898,
            z: -15.635124206542969,
          },
        ],
      },
    ],
    output: [
      {
        contactId: 'mm/big-store1:Machine_PizzaOven:output:44129',
        product: 'pizza',
        corners: [
          {
            x: -117.68999862670898,
            z: -25.63512420654297,
          },
          {
            x: -111.68999862670898,
            z: -25.63512420654297,
          },
          {
            x: -111.68999862670898,
            z: -15.635124206542969,
          },
          {
            x: -117.68999862670898,
            z: -15.635124206542969,
          },
        ],
      },
    ],
  },
  Animal_Cow: {
    dataset: 'mm/big-store1',
    root: {
      x: 51.383880615234375,
      y: 0.60000004991889,
      z: -78.37999725341797,
    },
    input: [
      {
        contactId: 'mm/big-store1:Animal_Cow:input:41973',
        product: 'wheat',
        corners: [],
        capsule: {
          start: {
            x: 52.60350236693131,
            y: -5.679999683052301,
            z: -74.25658000580391,
          },
          end: {
            x: 52.60350236693131,
            y: 6.879999782890081,
            z: -74.25658000580391,
          },
          radius: 8.720000267028809,
        },
      },
    ],
    output: [
      {
        contactId: 'mm/big-store1:Animal_Cow:output:41974',
        product: 'milk',
        corners: [
          {
            x: 51.948675236734594,
            z: -69.27638053358018,
          },
          {
            x: 51.80862314791776,
            z: -79.2753999731136,
          },
          {
            x: 61.80764258745118,
            z: -79.41545206193044,
          },
          {
            x: 61.947694676268014,
            z: -69.41643262239702,
          },
        ],
      },
    ],
  },
  Animal_Cow03: {
    dataset: 'mm/big-store1',
    root: {
      x: 43.133901596069336,
      y: 0.60000004991889,
      z: -84.81000113487244,
    },
    input: [
      {
        contactId: 'mm/big-store1:Animal_Cow03:input:41971',
        product: 'wheat',
        corners: [],
        capsule: {
          start: {
            x: 43.93657454179473,
            y: -5.679999683052301,
            z: -82.05364055075853,
          },
          end: {
            x: 43.93657454179473,
            y: 6.879999782890081,
            z: -82.05364055075853,
          },
          radius: 8.720000267028809,
        },
      },
    ],
    output: [
      {
        contactId: 'mm/big-store1:Animal_Cow03:output:41972',
        product: 'milk',
        corners: [
          {
            x: 51.063841280055094,
            z: -75.1894103323578,
          },
          {
            x: 44.17540448494875,
            z: -67.94031169584724,
          },
          {
            x: 36.92630584843821,
            z: -74.82874849095359,
          },
          {
            x: 43.814742643544555,
            z: -82.07784712746414,
          },
        ],
      },
    ],
  },
  Animal_Cow02: {
    dataset: 'mm/big-store1',
    root: {
      x: 53.65390157699585,
      y: 0.60000004991889,
      z: -91.21000099182129,
    },
    input: [
      {
        contactId: 'mm/big-store1:Animal_Cow02:input:41969',
        product: 'wheat',
        corners: [],
        capsule: {
          start: {
            x: 51.43541601494614,
            y: -5.679999683052301,
            z: -91.33947311446227,
          },
          end: {
            x: 51.43541601494614,
            y: 6.879999782890081,
            z: -91.33947311446227,
          },
          radius: 8.720000267028809,
        },
      },
    ],
    output: [
      {
        contactId: 'mm/big-store1:Animal_Cow02:output:41970',
        product: 'milk',
        corners: [
          {
            x: 57.36271088452964,
            z: -89.0131671998374,
          },
          {
            x: 63.466268832215945,
            z: -81.09189071567164,
          },
          {
            x: 55.54499234805018,
            z: -74.98833276798533,
          },
          {
            x: 49.441434400363875,
            z: -82.90960925215109,
          },
        ],
      },
    ],
  },
  Machine_WheatMill: {
    dataset: 'mm/big-store1',
    root: {
      x: 25.75,
      y: 2.0,
      z: 2.3799991607666016,
    },
    input: [
      {
        contactId: 'mm/big-store1:Machine_WheatMill:input:42434',
        product: 'wheat',
        corners: [
          {
            x: 18.75,
            z: -4.620000839233398,
          },
          {
            x: 32.75,
            z: -4.620000839233398,
          },
          {
            x: 32.75,
            z: 5.379999160766602,
          },
          {
            x: 18.75,
            z: 5.379999160766602,
          },
        ],
      },
    ],
    output: [
      {
        contactId: 'mm/big-store1:Machine_WheatMill:output:42445',
        product: 'flour',
        corners: [
          {
            x: 26.75,
            z: -2.6200008392333984,
          },
          {
            x: 32.75,
            z: -2.6200008392333984,
          },
          {
            x: 32.75,
            z: 7.379999160766602,
          },
          {
            x: 26.75,
            z: 7.379999160766602,
          },
        ],
      },
    ],
  },
  Machine_Mozzarella: {
    dataset: 'mm/big-store1',
    root: {
      x: 72.60000610351562,
      y: 2.0,
      z: -22.62000274658203,
    },
    input: [
      {
        contactId: 'mm/big-store1:Machine_Mozzarella:input:42446',
        product: 'milk',
        corners: [
          {
            x: 65.60000610351562,
            z: -29.62000274658203,
          },
          {
            x: 79.60000610351562,
            z: -29.62000274658203,
          },
          {
            x: 79.60000610351562,
            z: -19.62000274658203,
          },
          {
            x: 65.60000610351562,
            z: -19.62000274658203,
          },
        ],
      },
    ],
    output: [
      {
        contactId: 'mm/big-store1:Machine_Mozzarella:output:42436',
        product: 'mozzarella',
        corners: [
          {
            x: 73.60000610351562,
            z: -27.62000274658203,
          },
          {
            x: 79.60000610351562,
            z: -27.62000274658203,
          },
          {
            x: 79.60000610351562,
            z: -17.62000274658203,
          },
          {
            x: 73.60000610351562,
            z: -17.62000274658203,
          },
        ],
      },
    ],
  },
  Machine_Blender: {
    dataset: 'mm/big-store1',
    root: {
      x: 48.44999694824219,
      y: 2.0,
      z: 1.4799995422363281,
    },
    input: [
      {
        contactId: 'mm/big-store1:Machine_Blender:input:39504',
        product: 'tomato',
        corners: [
          {
            x: 41.249996945261955,
            z: -5.520000457763672,
          },
          {
            x: 55.249996945261955,
            z: -5.520000457763672,
          },
          {
            x: 55.249996945261955,
            z: 4.479999542236328,
          },
          {
            x: 41.249996945261955,
            z: 4.479999542236328,
          },
        ],
      },
    ],
    output: [
      {
        contactId: 'mm/big-store1:Machine_Blender:output:40123',
        product: 'sauce',
        corners: [
          {
            x: 41.44999694824219,
            z: -5.520000457763672,
          },
          {
            x: 47.44999694824219,
            z: -5.520000457763672,
          },
          {
            x: 47.44999694824219,
            z: 4.479999542236328,
          },
          {
            x: 41.44999694824219,
            z: 4.479999542236328,
          },
        ],
      },
    ],
  },
};
