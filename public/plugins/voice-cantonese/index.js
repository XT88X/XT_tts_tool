// 小汇语音工具 · 外部插件示例 2：粤语方言包
// 类型 voice-pack —— 在 synthesize:text-transform 事件链上介入
// 选中 zh-HK 粤语音色时，自动在英文缩写（TV、APP、OK 等）后补停顿，发音更自然
//
// 这个插件没有界面：只挂了一个事件处理器，插件卸载时自动取消订阅

export default {
  manifest: {
    name: 'com.xiaohui.sample.voice-cantonese',
    title: '粤语方言包',
    version: '1.0.0',
    type: 'voice-pack',
    author: '小汇示例',
    description: '选用粤语音色时，自动在英文缩写（如 TV、APP、OK）后补停顿，让发音更自然。',
  },

  apply(ctx) {
    // 载荷是 { text, opts }，必须调用 next({ text, opts }) 把处理结果交给下一个处理器
    return ctx.on('synthesize:text-transform', async ({ text, opts }, next) => {
      if (!/^zh-HK/i.test(opts.voiceId || '')) return next({ text, opts });
      const cleaned = text.replace(/\b([A-Z]{2,6})\b(?!\s*[，。！？,.!?])/g, '$1，');
      return next({ text: cleaned, opts });
    });
  },
};
