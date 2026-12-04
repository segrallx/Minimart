export interface AudioSettings {
  sound: boolean;
  music: boolean;
}

const SETTINGS_KEY = 'mm-audio-settings-v1';

const EVENT_CLIPS: Readonly<Record<string, string>> = {
  move: 'tap',
  pickup: 'collect',
  input: 'stock',
  stock: 'stock',
  'initial-cash-collected': 'payment',
  'coin-collected': 'payment',
  'expansion-payment': 'payment',
  'checkout-item': 'box-pop',
  'checkout-close': 'box-pickup',
  sale: 'cash',
  unlock: 'unlock',
  hire: 'hire',
  upgrade: 'upgrade',
  complete: 'success',
  'worker-fatigue-resumed': 'hire',
  discard: 'cancel',
};

/** 用原包音频统一管理音乐、经营事件与手机手势解锁，不参与经营状态推进。 */
export class GameAudio {
  readonly settings: AudioSettings = { sound: true, music: true };
  private context: AudioContext | null = null;
  private musicGain: GainNode | null = null;
  private effectsGain: GainNode | null = null;
  private musicSource: AudioBufferSourceNode | null = null;
  private musicOffset = 0;
  private musicStartedAt = 0;
  private buffers = new Map<string, AudioBuffer>();
  private pending = new Map<string, Promise<AudioBuffer | null>>();
  private lastPlayed = new Map<string, number>();
  private paused = false;
  private destroyed = false;
  private unlocked = false;
  private readonly gesture = /** 必须在真实触摸或按键链路中恢复手机音频上下文。 */ () => {
    void this.unlock();
  };
  private readonly visibility = /** 切到后台立即停声，返回前台只恢复已获授权的音乐。 */ () => {
    this.syncMusic();
    this.syncEffects();
  };

  /** 注入 Creator 原资源地址解析器，先恢复偏好，再等待用户手势开启声音。 */
  constructor(private readonly loadUrl: (name: string) => Promise<string>) {
    try {
      const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');

      if (typeof saved.sound === 'boolean') this.settings.sound = saved.sound;

      if (typeof saved.music === 'boolean') this.settings.music = saved.music;
    } catch {
      // 浏览器禁用存储或旧偏好损坏时，使用默认开启的声音设置。
    }

    window.addEventListener('pointerdown', this.gesture, true);
    window.addEventListener('touchend', this.gesture, true);
    window.addEventListener('keydown', this.gesture, true);
    document.addEventListener('visibilitychange', this.visibility);
  }

  /** 在用户手势内创建并恢复音频；资源异步就绪后再启动唯一的循环音乐。 */
  async unlock(): Promise<void> {
    if (this.destroyed) return;

    try {
      if (!this.context) {
        const Audio = window.AudioContext || (window as any).webkitAudioContext;

        if (!Audio) return;

        this.context = new Audio();
        this.musicGain = this.context.createGain();
        this.effectsGain = this.context.createGain();
        this.musicGain.gain.value = 0.22;
        this.musicGain.connect(this.context.destination);
        this.effectsGain.gain.value = this.settings.sound ? 0.65 : 0;
        this.effectsGain.connect(this.context.destination);
      }

      if (this.context.state !== 'running') await this.context.resume();

      if (this.destroyed || this.context.state !== 'running') return;

      this.unlocked = true;
      this.syncMusic();
      this.syncEffects();
    } catch (error) {
      console.warn('手机音频尚未解锁，可再次触碰画面重试', error);
    }
  }

  /** 每个原资源仅加载、解码一次；失败移出等待表，允许后续手势或事件重试。 */
  private buffer(name: string): Promise<AudioBuffer | null> {
    if (this.buffers.has(name)) return Promise.resolve(this.buffers.get(name)!);

    if (this.pending.has(name)) return this.pending.get(name)!;

    const task = this.loadBuffer(name);

    this.pending.set(name, task);

    return task;
  }

  /** 通过 Creator 的构建地址获取原包音频，并阻止销毁后的异步结果保留资源。 */
  private async loadBuffer(name: string): Promise<AudioBuffer | null> {
    try {
      const url = await this.loadUrl(name);

      if (this.destroyed || !this.context) return null;

      const response = await fetch(url);

      if (!response.ok) throw new Error(`音频请求失败：${response.status}`);

      const buffer = await this.context.decodeAudioData(await response.arrayBuffer());

      if (this.destroyed) return null;

      this.buffers.set(name, buffer);

      return buffer;
    } catch (error) {
      console.warn(`原版音频加载失败：${name}`, error);

      return null;
    } finally {
      this.pending.delete(name);
    }
  }

  /** 按实际模拟事件选择原音效，逐类限流以保留收钱和解锁等独立反馈。 */
  play(event: string): void {
    const name = EVENT_CLIPS[event];

    if (!name || !this.canPlay() || !this.settings.sound) return;

    const now = this.context!.currentTime;
    const previous = this.lastPlayed.get(name);

    if (previous !== undefined && now - previous < 0.09) return;

    this.lastPlayed.set(name, now);
    void this.playEffect(name, now);
  }

  /** 避免初次加载后积压音效同时响起，仅播放仍在当前交互时刻的反馈。 */
  private async playEffect(name: string, requestedAt: number): Promise<void> {
    const buffer = await this.buffer(name);

    if (!buffer || !this.canPlay() || !this.settings.sound) return;

    if (this.context!.currentTime - requestedAt > 0.5) return;

    const source = this.context!.createBufferSource();

    source.buffer = buffer;
    source.connect(this.effectsGain!);

    source.onended = /** 短音结束后断开节点，连续搬运时不积累已完成的音频连接。 */ () =>
      source.disconnect();

    source.start();
  }

  /** 只有前台、未暂停且已获得手势授权时才允许播放，避免后台经营声音泄漏。 */
  private canPlay(): boolean {
    return (
      !this.destroyed &&
      this.unlocked &&
      !this.paused &&
      !document.hidden &&
      this.context?.state === 'running'
    );
  }

  /** 音乐按真实播放位置暂停和续播；异步解码后重新检查，防止快速切换产生叠播。 */
  private syncMusic(): void {
    if (!this.canPlay() || !this.settings.music) {
      if (this.musicSource) {
        this.musicOffset += this.context!.currentTime - this.musicStartedAt;
        this.musicSource.stop();
        this.musicSource.disconnect();
        this.musicSource = null;
      }

      return;
    }

    if (this.musicSource) return;

    void this.startMusic();
  }

  /** 等待原版 BGM 就绪后建立循环，已有音乐或暂停时不再新增播放器。 */
  private async startMusic(): Promise<void> {
    const buffer = await this.buffer('bgm');

    if (!buffer || !this.canPlay() || !this.settings.music || this.musicSource) return;

    const source = this.context!.createBufferSource();

    source.buffer = buffer;
    source.loop = true;
    source.connect(this.musicGain!);
    this.musicStartedAt = this.context!.currentTime;
    this.musicSource = source;
    source.start(0, this.musicOffset % buffer.duration);
  }

  /** 同步音效总音量，切后台、暂停或关闭音效时立即静音已在播放的短音。 */
  private syncEffects(): void {
    if (this.effectsGain) {
      this.effectsGain.gain.value = this.canPlay() && this.settings.sound ? 0.65 : 0;
    }
  }

  /** 音效与音乐各自保存开关，关闭音乐不会丢失当前经营事件的声音偏好。 */
  toggle(channel: keyof AudioSettings): boolean {
    this.settings[channel] = !this.settings[channel];

    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
    } catch {
      // 隐私浏览禁用存储时，当次开关仍立即生效。
    }

    this.syncMusic();
    this.syncEffects();

    return this.settings[channel];
  }

  /** 与游戏暂停状态同步，仅在状态改变时处理音频，避免每帧重复请求资源。 */
  setPaused(paused: boolean): void {
    if (this.paused === paused) return;

    this.paused = paused;
    this.syncMusic();
    this.syncEffects();
  }

  /** 切换场景时释放监听、循环音乐和上下文，防止两个关卡同时播放。 */
  destroy(): void {
    this.destroyed = true;
    this.syncMusic();
    window.removeEventListener('pointerdown', this.gesture, true);
    window.removeEventListener('touchend', this.gesture, true);
    window.removeEventListener('keydown', this.gesture, true);
    document.removeEventListener('visibilitychange', this.visibility);
    void this.context?.close().catch(/** 关闭已中断的上下文失败时仍完成其他资源释放。 */ () => {});
    this.buffers.clear();
    this.pending.clear();
  }
}
