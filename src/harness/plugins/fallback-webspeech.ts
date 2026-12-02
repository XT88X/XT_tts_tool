// 插件：fallback-webspeech —— 所有在线渠道挂掉后 bail 兜底
// 复用 src/lib/speech.ts 已有的 speak/stopSpeaking 封装
// 经验 1108699：voice fallback 链 + volume=1 + 超时保护 已在 speech.ts 中

import { speak, stopSpeaking } from '../../lib/speech';
import type { Service, PluginManifest, TTSProvider, VoiceItem, VoiceList } from '../core/types';

const manifest: PluginManifest = {
  name: 'org.example.fallback-webspeech',
  version: '1.0.0',
  type: 'fallback',
  description: '浏览器原生 Web Speech API 兜底。仅在全部在线渠道不可用时触发。'
};

export default {
  manifest,
  apply(ctx) {
    const provider: TTSProvider = {
      id: 'webspeech',
      label: '浏览器原生（降级）',
      pricing: 'free',

      async synthesize(text, opts) {
        // 使用已沉淀的 speech.ts speak —— 里面已做 voice fallback + timeout + volume=1
        // speak 参数：{ text, voiceURI?, pitch?, rate?, onEnd?, onError? }
        return new Promise((resolve, reject) => {
          speak({
            text,
            voiceURI: undefined, // speech.ts 内部会自己选 voice
            pitch: 1 + (opts.pitch / 8), // semitone ±4 → Web Speech pitch 0.5~1.5 近似
            rate: opts.rate,
            onEnd: () => {
              resolve({
                stream: new ReadableStream<Uint8Array>({ start(ctr) { ctr.close(); } }),
                durationSec: Math.max(1, text.length / 4),
                flags: { fallbackChannel: true, fromWebSpeech: true }
              });
            },
            onError: () => reject(new Error('Web Speech speak 失败'))
          });
        });
      },

      async listVoices(): Promise<VoiceList> {
        if (typeof window === 'undefined' || !('speechSynthesis' in window)) return { voices: [] };
        const all = window.speechSynthesis.getVoices();
        const voices: VoiceItem[] = all.map((v: any) => ({
          id: `ws:${v.name}:${v.lang}`,
          name: v.name, display: v.name,
          gender: /female|woman|lady|girl/i.test(v.name) ? 'female' : /male|man|boy/i.test(v.name) ? 'male' : 'unknown',
          lang: v.lang, dialect: v.lang.startsWith('zh') ? '浏览器中文' : undefined,
          channelId: 'webspeech'
        }));
        return { voices, version: 'ws-' + Date.now() };
      }
    };

    const tts = ctx.get<any>('ctx.tts');

    // 注册为 bail fallback：在线渠道都挂掉时最后接
    ctx.on('fallback:channel', async () => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) return undefined;
      // 先探测 edge-tts 在线
      try {
        const active = tts?.getActive();
        if (active && active.id !== 'webspeech') {
          await active.listVoices(); // 能 listVoices = 在线
          return undefined;          // bail 未命中
        }
      } catch { /* active 不可用 */ }
      return provider;
    });

    return () => { stopSpeaking(); };
  }
} satisfies Service;
