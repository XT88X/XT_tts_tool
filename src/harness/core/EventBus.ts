// EventBus —— 浏览器可用（五种派发模式 + 超时保护）

import type { EventHandler, OnOptions } from './types';

interface Listener { handler: EventHandler; prepend: boolean }

export class EventBus {
  private listeners = new Map<string, Listener[]>();
  private limits: { maxWaterfallDepth: number; handlerTimeoutMs: number };

  constructor(limits: { maxWaterfallDepth: number; handlerTimeoutMs: number }) {
    this.limits = limits;
  }
  on(event: string, handler: EventHandler, opts: OnOptions = {}): () => void {
    let arr = this.listeners.get(event);
    if (!arr) { arr = []; this.listeners.set(event, arr); }
    const entry: Listener = { handler, prepend: !!opts.prepend };
    if (entry.prepend) arr.unshift(entry); else arr.push(entry);
    return () => {
      const a = this.listeners.get(event);
      if (!a) return;
      const idx = a.indexOf(entry);
      if (idx >= 0) a.splice(idx, 1);
    };
  }
  once(event: string, handler: EventHandler): () => void {
    let dispose: (() => void) | null = null;
    dispose = this.on(event, async (...args) => { dispose?.(); return handler(...args); });
    return dispose;
  }
  count(event: string): number { return this.listeners.get(event)?.length ?? 0; }

  emit<T = unknown>(event: string, payload?: T): void {
    const arr = this.listeners.get(event);
    if (!arr) return;
    for (const { handler } of arr) {
      try {
        const r = handler(payload as unknown as unknown[]);
        if (r && typeof (r as Promise<unknown>).then === 'function') {
          (r as Promise<unknown>).catch(() => {});
        }
      } catch {}
    }
  }

  async waterfall<T = unknown>(event: string, initial: T, timeoutMs?: number): Promise<T> {
    const arr = this.listeners.get(event);
    if (!arr || arr.length === 0) return initial;
    if (arr.length > this.limits.maxWaterfallDepth) {
      console.warn(`[EventBus] waterfall "${event}" 链长 ${arr.length} 超过上限 ${this.limits.maxWaterfallDepth}`);
    }
    const cap = Math.min(arr.length, this.limits.maxWaterfallDepth);
    const handlers = arr.slice(0, cap).map(l => l.handler);
    let idx = 0;
    const next = async (value: T): Promise<T> => {
      if (idx >= handlers.length) return value;
      const current = handlers[idx++];
      const t = timeoutMs ?? this.limits.handlerTimeoutMs;
      const result = await runWithTimeout(() => current(value, next) as Promise<T>, t);
      if (result === undefined && idx < handlers.length) return value;
      return (result as T) ?? value;
    };
    return await next(initial);
  }

  async bail<T = unknown>(event: string, payload?: unknown): Promise<T | undefined> {
    const arr = this.listeners.get(event);
    if (!arr) return undefined;
    for (const { handler } of arr) {
      const t = await runWithTimeout(() => Promise.resolve(handler(payload as unknown as unknown[]) as T), this.limits.handlerTimeoutMs);
      if (t !== undefined) return t as T;
    }
    return undefined;
  }

  async parallel<T = unknown>(event: string, payload?: T): Promise<void> {
    const arr = this.listeners.get(event);
    if (!arr) return;
    await Promise.all(arr.map(l => Promise.resolve()
      .then(() => l.handler(payload as unknown as unknown[]))
      .catch(() => {})));
  }

  async serial<T = unknown>(event: string, initial: T): Promise<T> {
    const arr = this.listeners.get(event);
    if (!arr) return initial;
    let value = initial;
    for (const { handler } of arr) {
      const t = await runWithTimeout(() => Promise.resolve(handler(value as unknown as unknown[]) as T), this.limits.handlerTimeoutMs);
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
      if (!settled) { settled = true; reject(new Error('timeout')); }
    }, ms);
    Promise.resolve().then(fn).then(
      v => { if (!settled) { settled = true; clearTimeout(timer); resolve(v); } },
      e => { if (!settled) { settled = true; clearTimeout(timer); reject(e); } }
    );
  });
}
