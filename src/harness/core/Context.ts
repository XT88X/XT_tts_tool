// Context —— 服务仓库 + event proxy + effect 追踪（浏览器版）
// 插件作者主要用 ctx.tts / ctx.ui 两个门面：通过它们注册的东西在插件卸载时自动清理

import { EventBus } from './EventBus';
import type {
  Context as IContext, Disposer, EventHandler, OnOptions, PluginManifest,
  TTSFacade, UIFacade
} from './types';
import type { TTSRegistry } from '../core-services/tts';
import type { UIRegistry } from '../core-services/ui';

export class ContextImpl implements IContext {
  self: PluginManifest;
  harnessVersion: string;
  private registry = new Map<string, unknown>();
  private effects: Disposer[] = [];
  private bus: EventBus;

  constructor(self: PluginManifest, harnessVersion: string, bus: EventBus) {
    this.self = self;
    this.harnessVersion = harnessVersion;
    this.bus = bus;
  }

  // ---- 核心服务门面 ----
  get tts(): TTSFacade {
    const reg = this.get<TTSRegistry>('ctx.tts');
    if (!reg) throw new Error(`[ctx] ctx.tts 未注册（插件 ${this.self.name}）`);
    const self = this;
    return {
      registerProvider(p) {
        reg.registerProvider(p);
        const d = () => reg.unregisterProvider(p.id);
        self.effect(d);
        return d;
      },
      mergeVoices(list, channelId) {
        reg.mergeVoices(list, channelId);
        const d = () => reg.removeVoices(channelId);
        self.effect(d);
        return d;
      },
      listProviders: () => reg.listProviders(),
      getActive: () => reg.getActive(),
      setActive: (id) => reg.setActive(id),
      allVoices: () => reg.allVoices(),
      synthesize: (text, opts) => reg.synthesize(text, opts),
    };
  }

  get ui(): UIFacade {
    const reg = this.get<UIRegistry>('ctx.ui');
    if (!reg) throw new Error(`[ctx] ctx.ui 未注册（插件 ${this.self.name}）`);
    return {
      registerPanel: (p) => {
        const d = reg.registerPanel(p);
        this.effect(d);
        return d;
      },
    };
  }

  // ---- 服务注册 / 发现 ----
  register<T>(key: string, impl: T): void {
    if (!/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/.test(key)) {
      console.warn(`[Context] plugin ${this.self.name}: key "${key}" 不规范（推荐 <domain>.<name>）`);
    }
    this.registry.set(key, impl);
  }
  get<T>(key: string): T | undefined {
    return this.registry.get(key) as T | undefined;
  }
  has(key: string): boolean { return this.registry.has(key); }
  effect(disposer: Disposer): void { this.effects.push(disposer); }
  disposeAll(): void {
    for (let i = this.effects.length - 1; i >= 0; i--) {
      try { this.effects[i](); } catch (e) {
        console.error(`[Context] plugin ${this.self.name} dispose effect error:`, e);
      }
    }
    this.effects.length = 0;
  }

  // ---- 事件 ----
  emit(event: string, payload?: unknown): void { this.bus.emit(event, payload); }
  waterfall<T = unknown>(event: string, initial: T, timeoutMs?: number): Promise<T> {
    return this.bus.waterfall(event, initial, timeoutMs);
  }
  bail<T = unknown>(event: string, payload?: unknown): Promise<T | undefined> {
    return this.bus.bail(event, payload);
  }
  parallel(event: string, payload?: unknown): Promise<void> {
    return this.bus.parallel(event, payload);
  }
  serial<T = unknown>(event: string, initial: T): Promise<T> {
    return this.bus.serial(event, initial);
  }
  on(event: string, handler: EventHandler, opts?: OnOptions): Disposer {
    const d = this.bus.on(event, handler, opts);
    this.effects.push(d);
    return d;
  }
  once(event: string, handler: EventHandler): Disposer {
    const d = this.bus.once(event, handler);
    this.effects.push(d);
    return d;
  }

  // PluginLoader 挂载插件时调用：让插件能 get() 到 harnessCtx 注册的核心 Service
  mergeFrom(other: ContextImpl): void {
    for (const [k, v] of (other as any).registry as Map<string, unknown>) {
      if (!this.registry.has(k)) this.registry.set(k, v);
    }
  }
}

/** 全局单例：Consumer 层通过 getHarness() 获取 harnessCtx */
let _instance: { harnessCtx: ContextImpl } | null = null;
export function getHarness(): { harnessCtx: ContextImpl } {
  if (!_instance) throw new Error('Harness not initialized. Call initHarness() first.');
  return { harnessCtx: _instance.harnessCtx };
}
export function setHarness(inst: typeof _instance) { _instance = inst; }
