// PluginLoader —— 扫描插件目录 + 依赖拓扑排序 + 循环依赖检测 + mount

import { ContextImpl } from './Context.js';
import { EventBus } from './EventBus.js';
import type {
  Context,
  Disposer,
  HarnessConfig,
  PluginEntry,
  PluginManifest,
  Service
} from './types.js';

export interface LoadedPlugin {
  manifest: PluginManifest;
  instance: Service;
  ctx: ContextImpl;
}

export class PluginLoader {
  private config: HarnessConfig;
  private bus: EventBus;
  private harnessCtx: ContextImpl;
  private loaded: Map<string, LoadedPlugin> = new Map();

  constructor(config: HarnessConfig) {
    this.config = config;
    this.bus = new EventBus(config.limits);
    // 框架自身持有一份 ctx 来注册核心 service（ctx.tts 等）
    this.harnessCtx = new ContextImpl(
      { name: '__harness-core__', version: config.harnessVersion, type: 'misc' },
      config.harnessVersion,
      this.bus
    );
  }

  /** 框架核心 service 注册入口（不经过插件系统） */
  get harnessCtx(): Context {
    return this.harnessCtx;
  }

  /** 按给定顺序加载插件。顺序由拓扑排序后决定。 */
  async loadAll(resolve: (name: string) => Service): Promise<void> {
    const entries = this.config.plugins.filter(p => p.enabled !== false);
    const order = this.topologicalSort(entries);
    for (const name of order) {
      if (this.loaded.has(name)) {
        console.warn(`[Loader] 插件 ${name} 已加载，跳过重复 mount。`);
        continue;
      }
      const instance = resolve(name);
      await this.mount(instance);
    }

    // 启动后打印事件链诊断（警惕点 2）
    this.printDiagnostics();
  }

  private async mount(instance: Service): Promise<void> {
    const manifest = instance.manifest;
    const ctx = new ContextImpl(manifest, this.config.harnessVersion, this.bus);
    // 让插件通过 ctx.get() 访问已注册的框架核心 service 和其他插件
    // —— 将 harnessCtx.registry 与已加载插件的 registry 合并成一个可发现的仓库
    ctx['__siblingRegistry'] = this.buildSiblingRegistry();

    const result = await instance.apply(ctx);
    if (result) {
      if (Array.isArray(result)) {
        for (const d of result) ctx.effect(d);
      } else {
        ctx.effect(result);
      }
    }
    this.loaded.set(manifest.name, { manifest, instance, ctx });
    console.log(`[Loader] ✔ mounted ${manifest.name}@${manifest.version} (type=${manifest.type})`);
  }

  /** 卸载一个插件（reload 时先 unmount） */
  async unmount(name: string): Promise<void> {
    const p = this.loaded.get(name);
    if (!p) return;
    p.ctx.disposeAll();
    this.loaded.delete(name);
    console.log(`[Loader] ✘ unmounted ${name}`);
  }

  async reload(name: string, resolve: (name: string) => Service): Promise<void> {
    await this.unmount(name);
    const instance = resolve(name);
    await this.mount(instance);
    this.printDiagnostics();
  }

  private buildSiblingRegistry(): Map<string, unknown> {
    const merged = new Map<string, unknown>();
    // 先加框架核心
    for (const [k, v] of this.harnessCtx['registry']) merged.set(k, v);
    // 再加已加载插件的
    for (const [, p] of this.loaded) {
      for (const [k, v] of p.ctx['registry']) merged.set(k, v);
    }
    return merged;
  }

  // ---- 拓扑排序（Cordis inject 思想的精简版） ----
  // PluginEntry.inject 声明的依赖必须先于本插件 mount。
  // Kahn 算法同时检测循环依赖。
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
    console.log(`\n[Loader] ===== 事件链诊断（警惕点 2：事件链开销） ====`);
    // 注意：EventBus 里的 listeners 是私有成员，这里通过公开 count 接口。
    // 但 count 只返回总量，不区分模式。实际打印需要 EventBus 暴露一个 debug 接口，
    // 生产版补上 bus.dumpEvents()。此处用简化：遍历常见事件名。
    const eventNames = [
      'synthesize:before',
      'synthesize:after',
      'voice:selected',
      'fallback:channel',
      'download:prepare'
    ];
    for (const e of eventNames) {
      const n = (this.bus as unknown as { count: (e: string) => number }).count(e);
      if (n > 0) {
        const flag =
          n > this.config.limits.maxWaterfallDepth
            ? '⚠️  超限'
            : n > 3
            ? '  · 注意'
            : '     ✓';
        console.log(`  ${flag} ${e}: ${n} 个监听器`);
      }
    }
    console.log(`[Loader] ====================================================\n`);
  }
}

function kahnTopoSort(graph: Map<string, Set<string>>): string[] {
  const indeg = new Map<string, number>();
  for (const n of graph.keys()) indeg.set(n, 0);
  for (const [, deps] of graph) {
    for (const d of deps) {
      indeg.set(d, (indeg.get(d) ?? 0) + 1);
    }
  }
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
    throw new Error(
      `[Loader] 检测到循环依赖：${cycle.join(' → ')}。请检查 plugins.json。`
    );
  }
  return result;
}
