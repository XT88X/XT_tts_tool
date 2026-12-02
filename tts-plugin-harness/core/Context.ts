// Context —— 每个插件挂载时拿到的服务仓库
// 核心职责：service 注册/发现 + 事件总线代理 + effect 追踪（可逆注册）

import { EventBus } from './EventBus.js';
import type {
  Context as IContext,
  Disposer,
  EventHandler,
  OnOptions,
  PluginManifest
} from './types.js';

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

  register<T>(key: string, impl: T): void {
    // 命名约定：ctx.<domain>.<name>，防止插件污染全局命名
    if (!/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/.test(key)) {
      console.warn(
        `[Context] 插件 ${this.self.name} 试图用不规范的 key "${key}" 注册服务。` +
        ` 推荐格式：<domain>.<name>（小写、连字符分隔）。仍允许，但注意命名冲突。`
      );
    }
    if (this.registry.has(key)) {
      console.warn(
        `[Context] 插件 ${this.self.name} 覆盖了已存在的服务 key "${key}"（原提供者未知）。`
      );
    }
    this.registry.set(key, impl);
  }

  get<T>(key: string): T | undefined {
    return this.registry.get(key) as T | undefined;
  }

  has(key: string): boolean {
    return this.registry.has(key);
  }

  effect(disposer: Disposer): void {
    this.effects.push(disposer);
  }

  /** 卸载时清理所有 effect（PluginLoader 调用） */
  disposeAll(): void {
    // 逆序清理，和注册顺序相反
    for (let i = this.effects.length - 1; i >= 0; i--) {
      try {
        this.effects[i]();
      } catch (e) {
        console.error(
          `[Context] 插件 ${this.self.name} 清理 effect 时抛错：`,
          e
        );
      }
    }
    this.effects.length = 0;
  }

  // ---- 事件代理 ----
  emit<T = unknown>(event: string, payload?: T): void {
    this.bus.emit(event, payload);
  }
  waterfall<T = unknown>(event: string, initial: T, timeoutMs?: number): Promise<T> {
    return this.bus.waterfall(event, initial, timeoutMs);
  }
  bail<T = unknown>(event: string, payload?: T): Promise<T | undefined> {
    return this.bus.bail(event, payload);
  }
  parallel<T = unknown>(event: string, payload?: T): Promise<void> {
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
}
