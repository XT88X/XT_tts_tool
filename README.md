# 小汇语音工具 · XT_tts_tool

一个网页版实时文本转语音（TTS）工具，支持普通话、粤语、东北话、陕西话、台湾国语，可调音色、音调、语速、音量。

**在线使用**：<https://37n3vp6rcga2fwnnito.traesite.cn>

核心只保留一个很小的框架（Harness），其余能力全部插件化：语音渠道、方言包、音效处理、工具面板都是插件。新增功能通常不需要改动框架源码。

## 功能

- 14 个中文音色（8 女声 / 6 男声），覆盖 5 种方言
- 流式合成，边合成边播放；支持下载 MP3
- 音调（±4 半音）、语速（0.5×~2.0×）、音量调节
- 插件中心：加载 / 卸载插件，支持从 URL 即时加载
- 移动端适配

## 技术栈

- 前端：Vite + React + TypeScript + Tailwind CSS
- 后端：Node.js + [msedge-tts](https://www.npmjs.com/package/msedge-tts)（纯 Node，直连微软朗读接口，无需 Python）
- 插件框架：Cordis-lite（自研，约 800 行），5 种事件派发 + 依赖拓扑排序 + 生命周期清理

## 快速开始

需要 Node.js 18+ 与 pnpm。

```bash
git clone https://github.com/XT88X/XT_tts_tool.git
cd XT_tts_tool
pnpm install

node server.js      # 终端 A：后端 API，监听 5001
pnpm run dev        # 终端 B：前端，监听 5174
```

打开 <http://localhost:5174/>。Windows 下也可以直接双击 `start-dev.bat`。

## 开发插件

完整手册见 [`public/docs/xiaohui-plugin-handbook.md`](public/docs/xiaohui-plugin-handbook.md)，也可以在网页里点「开发手册」直接下载。

最小插件：

```
public/plugins/my-plugin/index.js
```

```js
export default {
  manifest: {
    id: 'my-plugin',
    name: '我的插件',
    version: '1.0.0',
    type: 'ui',
    description: '做什么用'
  },
  apply(ctx) {
    // 注册能力，卸载时自动清理
  }
}
```

然后在 `public/plugins/registry.json` 登记，刷新页面即生效。

示例插件见 `public/plugins/text-cleaner/`（面板型）与 `public/plugins/voice-cantonese/`（方言包）。

## 目录结构

```
src/harness/            插件框架（Context / EventBus / PluginLoader / SandboxRunner）
src/harness/core-services/  核心 Service（tts 注册中心）
src/harness/plugins/    内置插件（Edge TTS 渠道、Web Speech 降级）
src/pages/TTSPage.tsx   主界面
public/plugins/         外部插件目录 + registry.json
public/docs/            插件开发手册
server.js               后端 API（音色列表 / 流式合成）
```

## 变更记录

见 [变更记录.md](变更记录.md)。

## 许可证

[MIT](LICENSE) © 2026 XT88X

