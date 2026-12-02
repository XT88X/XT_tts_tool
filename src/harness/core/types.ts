// Cordis-lite types —— Browser 版
// 这是插件作者需要面对的全部类型；对外手册与本文件一一对应，改动请同步手册。

export type PluginType = 'channel' | 'voice-pack' | 'fx' | 'storage' | 'fallback' | 'ui' | 'misc';

/** 合法的插件类型（加载时校验用） */
export const PLUGIN_TYPES: PluginType[] = ['channel', 'voice-pack', 'fx', 'storage', 'fallback', 'ui', 'misc'];

export interface PluginManifest {
  /** 全局唯一 ID，建议 reverse-domain，如 com.yourname.my-plugin */
  name: string;
  /** 语义化版本号 x.y.z */
  version: string;
  type: PluginType;
  /** 展示名（插件中心 / Tab 标题用），不填则显示 name */
  title?: string;
  description?: string;
  author?: string;
  /** 依赖的其他插件 name，依赖必须先加载成功 */
  inject?: string[];
}

export interface Service {
  manifest: PluginManifest;
  /** 挂载时调用一次；可返回 disposer（或数组），卸载时自动调用 */
  apply(ctx: Context): Disposer | Disposer[] | void;
}
export type Disposer = () => void;

// ---------------- 事件 ----------------
export type EventHandler = (...args: unknown[]) => unknown | Promise<unknown>;
export interface OnOptions { prepend?: boolean }

/** synthesize:text-transform 的载荷：带 opts 以便方言包按音色做不同处理 */
export interface TextTransformInput { text: string; opts: TTSSynthOpts }
export type TextTransformHandler = (
  input: TextTransformInput,
  next: (v: TextTransformInput) => Promise<TextTransformInput>
) => Promise<TextTransformInput>;

// ---------------- TTS 契约 ----------------
export interface TTSProvider {
  id: string;
  label: string;
  pricing: 'free' | 'pay-per-char' | 'custom';
  synthesize(text: string, opts: TTSSynthOpts): Promise<TTSResult>;
  listVoices(): Promise<VoiceList>;
}
export interface TTSSynthOpts {
  voiceId: string;
  pitch: number;   // semitone ±4
  rate: number;    // 0.5 ~ 2.0
  volume: number;  // 0 ~ 1
  format?: 'mp3' | 'wav' | 'opus';
}
export interface TTSResult {
  stream: ReadableStream<Uint8Array>;
  durationSec: number;
  flags?: {
    mock?: boolean;
    voiceFallback?: boolean;
    timeoutRetry?: boolean;
    fallbackChannel?: boolean;
    fromWebSpeech?: boolean;
  };
  traceId?: string;
}
export interface VoiceItem {
  id: string;
  name: string;
  display: string;
  gender: 'male' | 'female' | 'unknown';
  lang: string;
  dialect?: string;
  channelId: string;
}
export interface VoiceList { voices: VoiceItem[]; version?: string; cached?: boolean }

// ---------------- 面板（UI 扩展） ----------------
export interface PanelDef {
  /** 全局唯一 */
  id: string;
  /** Tab 标题 */
  title: string;
  /** 单个字符（可用 emoji），显示在标题前 */
  icon?: string;
  /** Tab 首次打开时调用，把 UI 挂到 el 上 */
  mount(el: HTMLElement, host: HostApi): void | Promise<void>;
  /** 面板被移除时调用，清理定时器 / 事件 */
  unmount?(el: HTMLElement): void;
}

// ---------------- 插件作者拿到的门面（自动可逆注册） ----------------
export interface TTSFacade {
  /** 注册渠道；返回 disposer，插件卸载时自动注销 */
  registerProvider(p: TTSProvider): Disposer;
  /** 登记某渠道的音色；卸载时自动移除 */
  mergeVoices(list: VoiceList, channelId: string): Disposer;
  listProviders(): TTSProvider[];
  getActive(): TTSProvider | undefined;
  setActive(id: string): void;
  allVoices(): VoiceItem[];
  synthesize(text: string, opts: TTSSynthOpts): Promise<TTSResult>;
}

export interface UIFacade {
  /** 注册面板；返回 disposer，插件卸载时自动移除 */
  registerPanel(p: PanelDef): Disposer;
}

export interface Context {
  self: PluginManifest;
  harnessVersion: string;
  /** 核心服务门面（ctx.tts / ctx.ui），底层仍可 get('ctx.tts') 取原始注册表 */
  readonly tts: TTSFacade;
  readonly ui: UIFacade;
  register<T>(key: string, impl: T): void;
  get<T>(key: string): T | undefined;
  has(key: string): boolean;
  emit(event: string, payload?: unknown): void;
  waterfall<T = unknown>(event: string, initial: T, timeoutMs?: number): Promise<T>;
  bail<T = unknown>(event: string, payload?: unknown): Promise<T | undefined>;
  parallel(event: string, payload?: unknown): Promise<void>;
  serial<T = unknown>(event: string, initial: T): Promise<T>;
  /** 订阅事件；返回 disposer，并自动登记到本插件，卸载时取消订阅 */
  on(event: string, handler: EventHandler, opts?: OnOptions): Disposer;
  once(event: string, handler: EventHandler): Disposer;
  /** 登记一个卸载时要执行的清理函数 */
  effect(disposer: Disposer): void;
}

// ---------------- 编辑器（主文本框） ----------------
export interface EditorApi {
  getText(): string;
  setText(text: string): void;
  /** 订阅主文本变化；立即回调一次当前值，返回取消函数 */
  subscribe(cb: (text: string) => void): () => void;
}

// ---------------- 宿主 API：window.XiaohuiTTS，也传给每个面板的 mount ----------------
export interface HostApi {
  version: string;
  harnessVersion: string;
  tts: TTSFacade;
  editor: EditorApi;
  listPlugins(): PluginInfo[];
  /** 运行时加载一个外部插件（ES 模块 URL），返回插件信息 */
  loadPlugin(entry: string): Promise<PluginInfo>;
  /** 卸载外部插件（内置插件不可卸载） */
  unloadPlugin(name: string): Promise<void>;
  /** 订阅 harness 事件（plugins:changed / voices:updated / synthesize:done ...），返回取消函数 */
  on(event: string, handler: EventHandler): () => void;
}

export interface PluginInfo {
  name: string;
  title: string;
  version: string;
  type: PluginType;
  description?: string;
  author?: string;
  source: 'builtin' | 'external';
  entry?: string;
  status: 'ready' | 'error';
  error?: string;
}

// ---------------- 内部配置 ----------------
export interface HarnessConfig {
  harnessVersion: string;
  plugins: PluginEntry[];
  limits: { maxWaterfallDepth: number; handlerTimeoutMs: number };
  defaultChannel: string;
}
export interface PluginEntry { name: string; inject?: string[]; enabled?: boolean; type?: PluginType }
