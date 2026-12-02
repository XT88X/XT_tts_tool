// 渲染插件注册的面板：原生 DOM 挂载，插件无需依赖 React
import { useEffect, useRef } from 'react';
import { getHost } from '../harness/init';
import type { PanelDef } from '../harness/core/types';

export default function PluginPanels({ panels }: { panels: PanelDef[] }) {
  return (
    <>
      {panels.map((p) => <PanelHost key={p.id} panel={p} />)}
    </>
  );
}

function PanelHost({ panel }: { panel: PanelDef }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let alive = true;
    el.innerHTML = '';
    Promise.resolve()
      .then(() => panel.mount(el, getHost()))
      .catch((e) => {
        if (!alive) return;
        el.innerHTML = '';
        const box = document.createElement('div');
        box.className = 'rounded-xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-200';
        box.textContent = `面板「${panel.title}」加载失败：${(e as Error).message}`;
        el.appendChild(box);
        console.error(`[PanelHost] ${panel.id} mount 失败`, e);
      });
    return () => {
      alive = false;
      try { panel.unmount?.(el); } catch (e) { console.error(`[PanelHost] ${panel.id} unmount 失败`, e); }
      el.innerHTML = '';
    };
  }, [panel]);

  return <section ref={ref} className="xh-card p-4 md:p-5 min-h-[240px] animate-fade-up" />;
}
