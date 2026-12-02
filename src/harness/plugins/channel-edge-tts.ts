// 插件：Edge TTS 渠道（浏览器 fetch 后端代理，零跨协议直连）
import type { Service, PluginManifest, TTSProvider } from '../core/types';

const manifest: PluginManifest = {
  name: 'org.example.channel-edge-tts',
  version: '1.0.0',
  type: 'channel',
  description: 'Edge TTS 免费渠道，后端同源代理 /api/tts/*，支持普通话/粤语/东北话/陕西话/台湾腔。'
};

// 前后端分离部署时，接口前缀由构建期变量 VITE_TTS_API_BASE 指定（如 https://api.example.com）；
// 本地开发留空，走 Vite 代理 /api → localhost:5001。
const API_BASE = String(import.meta.env.VITE_TTS_API_BASE ?? '').replace(/\/+$/, '');
const ENDPOINT = `${API_BASE}/api/tts`;

export default {
  manifest,
  apply(ctx) {
    const provider: TTSProvider = {
      id: 'edge-tts',
      label: 'Edge TTS（免费·含方言）',
      pricing: 'free',

      async synthesize(text, opts) {
        const res = await fetch(`${ENDPOINT}/synthesize`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
          body: JSON.stringify({ text, voiceId: opts.voiceId, pitch: opts.pitch, rate: opts.rate, volume: opts.volume })
        });
        if (!res.ok) throw new Error(`Edge TTS 后端代理返回 ${res.status}: ${await res.text()}`);
        const stream = res.body!;
        return { stream, durationSec: 0, traceId: res.headers.get('X-Trace-Id') ?? undefined };
      },

      async listVoices() {
        const res = await fetch(`${ENDPOINT}/voices`);
        if (!res.ok) throw new Error(`voices 请求失败: ${res.status}`);
        const raw = await res.json();
        return {
          version: raw.version,
          cached: raw.cached,
          voices: (raw.voices ?? []).map((v: any) => ({
            id: v.id, name: v.id, display: v.display || v.name,
            gender: v.gender || 'unknown', lang: v.lang, dialect: v.dialect,
            channelId: 'edge-tts'
          }))
        };
      }
    };

    // 注册到 ctx.tts
    const tts = ctx.get<any>('ctx.tts');
    tts?.registerProvider(provider);

    // 启动时同步音色 —— 先等 3s 给后端启动时间，再 4 次重试每次等 2s
    // 经验：首次 edge-tts --list-voices 要 3-5 秒；后端没启动时 vite proxy 会 ECONNREFUSED 立即 abort
    setTimeout(async () => {
      for (let attempt = 1; attempt <= 4; attempt++) {
        try {
          const list = await provider.listVoices();
          tts?.mergeVoices(list, provider.id);
          console.log(`[channel-edge-tts] ✅ voices loaded: ${list.voices.length}`);
          return;
        } catch (err) {
          console.warn(`[channel-edge-tts] voices attempt ${attempt}/4: ${(err as Error).message}`);
          await new Promise(r => setTimeout(r, 2000));
        }
      }
      console.error('[channel-edge-tts] ❌ voices 加载失败（后端未启动或不可用）');
    }, 3000);

    return () => { tts?.unregisterProvider(provider.id); };
  }
} satisfies Service;
