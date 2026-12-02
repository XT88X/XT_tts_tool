// React 侧接 harness 的钩子：就绪状态 / 面板列表 / 插件列表
import { useEffect, useState } from 'react';
import { initHarness, getHost, getUIRegistry } from './init';
import type { PanelDef, PluginInfo } from './core/types';

export function useHarness() {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [panels, setPanels] = useState<PanelDef[]>([]);
  const [plugins, setPlugins] = useState<PluginInfo[]>([]);

  useEffect(() => {
    let mounted = true;
    const offs: (() => void)[] = [];
    initHarness().then(() => {
      if (!mounted) return;
      const h = getHost();
      const ui = getUIRegistry();
      setPanels(ui.list());
      setPlugins(h.listPlugins());
      setReady(true);
      offs.push(h.on('ui:panels-changed', () => { if (mounted) setPanels(ui.list()); }));
      offs.push(h.on('plugins:changed', () => { if (mounted) setPlugins(h.listPlugins()); }));
    }).catch((e) => setError('核心初始化失败: ' + (e as Error).message));
    return () => { mounted = false; offs.forEach(f => f()); };
  }, []);

  return { ready, error, panels, plugins };
}
