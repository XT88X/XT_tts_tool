// ctx.tts —— 框架内置核心 Service（浏览器版）
// 统一合成入口 + 6 步事件链

import type {
  Context, TTSProvider, TTSSynthOpts, TTSResult, TextTransformInput, VoiceItem, VoiceList
} from '../core/types';

export interface TTSRegistry {
  providers: Map<string, TTSProvider>;
  activeId: string;
  mergeVoices(list: VoiceList, channelId: string): void;
  removeVoices(channelId: string): void;
  registerProvider(p: TTSProvider): void;
  unregisterProvider(id: string): void;
  setActive(id: string): void;
  getActive(): TTSProvider | undefined;
  listProviders(): TTSProvider[];
  synthesize(text: string, opts: TTSSynthOpts): Promise<TTSResult>;
  allVoices(): VoiceItem[];
}

export function createTTSRegistry(ctx: Context, config: { defaultChannel: string }): TTSRegistry {
  const providers = new Map<string, TTSProvider>();
  let activeId = config.defaultChannel;
  const voicesByChannel = new Map<string, VoiceList>();

  function mergeVoices(list: VoiceList, channelId: string) {
    voicesByChannel.set(channelId, list);
    ctx.emit('voices:updated', { channelId, count: list.voices.length });
  }
  function removeVoices(channelId: string) {
    if (!voicesByChannel.delete(channelId)) return;
    ctx.emit('voices:updated', { channelId, count: 0 });
  }
  function allVoices(): VoiceItem[] {
    const out: VoiceItem[] = [];
    for (const [, l] of voicesByChannel) out.push(...l.voices);
    return out;
  }
  function registerProvider(p: TTSProvider) {
    providers.set(p.id, p);
    ctx.emit('channel:registered', p);
  }
  function unregisterProvider(id: string) {
    providers.delete(id);
    ctx.emit('channel:unregistered', id);
  }
  function setActive(id: string) {
    if (!providers.has(id)) return;
    activeId = id;
    ctx.emit('channel:switched', id);
  }
  function getActive(): TTSProvider | undefined { return providers.get(activeId); }
  function listProviders(): TTSProvider[] { return [...providers.values()]; }

  async function synthesize(text: string, opts: TTSSynthOpts): Promise<TTSResult> {
    const traceId = `tts-${Date.now().toString(36)}`;
    ctx.emit('synthesize:before', { traceId, text, opts });

    // Step 2: 文本变换 waterfall（方言包在这里介入；载荷带 opts 以便按音色处理）
    const { text: processedText } = await ctx.waterfall<TextTransformInput>(
      'synthesize:text-transform', { text, opts }
    );

    // Step 3: 确定 provider
    let provider = providers.get(activeId);
    let flags: TTSResult['flags'] = {};
    if (!provider) {
      const alt = await ctx.bail<TTSProvider>('fallback:channel');
      if (!alt) throw new Error('无可用 TTS provider');
      provider = alt;
      flags.fallbackChannel = true;
    }

    // Step 4: 合成（try active → bail 降级）
    let result: TTSResult;
    try {
      result = await provider.synthesize(processedText, opts);
    } catch (err) {
      console.warn(`[ctx.tts] provider ${provider.id} 失败:`, err);
      const alt = await ctx.bail<TTSProvider>('fallback:channel', { exclude: provider.id });
      if (!alt) throw err;
      provider = alt;
      flags.fallbackChannel = true;
      result = await provider.synthesize(processedText, opts);
    }

    result.flags = { ...flags, ...(result.flags ?? {}) };

    // Step 5: 后处理 waterfall（fx 插件在这里介入）
    result.stream = (await ctx.waterfall<ReadableStream<Uint8Array>>('synthesize:after', result.stream)) as ReadableStream<Uint8Array>;

    result.traceId = traceId;
    ctx.emit('synthesize:done', { traceId, result });
    return result;
  }

  return {
    providers, activeId,
    mergeVoices, removeVoices, allVoices,
    registerProvider, unregisterProvider, setActive, getActive, listProviders,
    synthesize
  };
}
