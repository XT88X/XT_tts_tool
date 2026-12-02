# 小汇语音工具 · 插件开发手册

> 版本：1.1.6　｜　更新日期：2026-12-02　｜　适用：小汇语音工具 v1.1.0 及以上
>
> 本手册面向所有想为「小汇语音工具」添加功能的共创者。你不需要改动工具的源码，也不需要重新构建——写一个文件夹，放进去，刷新页面，功能就上线了。
>
> **源码仓库（公开）**：<https://github.com/XT88X/XT_tts_tool>
> **拉取源码**：`git clone https://github.com/XT88X/XT_tts_tool.git`

---

## 目录

1. [认识这套插件体系](#1-认识这套插件体系)
2. [5 分钟上手：写一个能跑的插件](#2-5-分钟上手写一个能跑的插件)
3. [插件结构规范](#3-插件结构规范)
4. [插件能用的 API](#4-插件能用的-api)
5. [事件一览](#5-事件一览)
6. [三类插件的完整示例](#6-三类插件的完整示例)
7. [部署与发布：怎么放进现有工具、怎么无缝衔接](#7-部署与发布怎么放进现有工具怎么无缝衔接)
8. [宿主 API：window.XiaohuiTTS](#8-宿主-apiwindowxiaohuitts)
9. [样式与主题](#9-样式与主题)
10. [约束与安全须知](#10-约束与安全须知)
11. [调试与常见问题](#11-调试与常见问题)
12. [附录：类型定义与发布前检查清单](#12-附录类型定义与发布前检查清单)

---

## 1. 认识这套插件体系

小汇语音工具是一个网页版文本转语音工具。它的核心只保留一个很小的「框架」（Harness），**其余所有能力都是插件**：语音渠道、方言包、音效处理、工具面板……包括默认的 Edge TTS 渠道本身，也是以插件形式接入的。

### 1.1 你能做的 7 种插件

| 类型 `type`     | 做什么                                                                 | 典型例子                              |
| --------------- | ---------------------------------------------------------------------- | ------------------------------------- |
| `channel`       | 接入一家新的语音合成服务（需要后端配合，见 6.3）                        | 阿里云百炼、腾讯云、火山引擎           |
| `voice-pack`    | 在合成前对文本做加工（分句、清洗、方言习惯处理），可按音色区分          | 粤语方言包、东北话方言包               |
| `fx`            | 对合成出来的音频流做后处理                                              | 均衡器、混响、响度标准化               |
| `ui`            | 在页面顶部加一个 Tab 面板，做任何工具                                   | 文本清洗、SSML 预览、批量合成          |
| `storage`       | 提供存储能力                                                            | 本地历史、云端收藏                     |
| `fallback`      | 在主渠道失败时兜底                                                      | 浏览器原生朗读                         |
| `misc`          | 其他                                                                   | 统计、埋点                             |

### 1.2 运行原理（一张图）

```
┌─────────────────────────── 浏览器页面（宿主）───────────────────────────┐
│  页面 UI（语音合成 / 各插件面板）  ←→  ctx.editor（主文本框）              │
│                                                                         │
│  Harness 框架                                                           │
│    PluginLoader  加载内置插件 + 注册表里的外部插件（运行时 import()）     │
│    Context       每个插件拿到一个 ctx，通过它注册能力、订阅事件           │
│    EventBus      插件之间靠事件协作（waterfall / bail / emit）           │
│    核心服务      ctx.tts（合成入口）  ctx.ui（面板）  ctx.editor（文本）  │
└─────────────────────────────────────────────────────────────────────────┘
           │                                      │
   内置插件（随版本发布）                 外部插件（public/plugins/，共创者放进来）
   channel-edge-tts                      text-cleaner、voice-cantonese、你的插件……
   fallback-webspeech
```

三个关键设计，记住它们就理解了整套机制：

- **一切皆服务，通过 ctx 发现**：插件不 import 彼此，而是通过 `ctx.tts`、`ctx.ui` 注册能力、通过事件订阅协作。所以插件之间零耦合，随便加减。
- **注册可逆**：你通过 `ctx` 注册的任何东西（事件订阅、渠道、面板）在插件卸载时**自动清理**，不需要你写清理代码。
- **合成是一条事件链**：点「合成」后，文本依次经过 `text-transform` 链 → 渠道合成 → `after` 链。你想在哪个环节介入，就订阅哪个事件。

---

## 2. 5 分钟上手：写一个能跑的插件

下面做一个「句末补句号」的面板插件：如果文本末尾没有标点，自动补一个，并显示处理记录。

### 第 1 步：建文件夹和 index.js

```
web_tts_tool/
└─ public/
   └─ plugins/
      └─ my-first-plugin/
         └─ index.js        ← 就是这一个文件
```

`index.js` 内容（整段复制即可）：

```js
// public/plugins/my-first-plugin/index.js
export default {
  manifest: {
    name: 'com.yourname.my-first-plugin',   // 全局唯一，建议用 reverse-domain
    title: '我的第一个插件',                  // 显示在 Tab 和插件中心
    version: '1.0.0',                         // 必须是 x.y.z
    type: 'ui',
    author: '你的名字',
    description: '句末没有标点时自动补句号。',
  },

  apply(ctx) {
    return ctx.ui.registerPanel({
      id: 'my-first-plugin',                // 面板 id，全局唯一
      title: '我的第一个插件',
      icon: '句',                            // 可选：Tab 标题前的一个字

      mount(el, host) {
        el.innerHTML = `
          <button id="fix" style="min-height:44px;padding:0 16px;border-radius:12px;
            background:linear-gradient(90deg,#19b5b0,#2dd4bf);color:#040b16;font-weight:600;
            border:0;cursor:pointer">补句号</button>
          <p id="msg" style="margin-top:10px;font-size:13px;color:#8fa9c7"></p>
        `;
        el.querySelector('#fix').addEventListener('click', () => {
          const text = host.editor.getText();
          if (/[。！？!?]$/.test(text.trim())) {
            el.querySelector('#msg').textContent = '句末已经有标点了，不用补。';
            return;
          }
          host.editor.setText(text.trimEnd() + '。');   // 直接写回主文本框
          el.querySelector('#msg').textContent = '已补句号，切回「语音合成」即可合成。';
        });
      },
    });
  },
};
```

### 第 2 步：登记

打开 `public/plugins/registry.json`，加一行：

```json
{
  "plugins": [
    { "id": "text-cleaner",       "entry": "/plugins/text-cleaner/index.js",       "enabled": true },
    { "id": "voice-cantonese",    "entry": "/plugins/voice-cantonese/index.js",    "enabled": true },
    { "id": "my-first-plugin",    "entry": "/plugins/my-first-plugin/index.js",    "enabled": true }
  ]
}
```

### 第 3 步：刷新页面

**不需要重新 build**。刷新浏览器后：

- 页面顶部 Tab 栏多了「句 我的第一个插件」
- 点右上角「插件中心」，能看到它显示为「外部 · 运行中」

如果没出现，按 `F12` 看控制台，`[Loader]` 开头的日志会告诉你原因（见[第 11 节](#11-调试与常见问题)）。

---

## 3. 插件结构规范

### 3.1 文件要求

- 一个插件 = `public/plugins/<文件夹>/index.js`，**原生 ES 模块**，`export default { manifest, apply }`
- 文件不经过打包器，由浏览器在运行时直接 `import()`。所以：
  - 必须单文件自包含（样式、逻辑都写在里面）
  - 不能写 `import xxx from 'react'` 这类裸模块导入——没有打包器帮你解析
  - 需要依赖库的话，把代码内联进来，或者从 CDN `import()`（库本身要以 ES 模块形式提供）
- 推荐带一份自己的 `README.md` 和 `CHANGELOG.md`，方便别人接手

### 3.2 manifest 字段（加载时逐项校验）

| 字段          | 必填 | 规则                                                                |
| ------------- | ---- | ------------------------------------------------------------------- |
| `name`        | 是   | 全局唯一。字母、数字、点、连字符。建议 `com.组织.插件名`             |
| `version`     | 是   | 必须是 `x.y.z` 语义化版本                                            |
| `type`        | 是   | `channel` `voice-pack` `fx` `ui` `storage` `fallback` `misc` 之一   |
| `title`       | 否   | 展示名，不填显示 `name`                                              |
| `description` | 否   | 一句话说明，显示在插件中心                                            |
| `author`      | 否   | 作者                                                                |
| `inject`      | 否   | 依赖的其他插件的 `name` 数组。依赖未加载时，本插件加载失败并提示原因 |

### 3.3 生命周期

```js
apply(ctx) {
  // 挂载时调用一次。在这里注册能力、订阅事件。
  // 返回值：可以不返回；也可以返回一个函数（或数组），卸载时自动调用
  const timer = setInterval(() => { /* ... */ }, 1000);
  return () => clearInterval(timer);
}
```

- 你通过 `ctx.on`、`ctx.tts.registerProvider`、`ctx.ui.registerPanel` 注册的东西**已经自动可逆**，不用再手动返回
- 自己创建的资源（定时器、DOM、WebSocket）请 `return` 一个清理函数，或用 `ctx.effect(fn)` 登记

---

## 4. 插件能用的 API

`apply(ctx)` 拿到的 `ctx` 对象：

### 4.1 `ctx.tts` —— 语音能力

| 方法 / 属性                                   | 说明                                                                  |
| --------------------------------------------- | --------------------------------------------------------------------- |
| `ctx.tts.registerProvider(provider)`          | 注册一个语音渠道，返回 disposer                                       |
| `ctx.tts.mergeVoices(list, channelId)`        | 登记某渠道的音色列表（`{ voices: VoiceItem[] }`），返回 disposer       |
| `ctx.tts.listProviders()`                     | 当前所有渠道                                                          |
| `ctx.tts.getActive()` / `ctx.tts.setActive()` | 读取 / 切换当前渠道                                                   |
| `ctx.tts.allVoices()`                         | 所有已登记音色                                                        |
| `ctx.tts.synthesize(text, opts)`              | 走完整事件链做一次合成，返回 `{ stream, flags, traceId }`             |

`provider` 对象的形状：

```ts
{
  id: string;                 // 渠道 id，如 'aliyun'
  label: string;              // 显示名
  pricing: 'free' | 'pay-per-char' | 'custom';
  synthesize(text: string, opts: TTSSynthOpts): Promise<TTSResult>;   // 返回音频流
  listVoices(): Promise<VoiceList>;
}
```

### 4.2 `ctx.ui` —— 界面扩展

```js
ctx.ui.registerPanel({
  id: 'unique-id',        // 全局唯一
  title: 'Tab 标题',
  icon: '字',             // 可选
  mount(el, host) { /* 把 UI 挂到 el 上；host 是宿主 API，见第 8 节 */ },
  unmount(el) { /* 可选：清理定时器、取消订阅 */ },
});
```

面板用**原生 DOM** 挂载，不依赖 React。Tab 切换到别处时面板会被卸载，切回来重新 `mount`，所以 `mount` 要轻量、可重复调用。

### 4.3 事件方法

| 方法                                                | 说明                                                         |
| --------------------------------------------------- | ------------------------------------------------------------ |
| `ctx.on(event, handler, opts?)`                     | 订阅事件，返回 disposer（自动登记）                          |
| `ctx.once(event, handler)`                          | 只触发一次                                                   |
| `ctx.emit(event, payload)`                          | 广播一个事件，不等结果                                       |
| `ctx.waterfall(event, initial, timeoutMs?)`         | 串联所有处理器，前一个的结果作为后一个的输入，返回最终结果   |
| `ctx.bail(event, payload)`                          | 依次询问，第一个返回非 `undefined` 的结果立即生效并停止      |
| `ctx.effect(fn)`                                    | 登记一个卸载时执行的清理函数                                 |

### 4.4 其他

| 属性 / 方法            | 说明                                                     |
| ---------------------- | -------------------------------------------------------- |
| `ctx.self`             | 本插件的 manifest                                        |
| `ctx.harnessVersion`   | 框架版本                                                 |
| `ctx.get(key)` / `ctx.register(key, impl)` | 底层服务注册表（一般用不到，门面已够用）          |

---

## 5. 事件一览

### 5.1 合成事件链（点「合成并播放」时依次发生）

```
synthesize:before  →  synthesize:text-transform  →  渠道.synthesize()  →  synthesize:after  →  synthesize:done
   (emit)                  (waterfall)                                        (waterfall)             (emit)
```

| 事件                           | 模式          | 载荷                                       | 什么时候用                                   |
| ------------------------------ | ------------- | ------------------------------------------ | -------------------------------------------- |
| `synthesize:before`            | emit          | `{ traceId, text, opts }`                  | 合成开始，做埋点、锁定 UI                    |
| `synthesize:text-transform`    | **waterfall** | `{ text, opts }`                           | **方言包在这里改文本**（见 6.2）              |
| `fallback:channel`             | **bail**      | `{ exclude }`（出错的渠道 id）             | 主渠道失败，返回一个 provider 接手           |
| `synthesize:after`             | **waterfall** | 音频流 `ReadableStream`                    | **fx 在这里处理音频**                         |
| `synthesize:done`              | emit          | `{ traceId, result }`                      | 合成完成，记录历史、统计                     |

waterfall 处理器的写法（**必须调用 `next`**，否则链条在你这里断掉）：

```js
ctx.on('synthesize:text-transform', async ({ text, opts }, next) => {
  const changed = text.replace(/啥/g, '什么');
  return next({ text: changed, opts });
});
```

### 5.2 其他事件

| 事件                | 载荷                           | 触发时机                 |
| ------------------- | ------------------------------ | ------------------------ |
| `voices:updated`    | `{ channelId, count }`         | 音色列表变化              |
| `channel:registered` / `channel:unregistered` / `channel:switched` | provider 或 id | 渠道增减、切换 |
| `ui:panels-changed` | `{ action: 'add' \| 'remove', id }` | 面板增减          |
| `plugins:changed`   | `{ action, name? }`            | 插件加载、卸载、失败      |

---

## 6. 三类插件的完整示例

### 6.1 面板型（`ui`）：文本清洗

这是随工具一起发布的示例，源码在 `public/plugins/text-cleaner/index.js`。它演示了：原生 DOM 面板、自带样式、通过 `host.editor` 读写主文本框、订阅文本变化刷新统计。核心片段：

```js
mount(el, host) {
  // ... 渲染 DOM ...
  // subscribe 会立即回调一次当前文本
  unsub = host.editor.subscribe((text) => { /* 更新字数统计 */ });
  el.querySelector('[data-act="spaces"]').addEventListener('click', () => {
    host.editor.setText(removeExtraSpaces(host.editor.getText()));  // 写回主文本框
  });
},
unmount(el) { unsub?.(); el.innerHTML = ''; },
```

### 6.2 方言包（`voice-pack`）：粤语方言包

源码在 `public/plugins/voice-cantonese/index.js`。没有界面，只在事件链上挂一个处理器，并且**根据音色决定是否介入**：

```js
export default {
  manifest: { name: 'com.xiaohui.sample.voice-cantonese', title: '粤语方言包', version: '1.0.0', type: 'voice-pack' },
  apply(ctx) {
    return ctx.on('synthesize:text-transform', async ({ text, opts }, next) => {
      if (!/^zh-HK/i.test(opts.voiceId || '')) return next({ text, opts });   // 非粤语音色，原样放行
      const cleaned = text.replace(/\b([A-Z]{2,6})\b(?!\s*[，。！？,.!?])/g, '$1，'); // 英文缩写后补停顿
      return next({ text: cleaned, opts });
    });
  },
};
```

`opts` 里有 `voiceId / pitch / rate / volume`，你可以按音色、语速做任意分支。

### 6.3 渠道型（`channel`）：接入一家新的语音服务

渠道插件 = 前端 provider + 后端代理路由。**后端部分需要维护者配合**在 `server.js` 加路由，前端部分你照下面写即可。

**后端约定**（两个接口，均为同源 `/api/tts/<渠道id>/...`，密钥只存后端）：

| 接口                                   | 入参（JSON）                                             | 返回                                   |
| -------------------------------------- | -------------------------------------------------------- | -------------------------------------- |
| `GET /api/tts/<id>/voices`             | —                                                        | `{ voices: [{ id, display, gender, lang, dialect? }] }` |
| `POST /api/tts/<id>/synthesize`        | `{ text, voiceId, pitch, rate, volume }`                 | `audio/mpeg` 流式字节                   |

参数范围：`pitch` 半音 ±4，`rate` 0.5～2.0，`volume` 0～1。

```js
// public/plugins/channel-mytts/index.js
const BASE = '/api/tts/mytts';

export default {
  manifest: { name: 'com.yourname.channel-mytts', title: '我的语音渠道', version: '1.0.0', type: 'channel' },

  async apply(ctx) {
    const provider = {
      id: 'mytts',
      label: '我的语音渠道',
      pricing: 'pay-per-char',

      async listVoices() {
        const r = await fetch(`${BASE}/voices`);
        if (!r.ok) throw new Error(`音色列表请求失败: ${r.status}`);
        return r.json();
      },

      async synthesize(text, opts) {
        const r = await fetch(`${BASE}/synthesize`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, voiceId: opts.voiceId, pitch: opts.pitch, rate: opts.rate, volume: opts.volume }),
        });
        if (!r.ok) throw new Error(`合成失败: ${r.status} ${await r.text()}`);
        return { stream: r.body, durationSec: 0 };   // r.body 就是 ReadableStream
      },
    };

    ctx.tts.registerProvider(provider);                  // 卸载时自动注销
    const voices = await provider.listVoices();
    ctx.tts.mergeVoices(voices, provider.id);            // 卸载时自动移除
  },
};
```

### 6.4 音效型（`fx`）：处理音频流

`synthesize:after` 的载荷是 `ReadableStream<Uint8Array>`。你可以用 Web Audio API 解码、加效果、再编码回流。注意 MP3 编解码需要自带库（如 lamejs），且整条链有 8 秒超时——长文本请分片处理或直接跳过。

```js
ctx.on('synthesize:after', async (stream, next) => {
  // 示例：不做处理，仅统计字节数后放行
  const [a, b] = stream.tee();
  countBytes(a);          // 自己消费一份做统计
  return next(b);         // 另一份继续往下走
});
```

---

## 7. 部署与发布：怎么放进现有工具、怎么无缝衔接

### 7.1 本地开发（推荐）

1. 把插件文件夹放进 `web_tts_tool/public/plugins/`
2. 在 `public/plugins/registry.json` 登记（或把 `enabled` 设为 `false` 暂时停用）
3. 刷新浏览器——**立即生效，不用改框架源码，不用重新 build**
4. 改了 `index.js` 再刷新即可，加载时自动带时间戳，不会命中旧缓存

### 7.2 开发者模式：不落盘试一下

插件中心底部的输入框，粘贴任意 ES 模块 URL，点「加载」。适合在本地文件还没放进项目时快速验证。刷新页面后失效（因为没有登记）。

### 7.3 验证是否无缝衔接

一个插件算"无缝"的标志：

- [ ] 刷新后出现在 Tab 栏 / 插件中心，状态为「运行中」
- [ ] 在插件中心点「卸载」后，它注册的面板、事件订阅、渠道**全部消失**，页面无报错
- [ ] 不需要改 `src/` 下的任何文件
- [ ] `pnpm run build` 后，`dist/plugins/` 里有你的插件（`public/` 会原样复制）

### 7.4 打包与分发

```
my-plugin/
├─ index.js
├─ README.md       ← 做什么、怎么用
└─ CHANGELOG.md    ← 每次改动记一条：版本、日期、原因、内容
```

打成 zip 发给维护者，或直接提 PR 到项目的 `public/plugins/`。也可以托管在任意静态服务器 / CDN，然后在 `registry.json` 里写完整 URL（需要对方服务器允许 CORS）。

### 7.5 版本号规则

- 每完成一个功能或修复一个问题，版本号 +0.0.1；新增向后兼容的功能 +0.1.0；不兼容的改动 +1.0.0
- `manifest.version`、`README`、`CHANGELOG` 三处保持一致

### 7.6 从 GitHub 拉取源码 / 提交你的插件

源码仓库（公开）：<https://github.com/XT88X/XT_tts_tool>

```bash
# 1. 克隆源码
git clone https://github.com/XT88X/XT_tts_tool.git
cd XT_tts_tool

# 2. 安装依赖（需要 Node.js 18+ 与 pnpm）
pnpm install

# 3. 启动本地开发：后端 5001，前端 5174
node server.js      # 终端 A：后端 API
pnpm run dev        # 终端 B：前端
# Windows 也可以直接双击项目根目录的 start-dev.bat

# 4. 新建插件
mkdir public/plugins/my-plugin
# 编写 public/plugins/my-plugin/index.js，并在 public/plugins/registry.json 里登记

# 5. 提交并发起 PR
git checkout -b plugin/my-plugin
git add public/plugins/my-plugin public/plugins/registry.json
git commit -m "feat(plugin): 新增 my-plugin"
git push origin plugin/my-plugin
```

推送后在 GitHub 上对该分支发起 Pull Request，说明插件用途与使用方式即可。

提交前请确认：

- 插件目录内**不包含** `node_modules`、构建产物和任何密钥
- `manifest.version` 与插件自己的 README / CHANGELOG 一致
- 卸载插件后不留残余（面板、事件、渠道都能自动清理）

---

## 8. 宿主 API：window.XiaohuiTTS

面板的 `mount(el, host)` 里的 `host`，同时挂在 `window.XiaohuiTTS` 上（控制台可直接调试）。

| 成员                       | 说明                                                         |
| -------------------------- | ------------------------------------------------------------ |
| `host.version`             | 工具版本，如 `'1.1.0'`                                        |
| `host.harnessVersion`      | 框架版本                                                     |
| `host.editor.getText()`    | 读取主文本框内容                                              |
| `host.editor.setText(t)`   | 写入主文本框（会自动截断到 5000 字）                          |
| `host.editor.subscribe(cb)`| 订阅主文本变化，立即回调一次，返回取消函数                   |
| `host.tts`                 | 与 `ctx.tts` 相同的门面                                       |
| `host.listPlugins()`       | 所有插件信息（含加载失败的）                                  |
| `host.loadPlugin(url)`     | 运行时加载一个外部插件                                        |
| `host.unloadPlugin(name)`  | 卸载外部插件（内置插件不可卸载）                              |
| `host.on(event, handler)`  | 订阅 harness 事件，返回取消函数                               |

---

## 9. 样式与主题

工具整体是深色科技风（海军蓝底 + 青绿强调）。面板请**自带样式**（写在 `index.js` 的字符串里，`mount` 时插入 `<style>`，`unmount` 时移除），并优先使用宿主暴露的 CSS 变量，这样自动跟主题一致：

| 变量            | 用途       | 值                              |
| --------------- | ---------- | ------------------------------- |
| `--xh-bg`       | 页面底色   | `#040b16`                       |
| `--xh-card`     | 卡片背景   | `rgba(11,42,74,.45)`            |
| `--xh-border`   | 描边       | `rgba(94,234,212,.16)`          |
| `--xh-text`     | 主文字     | `#e6f7f7`                       |
| `--xh-muted`    | 次要文字   | `#8fa9c7`                       |
| `--xh-accent`   | 强调色     | `#2dd4bf`                       |
| `--xh-accent-2` | 渐变起点   | `#19b5b0`                       |
| `--xh-danger`   | 错误色     | `#fb7185`                       |

移动端适配要点：

- 可点元素最小 **44px** 高
- 输入框字号 **≥16px**（否则 iOS Safari 聚焦时会放大页面）
- 用 `flex-wrap` / `grid auto-fit`，不要写死宽度
- 页面底部有固定操作栏，内容区留出约 120px 的下边距

---

## 10. 约束与安全须知

**请务必阅读，这关系到所有用户的数据安全。**

- 外部插件运行在**主线程**，与页面同源、同权限：能读写 localStorage、能发请求、能操作 DOM。**只安装来源可信的插件**。当前版本没有沙箱隔离（在路线图中）。
- 不要覆盖 `window.XiaohuiTTS`，不要修改其他插件注册的渠道 / 面板，不要拦截不属于你的事件。
- 框架限制（防止插件拖垮整条合成链）：
  - 单个事件处理器 **8 秒**超时，超时视为失败
  - 单条 waterfall 链最多 **5** 个处理器，超出的会被跳过并在控制台告警
  - 合成文本最长 **5000** 字
- 不要把 API Key 写进插件——密钥只应存在于后端 `.env`。
- 不要收集或外传用户输入的文本。

---

## 11. 调试与常见问题

打开浏览器控制台（F12），所有框架日志都以 `[Loader]`、`[Harness]`、`[ctx.*]` 开头。加载成功会打印 `[Loader] ✔ <name>@<version> (<type>, external)`。

| 现象                                        | 原因与处理                                                                                     |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Tab 没出现，插件中心显示「加载失败」        | 点开错误信息。常见：`manifest.version 必须是 x.y.z`、`type 必须是 …`、`面板 id 重复`、`依赖未就绪` |
| 控制台报 `Failed to fetch dynamically imported module` | 路径写错，或文件有语法错误。直接在浏览器打开 `/plugins/xxx/index.js` 看能否访问、报什么错 |
| 控制台报 CORS 错误                          | 从其他域名加载时，对方服务器需返回 `Access-Control-Allow-Origin`                               |
| 改了代码但没变化                            | 刷新页面。加载时已自动带时间戳，一般不是缓存问题；确认改的是 `registry.json` 指向的那个文件 |
| 面板里 `host.editor.setText` 后主文本框没变 | 确认是通过 `host.editor`（或 `ctx.editor`）写，而不是直接操作 textarea DOM                       |
| 事件处理器没生效                            | 确认事件名拼写，确认 waterfall 处理器里调用了 `next(...)`                                       |
| 插件卸载后功能还在                          | 你有资源没通过 `ctx` 登记。把定时器、DOM 事件用 `return () => {}` 或 `ctx.effect` 登记         |

快速自测：在控制台输入 `XiaohuiTTS.listPlugins()`，应能看到你的插件且 `status: 'ready'`。

---

## 12. 附录：类型定义与发布前检查清单

### 12.1 类型定义

如果你的插件用 TypeScript 编写后再编译成单文件 JS，可以把下面内容存为 `xiaohui-plugin.d.ts` 引用。

```ts
export type PluginType = 'channel' | 'voice-pack' | 'fx' | 'storage' | 'fallback' | 'ui' | 'misc';

export interface PluginManifest {
  name: string;
  version: string;
  type: PluginType;
  title?: string;
  description?: string;
  author?: string;
  inject?: string[];
}

export interface TTSSynthOpts { voiceId: string; pitch: number; rate: number; volume: number; format?: 'mp3' | 'wav' | 'opus' }
export interface VoiceItem { id: string; name: string; display: string; gender: 'male' | 'female' | 'unknown'; lang: string; dialect?: string; channelId: string }
export interface VoiceList { voices: VoiceItem[]; version?: string; cached?: boolean }
export interface TTSResult { stream: ReadableStream<Uint8Array>; durationSec: number; flags?: Record<string, boolean | undefined>; traceId?: string }
export interface TTSProvider { id: string; label: string; pricing: 'free' | 'pay-per-char' | 'custom'; synthesize(text: string, opts: TTSSynthOpts): Promise<TTSResult>; listVoices(): Promise<VoiceList> }
export interface TextTransformInput { text: string; opts: TTSSynthOpts }

export interface PanelDef { id: string; title: string; icon?: string; mount(el: HTMLElement, host: HostApi): void | Promise<void>; unmount?(el: HTMLElement): void }
export interface EditorApi { getText(): string; setText(text: string): void; subscribe(cb: (text: string) => void): () => void }

export interface TTSFacade {
  registerProvider(p: TTSProvider): () => void;
  mergeVoices(list: VoiceList, channelId: string): () => void;
  listProviders(): TTSProvider[];
  getActive(): TTSProvider | undefined;
  setActive(id: string): void;
  allVoices(): VoiceItem[];
  synthesize(text: string, opts: TTSSynthOpts): Promise<TTSResult>;
}
export interface UIFacade { registerPanel(p: PanelDef): () => void }

export interface HostApi {
  version: string;
  harnessVersion: string;
  tts: TTSFacade;
  editor: EditorApi;
  listPlugins(): PluginInfo[];
  loadPlugin(entry: string): Promise<PluginInfo>;
  unloadPlugin(name: string): Promise<void>;
  on(event: string, handler: (...args: unknown[]) => unknown): () => void;
}
export interface PluginInfo { name: string; title: string; version: string; type: PluginType; description?: string; author?: string; source: 'builtin' | 'external'; entry?: string; status: 'ready' | 'error'; error?: string }

export interface Context {
  self: PluginManifest;
  harnessVersion: string;
  readonly tts: TTSFacade;
  readonly ui: UIFacade;
  on(event: string, handler: (...args: unknown[]) => unknown): () => void;
  once(event: string, handler: (...args: unknown[]) => unknown): () => void;
  emit(event: string, payload?: unknown): void;
  waterfall<T>(event: string, initial: T, timeoutMs?: number): Promise<T>;
  bail<T>(event: string, payload?: unknown): Promise<T | undefined>;
  effect(fn: () => void): void;
}

export interface Plugin { manifest: PluginManifest; apply(ctx: Context): (() => void) | (() => void)[] | void }
```

### 12.2 发布前检查清单

- [ ] `manifest` 五项必填字段正确，`version` 是 `x.y.z`
- [ ] `name`、面板 `id` 全局唯一
- [ ] 单文件、无裸模块导入
- [ ] 自带样式，使用 `--xh-*` 变量；移动端可点元素 ≥ 44px
- [ ] 卸载后无残留：面板消失、事件不再触发、控制台无报错
- [ ] 没有 API Key、没有收集用户数据
- [ ] 附 `README.md` 与 `CHANGELOG.md`
- [ ] 在 `registry.json` 登记并刷新验证通过

---

有任何问题，欢迎在项目议题中讨论，或联系维护者。期待你的插件。
