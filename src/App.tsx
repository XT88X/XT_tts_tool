import { useEffect, useState } from 'react';
import TTSPage from './pages/TTSPage';
import Brand from './components/Brand';
import PluginCenter from './components/PluginCenter';
import PluginPanels from './components/PluginPanels';
import { IconBook, IconMic, IconPuzzle, IconRefresh } from './components/Icons';
import { APP_VERSION, HANDBOOK_FILENAME, HANDBOOK_URL, getHost } from './harness/init';
import { useHarness } from './harness/useHarness';

export default function App() {
  const { ready, error, panels, plugins } = useHarness();
  const [active, setActive] = useState('synth');
  const [centerOpen, setCenterOpen] = useState(false);

  // 当前 Tab 对应的面板被卸载时，回到语音合成
  useEffect(() => {
    if (active !== 'synth' && !panels.some(p => p.id === active)) setActive('synth');
  }, [panels, active]);

  const readyCount = plugins.filter(p => p.status === 'ready').length;
  const harnessVersion = ready ? getHost().harnessVersion : '';

  return (
    <div className="min-h-screen xh-grid-bg">
      {/* 顶部青绿光晕 */}
      <div className="pointer-events-none fixed inset-x-0 top-0 h-80 bg-[radial-gradient(60%_60%_at_50%_0%,rgba(25,181,176,0.16),transparent_70%)]" />

      <div className="relative">
        <header className="relative md:sticky md:top-0 md:z-40 md:backdrop-blur-xl md:bg-navy-950/70 border-b border-white/5">
          <div className="max-w-6xl mx-auto px-4 h-16 md:h-20 flex items-center justify-between gap-3">
            <Brand />
            <div className="flex items-center gap-2 shrink-0">
              <button onClick={() => setCenterOpen(true)} className="xh-btn-ghost px-3 py-2 text-xs sm:text-sm">
                <IconPuzzle />
                <span>插件中心</span>
                <span className="xh-badge border-teal-400/40 text-teal-300">{readyCount}</span>
              </button>
              <a href={HANDBOOK_URL} download={HANDBOOK_FILENAME} className="xh-btn-ghost px-3 py-2 text-xs sm:text-sm hidden sm:inline-flex">
                <IconBook /> 开发手册
              </a>
            </div>
          </div>

          {/* Tab 栏：手机端横向滚动 */}
          <nav className="max-w-6xl mx-auto px-4 pb-3 flex gap-2 overflow-x-auto xh-no-scrollbar">
            <button
              onClick={() => setActive('synth')}
              className={`xh-tab ${active === 'synth' ? 'xh-tab-active' : ''}`}>
              <IconMic size={16} /> 语音合成
            </button>
            {panels.map(p => (
              <button
                key={p.id}
                onClick={() => setActive(p.id)}
                className={`xh-tab ${active === p.id ? 'xh-tab-active' : ''}`}>
                {p.icon && <span className="text-teal-300">{p.icon}</span>} {p.title}
              </button>
            ))}
          </nav>
        </header>

        {/* 底部留白由 TTSPage 内的占位块负责（不依赖 env()，微信内置浏览器对 env/calc 支持不稳） */}
        <main className="max-w-6xl mx-auto px-4 pt-4 md:pt-6 pb-6 md:pb-10">
          {!ready && !error && (
            <div className="xh-card p-8 text-center text-sm text-slate-400">
              <IconWaveLine /> 正在初始化插件框架…
            </div>
          )}
          {error && (
            <div className="xh-card p-6 border-rose-400/30">
              <div className="text-rose-200 text-sm">{error}</div>
              <button onClick={() => window.location.reload()} className="xh-btn-ghost px-4 py-2 text-sm mt-3">
                <IconRefresh /> 重新加载
              </button>
            </div>
          )}
          {ready && (
            active === 'synth'
              ? <TTSPage />
              : <PluginPanels panels={panels.filter(p => p.id === active)} />
          )}
        </main>

        <footer className="max-w-6xl mx-auto px-4 py-6 text-center text-[11px] text-slate-500 font-mono leading-relaxed">
          小汇语音工具 v{APP_VERSION} · HARNESS {harnessVersion} · 插件化架构 · 开放共创
        </footer>
      </div>

      <PluginCenter open={centerOpen} onClose={() => setCenterOpen(false)} plugins={plugins} />
    </div>
  );
}

function IconWaveLine() {
  return (
    <span className="inline-block mr-2 align-middle">
      <span className="xh-eq"><span /><span /><span /><span /></span>
    </span>
  );
}
