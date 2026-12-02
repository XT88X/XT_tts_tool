// Cordis-lite types —— 五大思想的类型化表达
// 参照 Cordis Primer（deepseek-harness 底层），精简到插件化 TTS 场景所需的最小集合

/** 插件声明：最基础的描述，不包含实现 */
export interface PluginManifest {
  /** 全局唯一，推荐 reverse-domain，如 "org.example.channel-edge-tts" */
  name: string;
  version: string;
  /**
   * 插件类型（警惕点 1：粒度约束）
   * - channel：TTS 渠道（Edge / 阿里云 / 腾讯云 …）
   * - voice-pack：音色方言包
   * - fx：后处理效果链节点
   * - storage：存储后端
   * - fallback：降级路径
   * - misc：其他（UI 主题等）
   *
   * 禁止注册更细的粒度（如 "channel-edge-tts.speed"），
   * 基础参数（音调/语速/音量）属于 ctx.tts 核心约定，直接走 opts 传递。
   */
  type: PluginType;
  /** 依赖的其他插件（可选，如果这些插件先加载好再 mount） */
  inject?: string[];
  /** 描述 */
  description?: string;
}

export type PluginType =
  | 'channel'
  | 'voice-pack'
  | 'fx'
  | 'storage'
  | 'fallback'
  | 'misc';

/** 可安装的插件实现：实现 Service 接口 */
export interface Service {
  manifest: PluginManifest;
  /**
   * 生命周期：框架 mount 时调用一次。
   * 返回一个 disposer（或 disposer 数组），框架在 reload/unmount 时调用它清理所有注册。
   * 遵守 Cordis-lite "注册可逆" 原则。
   */
  apply(ctx: Context): Disposer | Disposer[] | void;
}

export type Disposer = () => void;

/** Context —— 每个插件挂载时拿到的服务仓库 */
export interface Context {
  /** 插件自身 manifest 的快捷访问 */
  self: PluginManifest;

  /** 服务注册/发现（key 必须遵循命名约定：ctx.<domain>） */
  register<T>(key: string, impl: T): void;
  get<T>(key: string): T | undefined;
  has(key: string): boolean;

  /** 五种派发模式的事件总线 */
  emit<T = unknown>(event: string, payload?: T): void;
  waterfall<T = unknown>(
    event: string,
    initial: T,
    timeoutMs?: number
  ): Promise<T>;
  bail<T = unknown>(event: string, payload?: T): Promise<T | undefined>;
  parallel<T = unknown>(event: string, payload?: T): Promise<void>;
  serial<T = unknown>(
    event: string,
    initial: T
  ): Promise<T>;

  /** 监听事件（返回 disposer，遵循可逆注册） */
  on(event: string, handler: EventHandler, opts?: OnOptions): Disposer;
  once(event: string, handler: EventHandler): Disposer;

  /** 注册一个带 disposer 的副作用（等价于 return disposer 的语法糖） */
  effect(disposer: Disposer): void;

  /** 当前框架版本，便于插件做兼容判断 */
  readonly harnessVersion: string;
}

export type EventHandler = (...args: unknown[]) => unknown | Promise<unknown>;

export interface OnOptions {
  /** prepend=true 时，handler 插到监听器队首（在其他 handler 之前执行） */
  prepend?: boolean;
}

// ======================== ctx.tts 相关接口 ========================

/** 渠道提供方：每个 channel 插件必须实现 */
export interface TTSProvider {
  /** 框架内唯一 ID，建议与 manifest.name 一致 */
  id: string;
  label: string;
  /** 如 "free" / "pay-per-char" */
  pricing: 'free' | 'pay-per-char' | 'custom';
  /** 可选的后端代理 URL；未提供则由框架使用 /api/tts/:id 同源代理（经验 100025203：跨协议收敛到后端） */
  endpoint?: string;

  /** 合成接口（可流式） */
  synthesize(text: string, opts: TTSSynthOpts): Promise<TTSResult>;
  /** 返回可用音色列表，结构必须标准化（经验 100017027：保持契约一致） */
  listVoices(): Promise<VoiceList>;
}

export interface TTSSynthOpts {
  /** 目标音色 ID（由 voice-pack 或 provider 自己注册） */
  voiceId: string;
  /** 音调，单位 semitone 的 ±，前端滑块 -50 ~ +50 映射到 -4 ~ +4 */
  pitch: number;
  /** 语速倍率，0.5 ~ 2.0 */
  rate: number;
  /** 音量 0 ~ 1 */
  volume: number;
  /** 目标音频格式（默认 mp3） */
  format?: 'mp3' | 'wav' | 'opus';
}

export interface TTSResult {
  /** 可播放音频流（浏览器端为 ReadableStream，Node 端为 Readable） */
  stream: unknown;
  /** 音频总时长（秒），可从后端返回；若未知则填 0 */
  durationSec: number;
  /** 用于降级/诊断的标记 */
  flags?: {
    /** 经验 100017027：受控 mock 必须显式标记 */
    mock?: boolean;
    /** 经验 1108699：voice fallback 链是否被触发过 */
    voiceFallback?: boolean;
    /** 经验 1108699：播放超时保护是否被触发过 */
    timeoutRetry?: boolean;
    /** 是否通过 fallback 渠道降级（如从 Edge TTS 降级到 Web Speech API） */
    fallbackChannel?: boolean;
  };
  /** 追踪 ID，日志用 */
  traceId?: string;
}

export interface VoiceItem {
  id: string;
  name: string;
  gender: 'male' | 'female' | 'unknown';
  /** ISO 语言标记，含方言如 zh-HK、zh-CN-liaoning、zh-TW */
  lang: string;
  /** 展示用的分组标签，如 "粤语"、"东北话" */
  dialect?: string;
  /** 来源渠道 ID */
  channelId: string;
}

export interface VoiceList {
  voices: VoiceItem[];
  /** 版本号，框架可以缓存 */
  version?: string;
}

// ======================== ctx.fx 后处理相关 ========================

export interface FXNode {
  id: string;
  label: string;
  /** 处理音频流（浏览器端可在 ReadableStream 上做变换，Node 端可转换 Buffer） */
  process(stream: unknown, ctx: { getParam(name: string): unknown }): Promise<unknown>;
  params?: FXParamDef[];
}

export interface FXParamDef {
  name: string;
  label: string;
  type: 'slider' | 'select' | 'toggle';
  default: unknown;
  min?: number;
  max?: number;
  step?: number;
  options?: { value: string | number; label: string }[];
}

// ======================== 清单规范（plugins.json） ========================

export interface PluginEntry {
  name: string;
  inject?: string[];
  enabled?: boolean;
  type?: PluginType;
}

export interface HarnessConfig {
  /** 框架版本，供插件做兼容校验 */
  harnessVersion: string;
  /** 插件清单（带依赖声明），PluginLoader 自动拓扑排序 */
  plugins: PluginEntry[];
  /** 全局事件链限制 */
  limits: {
    /** 单个 waterfall 事件链最大深度（警惕点 2：事件链开销） */
    maxWaterfallDepth: number;
    /** 单个 handler 最大超时毫秒数 */
    handlerTimeoutMs: number;
  };
  /**
   * 前端插件安全模式（警惕点 3）
   * - worker：每个前端插件在独立 Worker 中运行，只能通过 postMessage 调用白名单 API
   * - iframe：通过 iframe 沙箱，隔离 DOM 但性能比 Worker 略好
   * - direct：直接 eval（开发/调试用，生产禁止）
   */
  frontendSandbox: 'worker' | 'iframe' | 'direct';
  /** 默认 TTS 渠道 ID */
  defaultChannel: string;
}
