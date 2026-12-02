// 插件中心：查看已加载插件、卸载外部插件、运行时加载、下载开发手册
import { useEffect, useState } from 'react';
import { HANDBOOK_FILENAME, HANDBOOK_URL, loadExternalPlugin } from '../harness/init';
import type { PluginInfo, PluginType } from '../harness/core/types';
import { IconClose, IconDownload, IconExternal } from './Icons';

const TYPE_LABEL: Record<PluginType, string> = {
  channel: '渠道', 'voice-pack': '方言包', fx: '音效', storage: '存储',
  fallback: '降级', ui: '面板', misc: '其他',
};

export default function PluginCenter({ open, onClose, plugins }: {
  open: boolean; onClose: () => void; plugins: PluginInfo[];
}) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Esc 关闭；打开时锁住背景滚动
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [open, onClose]);

  if (!open) return null;

  const readyCount = plugins.filter(p => p.status === 'ready').length;
  const externalCount = plugins.filter(p => p.status === 'ready' && p.source === 'external').length;

  const handleLoad = async () => {
    setBusy(true); setMsg(null);
    try {
      const info = await loadExternalPlugin(url);
      setMsg({ kind: 'ok', text: `已加载 ${info.title}@${info.version}` });
      setUrl('');
    } catch (e) {
      setMsg({ kind: 'err', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const handleUnload = async (p: PluginInfo) => {
    setBusy(true); setMsg(null);
    try {
      const host = (window as any).XiaohuiTTS;
      await host.unloadPlugin(p.name);
      setMsg({ kind: 'ok', text: `已卸载 ${p.title}` });
    } catch (e) {
      setMsg({ kind: 'err', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center" role="dialog" aria-modal="true" aria-label="插件中心">
      <div className="absolute inset-0 bg-navy-950/80 backdrop-blur-sm" onClick={onClose} />

      <div className="relative w-full md:max-w-2xl max-h-[88vh] flex flex-col xh-card rounded-t-3xl md:rounded-3xl animate-fade-up overflow-hidden">
        <header className="flex items-start justify-between gap-3 p-4 md:p-5 border-b border-white/10">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-ice">插件中心</h2>
            <p className="text-xs text-slate-400 mt-1">
              已加载 {readyCount} 个插件（外部 {externalCount} 个）。按开发手册即可为工具添加功能。
            </p>
          </div>
          <button onClick={onClose} className="xh-btn-ghost w-11 h-11 shrink-0 !min-h-0" aria-label="关闭">
            <IconClose />
          </button>
        </header>

        <div className="overflow-y-auto p-4 md:p-5 space-y-2">
          <a href={HANDBOOK_URL} download={HANDBOOK_FILENAME} className="xh-btn-primary w-full px-4 py-3 text-sm">
            <IconDownload /> 下载《小汇语音工具 · 插件开发手册》
          </a>

          {plugins.map(p => (
            <div key={`${p.source}-${p.name}-${p.entry ?? ''}`} className="rounded-xl border border-white/10 bg-white/[.03] p-3.5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-sm text-ice">{p.title}</span>
                    <span className="xh-badge">{TYPE_LABEL[p.type] ?? p.type}</span>
                    <span className={`xh-badge ${p.source === 'external' ? 'border-teal-400/40 text-teal-300' : ''}`}>
                      {p.source === 'external' ? '外部' : '内置'}
                    </span>
                    <span className={`xh-badge ${p.status === 'error' ? 'border-rose-400/40 text-rose-300' : 'border-teal-400/30 text-teal-300'}`}>
                      {p.status === 'error' ? '加载失败' : '运行中'}
                    </span>
                  </div>
                  <div className="font-mono text-[11px] text-slate-500 mt-1 break-all">{p.name}@{p.version}{p.author ? ` · ${p.author}` : ''}</div>
                </div>
                {p.source === 'external' && p.status === 'ready' && (
                  <button onClick={() => handleUnload(p)} disabled={busy} className="xh-btn-danger-ghost px-3 py-2 text-xs shrink-0">卸载</button>
                )}
              </div>
              {p.description && <p className="text-xs text-slate-400 mt-2 leading-relaxed">{p.description}</p>}
              {p.entry && <p className="font-mono text-[11px] text-slate-500 mt-1 break-all">入口：{p.entry}</p>}
              {p.error && <p className="text-xs text-rose-300 mt-2 break-all">错误：{p.error}</p>}
            </div>
          ))}
          {plugins.length === 0 && <div className="text-sm text-slate-500 py-6 text-center">暂无插件</div>}
        </div>

        <footer className="p-4 md:p-5 border-t border-white/10">
          <div className="flex gap-2">
            <input
              value={url}
              onChange={e => setUrl(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && !busy && url.trim()) handleLoad(); }}
              placeholder="粘贴插件 index.js 地址，如 /plugins/my-plugin/index.js"
              className="xh-input text-base md:text-sm px-3.5 flex-1"
            />
            <button onClick={handleLoad} disabled={busy || !url.trim()} className="xh-btn-ghost px-4 py-2.5 text-sm shrink-0">
              <IconExternal /> 加载
            </button>
          </div>
          {msg && (
            <p className={`text-xs mt-2 ${msg.kind === 'ok' ? 'text-teal-300' : 'text-rose-300'}`}>{msg.text}</p>
          )}
          <p className="text-[11px] text-slate-500 mt-2 leading-relaxed">
            推荐方式：把插件文件夹放进 <code className="font-mono">public/plugins/</code>，在 <code className="font-mono">registry.json</code> 登记，刷新页面即生效。
            详见手册「部署与发布」。
          </p>
        </footer>
      </div>
    </div>
  );
}
