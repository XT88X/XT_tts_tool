// EventBus —— Cordis 五种派发模式的精简实现
// 警惕点 2：事件链开销控制 —— waterfall 有最大 depth 限制 + 每个 handler 可配置超时

import type { Context, Disposer, EventHandler, OnOptions } from './types.js';

interface Listener {
  handler: EventHandler;
  prepend: boolean;
}

export class EventBus {
  private listeners = new Map<string, Listener[]>();
  private limits: { maxWaterfallDepth: number; handlerTimeoutMs: number };

  constructor(limits: { maxWaterfallDepth: number; handlerTimeoutMs: number }) {
    this.limits = limits;
  }

  on(event: string, handler: EventHandler, opts: OnOptions = {}): Disposer {
    let arr = this.listeners.get(event);
    if (!arr) {
      arr = [];
      this.listeners.set(event, arr);
    }
    const entry: Listener = { handler, prepend: !!opts.prepend };
    if (entry.prepend) {
      arr.unshift(entry);
    } else {
      arr.push(entry);
    }
    // 可逆注册：返回 disposer（Cordis 原则 5）
    return () => {
      const a = this.listeners.get(event);
      if (!a) return;
      const idx = a.indexOf(entry);
      if (idx >= 0) a.splice(idx, 1);
    };
  }

  once(event: string, handler: EventHandler): Disposer {
    let dispose: Disposer | null = null;
    dispose = this.on(event, async (...args) => {
      dispose?.();
      return handler(...args);
    });
    return dispose;
  }

  /** 统计某事件的监听器数量（启动时打印诊断用） */
  count(event: string): number {
    return this.listeners.get(event)?.length ?? 0;
  }

  /** emit：观察通知，无返回值，不等待 */
  emit<T = unknown>(event: string, payload?: T): void {
    const arr = this.listeners.get(event);
    if (!arr) return;
    for (const { handler } of arr) {
      try {
        // 故意不 await —— emit 是 fire-and-forget
        const r = handler(payload as unknown as unknown[]);
        if (r && typeof (r as Promise<unknown>).then === 'function') {
          (r as Promise<unknown>).catch(() => {
            /* swallow —— emit 是观察，不能因单个 handler 失败阻断 */
          });
        }
      } catch {
        /* 同步异常也 swallow */
      }
    }
  }

  /**
   * waterfall：中间件链。
   * 每个 handler 签名：(current, next) => next(transformed) 或直接返回。
   * 警惕点 2：最大链长限制 + 单 handler 超时
   */
  async waterfall<T = unknown>(
    event: string,
    initial: T,
    timeoutMs?: number
  ): Promise<T> {
    const arr = this.listeners.get(event);
    if (!arr || arr.length === 0) return initial;

    if (arr.length > this.limits.maxWaterfallDepth) {
      console.warn(
        `[EventBus] waterfall "${event}" 链长 ${arr.length} 超过上限 ${this.limits.maxWaterfallDepth}，后续 handler 将被跳过。`
      );
    }

    const cap = Math.min(arr.length, this.limits.maxWaterfallDepth);
    const handlers = arr.slice(0, cap).map(l => l.handler);

    // 用 next 驱动链
    let idx = 0;
    const next = async (value: T): Promise<T> => {
      if (idx >= handlers.length) return value;
      const current = handlers[idx++];
      const t = timeoutMs ?? this.limits.handlerTimeoutMs;
      const result = await runWithTimeout(() => current(value, next) as Promise<T>, t);
      if (result === undefined && idx < handlers.length) {
        // 中间件没有显式 next 也没有返回——短路
        console.warn(`[EventBus] waterfall "${event}" handler 没有返回值，链已短路（idx=${idx - 1}）。`);
        return value;
      }
      return (result as T) ?? value;
    };

    return await next(initial);
  }

  /**
   * bail：谁先返回非 undefined 就短路。
   * 用于"多个降级候选中选第一个能提供结果的"这类决策场景。
   */
  async bail<T = unknown>(event: string, payload?: T): Promise<T | undefined> {
    const arr = this.listeners.get(event);
    if (!arr) return undefined;
    for (const { handler } of arr) {
      const t = await runWithTimeout(() => handler(payload as unknown as unknown[]), this.limits.handlerTimeoutMs);
      if (t !== undefined) return t as T;
    }
    return undefined;
  }

  /** parallel：全部并行，不等待结果 */
  async parallel<T = unknown>(event: string, payload?: T): Promise<void> {
    const arr = this.listeners.get(event);
    if (!arr) return;
    await Promise.all(
      arr.map(l =>
        Promise.resolve()
          .then(() => l.handler(payload as unknown as unknown[]))
          .catch(() => {
            /* swallow */
          })
      )
    );
  }

  /** serial：顺序执行，前一个结果传给后一个（与 waterfall 的区别是 serial 的 handler 没有 next 参数，直接返回） */
  async serial<T = unknown>(event: string, initial: T): Promise<T> {
    const arr = this.listeners.get(event);
    if (!arr) return initial;
    let value = initial;
    for (const { handler } of arr) {
      const t = await runWithTimeout(() => handler(value as unknown as unknown[]), this.limits.handlerTimeoutMs);
      if (t !== undefined) value = t as T;
    }
    return value;
  }
}

function runWithTimeout<T>(fn: () => Promise<T>, ms: number): Promise<T> {
  if (!ms || ms <= 0) return fn();
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error(`[EventBus] handler timed out after ${ms}ms`));
      }
    }, ms);
    Promise.resolve()
      .then(fn)
      .then(
        v => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(v);
          }
        },
        e => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            reject(e);
          }
        }
      );
  });
}
