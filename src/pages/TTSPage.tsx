import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { initHarness, getTTSRegistry, onVoicesUpdated, getHost } from '../harness/init';
import type { VoiceItem, TTSSynthOpts } from '../harness/core/types';
import { stopSpeaking } from '../lib/speech';
import { Equalizer, IconDownload, IconMic, IconStop } from '../components/Icons';

interface HistoryItem {
  id: string; text: string; voiceId: string; voiceLabel: string; opts: TTSSynthOpts; ts: number;
}

const DEFAULT_OPTS: TTSSynthOpts = { voiceId: '', pitch: 0, rate: 1, volume: 1 };

// 方言展示优先级：普通话在前，避免一进来先看到粤语音色
const DIALECT_PRIORITY = ['普通话', '东北话', '陕西话', '粤语', '台湾国语'];
function sortVoices(list: VoiceItem[]): VoiceItem[] {
  return [...list].sort((a, b) => {
    const ia = DIALECT_PRIORITY.indexOf(a.dialect ?? '');
    const ib = DIALECT_PRIORITY.indexOf(b.dialect ?? '');
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
}
/** 默认音色：普通话女声 → 任意女声 → 第一个 */
function pickDefaultVoice(list: VoiceItem[]): VoiceItem | undefined {
  return list.find(v => v.dialect === '普通话' && v.gender === 'female')
    ?? list.find(v => v.gender === 'female')
    ?? list[0];
}
const MAX_TEXT = 5000;
const HISTORY_KEY = 'xiaohui.tts.history';
const SAMPLE_TEXTS = [
  '欢迎使用小汇语音工具，支持普通话、粤语、东北话、陕西话和台湾腔，选好音色点合成即可。',
  '欢迎来到我的世界，我是晓晓，很高兴认识你。今天的天气真不错，我们出去走走吧。',
  '大家好，我是东北话小北！东北这地方，冬天零下三十度，屋里热乎得穿背心。'
];

export default function TTSPage() {
  const [text, setText] = useState('');
  const [voices, setVoices] = useState<VoiceItem[]>([]);
  const [opts, setOpts] = useState<TTSSynthOpts>(DEFAULT_OPTS);
  const [dialect, setDialect] = useState<string>('all');
  const [gender, setGender] = useState<string>('all');
  const [playing, setPlaying] = useState(false);
  const [streamBlob, setStreamBlob] = useState<Blob | null>(null);
  const [provider, setProvider] = useState('');
  const [flags, setFlags] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);

  const audioRef = useRef<HTMLAudioElement>(null);
  // Web Audio 播放句柄：部分手机浏览器（微信/安卓 WebView）用 <audio> 播放 24kHz MPEG-2 MP3
  // 时会按错误采样率重采样，听起来像"变慢的男声"。改用 AudioContext 解码播放可正确重采样。
  const playbackRef = useRef<{ ctx: AudioContext; src: AudioBufferSourceNode } | null>(null);

  // 初始化 harness + 加载音色；主文本框接入 ctx.editor，插件面板可读写
  useEffect(() => {
    let mounted = true;
    let offVoices: (() => void) | null = null;
    let offEditor: (() => void) | null = null;
    initHarness().then(async () => {
      if (!mounted) return;
      const tts = getTTSRegistry();
      setProvider(tts.getActive()?.id ?? '');

      // 文本框与 ctx.editor 双向同步：插件面板 setText → 这里刷新；这里输入 → editor.setText
      const editor = getHost().editor;
      offEditor = editor.subscribe(t => setText(t));

      // 后端就绪前打开页面时，首次拉取会失败；插件在后台重试成功后会发
      // voices:updated，在这里接住让页面自愈，而不是卡在"音色加载失败"
      offVoices = onVoicesUpdated(() => {
        const all = tts.allVoices();
        if (all.length > 0) {
          setVoices(sortVoices(all));
          setError(null);
          const def = pickDefaultVoice(all);
          setOpts(o => (o.voiceId ? o : { ...o, voiceId: def?.id ?? '' }));
        }
      });

      try {
        const all = tts.allVoices();
        if (all.length > 0) {
          setVoices(sortVoices(all));
          if (!opts.voiceId) {
            const def = pickDefaultVoice(all);
            if (def) setOpts(o => ({ ...o, voiceId: def.id }));
          }
        } else {
          const list = await tts.getActive()?.listVoices();
          if (list) {
            setVoices(sortVoices(list.voices));
            tts.mergeVoices(list, tts.getActive()!.id);
            if (!opts.voiceId) {
              const def = pickDefaultVoice(list.voices);
              if (def) setOpts(o => ({ ...o, voiceId: def.id }));
            }
          }
        }
      } catch (e: any) {
        setError('音色加载失败: ' + e.message);
      }
    }).catch(e => setError('核心初始化失败: ' + e.message));

    try {
      const raw = localStorage.getItem(HISTORY_KEY);
      if (raw) setHistory(JSON.parse(raw));
    } catch {}

    return () => { mounted = false; offVoices?.(); offEditor?.(); stopSpeaking(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filteredVoices = useMemo(() => voices.filter(v =>
    (dialect === 'all' || v.dialect === dialect) &&
    (gender === 'all' || v.gender === gender)
  ), [voices, dialect, gender]);

  const dialects = useMemo(() => {
    const set = new Set<string>();
    voices.forEach(v => { if (v.dialect) set.add(v.dialect); });
    return Array.from(set);
  }, [voices]);

  const currentVoice = useMemo(() => voices.find(v => v.id === opts.voiceId), [voices, opts.voiceId]);
  const charCount = text.length;

  const updateText = (next: string) => {
    const limited = next.slice(0, MAX_TEXT);
    // 只写 editor，React 状态由上面的 subscribe 回调统一刷新
    try { getHost().editor.setText(limited); } catch { setText(limited); }
  };

  const handleSynthesize = async () => {
    if (!text.trim() || !opts.voiceId) return;
    setLoading(true); setError(null); setFlags({});
    stopSpeaking();
    try {
      const tts = getTTSRegistry();
      const result = await tts.synthesize(text, opts);
      setFlags(result.flags ?? {});
      if (result.flags?.fromWebSpeech) {
        setPlaying(true);
        return;
      }
      const chunks: Uint8Array[] = [];
      const reader = result.stream.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) chunks.push(value);
      }
      const blob = new Blob(chunks, { type: 'audio/mpeg' });
      setStreamBlob(blob);

      // 优先 Web Audio 解码播放（采样率由浏览器正确换算）；失败再退回 <audio>
      let played = false;
      try {
        const AC: typeof AudioContext | undefined =
          window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AC) {
          const ctx = new AC();
          if (ctx.state === 'suspended') await ctx.resume();
          const buffer = await ctx.decodeAudioData(await blob.arrayBuffer());
          const src = ctx.createBufferSource();
          src.buffer = buffer;
          src.connect(ctx.destination);
          src.onended = () => {
            setPlaying(false);
            playbackRef.current = null;
            ctx.close().catch(() => {});
          };
          src.start();
          playbackRef.current = { ctx, src };
          setPlaying(true);
          played = true;
        }
      } catch (e) {
        console.warn('[tts] Web Audio 播放失败，退回 <audio>：', e);
      }

      if (!played && audioRef.current) {
        audioRef.current.src = URL.createObjectURL(blob);
        await audioRef.current.play();
        setPlaying(true);
      }
      const item: HistoryItem = {
        id: crypto.randomUUID?.() ?? String(Date.now()),
        text: text.slice(0, 80), voiceId: opts.voiceId,
        voiceLabel: currentVoice?.display ?? opts.voiceId,
        opts, ts: Date.now()
      };
      setHistory(h => {
        const next = [item, ...h.filter(x => x.voiceId !== item.voiceId || x.text !== item.text)].slice(0, 10);
        localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
        return next;
      });
    } catch (e: any) {
      setError('合成失败: ' + e.message);
    } finally {
      setLoading(false);
    }
  };

  const handleDownload = () => {
    if (!streamBlob) return;
    const url = URL.createObjectURL(streamBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `小汇语音-${currentVoice?.display ?? opts.voiceId}-${Date.now()}.mp3`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleStop = () => {
    const p = playbackRef.current;
    if (p) {
      try { p.src.stop(); } catch { /* 已停止 */ }
      p.ctx.close().catch(() => {});
      playbackRef.current = null;
    }
    if (audioRef.current) audioRef.current.pause();
    stopSpeaking();
    setPlaying(false);
  };

  return (
    <div className="animate-fade-up">
      {/* 状态行 */}
      <div className="flex flex-wrap items-center gap-2 mb-4 text-xs">
        <span className="xh-badge border-teal-400/40 text-teal-300">
          渠道 {provider || '...'}
        </span>
        {flags.fallbackChannel && <span className="xh-badge border-amber-400/40 text-amber-300">已降级到备用渠道</span>}
        {flags.fromWebSpeech && <span className="xh-badge border-amber-400/40 text-amber-300">浏览器原生朗读</span>}
        {flags.mock && <span className="xh-badge border-rose-400/40 text-rose-300">演示数据</span>}
        {playing && (
          <span className="inline-flex items-center gap-2 text-teal-300">
            <Equalizer /> 播放中 · {currentVoice?.display}
          </span>
        )}
      </div>
      {error && (
        <div className="mb-4 rounded-xl border border-rose-400/30 bg-rose-400/10 px-3.5 py-2.5 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* 文本输入 */}
      <section className="xh-card p-4 md:p-5">
        <div className="flex items-center justify-between mb-2">
          <span className="xh-label">输入文本</span>
          <span className={`font-mono text-xs ${charCount >= MAX_TEXT ? 'text-rose-300' : 'text-slate-400'}`}>
            {charCount} / {MAX_TEXT}
          </span>
        </div>
        <textarea
          value={text}
          onChange={e => updateText(e.target.value)}
          placeholder="在这里输入要朗读的文字…"
          className="xh-input text-base md:text-sm leading-relaxed p-3.5 h-36 md:h-44 resize-none"
        />
        <div className="flex items-center gap-2 mt-3 overflow-x-auto xh-no-scrollbar [scrollbar-gutter:stable]">
          <button onClick={() => updateText('')} className="xh-chip">清空</button>
          {SAMPLE_TEXTS.map((s, i) => (
            <button key={i} onClick={() => updateText(s)} className="xh-chip">示例 {i + 1}</button>
          ))}
          <span className="font-mono text-[11px] text-slate-500 ml-1 whitespace-nowrap">约 {Math.max(1, Math.round(charCount / 4))} 秒</span>
        </div>
      </section>

      {/* 音色 + 参数 */}
      <section className="grid md:grid-cols-5 gap-4 md:gap-5 mt-4">
        <div className="xh-card p-4 md:p-5 md:col-span-3">
          <div className="flex items-center justify-between mb-3">
            <span className="xh-label">选择音色</span>
            <span className="font-mono text-[11px] text-slate-500">{filteredVoices.length} 个</span>
          </div>
          <div className="flex items-center gap-2 mb-3">
            <select value={dialect} onChange={e => setDialect(e.target.value)} className="xh-select text-base md:text-sm h-11 flex-1 min-w-0">
              <option value="all">全部方言</option>
              {dialects.map(d => <option key={d} value={d}>{d}</option>)}
            </select>
            <div className="flex rounded-xl border border-white/10 bg-white/5 p-1 shrink-0">
              {[['all', '全部'], ['female', '女声'], ['male', '男声']].map(([v, label]) => (
                <button key={v} onClick={() => setGender(v)}
                  className={`px-3 py-1.5 rounded-lg text-xs sm:text-sm transition min-h-[36px] ${gender === v ? 'bg-teal-500/20 text-teal-300' : 'text-slate-400 hover:text-ice'}`}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          {/* 手机端不再内部滚动（内部 max-height 会把最后一行切一半，看起来像"折叠"），
              改为整页自然滚动；桌面端保留内部滚动以免卡片区过高 */}
          <div className="grid grid-cols-2 md:grid-cols-3 gap-2 md:max-h-80 md:overflow-y-auto md:pr-1">
            {filteredVoices.map(v => {
              const selected = v.id === opts.voiceId;
              return (
                <button key={v.id} onClick={() => setOpts(o => ({ ...o, voiceId: v.id }))}
                  className={`text-left p-3 rounded-xl border transition min-h-[60px] ${selected
                    ? 'border-teal-400/70 bg-teal-500/15 shadow-[0_0_18px_rgba(45,212,191,0.25)]'
                    : 'border-white/10 bg-white/[.03] hover:border-teal-400/40 hover:bg-white/[.06]'}`}>
                  <div className="font-semibold text-sm text-ice truncate">{v.display}</div>
                  <div className="text-[11px] text-slate-400 mt-1 flex items-center gap-1.5">
                    <span className={`w-1.5 h-1.5 rounded-full ${v.gender === 'female' ? 'bg-teal-400' : v.gender === 'male' ? 'bg-sky-400' : 'bg-slate-500'}`} />
                    {v.gender === 'female' ? '女声' : v.gender === 'male' ? '男声' : '未知'} · {v.dialect ?? v.lang}
                  </div>
                </button>
              );
            })}
            {filteredVoices.length === 0 && (
              <div className="col-span-2 md:col-span-3 text-center text-xs text-slate-500 py-6">该筛选条件下无音色</div>
            )}
          </div>
        </div>

        <div className="xh-card p-4 md:p-5 md:col-span-2">
          <div className="flex items-center justify-between mb-4">
            <span className="xh-label">参数调节</span>
            <button onClick={() => setOpts(o => ({ ...o, pitch: 0, rate: 1, volume: 1 }))} className="text-[11px] text-slate-500 hover:text-teal-300 transition py-1">恢复默认</button>
          </div>
          <Slider label="音调" value={opts.pitch} min={-4} max={4} step={1}
            onChange={v => setOpts(o => ({ ...o, pitch: v }))}
            format={v => (v > 0 ? `+${v}` : `${v}`)} />
          <Slider label="语速" value={opts.rate} min={0.5} max={2} step={0.1}
            onChange={v => setOpts(o => ({ ...o, rate: v }))}
            format={v => `${v.toFixed(1)}×`} />
          <Slider label="音量" value={opts.volume} min={0} max={1} step={0.05}
            onChange={v => setOpts(o => ({ ...o, volume: v }))}
            format={v => `${Math.round(v * 100)}%`} />
          <p className="text-[11px] text-slate-500 leading-relaxed mt-2">
            音色：{currentVoice?.display ?? '未选择'}{currentVoice ? `（${currentVoice.dialect ?? currentVoice.lang}）` : ''}
          </p>
        </div>
      </section>

      {/* 历史记录 */}
      {history.length > 0 && (
        <section className="xh-card p-4 md:p-5 mt-4">
          <div className="flex items-center justify-between mb-2">
            <span className="xh-label">最近合成</span>
            <button onClick={() => { localStorage.removeItem(HISTORY_KEY); setHistory([]); }} className="text-[11px] text-slate-500 hover:text-rose-300 transition py-1">清空记录</button>
          </div>
          <div className="space-y-1.5">
            {history.map(h => (
              <button key={h.id} onClick={() => { updateText(h.text); setOpts(o => ({ ...o, voiceId: h.voiceId, pitch: h.opts.pitch, rate: h.opts.rate, volume: h.opts.volume })); }}
                className="w-full text-left p-3 rounded-xl hover:bg-white/5 border border-white/5 text-xs">
                <div className="text-slate-200 truncate">{h.text}</div>
                <div className="text-slate-500 mt-1 font-mono text-[11px]">
                  {h.voiceLabel} · {new Date(h.ts).toLocaleString()}
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* 操作栏：手机端固定在底部（带安全区），桌面端为普通卡片 */}
      <div className="fixed bottom-0 inset-x-0 z-30 md:static md:mt-5">
        <div className="xh-card rounded-none border-x-0 border-b-0 bg-navy-950/95 md:bg-transparent md:rounded-2xl md:border-x md:border-b shadow-[0_-8px_30px_rgba(0,0,0,0.45)] md:shadow-none px-3 pt-3 pb-3 md:p-4 flex items-center gap-2 md:gap-3"
          style={{ paddingBottom: 'calc(0.75rem + env(safe-area-inset-bottom, 0px))' }}>
          <button
            onClick={handleSynthesize}
            disabled={loading || !text.trim() || !opts.voiceId}
            className="xh-btn-primary flex-1 min-w-0 whitespace-nowrap md:flex-none md:px-8 py-3 text-sm md:text-base">
            {loading ? '合成中…' : <><IconMic /> 合成并播放</>}
          </button>
          {/* 窄屏下停止/下载改为纯图标按钮（44×44），避免三个按钮被挤压换行 */}
          <button onClick={handleStop} disabled={!playing} className="xh-btn-ghost w-11 shrink-0 px-0" aria-label="停止播放" title="停止播放">
            <IconStop /><span className="sr-only">停止</span>
          </button>
          <button onClick={handleDownload} disabled={!streamBlob} className="xh-btn-ghost w-11 md:w-auto shrink-0 px-0 md:px-4" aria-label="下载 MP3" title="下载 MP3">
            <IconDownload /><span className="hidden md:inline">下载 MP3</span>
          </button>
        </div>
      </div>

      {/* 占位块：高度 ≥ 固定操作栏，保证滚到底时参数卡片、历史记录不被浮层遮住。
          用固定高度而不是 env()/calc()，避免微信内置浏览器不支持导致留白失效。 */}
      <div className="h-28 md:hidden" aria-hidden="true" />

      <audio ref={audioRef} onEnded={() => setPlaying(false)} onPlay={() => setPlaying(true)} />
    </div>
  );
}

function Slider({ label, value, min, max, step, onChange, format }: {
  label: string; value: number; min: number; max: number; step: number;
  onChange: (v: number) => void; format?: (v: number) => string;
}) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <div className="mb-4 last:mb-0">
      <div className="flex items-center justify-between text-sm mb-1">
        <span className="text-slate-300">{label}</span>
        <span className="font-mono font-semibold text-teal-300">{format ? format(value) : value}</span>
      </div>
      <input
        type="range" min={min} max={max} step={step} value={value}
        onChange={e => onChange(parseFloat(e.target.value))}
        className="xh-range"
        style={{ '--pct': `${pct}%` } as CSSProperties}
      />
    </div>
  );
}
