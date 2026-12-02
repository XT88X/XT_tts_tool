// ctx.tts —— 框架内置核心 Service，不做成插件（警惕点 1）
// 负责：渠道注册/切换 + 合成统一入口 + 事件链触发

import type { Context, TTSProvider, TTSSynthOpts, TTSResult } from '../core/types.js';

export interface TTSRegistry {
  providers: Map<string, TTSProvider>;
  activeId: string;

  registerProvider(p: TTSProvider): void;
  unregisterProvider(id: string): void;
  setActive(id: string): void;
  getActive(): TTSProvider | undefined;
  listProviders(): TTSProvider[];

  /**
   * 统一合成入口。内部按事件链驱动：
   *  1. emit 'synthesize:before' —— 允许插件在合成前处理文本（分句/清洗）
   *  2. waterfall 'synthesize:text-transform' —— 每级插件可变换文本（AI 分句、敏感词屏蔽等）
   *  3. bail 'fallback:channel' —— 若 active provider 失败，询问谁能接
   *  4. activeProvider.synthesize → 拿到流
   *  5. waterfall 'synthesize:after' —— 后处理链（EQ/混响/响度标准化）
   *  6. emit 'synthesize:done' —— UI 层监听播放/下载
   */
  synthesize(text: string, opts: TTSSynthOpts): Promise<TTSResult>;
}

export function createTTSRegistry(
  ctx: Context,
  config: { defaultChannel: string }
): TTSRegistry {
  const providers = new Map<string, TTSProvider>();
  let activeId = config.defaultChannel;

  function registerProvider(p: TTSProvider) {
    providers.set(p.id, p);
    ctx.emit('channel:registered', p);
  }

  function unregisterProvider(id: string) {
    providers.delete(id);
    ctx.emit('channel:unregistered', id);
  }

  function setActive(id: string) {
    if (!providers.has(id)) {
      console.warn(`[ctx.tts] setActive: provider ${id} 未注册，跳过。`);
      return;
    }
    activeId = id;
    ctx.emit('channel:switched', id);
  }

  function getActive(): TTSProvider | undefined {
    return providers.get(activeId);
  }

  function listProviders(): TTSProvider[] {
    return [...providers.values()];
  }

  async function synthesize(text: string, opts: TTSSynthOpts): Promise<TTSResult> {
    const traceId = `tts-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

    // Step 1: before 通知
    ctx.emit('synthesize:before', { traceId, text, opts });

    // Step 2: 文本变换 waterfall —— 让分句插件/敏感词插件能介入
    const processedText = await ctx.waterfall<string>(
      'synthesize:text-transform',
      text
    );

    // Step 3: 确定要用哪个 provider（先尝试 active，失败再用 bail 降级）
    let provider = providers.get(activeId);
    let flags: TTSResult['flags'] = {};

    if (!provider) {
      // active 不存在，触发 bail 降级
      const alt = await ctx.bail<TTSProvider>('fallback:channel');
      if (!alt) throw new Error('没有任何已注册的 TTS provider');
      provider = alt;
      flags.fallbackChannel = true;
    }

    // Step 4: 调用 provider（try 一次，失败再问 bail）
    let result: TTSResult;
    try {
      result = await provider.synthesize(processedText, opts);
    } catch (err) {
      console.warn(`[ctx.tts] provider ${provider.id} 合成失败：`, err);
      const alt = await ctx.bail<TTSProvider>('fallback:channel', { exclude: provider.id });
      if (!alt) throw err; // 没人能接，原始错误抛出
      provider = alt;
      flags.fallbackChannel = true;
      result = await provider.synthesize(processedText, opts);
    }

    // 合并 flags
    result.flags = { ...flags, ...(result.flags ?? {}) };

    // Step 5: 后处理 waterfall —— 流经过 fx 插件链
    // 注意：ReadableStream 在各 fx 节点间传递时需要各自包一层 TransformStream
    // 为简化，fx 节点 process 接收一个 stream、返回一个 stream
    result.stream = await ctx.waterfall<unknown>(
      'synthesize:after',
      result.stream
    );

    result.traceId = traceId;

    // Step 6: done 通知
    ctx.emit('synthesize:done', { traceId, result });
    return result;
  }

  return {
    providers,
    activeId,
    registerProvider,
    unregisterProvider,
    setActive,
    getActive,
    listProviders,
    synthesize
  };
}
