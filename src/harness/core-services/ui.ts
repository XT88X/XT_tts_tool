// ctx.ui —— 面板注册中心（框架内置核心 Service）
// 插件通过 ctx.ui.registerPanel() 往页面加一个 Tab 面板

import type { Context, Disposer, PanelDef } from '../core/types';

export interface UIRegistry {
  panels: Map<string, PanelDef>;
  registerPanel(p: PanelDef): Disposer;
  unregisterPanel(id: string): void;
  list(): PanelDef[];
}

export function createUIRegistry(ctx: Context): UIRegistry {
  const panels = new Map<string, PanelDef>();

  function registerPanel(p: PanelDef): Disposer {
    if (!p || !p.id || !p.title || typeof p.mount !== 'function') {
      throw new Error('[ctx.ui] registerPanel 需要 { id, title, mount(el, host) }');
    }
    if (panels.has(p.id)) {
      throw new Error(`[ctx.ui] 面板 id 重复: ${p.id}`);
    }
    panels.set(p.id, p);
    ctx.emit('ui:panels-changed', { action: 'add', id: p.id });
    return () => unregisterPanel(p.id);
  }

  function unregisterPanel(id: string): void {
    if (!panels.has(id)) return;
    panels.delete(id);
    ctx.emit('ui:panels-changed', { action: 'remove', id });
  }

  return { panels, registerPanel, unregisterPanel, list: () => [...panels.values()] };
}
