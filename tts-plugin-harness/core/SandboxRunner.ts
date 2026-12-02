// SandboxRunner —— 前端插件安全隔离（警惕点 3）
// 前端插件运行在浏览器里，不能让用户下载的插件脚本直接 eval 在主页面。
// 提供三档模式：worker（默认推荐） / iframe / direct（仅开发）
//
// 后端插件安全：Node 端默认不做插件沙箱（可按需用 vm2 或子进程 fork），
// 因为后端插件通常是开发者自己写的或内网安装。这里只实现前端。

export type SandboxMode = 'worker' | 'iframe' | 'direct';

const ALLOWED_API = [
  // 插件可以调的主页面 API，超出列表一律拒绝
  'console.log',
  'console.warn',
  'console.error',
  'ctx.register',
  'ctx.get',
  'ctx.has',
  'ctx.on',
  'ctx.emit',
  'ctx.waterfall',
  'ctx.bail',
  'ctx.parallel',
  'ctx.serial'
];

export class SandboxRunner {
  private mode: SandboxMode;

  constructor(mode: SandboxMode) {
    this.mode = mode;
    if (mode === 'direct') {
      console.warn(
        '[Sandbox] mode=direct —— 前端插件将直接 eval 在主页面。仅开发/调试用，生产禁止。'
      );
    }
  }

  async run(pluginCode: string): Promise<unknown> {
    switch (this.mode) {
      case 'worker':
        return this.runInWorker(pluginCode);
      case 'iframe':
        return this.runInIframe(pluginCode);
      case 'direct':
        return this.runDirect(pluginCode);
    }
  }

  /** 模式 1：Worker 隔离 */
  private async runInWorker(code: string): Promise<unknown> {
    // Worker 天然跑在独立 JS 环境，没有 DOM 访问权，没有主线程全局变量访问。
    // 插件只能通过 importScripts 加载允许的库，且仅能通过 postMessage 和主线程通信。
    const workerCode = `
      // 插件被 Worker 加载后的启动模板
      self.__allowedApi__ = ${JSON.stringify(ALLOWED_API)};
      self.addEventListener('message', async (e) => {
        const { code, ctxProxyDesc } = e.data;
        try {
          const fn = new Function('ctx', code);
          // 传进去的 ctx 只是 postMessage 代理
          const result = await fn(self.__ctxProxy__);
          self.postMessage({ __ok__: true, result });
        } catch (err) {
          self.postMessage({ __ok__: false, error: String(err) });
        }
      });
    `;
    // 这里简化：实际实现需要 blob URL + Worker 启动 + postMessage 双向代理
    // 完整实现见 workspace/tts-plugin-harness/frontend-sandbox-example.js
    throw new Error('[Sandbox] Worker 模式：完整实现见 frontend-sandbox-example.js');
  }

  /** 模式 2：iframe 沙箱 */
  private runInIframe(_code: string): Promise<unknown> {
    // <iframe sandbox="allow-scripts"> 可以执行 JS 但不能访问父页面 DOM/cookie/parent
    throw new Error('[Sandbox] iframe 模式：完整实现见 frontend-sandbox-example.js');
  }

  /** 模式 3：直接 eval（仅开发） */
  private runDirect(code: string): Promise<unknown> {
    // 仍然套一层 IIFE，避免污染全局
    // eslint-disable-next-line no-new-func
    const fn = new Function('ctx', `"use strict"; return (${code});`);
    return Promise.resolve(fn({}));
  }
}
