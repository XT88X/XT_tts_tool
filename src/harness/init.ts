// Consumer 入口：前端启动时调用 initHarness() 挂载内置插件 + 注册表里的外部插件
import { PluginLoader } from './core/PluginLoader';
import { createTTSRegistry, type TTSRegistry } from './core-services/tts';
import { createUIRegistry, type UIRegistry } from './core-services/ui';
import { createEditorService } from './core-services/editor';
import { getHarness } from './core/Context';
import edgeTTS from './plugins/channel-edge-tts';
import fallbackWS from './plugins/fallback-webspeech';
import type { HarnessConfig, HostApi, PluginInfo, Service } from './core/types';

/** 应用版本，需与 package.json / VERSION 一致 */
export const APP_VERSION = '1.1.6';
/** 外部插件注册表（放在 public/，改完刷新页面即生效，无需重新 build） */
export const PLUGIN_REGISTRY_URL = '/plugins/registry.json';
/** 对外的插件开发手册（可下载）；磁盘文件名用 ASCII，下载时用中文名 */
export const HANDBOOK_URL = '/docs/xiaohui-plugin-handbook.md';
export const HANDBOOK_FILENAME = '小汇语音工具-插件开发手册.md';
/** 主文本框默认内容 */
export const DEFAULT_TEXT = '欢迎使用小汇语音工具，支持普通话、粤语、东北话、陕西话和台湾腔。';

const CONFIG: HarnessConfig = {
  harnessVersion: '1.0.0',
  defaultChannel: 'org.example.channel-edge-tts',
  limits: { maxWaterfallDepth: 5, handlerTimeoutMs: 8000 },
  plugins: [
    { name: 'org.example.channel-edge-tts', type: 'channel', enabled: true },
    { name: 'org.example.fallback-webspeech', type: 'fallback', enabled: true }
  ]
};

// 内置插件：随打包产物发布，构成核心能力
const RESOLVE: Record<string, Service> = {
  'org.example.channel-edge-tts': edgeTTS as any,
  'org.example.fallback-webspeech': fallbackWS as any
};

interface RegistryEntry { id: string; entry: string; enabled?: boolean }

let initialized = false;
let initPromise: Promise<void> | null = null;
let loader: PluginLoader | null = null;
let host: HostApi | null = null;

export function initHarness(): Promise<void> {
  // 缓存 Promise：React StrictMode 下 effect 会连续触发两次，
  // 否则会创建两个 PluginLoader、把插件挂载两遍、发双份网络请求
  if (!initPromise) {
    initPromise = (async () => {
      loader = new PluginLoader(CONFIG);
      const ctx = loader.getHarnessCtx();

      // 注册框架核心 Service（不经过插件系统）
      const tts = createTTSRegistry(ctx, { defaultChannel: 'edge-tts' });
      ctx.register('ctx.tts', tts);
      ctx.register('ctx.ui', createUIRegistry(ctx));
      const editor = createEditorService(DEFAULT_TEXT);
      ctx.register('ctx.editor', editor);

      await loader.loadAll((name) => {
        const svc = RESOLVE[name];
        if (!svc) throw new Error(`Plugin ${name} not found in resolver map`);
        return svc;
      });

      // 宿主 API：挂在 window.XiaohuiTTS，也传给每个面板的 mount(el, host)
      host = {
        version: APP_VERSION,
        harnessVersion: CONFIG.harnessVersion,
        tts: ctx.tts,
        editor,
        listPlugins: () => loader!.list(),
        loadPlugin: (entry) => loadExternalPlugin(entry),
        unloadPlugin: (name) => loader!.unmount(name),
        on: (event, handler) => ctx.on(event, handler),
      };
      (window as any).XiaohuiTTS = host;
      initialized = true;
      console.log(`[Harness] initialized, host API on window.XiaohuiTTS (v${APP_VERSION})`);

      // 外部插件：注册表不可用或单个插件失败都不影响主流程
      await loadRegistryPlugins();
    })().catch((err) => {
      // 初始化失败不缓存，下次调用可重试
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

export function isHarnessReady(): boolean { return initialized; }

export function getHost(): HostApi {
  if (!host) throw new Error('Harness 未初始化，请先调用 initHarness()');
  return host;
}

/** 原始 TTS 注册表（页面层用；插件请用 ctx.tts 门面） */
export function getTTSRegistry(): TTSRegistry {
  const { harnessCtx } = getHarness();
  return harnessCtx.get<TTSRegistry>('ctx.tts')!;
}

export function getUIRegistry(): UIRegistry {
  const { harnessCtx } = getHarness();
  return harnessCtx.get<UIRegistry>('ctx.ui')!;
}

/** 监听音色列表更新（插件后台重试加载成功时会触发），返回取消监听函数 */
export function onVoicesUpdated(handler: () => void): () => void {
  const { harnessCtx } = getHarness();
  return harnessCtx.on('voices:updated', handler);
}

/** 运行时加载一个外部插件（ES 模块 URL） */
export async function loadExternalPlugin(entry: string): Promise<PluginInfo> {
  if (!loader) throw new Error('Harness 未初始化');
  if (!entry || !entry.trim()) throw new Error('请输入插件的 index.js 地址');
  try {
    // 用 new Function 包一层原生 import()：
    // 直接写 import() 会被 Vite 改写成 url?import，而 ?import 请求会走 public 文件的拦截分支；
    // 用运行时构造的 import 可绕过改写，dev 与生产都按原样请求模块。
    const url = withCacheBust(entry.trim());
    const mod = await nativeImport(url);
    const p = await loader.mountExternal(mod, entry.trim());
    return loader.list().find(i => i.name === p.manifest.name)!;
  } catch (err) {
    loader.recordFailure(entry, err);
    throw err;
  }
}

/** 原生动态 import（不被 Vite 改写） */
const nativeImport = new Function('u', 'return import(u)') as (u: string) => Promise<unknown>;

async function loadRegistryPlugins(): Promise<void> {
  let reg: { plugins?: RegistryEntry[] };
  try {
    const r = await fetch(withCacheBust(PLUGIN_REGISTRY_URL));
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    reg = await r.json();
  } catch (e) {
    console.warn('[Harness] 外部插件注册表不可用，跳过:', (e as Error).message);
    return;
  }
  for (const p of reg?.plugins ?? []) {
    if (p.enabled === false) continue;
    try {
      await loadExternalPlugin(p.entry);
    } catch {
      /* 已由 recordFailure 记录，插件中心可见 */
    }
  }
}

/** 加时间戳避免浏览器缓存旧插件代码 */
function withCacheBust(url: string): string {
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}t=${Date.now()}`;
}
