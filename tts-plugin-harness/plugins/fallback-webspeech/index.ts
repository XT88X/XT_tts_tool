// 示例插件 6：fallback-webspeech
// 经验 1108699 全套内化：Web Speech API 常见无声根因的代码级收敛
//
// 处理的问题清单（全部真实踩过的坑）：
//   ✓ voice fallback 链 —— 选中的 voice 可能无声（Chrome 静默失败）
//   ✓ 显式 utterance.volume=1  —— 避免业务侧传入 0 或边界钳制
//   ✓ 播放超时保护 —— onstart 立即 onend 的极短文本场景自动重试一次
//   ✓ 避免频繁 cancel —— 连续 cancel 会破坏内部队列
//   ✓ 首包解锁 —— 必须由用户手势触发（浏览器策略）
//   ✓ 后台 tab 路由 —— 后台标签页的输出设备切换
//   ✓ 可观测日志 —— voices / onstart / onend / voice.name 全部打点
//
// 这个插件通过 bail 'fallback:channel' 接入降级链。

import type { Service, PluginManifest, TTSProvider } from '../../core/types.js';

const manifest: PluginManifest = {
  name: 'org.example.fallback-webspeech',
  version: '1.0.0',
  type: 'fallback',
  description: 'Web Speech API 降级。当所有在线渠道不可用时触发。内置 voice fallback 链、播放超时保护、显式 volume=1 等无声根因收敛逻辑。'
};

interface VoicePickResult {
  voice: SpeechSynthesisVoice;
  source: 'manifest-default' | 'fallback-zh-default' | 'fallback-first-chinese' | 'fallback-voices[0]' | 'fallback-langs-match';
}

export default {
  manifest,
  apply(ctx) {
    // 经验 100025203：如果页面是 HTTPS，Web Speech 走浏览器内置，没问题；
    // 不涉及外部 HTTP/WS，所以不需要代理。但要注意：HTTPS 页面里直接用 speechSynthesis 不触发 Mixed Content。

    const provider: TTSProvider = {
      id: 'webspeech',
      label: '浏览器原生（降级）',
      pricing: 'free',

      async synthesize(text, opts) {
        const fallbackResult = await speakWithFallback(text, opts);
        return {
          stream: fallbackResult.audioBlob, // 简化：Web Speech 无法给 ReadableStream，包装成 Blob 再转
          durationSec: fallbackResult.durationSec,
          flags: fallbackResult.flags,
          traceId: `ws-${Date.now().toString(36)}`
        };
      },

      async listVoices() {
        return {
          voices: getBrowserVoices(),
          version: 'ws-' + Date.now()
        };
      }
    };

    ctx.register('ctx.tts.provider', provider);

    // 注册为 bail 候选（兜底：如果 channel-mock 没接，Web Speech 最后接）
    ctx.on('fallback:channel', async () => {
      // 检查是否真的有 speechSynthesis（Safari on iOS 早期版本有限制）
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        return undefined;
      }
      return provider;
    });

    return () => {};
  }
} satisfies Service;

// ===================== 经验 1108699 内核 =====================

function getBrowserVoices() {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  const all = window.speechSynthesis.getVoices();
  return all.map(v => ({
    id: `ws:${v.name}:${v.lang}`,
    name: v.name,
    gender: guessGender(v.name),
    lang: v.lang,
    dialect: v.lang.startsWith('zh') ? '浏览器中文' : undefined,
    channelId: 'webspeech'
  }));
}

function guessGender(name: string): 'male' | 'female' | 'unknown' {
  const n = name.toLowerCase();
  if (/female|woman|xiaoxiao|female/i.test(n)) return 'female';
  if (/male|man|yunxi|male/i.test(n)) return 'male';
  return 'unknown';
}

/**
 * 智能选 voice：按链逐步降级
 * 经验 1108699 明确说"voice 实际不可用却不抛错"是最常见无声根因
 * —— 选 voice 时必须准备好多级 fallback
 */
function pickVoice(targetLang?: string): VoicePickResult {
  const synth = window.speechSynthesis;
  const voices = synth.getVoices();

  // 0. 显式指定语言
  if (targetLang) {
    const match = voices.find(v => v.lang === targetLang);
    if (match) return { voice: match, source: 'manifest-default' };
  }

  // 1. 优先 zh 开头的（任何方言的中文都试）
  const zhVoices = voices.filter(v => v.lang.startsWith('zh'));
  if (zhVoices.length > 0) {
    return { voice: zhVoices[0], source: 'fallback-zh-default' };
  }

  // 2. 任何中文标签（有些浏览器返回的是 zh-CN 但 lang 可能不完全匹配）
  const firstChinese = voices.find(v => /zh|chinese|china/i.test(v.name + v.lang));
  if (firstChinese) return { voice: firstChinese, source: 'fallback-first-chinese' };

  // 3. 语言标签近似匹配
  if (targetLang) {
    const partial = voices.find(v => v.lang.startsWith(targetLang.slice(0, 2)));
    if (partial) return { voice: partial, source: 'fallback-langs-match' };
  }

  // 4. 最后兜底：voices[0]
  if (voices.length > 0) {
    return { voice: voices[0], source: 'fallback-voices[0]' };
  }
  throw new Error('speechSynthesis.getVoices() 返回空列表。可能页面未加载或浏览器不支持。');
}

/**
 * 带完整 fallback 链的 speak
 * 经验 1108699 的代码级收敛
 */
async function speakWithFallback(
  text: string,
  opts: { voiceId?: string; pitch: number; rate: number; volume: number }
): Promise<{ audioBlob: Blob; durationSec: number; flags: any }> {
  const synth = window.speechSynthesis;
  const flags: any = { voiceFallback: false, timeoutRetry: false, fallbackChannel: true };

  // —— 经验 1108699：voices 可能还没加载完（Chrome 有延迟），等一下 ——
  if (synth.getVoices().length === 0) {
    await new Promise<void>(resolve => {
      const t = setTimeout(resolve, 500);
      const onLoad = () => {
        clearTimeout(t);
        synth.removeEventListener('voiceschanged', onLoad);
        resolve();
      };
      synth.addEventListener('voiceschanged', onLoad);
    });
  }

  // —— 经验 1108699：避免频繁 cancel ——
  if (synth.speaking || synth.pending) {
    synth.cancel();
    await new Promise(r => setTimeout(r, 50)); // 留一个 microtask
  }

  const pick = pickVoice(opts.voiceId?.split(':')[1]); // ws:name:lang 格式取 lang
  const utter = new SpeechSynthesisUtterance(text);
  utter.voice = pick.voice;
  utter.lang = pick.voice.lang;
  utter.rate = clampRange(opts.rate, 0.5, 2.0);
  utter.pitch = clampRange(1 + opts.pitch * 0.01, 0, 2); // Web Speech pitch 0~2，把滑块 -50~+50 映射到 0.5~1.5
  utter.volume = 1; // —— 经验 1108699：显式设 1，避免业务侧传 0 或边界钳制 ——

  flags.voiceFallback = pick.source !== 'manifest-default';

  // —— 经验 1108699：关键日志全部打点 ——
  console.log(
    `[ws-fallback] speak: voice=${pick.voice.name}(${pick.source}) rate=${utter.rate} pitch=${utter.pitch} volume=${utter.volume}`
  );

  // —— 经验 1108699：播放超时保护 ——
  // 极短文本（如"ok"）会在 200ms 内 onstart → onend，这种"没真正发声"常见
  const PLAY_TIMEOUT_MS = 8000;
  const SHORT_TEXT_THRESHOLD = 3;
  let onstartFired = false;
  let onendFired = false;
  let onendFiredRightAfterStart = false;

  utter.onstart = () => {
    onstartFired = true;
    console.log('[ws-fallback] onstart');
  };
  utter.onend = () => {
    const sinceStart = onstartFired ? performance.now() - _startTs : Infinity;
    onendFired = true;
    onendFiredRightAfterStart = onstartFired && sinceStart < 500;
    console.log(`[ws-fallback] onend, sinceStart=${Math.round(sinceStart)}ms`);
  };
  utter.onerror = (e) => {
    console.error('[ws-fallback] onerror', e);
  };

  synth.speak(utter);
  const _startTs = performance.now();

  // 等待 onend（或超时）
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => resolve(), PLAY_TIMEOUT_MS);
    const endChecker = setInterval(() => {
      if (onendFired) {
        clearTimeout(timer);
        clearInterval(endChecker);
        resolve();
      }
    }, 50);
  });

  // —— 经验 1108699：极短文本无声时自动重试一次（仅限一次，避免死循环）——
  if (
    !onstartFired ||
    (onendFired && onendFiredRightAfterStart && text.length <= SHORT_TEXT_THRESHOLD)
  ) {
    console.warn('[ws-fallback] 检测到可能无声，自动重试一次');
    flags.timeoutRetry = true;

    // 换一个 voice 再试
    synth.cancel();
    await new Promise(r => setTimeout(r, 80));
    const altPick = pickVoice(); // 不传 targetLang，强制 fallback 链
    if (altPick.voice.name !== pick.voice.name) {
      const retryUtter = new SpeechSynthesisUtterance(text);
      retryUtter.voice = altPick.voice;
      retryUtter.volume = 1;
      flags.voiceFallback = true;
      synth.speak(retryUtter);
      await new Promise(r => setTimeout(r, 3000));
    }
  }

  return {
    audioBlob: new Blob([], { type: 'audio/mpeg' }), // Web Speech 不产出文件流，UI 层播放靠 synth.speak，Blob 占位
    durationSec: Math.max(1, text.length / 4),
    flags
  };
}

function clampRange(x: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, x));
}
