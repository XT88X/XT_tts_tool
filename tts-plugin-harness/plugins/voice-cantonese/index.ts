// 示例插件 3：粤语方言包（voice-pack 类型）
// 注意 type 是 voice-pack 而不是 channel——这就是警惕点 1 的"粒度约束"
// 一个方言包可能服务于多个 channel（Edge TTS / 阿里云 / 腾讯云都可能有粤语音色）
// 它的职责：给 ctx.voices 补充/标记方言分组，以及提供方言特定的分句规则

import type { Service, PluginManifest } from '../../core/types.js';

const manifest: PluginManifest = {
  name: 'org.example.voice-cantonese',
  version: '1.0.0',
  type: 'voice-pack',
  description: '粤语方言包：标记 Edge TTS 返回的 zh-HK 音色为"粤语"分组，并注册粤语特有的分句规则。'
};

export default {
  manifest,
  apply(ctx) {
    // 给 synthesize:text-transform 链注册一条粤语分句规则
    // Edge TTS 的粤语音色对英文缩写/数字串处理不如中文自然，做一次预清洗
    const disposeTransform = ctx.on(
      'synthesize:text-transform',
      async (text: string, next: (v: string) => Promise<string>) => {
        // 粗略清洗：粤语中常见的英文缩写 "OK" "TV" → 加停顿符
        let cleaned = text.replace(/\b(OK|TV|APP|PC|DVD)\b/gi, (m) => `${m}，`);
        return next(cleaned); // 交给下一个 transform 节点
      }
    );

    // 当 ctx.voices 更新时，再额外标注
    const disposeLabel = ctx.on('voices:updated', async ({ channelId }) => {
      const voicesReg = ctx.get<any>('ctx.voices');
      const all = voicesReg?.all?.() ?? [];
      for (const v of all) {
        if (v.lang?.startsWith('zh-HK') && !v.dialect) {
          v.dialect = '粤语';
        }
      }
      ctx.emit('voices:reindexed', { channelId: channelId });
    });

    return [disposeTransform, disposeLabel];
  }
} satisfies Service;
