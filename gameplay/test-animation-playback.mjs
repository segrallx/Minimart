import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  PosePlayback,
  animationBounds,
  sampleInterval,
  smoothYaw,
} from '../cocos-first/assets/scripts/AnimationPlayback.ts';

const resource = new URL('../cocos-first/assets/resources/mm/', import.meta.url);

const json = /** 读取原始导出的动画数据，供采样与连续性断言使用。 */ async (path) =>
  JSON.parse(await readFile(new URL(path, resource), 'utf8'));

const roles = ['player', 'customer', 'worker1', 'worker2', 'worker3', 'worker4'];

const characters = Object.fromEntries(
  await Promise.all(
    roles.map(
      /** 按角色加载对应动画，建立角色名与原始帧数据的映射。 */ async (role) => [
        role,
        await json(`characters/${role}-play.json`),
      ],
    ),
  ),
);

const accessories = await json('accessories.json');
const props = await json('props.json');

const animatedHats = Object.entries(accessories.assets).filter(
  /** 仅选出含动画片段的帽子，纳入身体与配饰同步验证。 */ ([, data]) =>
    Object.keys(data.clips || {}).length,
);

const assets = [
  ...Object.entries(characters).map(
    /** 将角色动画统一为多渲染器姿态的测试输入。 */ ([name, data]) => ({
      name,
      clips: data.clips,
      flat: false,
    }),
  ),
  ...animatedHats.map(
    /** 将帽子动画标记为单顶点数组，复用通用连续性检查。 */ ([name, data]) => ({
      name,
      clips: data.clips,
      flat: true,
    }),
  ),
  ...props.items.map(
    /** 把可动画道具加入同一套采样与包围盒验证。 */ (data) => ({
      name: data.name,
      clips: data.clips,
      flat: false,
    }),
  ),
];

const maxDifference = /** 计算等长顶点数组的最大误差，避免局部抖动被平均值掩盖。 */ (a, b) => {
  assert.equal(a.length, b.length);
  let max = 0;

  for (let i = 0; i < a.length; i++) max = Math.max(max, Math.abs(a[i] - b[i]));

  return max;
};

const assertNear = /** 按给定容差比较标量，兼容原始浮点采样精度。 */ (
  actual,
  expected,
  tolerance = 1e-6,
) => assert(Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected}`);

const copyPose = /** 复制当前显示姿态，保留后续更新前的基准。 */ (playback) =>
  playback.positions.map(
    /** 复制单个渲染器的顶点，避免基准随播放缓冲区改变。 */ (p) => new Float32Array(p),
  );

const assertPoseNear = /** 逐个渲染器比较姿态，确保所有顶点均满足误差限制。 */ (
  actual,
  expected,
  tolerance = 1e-6,
) =>
  actual.forEach(
    /** 检查当前渲染器与对应基准的最大顶点误差。 */ (p, i) =>
      assert(maxDifference(p, expected[i]) <= tolerance),
  );

test(
  'actual nonuniform timestamps determine interpolation, including negative and wrapped time',
  /** 验证非均匀采样时间、插值以及正负时间循环均采用原始时间戳。 */ () => {
    const clip = characters.player.clips.Run;

    assert.deepEqual(clip.times.slice(0, 5), [0, 0.06667, 0.1, 0.13333, 0.2]);
    const time = clip.times[1] / 2;
    const interval = sampleInterval(clip, time);

    assert.equal(interval.left, 0);
    assert.equal(interval.right, 1);
    assertNear(interval.alpha, 0.5);
    const pose = new PosePlayback(characters.player.clips);

    pose.update('Run', time, 0);

    const expected = clip.frames[0].map(
      /** 为每个渲染器建立首两帧中点的预期姿态。 */ (p, renderer) =>
        p.map(
          /** 按对应顶点求两帧中值，作为线性插值的独立基准。 */ (value, vertex) =>
            (value + clip.frames[1][renderer][vertex]) / 2,
        ),
    );

    assertPoseNear(pose.positions, expected);
    const intervalAfterWrap = sampleInterval(clip, time + clip.duration * 11);

    assert.equal(intervalAfterWrap.left, 0);
    assert.equal(intervalAfterWrap.right, 1);
    assertNear(intervalAfterWrap.alpha, 0.5);
    assertNear(sampleInterval(clip, time - clip.duration).alpha, 0.5);
    const betweenLaterSamples = sampleInterval(clip, (clip.times[1] + clip.times[2]) / 2);

    assert.equal(betweenLaterSamples.left, 1);
    assert.equal(betweenLaterSamples.right, 2);
    assertNear(betweenLaterSamples.alpha, 0.5);
  },
);

test(
  'all real character, hat, and prop clips close the loop without a pose jump',
  /** 遍历角色、帽子和道具片段，验证循环接缝回到首帧且无跳变。 */ () => {
    let checked = 0;

    for (const asset of assets) {
      const pose = new PosePlayback(asset.clips, asset.flat);

      for (const [action, clip] of Object.entries(asset.clips)) {
        assert(
          Math.abs(clip.times.at(-1) - clip.duration) < 0.0001,
          `${asset.name}/${action} endpoint covers duration`,
        );

        const playback = new PosePlayback({ [action]: clip }, asset.flat);

        playback.update(action, clip.duration - 1e-7, 0);
        const before = copyPose(playback);

        playback.update(action, clip.duration + 1e-7, 0);
        assertPoseNear(playback.positions, before, 0.0005);
        playback.update(action, clip.duration, 0);
        const first = asset.flat ? [clip.frames[0]] : clip.frames[0];

        // 世界空间道具坐标可能超过一百，使用单精度数值比较，避免将正常量化误差误判为动画跳变。
        assertPoseNear(
          playback.positions,
          first.map(
            /** 把首帧量化为实际播放使用的精度，排除浮点存储误差。 */ (p) => new Float32Array(p),
          ),
          0,
        );

        checked++;
      }

      assert(pose.positions.length > 0);
    }

    assert(checked > 100, `expected full real asset coverage, got ${checked}`);
    console.log(`Verified ${checked} looping clips across ${assets.length} assets.`);
  },
);

test(
  'pose and transition buffers retain identity through repeated updates and action changes',
  /** 连续更新播放状态，验证输出与过渡缓冲区始终复用且坐标有限。 */ () => {
    const playback = new PosePlayback(characters.player.clips);
    const outputs = playback.positions;
    const buffers = [...outputs];
    const fromBuffers = [...playback.from];
    const actions = Object.keys(playback.clips);

    for (let i = 0; i < 1200; i++) {
      playback.update(actions[Math.floor(i / 27) % actions.length], i / 60, 1 / 60);
      assert.strictEqual(playback.positions, outputs);

      outputs.forEach(
        /** 逐个检查缓冲区身份与顶点有效性，防止播放期间重建数组。 */ (p, index) => {
          assert.strictEqual(p, buffers[index]);
          assert.strictEqual(playback.from[index], fromBuffers[index]);
          assert(p.every(Number.isFinite));
        },
      );
    }
  },
);

test(
  [
    'action transitions start at the displayed pose, including interruption, ',
    'and settle on target',
  ].join(''),
  /** 验证切换及打断动作时从当前显示姿态过渡，并最终到达目标动作。 */ () => {
    const playback = new PosePlayback(characters.player.clips);

    playback.update('Idle_Happy', 0.31, 0);
    const initial = copyPose(playback);

    playback.update('Run', 0.07, 0);
    assertPoseNear(playback.positions, initial, 0);
    playback.update('Run', 0.07, 1 / 60);
    const referenceRun = new PosePlayback(characters.player.clips);

    referenceRun.update('Run', 0.07, 0);

    playback.positions.forEach(
      /** 确认过渡后的姿态更接近切换前画面，避免直接跳到目标帧。 */ (p, i) => {
        assert(
          maxDifference(p, initial[i]) < maxDifference(referenceRun.positions[i], initial[i]) * 0.1,
        );
      },
    );

    const interrupted = copyPose(playback);

    playback.update('Idle_Happy_Carry', 0.04, 0);
    assertPoseNear(playback.positions, interrupted, 0);

    for (let i = 0; i < 12; i++) playback.update('Idle_Happy_Carry', 0.04, 0.01);

    const referenceCarry = new PosePlayback(characters.player.clips);

    referenceCarry.update('Idle_Happy_Carry', 0.04, 0);
    assertPoseNear(playback.positions, referenceCarry.positions);
  },
);

test(
  'all animated hats share body phase and transition weights through run/carry/idle changes',
  /** 验证帽子与身体在动作切换期间保持相同采样相位和混合进度。 */ () => {
    for (const [name, asset] of animatedHats) {
      const body = new PosePlayback(characters.customer.clips);
      const hat = new PosePlayback(asset.clips, true);
      const hatsBuffer = hat.positions[0];

      const schedule = [
        'Idle_Happy',
        'Run',
        'Run_Carry',
        'Idle_Happy_Carry',
        'Work_Cashier',
        'Run',
      ];

      for (let i = 0; i < 180; i++) {
        const action = schedule[Math.floor(i / 30)];
        const time = i / 60;

        assert.deepEqual(
          asset.clips[action].times,
          characters.customer.clips[action].times,
          `${name}/${action} source clocks`,
        );

        assert.deepEqual(
          sampleInterval(asset.clips[action], time),
          sampleInterval(characters.customer.clips[action], time),
        );

        body.update(action, time, 1 / 60);
        hat.update(action, time, 1 / 60);
        assert.equal(hat.blend, body.blend);
        assert.equal(hat.action, body.action);
        assert.strictEqual(hat.positions[0], hatsBuffer);
      }
    }
  },
);

test(
  'yaw takes the shortest route across ±180 degrees without overshoot',
  /** 验证跨越正负半周的转向沿最短弧平滑收敛且不越过目标。 */ () => {
    const radians = /** 将角度转为弧度，以原始角度构造跨边界转向案例。 */ (degrees) =>
      (degrees * Math.PI) / 180;

    const first = smoothYaw(radians(179), radians(-179), 1 / 60);

    assert(first > radians(179) && first < radians(181));
    const reverse = smoothYaw(radians(-179), radians(179), 1 / 60);

    assert(reverse < radians(-179) && reverse > radians(-181));
    let yaw = radians(179);

    for (let i = 0; i < 120; i++) yaw = smoothYaw(yaw, radians(-179), 1 / 60);

    assertNear(yaw, radians(181), 1e-10);

    assert(
      Math.abs(smoothYaw(0, Math.PI, 1 / 60)) <= 18 / 60,
      'a sudden reversal has a bounded angular step',
    );

    assert.equal(smoothYaw(0.4, 2, 0), 0.4);
    assert.equal(smoothYaw(0.4, 2, -0.1), 0.4);

    for (const dt of [1 / 144, 1 / 60, 1 / 30, 0.05]) {
      for (const target of [Math.PI, -Math.PI, 2.7, -2.7]) {
        assert(
          Math.abs(smoothYaw(0, target, dt)) <= 18 * dt + 1e-12,
          'turn speed never exceeds 18 radians per second',
        );
      }
    }
  },
);

test(
  'fixed animation bounds include every original pose plus outline padding',
  /** 检查每个原始动画顶点均落在含描边留白的固定包围盒内。 */ () => {
    for (const asset of assets) {
      const first = Object.values(asset.clips)[0].frames[0];
      const rendererCount = asset.flat ? 1 : first.length;

      for (let renderer = 0; renderer < rendererCount; renderer++) {
        const { minPos, maxPos } = animationBounds(asset.clips, renderer, asset.flat);

        for (const clip of Object.values(asset.clips))
          for (const frame of clip.frames) {
            const p = asset.flat ? frame : frame[renderer];

            for (let i = 0; i < p.length; i += 3) {
              assert(p[i] >= minPos.x + 0.09999 && p[i] <= maxPos.x - 0.09999);
              assert(p[i + 1] >= minPos.y + 0.09999 && p[i + 1] <= maxPos.y - 0.09999);
              assert(p[i + 2] >= minPos.z + 0.09999 && p[i + 2] <= maxPos.z - 0.09999);
            }
          }
      }
    }
  },
);
