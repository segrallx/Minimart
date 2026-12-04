/** 第三章只追加南侧疗养区；顾客、候诊、服务和现金台与前两章独立。 */
export function appendClinicDefinition(definition) {
  const dataset = definition.datasetRoot;

  /** 以稳定ID覆盖本章条目，重复生成不增加第二块区域地贴或重复员工。 */
  function append(key, entries) {
    const ids = new Set(entries.map(/** 稳定ID仅替换本章定义。 */ (entry) => entry.id));

    definition[key] = [
      ...(definition[key] || []).filter(/** 完整保留其它章节。 */ (entry) => !ids.has(entry.id)),
      ...entries,
    ];
  }

  /** 业务范围保存为真实矩形顶点，Creator保存后由作者顶点覆盖。 */
  function area(id, point, width = 4, depth = 4) {
    return {
      contactId: 'clinic:' + id,
      product: '',
      corners: [
        { x: point.x - width / 2, y: 0, z: point.z - depth / 2 },
        { x: point.x + width / 2, y: 0, z: point.z - depth / 2 },
        { x: point.x + width / 2, y: 0, z: point.z + depth / 2 },
        { x: point.x - width / 2, y: 0, z: point.z + depth / 2 },
      ],
    };
  }

  /** 医馆设施不成为普通商品货源，既有超市顾客不会把病床当货架。 */
  function station(id, name, point, extra = {}) {
    return {
      id,
      name,
      kind: 'shelf',
      product: null,
      x: point.x,
      y: 0,
      z: point.z,
      active: false,
      unlocked: false,
      stock: 0,
      capacity: 0,
      width: 4,
      depth: 4,
      usePoint: { ...point, y: 0 },
      demandSource: false,
      navigationObstacles: [],
      navigationAccessPoints: [],
      regrow: 0,
      progress: 0,
      queue: [],
      processing: false,
      processingProgress: 0,
      ...extra,
    };
  }

  const rooms = Array.from(
    { length: 6 },
    /** 上下两排各三间，房门朝中央走廊；床侧服务点与床体碰撞分离。 */ (_, index) => {
      const id = 'clinic-room-' + String(index + 1).padStart(2, '0');
      const x = [-25, 10, 45][index % 3];
      const z = index < 3 ? -62 : -101;

      return {
        id,
        stationId: id,
        cashStationId: id,
        stageId: 'build-' + id,
        bedPoint: { x, y: 2.35, z },
        bedYaw: 0,
        servicePoint: { x: x + 5.5, y: 0, z },
        cleanPoint: { x: x + 5.5, y: 0, z: z + (index < 3 ? -6 : 6) },
        doorPoint: { x, y: 0, z: index < 3 ? -75 : -87 },
        doorCashPoint: { x: x - 1.7, y: 0, z: index < 3 ? -77.5 : -84.5 },
        serviceArea: area(id + '-service', { x: x + 5.5, z }).corners,
        cleanArea: area(id + '-clean', { x: x + 5.5, z: z + (index < 3 ? -6 : 6) }).corners,
      };
    },
  );

  const cashPoint = { x: -58, y: 2.1, z: -80 };

  const clinic = {
    requiresStage: 'clinic-expansion',
    bounds: { minX: -78, maxX: 78, minZ: -117, maxZ: -43 },
    rooms,
    spawnPoint: { x: -83, y: 0, z: -76 },
    exitPoint: { x: -83, y: 0, z: -81 },
    waitingPoints: [
      { x: -64, y: 0, z: -74 },
      { x: -69, y: 0, z: -72 },
      { x: -74, y: 0, z: -70 },
    ],
    receptionPoint: { x: -52, y: 0, z: -74 },
    receptionArea: area('reception', { x: -52, z: -74 }).corners,
    paymentPoint: { x: -52, y: 0, z: -80 },
    depositPoint: { x: -73, y: 0, z: -63 },
    paymentWaitingPoints: [
      { x: -73, y: 0, z: -63 },
      { x: -73, y: 0, z: -58 },
      { x: -73, y: 0, z: -53 },
      { x: -73, y: 0, z: -48 },
      { x: -67, y: 0, z: -48 },
      { x: -67, y: 0, z: -53 },
    ],
    cashStationId: 'clinic-cash',
    laundryPoint: { x: -48, y: 0, z: -109 },
    linenPoint: { x: -34, y: 0, z: -112 },
    receptionJobId: 'clinic-receptionist',
    nurseJobId: 'clinic-nurse',
    housekeeperJobId: 'clinic-housekeeper',
    nurseIdlePoint: { x: -46, y: 0, z: -65 },
    housekeeperIdlePoint: { x: -46, y: 0, z: -97 },
    treatmentSeconds: 4,
    cleanSeconds: 2,
    receptionSeconds: 2,
    paymentSeconds: 1,
    spawnSeconds: 6,
    waitSeconds: 30,
    maxCustomers: 9,
    price: 30,
    gates: [
      { id: 'clinic-gate-restaurant', x: -55, y: 0, z: -43, width: 12 },
      { id: 'clinic-gate-first-chapter', x: 65, y: 0, z: -43, width: 12 },
    ],
  };

  const cash = station(
    'clinic-cash',
    '医馆接诊台',
    { x: -58, z: -77 },
    {
      kind: 'cashier',
      width: 4,
      depth: 10,
      cashPoint,
      cashApproachPoint: { x: -52, y: 0, z: -87 },
      usePoint: clinic.paymentPoint,
      customerPoint: clinic.depositPoint,
      customerSlots: clinic.paymentWaitingPoints,
      queueSlots: [],
      cashStackStep: { x: 0, y: 0.18, z: 0 },
      cashOutputSlots: Array.from(
        { length: 12 },
        /** 医馆收入落在自己台面，同餐馆现金池保持独立归属。 */ (_, index) => ({
          id: 'clinic-cash-slot-' + index,
          x: cashPoint.x - 1 + (index % 3),
          y: cashPoint.y + Math.floor(index / 6) * 0.2,
          z: cashPoint.z + (Math.floor(index / 3) % 2) * 0.8,
          position: [
            cashPoint.x - 1 + (index % 3),
            cashPoint.y + Math.floor(index / 6) * 0.2,
            -cashPoint.z - (Math.floor(index / 3) % 2) * 0.8,
          ],
        }),
      ),
      navigationObstacles: [{ id: 'clinic-reception-body', x1: -60, x2: -56, z1: -82, z2: -72 }],
    },
  );

  const roomStations = rooms.map(
    /** 床体只在本房建成后阻挡，全部公共通道在区域付清后即可通行。 */ (room, index) =>
      station(room.stationId, String(index + 1).padStart(2, '0') + '疗愈房', room.bedPoint, {
        width: 5.5,
        depth: 10,
        usePoint: room.servicePoint,
        cashPoint: { ...room.doorCashPoint, y: 0.25 },
        cashApproachPoint: {
          x: room.doorPoint.x + 2,
          y: 0,
          z: room.doorCashPoint.z,
        },
        cashStackStep: { x: 0, y: 0.18, z: 0 },
        cashOutputSlots: Array.from(
          { length: 12 },
          /** 康复现金真实放在本房门口，不再混入前厅或其它章节现金池。 */ (_, coinIndex) => ({
            id: room.id + '-cash-' + coinIndex,
            x: room.doorCashPoint.x - 0.8 + (coinIndex % 3) * 0.8,
            y: 0.25 + Math.floor(coinIndex / 6) * 0.18,
            z: room.doorCashPoint.z + (Math.floor(coinIndex / 3) % 2) * 0.65,
            position: [
              room.doorCashPoint.x - 0.8 + (coinIndex % 3) * 0.8,
              0.25 + Math.floor(coinIndex / 6) * 0.18,
              -room.doorCashPoint.z - (Math.floor(coinIndex / 3) % 2) * 0.65,
            ],
          }),
        ),
        navigationObstacles: [
          {
            id: room.id + '-bed',
            x1: room.bedPoint.x - 2.75,
            x2: room.bedPoint.x + 2.75,
            z1: room.bedPoint.z - 5,
            z2: room.bedPoint.z + 5,
          },
        ],
      }),
  );

  append('stations', [cash, ...roomStations]);

  const stages = [
    {
      id: 'clinic-expansion',
      name: '第3章医馆区域',
      cost: 260,
      x: -55,
      z: -29,
      stations: ['clinic-cash'],
      requires: ['build-video-table-4', 'build-video-coop-3'],
    },
    ...rooms.map(
      /** 只保存直接前置；02房的首周转教学由医馆系统过滤，无免费地贴。 */ (room, index) => ({
        id: room.stageId,
        name: String(index + 1).padStart(2, '0') + '疗愈房',
        cost: [160, 200, 240, 280, 320, 360][index],
        x: room.doorPoint.x,
        z: room.doorPoint.z + (index < 3 ? -2.2 : 2.2),
        stations: [room.stationId],
        requires: [
          index === 1
            ? 'job:clinic-housekeeper'
            : index
              ? rooms[index - 1].stageId
              : 'clinic-expansion',
        ],
      }),
    ),
    {
      id: 'video-finale',
      name: '区域4',
      cost: 300,
      x: 68,
      z: -81,
      stations: [],
      requires: ['build-clinic-room-06', 'job:clinic-receptionist', 'job:clinic-nurse'],
    },
  ];

  append('stages', stages);

  append(
    'jobs',
    [
      ['clinic-receptionist', '接诊员', 160, -73, -55, 'build-clinic-room-01'],
      ['clinic-nurse', '护理员', 180, -44, -55, 'build-clinic-room-01'],
      ['clinic-housekeeper', '保洁布草员', 200, -48, -104, 'build-clinic-room-01'],
    ].map(
      /** 新岗位逐个招聘，不把自动化强插进逐房建设主线。 */ ([id, name, cost, x, z, requires]) => ({
        id,
        name,
        role: id,
        cost,
        x,
        z,
        spawnPoint:
          id === 'clinic-receptionist'
            ? clinic.receptionPoint
            : id === 'clinic-nurse'
              ? clinic.nurseIdlePoint
              : clinic.housekeeperIdlePoint,
        requires: [requires],
        visualRole: id === 'clinic-nurse' ? 'worker2' : 'worker3',
        targetStations: rooms.map(
          /** 显式覆盖六房，新增岗位不绕过共享工资系统。 */ (room) => room.stationId,
        ),
      }),
    ),
  );

  definition.interactionAreas ||= {};

  for (const item of [...roomStations, cash])
    definition.interactionAreas[item.id] = {
      input: [],
      output: [],
      service: [
        area(item.id + '-service', item.id === cash.id ? clinic.receptionPoint : item.usePoint),
      ],
      cash: item.id === cash.id ? [] : [area(item.id + '-cash', item.cashApproachPoint, 3, 3)],
      root: { x: item.x, y: 0, z: item.z },
      dataset,
    };

  definition.navigation.bounds.minZ = Math.min(definition.navigation.bounds.minZ, -120);
  definition.clinic = clinic;
  definition.completionStageId = 'video-finale';

  // 医馆复用患者真实门外出生与离场点，不把候诊位误当大门。
  if (definition.thief) {
    const region = {
      id: 'chapter-3',
      requiresStage: 'clinic-expansion',
      spawnPoint: {
        x: -83,
        y: 0,
        z: -76,
      },
      entryPoint: {
        x: -83,
        y: 0,
        z: -76,
      },
      exitPoint: {
        x: -83,
        y: 0,
        z: -81,
      },
      cashierIds: [
        'clinic-cash',
        'clinic-room-01',
        'clinic-room-02',
        'clinic-room-03',
        'clinic-room-04',
        'clinic-room-05',
        'clinic-room-06',
      ],
      patrolBounds: {
        minX: -78,
        maxX: 78,
        minZ: -117,
        maxZ: -43,
      },
    };

    definition.thief.regions = [
      ...(definition.thief.regions || []).filter(
        /** 重复生成只替换医馆章节，不删前两章真实入口。 */
        (entry) => entry.id !== region.id,
      ),
      region,
    ];
  }

  return definition;
}
