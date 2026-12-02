// 示例插件 1：Edge TTS 渠道
// 核心：声明 endpoint → 框架统一代理后端 → 前端零跨协议直连（经验 100025203）

import type { Service, PluginManifest, TTSProvider } from '../../core/types.js';

const manifest: PluginManifest = {
  name: 'org.example.channel-edge-tts',
  version: '1.0.0',
  type: 'channel',
  description: '微软 Edge 免费语音合成，支持粤语/东北话/陕西话/台湾腔等方言。后端代理调用 edge-tts Python 库，前端零密钥、零直连外部服务。'
};

// 经验 100025203：endpoint 由插件声明，但框架强制收敛到后端同源代理
// —— 前端只 fetch('/api/tts/edge-tts/...')，后端负责：
//   HTTPS → HTTP 跨协议（edge-tts 走微软内部 HTTP）
//   鉴权注入（如果有）
//   流式转发
const EDGE_ENDPOINT = '/api/tts/edge-tts';

export default {
  manifest,
  apply(ctx) {
    const provider: TTSProvider = {
      id: 'edge-tts',
      label: 'Edge TTS（免费）',
      pricing: 'free',
      endpoint: EDGE_ENDPOINT,

      async synthesize(text, opts) {
        // 框架会自动调用 ctx.tts 注册时注入的 endpoint，
        // 这里通过 fetch 后端代理。不跨协议、不跨域、零密钥暴露。
        const res = await fetch(`${EDGE_ENDPOINT}/synthesize`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text,
            voiceId: opts.voiceId,
            // 把滑块数值直接按约定传给后端，
            // 后端 Edge TTS 适配器负责映射成 --pitch / --rate / --volume
            pitch: opts.pitch,
            rate: opts.rate,
            volume: opts.volume,
            format: opts.format ?? 'mp3'
          })
        });
        if (!res.ok) {
          throw new Error(`Edge TTS 后端代理返回 ${res.status}: ${await res.text()}`);
        }
        return {
          stream: res.body,
          durationSec: 0 // 后端可在 header 里塞 x-audio-duration，此处简化
        };
      },

      async listVoices() {
        const res = await fetch(`${EDGE_ENDPOINT}/voices`);
        if (!res.ok) throw new Error(`Edge TTS voices 请求失败: ${res.status}`);
        const raw = await res.json();
        // 契约对齐 ctx.voices：VoiceItem { id, name, gender, lang, dialect?, channelId }
        return {
          voices: raw.voices.map((v: any) => ({
            id: v.name,            // 如 zh-HK-HiuGaaiNeural
            name: v.display,        // 如 "晓佳"
            gender: v.gender,       // 'male' | 'female'
            lang: v.lang,           // 'zh-HK'
            dialect: detectDialect(v.lang),
            channelId: 'edge-tts'
          })),
          version: raw.version ?? '0'
        };
      }
    };

    ctx.register('ctx.tts.provider', provider);
    const tts = ctx.get<any>('ctx.tts');
    tts?.registerProvider(provider);

    // 启动时同步音色列表到 ctx.voices
    ctx.on('channel:registered', async (p: TTSProvider) => {
      if (p.id === provider.id) {
        const list = await provider.listVoices();
        const voicesReg = ctx.get<any>('ctx.voices');
        voicesReg?.merge(list, provider.id);
      }
    });

    return () => {
      tts?.unregisterProvider(provider.id);
    };
  }
} satisfies Service;

function detectDialect(lang: string): string | undefined {
  const map: Record<string, string> = {
    'zh-CN': '普通话',
    'zh-HK': '粤语',
    'zh-CN-liaoning': '东北话',
    'zh-CN-shaanxi': '陕西话',
    'zh-TW': '台湾国语',
    'zh-SG': '新加坡华语'
  };
  return map[lang];
}
