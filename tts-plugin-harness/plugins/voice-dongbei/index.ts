// 示例插件 4：东北话方言包
// 和 voice-cantonese 同构——说明 voice-pack 插件模板可复用

import type { Service, PluginManifest } from '../../core/types.js';

const manifest: PluginManifest = {
  name: 'org.example.voice-dongbei',
  version: '1.0.0',
  type: 'voice-pack',
  description: '东北话方言包：标记 zh-CN-liaoning 音色为"东北话"分组。'
};

export default {
  manifest,
  apply(ctx) {
    const dispose = ctx.on('voices:updated', async () => {
      const voicesReg = ctx.get<any>('ctx.voices');
      for (const v of voicesReg?.all?.() ?? []) {
        if (v.lang === 'zh-CN-liaoning' && !v.dialect) v.dialect = '东北话';
      }
    });

    // 东北话里一些口语/东北特有用语可以被自动替换成更"地道"的发音提示
    // （这个替换不影响 Edge TTS 的发音，但可以让分句更贴近东北话节奏）
    const disposeTransform = ctx.on(
      'synthesize:text-transform',
      async (text: string, next: (v: string) => Promise<string>) => {
        let cleaned = text
          .replace(/不知道/g, '不知道咋整')
          .replace(/什么/g, '啥')
          .replace(/做什么/g, '干啥呢');
        return next(cleaned);
      }
    );

    return [dispose, disposeTransform];
  }
} satisfies Service;
