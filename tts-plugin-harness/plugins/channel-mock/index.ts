// 示例插件 2：受控 Mock 渠道
// 经验 100017027 的三个要点：
//  1) 明确条件触发（仅当所有真实渠道不可用时启用）
//  2) 结果与输入绑定（hash 同一个输入永远产出同一段音频）
//  3) 显式标记 __mock__ 并在 UI 展示降级状态
//
// 同时实现 fallback:channel（bail 模式的第一个候选）

import type { Service, PluginManifest, TTSProvider } from '../../core/types.js';

const manifest: PluginManifest = {
  name: 'org.example.channel-mock',
  version: '1.0.0',
  type: 'channel',
  description: '受控降级 mock 渠道。仅在真实渠道全部不可用时启用；输出与输入 hash 绑定的确定性白噪声 + 文本元数据，前端可识别 __mock__ 标记并提示用户。'
};

export default {
  manifest,
  apply(ctx) {
    const mockVoices = [
      { id: 'mock-default', name: 'Mock 合成音', gender: 'unknown', lang: 'zh-CN', dialect: '演示', channelId: 'mock' }
    ];

    const provider: TTSProvider = {
      id: 'mock',
      label: 'Mock（离线演示）',
      pricing: 'free',

      async synthesize(text, opts) {
        const flags = {
          mock: true,           // 经验 100017027：显式标记
          voiceFallback: false,
          timeoutRetry: false,
          fallbackChannel: false
        };
        const bound = hashStable(`${text}|${opts.voiceId}|${opts.pitch}|${opts.rate}|${opts.volume}`);
        // 返回确定性假流——用 bound hash 生成固定长度的白噪声 ByteStream
        // 生产中可换成生成一段真实的 wav/mp3（与输入绑定），这里示意
        return {
          stream: makeMockStream(bound, text.length),
          durationSec: Math.max(1, text.length / 4), // 粗略估算
          flags,
          traceId: `mock-${bound.toString(16).slice(0, 8)}`
        };
      },

      async listVoices() {
        return { voices: mockVoices, version: 'mock-v1' };
      }
    };

    ctx.register('ctx.tts.provider', provider);
    const tts = ctx.get<any>('ctx.tts');
    tts?.registerProvider(provider);

    // 经验 100017027：bail 候选——当所有真实渠道都不可用时才返回自己
    ctx.on('fallback:channel', async () => {
      // 检查 ctx.tts 的 active 和其他 provider 状态
      const providers = tts?.listProviders() ?? [];
      const nonMockOk = await Promise.all(
        providers
          .filter((p: TTSProvider) => p.id !== 'mock')
          .map(async (p: TTSProvider) => {
            try {
              await p.listVoices(); // 试一次 listVoices 检测可用性
              return true;
            } catch {
              return false;
            }
          })
      );
      const allRealDown = nonMockOk.every(v => !v);
      if (allRealDown) {
        console.warn('[channel-mock] 所有真实 TTS 渠道不可用，启用受控 mock 降级。');
        return provider;
      }
      return undefined; // bail 未命中，继续下一个候选
    });

    return () => {
      tts?.unregisterProvider(provider.id);
    };
  }
} satisfies Service;

// 确定性 hash（32-bit FNV-1a 精简版）——同一个输入永远同一个 hash
function hashStable(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

// 假装返回一个白噪声 ReadableStream（和 hash 绑定，同一输入永远相同噪声）
// 生产里应该换成真实 wav/mp3 数据；这里用 generator 示意
function makeMockStream(seed: number, length: number): ReadableStream<Uint8Array> {
  let pos = 0;
  let s = seed;
  const totalBytes = length * 2; // 示意
  return new ReadableStream({
    pull(controller) {
      if (pos >= totalBytes) {
        controller.close();
        return;
      }
      const chunkSize = Math.min(1024, totalBytes - pos);
      const buf = new Uint8Array(chunkSize);
      for (let i = 0; i < chunkSize; i++) {
        s = (s * 1664525 + 1013904223) >>> 0; // LCG PRNG
        buf[i] = s & 0xff;
      }
      controller.enqueue(buf);
      pos += chunkSize;
    }
  });
}
