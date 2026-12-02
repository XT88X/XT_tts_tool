// 示例插件 5：FX 后处理 - 简易均衡器
// type=fx，挂在 ctx.fx 注册中心，并在 synthesize:after waterfall 上注册 transform 节点
//
// 警惕点 2 在此验证：后处理链越长，开销越大。框架限制 maxWaterfallDepth=5，
// 这里一个 FX 节点就是 after 链里的一个 listener；如果加了 EQ + Reverb + Normalize
// 三个，链长就是 3，还在限制内。再加两个就会触发超限告警。

import type { Service, PluginManifest, FXParamDef } from '../../core/types.js';

const manifest: PluginManifest = {
  name: 'org.example.fx-eq',
  version: '1.0.0',
  type: 'fx',
  description: '三频段简易均衡器（低频 / 中频 / 高频增益）。'
};

const params: FXParamDef[] = [
  { name: 'low',   label: '低频增益 (dB)',  type: 'slider', default: 0,  min: -12, max: 12, step: 1 },
  { name: 'mid',   label: '中频增益 (dB)',  type: 'slider', default: 0,  min: -12, max: 12, step: 1 },
  { name: 'high',  label: '高频增益 (dB)',  type: 'slider', default: 0,  min: -12, max: 12, step: 1 }
];

export default {
  manifest,
  apply(ctx) {
    // 注册到 ctx.fx 注册中心，UI 层可以枚举所有 fx 节点并显示参数
    const fxReg = ctx.get<any>('ctx.fx');
    fxReg?.register({
      id: 'eq-3band',
      label: '三频段均衡器',
      params,
      async process(stream: unknown, paramGetter: { getParam: (n: string) => unknown }) {
        const low = Number(paramGetter.getParam('low'));
        const mid = Number(paramGetter.getParam('mid'));
        const high = Number(paramGetter.getParam('high'));
        // 真实实现用 Web Audio API 的 BiquadFilterNode；此处示意：
        // ReadableStream 在浏览器端被包一层 TransformStream，把每帧音频样本做 DSP。
        // 生产代码参考 MDN Web Audio / AudioWorklet。
        console.log(`[fx-eq] 应用 EQ: low=${low}dB mid=${mid}dB high=${high}dB`);
        return stream; // 示意：原样返回。真实实现会变换
      }
    });

    // 同时在 after 链上注册 listener——让它成为合成流程的一部分
    const dispose = ctx.on(
      'synthesize:after',
      async (stream: unknown, next: (v: unknown) => Promise<unknown>) => {
        const fx = fxReg?.nodes?.get?.('eq-3band');
        if (!fx) return next(stream);
        // paramGetter 从某个用户偏好存储里取（localStorage / ctx.storage），此处简化
        const paramGetter = { getParam: (n: string) => 0 };
        const processed = await fx.process(stream, paramGetter);
        return next(processed);
      }
    );

    return () => {
      dispose();
      fxReg?.unregister?.('eq-3band');
    };
  }
} satisfies Service;
