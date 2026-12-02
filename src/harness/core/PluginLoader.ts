// PluginLoader —— 内置插件静态加载 + 外部插件运行时动态加载 + Kahn 拓扑排序（浏览器版）

import { ContextImpl, setHarness } from './Context';
import { EventBus } from './EventBus';
import { PLUGIN_TYPES } from './types';
import type {
  Context, Disposer, HarnessConfig, PluginEntry, PluginInfo, PluginManifest, Service
} from './types';

export interface LoadedPlugin {
  manifest: PluginManifest;
  instance: Service;
  ctx: ContextImpl;
  source: 'builtin' | 'external';
  entry?: string;
}

export class PluginLoader {
  private config: HarnessConfig;
  private bus: EventBus;
  private harnessCtx: ContextImpl;
  private loaded = new Map<string, LoadedPlugin>();
  /** 加载失败的外部插件（插件中心要展示） */
  private failed: PluginInfo[] = [];

  constructor(config: HarnessConfig) {
    this.config = config;
    this.bus = new EventBus(config.limits);
    this.harnessCtx = new ContextImpl(
      { name: '__harness-core__', version: config.harnessVersion, type: 'misc' },
      config.harnessVersion,
      this.bus
    );
    setHarness({ harnessCtx: this.harnessCtx });
  }

  getHarnessCtx(): Context { return this.harnessCtx; }
  getBus(): EventBus { return this.bus; }

  /** 内置插件：由打包产物静态 import，按 inject 拓扑排序后挂载 */
  async loadAll(resolve: (name: string) => Service): Promise<void> {
    const entries = this.config.plugins.filter(p => p.enabled !== false);
    const order = this.topologicalSort(entries);
    for (const name of order) {
      if (this.loaded.has(name)) continue;
      await this.mount(resolve(name), 'builtin');
    }
    this.printDiagnostics();
  }

  /**
   * 外部插件：模块对象来自运行时 import()。校验 + 依赖检查 + 挂载。
   * 失败不抛出到顶层以外的调用方——这里原样抛出，由调用方决定是否记录到 failed。
   */
  async mountExternal(mod: unknown, entry: string): Promise<LoadedPlugin> {
    const instance = validatePlugin(mod);
    const m = instance.manifest;
    if (this.loaded.has(m.name)) throw new Error(`插件 ${m.name} 已加载，请先卸载`);
    const missing = (m.inject ?? []).filter(n => !this.loaded.has(n));
    if (missing.length) throw new Error(`插件 ${m.name} 依赖未就绪: ${missing.join(', ')}`);
    const p = await this.mount(instance, 'external', entry);
    this.failed = this.failed.filter(f => f.entry !== entry && f.name !== m.name);
    this.bus.emit('plugins:changed', { action: 'add', name: m.name });
    return p;
  }

  recordFailure(entry: string, error: unknown): void {
    const msg = error instanceof Error ? error.message : String(error);
    console.error(`[Loader] ✘ 外部插件加载失败 ${entry}: ${msg}`);
    this.failed = this.failed.filter(f => f.entry !== entry);
    this.failed.push({
      name: entry, title: entry.split('/').filter(Boolean).slice(-2, -1)[0] || entry,
      version: '-', type: 'misc', source: 'external', entry, status: 'error', error: msg,
    });
    this.bus.emit('plugins:changed', { action: 'error', entry });
  }

  /** 卸载；内置插件是核心能力，不允许卸载 */
  async unmount(name: string): Promise<void> {
    const p = this.loaded.get(name);
    if (!p) return;
    if (p.source === 'builtin') throw new Error(`内置插件 ${name} 不可卸载`);
    p.ctx.disposeAll();
    this.loaded.delete(name);
    console.log(`[Loader] ✘ unmounted ${name}`);
    this.bus.emit('plugins:changed', { action: 'remove', name });
  }

  get(name: string): LoadedPlugin | undefined { return this.loaded.get(name); }

  /** 插件中心用：已加载 + 加载失败的全部插件 */
  list(): PluginInfo[] {
    const ready = [...this.loaded.values()].map(p => toInfo(p));
    return [...ready, ...this.failed];
  }

  private async mount(instance: Service, source: 'builtin' | 'external', entry?: string): Promise<LoadedPlugin> {
    const manifest = instance.manifest;
    const ctx = new ContextImpl(manifest, this.config.harnessVersion, this.bus);
    ctx.mergeFrom(this.harnessCtx);
    const result = await instance.apply(ctx);
    if (result) {
      if (Array.isArray(result)) for (const d of result as Disposer[]) ctx.effect(d);
      else ctx.effect(result as Disposer);
    }
    const rec: LoadedPlugin = { manifest, instance, ctx, source, entry };
    this.loaded.set(manifest.name, rec);
    console.log(`[Loader] ✔ ${manifest.name}@${manifest.version} (${manifest.type}, ${source})`);
    return rec;
  }

  private topologicalSort(entries: PluginEntry[]): string[] {
    const graph = new Map<string, Set<string>>();
    const names = new Set<string>();
    for (const e of entries) {
      names.add(e.name);
      graph.set(e.name, new Set((e.inject ?? []).filter(n => names.has(n))));
    }
    return kahnTopoSort(graph);
  }

  private printDiagnostics(): void {
    const eventNames = ['synthesize:text-transform', 'synthesize:after', 'fallback:channel'];
    for (const e of eventNames) {
      const n = this.bus.count(e);
      if (n > 0) {
        const flag = n > this.config.limits.maxWaterfallDepth ? '⚠️ 超限' : '✓';
        console.log(`  ${flag} ${e}: ${n} 个监听器`);
      }
    }
  }
}

function toInfo(p: LoadedPlugin): PluginInfo {
  const m = p.manifest;
  return {
    name: m.name, title: m.title || m.name, version: m.version, type: m.type,
    description: m.description, author: m.author,
    source: p.source, entry: p.entry, status: 'ready',
  };
}

/** 外部模块来源不可信，挂载前逐项校验，错误信息直接可读 */
export function validatePlugin(mod: unknown): Service {
  const inst = (mod && typeof mod === 'object' && 'default' in (mod as object) ? (mod as any).default : mod) as any;
  if (!inst || typeof inst !== 'object') throw new Error('插件模块必须 default export 一个对象 { manifest, apply }');
  const m = inst.manifest;
  if (!m || typeof m !== 'object') throw new Error('缺少 manifest 对象');
  if (typeof m.name !== 'string' || !/^[a-z0-9][a-z0-9.-]*$/i.test(m.name)) {
    throw new Error('manifest.name 必填，且只能含字母数字、点和连字符');
  }
  if (!/^\d+\.\d+\.\d+$/.test(String(m.version ?? ''))) throw new Error(`插件 ${m.name}: manifest.version 必须是 x.y.z`);
  if (!PLUGIN_TYPES.includes(m.type)) throw new Error(`插件 ${m.name}: manifest.type 必须是 ${PLUGIN_TYPES.join(' | ')}`);
  if (typeof inst.apply !== 'function') throw new Error(`插件 ${m.name}: apply 必须是函数`);
  return inst as Service;
}

function kahnTopoSort(graph: Map<string, Set<string>>): string[] {
  const indeg = new Map<string, number>();
  for (const n of graph.keys()) indeg.set(n, 0);
  for (const [, deps] of graph) for (const d of deps) indeg.set(d, (indeg.get(d) ?? 0) + 1);
  const queue: string[] = [];
  for (const [n, v] of indeg) if (v === 0) queue.push(n);
  const result: string[] = [];
  while (queue.length > 0) {
    const n = queue.shift()!;
    result.push(n);
    for (const dep of graph.get(n) ?? []) {
      const v = indeg.get(dep)! - 1;
      indeg.set(dep, v);
      if (v === 0) queue.push(dep);
    }
  }
  if (result.length !== graph.size) {
    const cycle = [...graph.keys()].filter(k => !result.includes(k));
    throw new Error(`[Loader] 循环依赖: ${cycle.join(' → ')}`);
  }
  return result;
}
