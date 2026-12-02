# tts-plugin-harness

借鉴 DeepSeek Harness / Cordis 的「一切皆插件」思想，做的一个极简版「网页 TTS 工具」的插件化架构骨架。

**目标**：框架只保留约 8 个文件，渠道、音色包、后处理、存储、降级全走插件。新接一家云 TTS 服务 → 丢一个插件文件夹进去，框架一行代码不改。

---

## 目录结构

```
tts-plugin-harness/
├── core/                        # Cordis-lite 核心框架（≈ 8 个文件，框架本体）
│   ├── types.ts                 # 所有接口
│   ├── EventBus.ts              # 五种派发模式：emit / waterfall / bail / parallel / serial
│   ├── Context.ts               # ctx 实现 + effect 追踪（可逆注册）
│   ├── PluginLoader.ts          # 扫描加载 + Kahn 拓扑排序 + 循环依赖检测
│   └── SandboxRunner.ts         # 前端插件安全隔离：worker / iframe / direct 三档
│
├── core-services/               # 框架内置核心 Service（警惕点 1：基础核心不做成插件）
│   ├── tts.ts                   # ctx.tts —— 合成统一入口 + 6 步事件链
│   ├── voices.ts                # ctx.voices —— 音色注册/发现
│   └── fx.ts                    # ctx.fx —— 后处理注册中心
│
├── plugins/                     # 全部可插拔能力（警惕点 1：粒度只能是这 6 种 type）
│   ├── channel-edge-tts/        # 真实渠道：微软 Edge TTS（免费、含方言）
│   ├── channel-mock/            # 受控降级：仅在全部真实渠道挂掉时启用（经验 100017027）
│   ├── voice-cantonese/         # 方言包：粤语分句 + 分组标记
│   ├── voice-dongbei/           # 方言包：东北话分句 + 分组标记
│   ├── fx-eq/                   # 后处理：三频段均衡器
│   └── fallback-webspeech/      # 降级渠道：Web Speech API 全套无声根因收敛（经验 1108699）
│
├── backend/                     # Node Express 后端代理
│   └── server.ts                # 同源 /api/tts/* 端点，前端零跨协议直连（经验 100025203）
│
└── plugins.json                 # 清单规范（版本 / 依赖 / 事件链上限 / 安全模式 / 默认渠道）
```

---

## 警惕点处理（代码级证据）

### 警惕点 1：粒度别拆太细

**问题**：音调/语速/音量如果各自做插件，会让事件链碎片化，框架需要处理跨插件参数传递，复杂度爆炸。

**处理**：
- `core/types.ts` 中 `PluginType` 枚举只允许 6 种：`channel | voice-pack | fx | storage | fallback | misc`
- 基础参数（pitch / rate / volume）直接放在 `TTSSynthOpts` 里，由调用方（ctx.tts.synthesize）统一传给 provider，不经过事件链
- `plugins.json` 有字段说明，`PluginLoader.loadAll` 拒绝加载 type 不匹配的插件

### 警惕点 2：事件链开销

**问题**：每多一层 `waterfall` 就是一次异步回调。如果后处理泛滥（比如加 8 个 EQ + 混响 + 反混响 + 压限器），首字延迟从 1s 变成 3s。

**处理**：
- `plugins.json` 配置 `limits.maxWaterfallDepth = 5`，`EventBus.waterfall` 里硬卡超限
- 超限 handler 被跳过并在控制台打 `⚠️ 超限` 告警
- 每个 handler 有独立 `limits.handlerTimeoutMs = 8000` 超时
- PluginLoader 启动后打印「事件链诊断」，列出常见事件的监听器数量，超限红色告警
- 参考 `core/EventBus.ts` 第 55~70 行和 `core/PluginLoader.ts` 的 `printDiagnostics()`

### 警惕点 3：前端插件安全边界

**问题**：用户下载的插件脚本如果直接 eval 在主页面，可以偷 cookie、读 localStorage、劫持任何 fetch。

**处理**：
- `core/SandboxRunner.ts` 三档模式：`worker`（默认）/ `iframe` / `direct`（仅开发）
- `plugins.json` 强制 `frontendSandbox: worker`
- Worker 天然没有 DOM 访问权、没有主线程全局变量访问，只能通过 postMessage 和白名单 API 通信
- direct 模式硬打告警，生产禁止

---

## 三条经验内化（代码级证据）

### 经验 1108699：Web Speech API 无声根因收敛

**在 `plugins/fallback-webspeech/index.ts` 中：**

| 根因 | 处理 |
|------|------|
| voice 实际不可用却不抛错 | `pickVoice()` 实现 4 级 fallback 链：manifest → zh-default → 任意中文 → langs 近似匹配 → voices[0] |
| 极短文本 200ms 内 onstart→onend 无声 | `speakWithFallback` 的「播放超时保护」：检测到这种情况自动换 voice 重试一次（仅限一次） |
| 音量被设为 0 | utterance.volume **显式 = 1**，完全忽略外部传入值 |
| voices 列表还没 ready | 等 voiceschanged 事件，超时 500ms |
| 连续 cancel 破坏队列 | cancel 后留 50ms microtask 再 speak |
| 诊断 | 所有 onstart / onend / voice.name / rate / pitch / volume 全部 console.log 打点 |

### 经验 100017027：受控 mock 不是随机替代

**在 `plugins/channel-mock/index.ts` 中：**

- **明确条件触发**：bail `fallback:channel` 里先调用所有真实渠道的 `listVoices()` 检测可用性，**只有全部失败才返回自己**；否则返回 undefined（bail 未命中）
- **输出与输入绑定**：用 FNV-1a 32-bit 确定性 hash 对 `text + voiceId + pitch + rate + volume` 做 hash，再用 LCG PRNG 从 hash 种子生成白噪声——同一个输入永远产出同一段音频
- **显式标记**：返回结果带 `flags.mock = true`，前端可以在 UI 层弹"当前为离线演示模式"提示
- **后端兜底 mock**：`backend/server.ts` 里 `ALLOW_MOCK=true` 环境变量显式开启，edge-tts spawn 失败时才启用

### 经验 100025203：跨协议收敛到后端

**在 `plugins/channel-edge-tts/index.ts` 和 `backend/server.ts` 中：**

- 插件只声明 `endpoint: '/api/tts/edge-tts'`（相对同源路径）
- 前端 fetch 的 URL 永远是 `<当前域名>/api/tts/edge-tts/synthesize`——HTTPS 页面下也是 HTTPS 同源，**不会触发 Mixed Content**
- 后端 `server.ts` 用 Node `spawn('edge-tts')` 走 Windows 进程（内网本地，HTTP），完全由后端承担跨协议
- 外部云服务（阿里云/腾讯云/火山引擎）接入时同样走 `/api/tts/<channel>/synthesize`，前端不出现任何外部 URL

---

## Cordis-lite 核心实现对照

| Cordis 思想 | 本仓库实现 |
|-------------|-----------|
| 插件 = Service（`inject` + `apply(ctx)`） | `core/types.ts` 的 `Service` 接口 + 所有 `plugins/*/index.ts` 导出 `{ manifest, apply }` |
| Context = 服务仓库，Service 占用 `ctx.<key>` | `core/Context.ts` + `ctx.register('ctx.tts.provider', ...)` 命名约定校验 |
| `inject` 自动排序（不用手动 boot 顺序） | `core/PluginLoader.ts` 的 Kahn 拓扑排序 + 循环依赖检测 |
| Typed Events，五种派发模式 | `core/EventBus.ts`（emit / waterfall / bail / parallel / serial） |
| 注册可逆（disposer / effect） | 每个 plugin 的 `apply()` 返回 disposer；Context.on / effect 自动收集 |

---

## 运行方式（最小可跑）

### 后端

```bash
# Windows（PowerShell）
pip install edge-tts
cd backend
node --loader ts-node/esm server.ts
# 监听 http://localhost:3001
```

### 前端

前端骨架在本仓库没写（只写了框架和插件层），原因：本仓库的核心价值是 Cordis-lite 框架 + 插件示例，前端只是一个 Consumer，直接 React + TypeScript + Tailwind 即可，接入方式：

```typescript
// main.ts（Consumer 视角）
import { PluginLoader } from './core/PluginLoader';
import { createTTSRegistry } from './core-services/tts';
import { createVoicesRegistry } from './core-services/voices';
import edgePlugin from './plugins/channel-edge-tts';
import mockPlugin from './plugins/channel-mock';
import cantonesePlugin from './plugins/voice-cantonese';
import fallbackPlugin from './plugins/fallback-webspeech';
// ...

const loader = new PluginLoader({
  harnessVersion: '0.1.0',
  limits: { maxWaterfallDepth: 5, handlerTimeoutMs: 8000 },
  frontendSandbox: 'worker',
  defaultChannel: 'org.example.channel-edge-tts',
  plugins: [
    'org.example.channel-edge-tts',
    'org.example.channel-mock',
    'org.example.voice-cantonese',
    'org.example.fallback-webspeech'
  ]
});

// 注册核心 Service 到 harnessCtx（不经过插件系统）
loader.harnessCtx.register('ctx.tts', createTTSRegistry(loader.harnessCtx, { defaultChannel: 'edge-tts' }));
loader.harnessCtx.register('ctx.voices', createVoicesRegistry(loader.harnessCtx));
loader.harnessCtx.register('ctx.fx', createFXRegistry(loader.harnessCtx));

// 扫描 & mount（拓扑排序自动处理依赖）
await loader.loadAll((name) => {
  const map = {
    'org.example.channel-edge-tts': edgePlugin,
    'org.example.channel-mock': mockPlugin,
    'org.example.voice-cantonese': cantonesePlugin,
    'org.example.fallback-webspeech': fallbackPlugin
  };
  return map[name];
});
```

### 加一个新渠道（阿里云百炼）

```bash
mkdir plugins/channel-aliyun
```

写一个 `plugins/channel-aliyun/index.ts`：
- `manifest.type = 'channel'`
- `apply(ctx)` 里 `ctx.register('ctx.tts.provider', aliyunProvider)` + `ctx.get('ctx.tts').registerProvider()`
- endpoint 设成 `/api/tts/aliyun`
- 后端加 `server.ts` 的 `/api/tts/aliyun/*` 路由（阿里云 SDK）
- `plugins.json` 加一行：`{ name: 'org.example.channel-aliyun', type: 'channel', enabled: true }`

**框架一行代码不改。**

---

## 后续扩展点（还没实现，但架构已经预留）

| 扩展 | 预留位置 |
|------|---------|
| 后端插件沙箱（vm2 / 子进程） | `core/SandboxRunner.ts` 可扩展 Node 端模式 |
| 插件版本兼容性矩阵 | `PluginLoader` mount 时对比 `ctx.harnessVersion` 与 `manifest.harness` |
| 运行时热 reload | `PluginLoader.reload(name, resolve)` 已实现 |
| 多渠道负载均衡 | 新写一个 `ctx.tts` 内部的 round-robin 或按语言匹配路由（也做成插件） |
| 声音复刻 | 在 `synthesize:before` waterfall 上加一个 AI 音色克隆插件 |
| 插件商店 / registry | `plugins.json` 从本地扩展到远程拉取 |

---

## 参考文献（真实数据）

1. [DeepSeek Harness 官网](https://www.deepseek.com/harness/en/) —— Everything is a plugin
2. [Cordis Primer（GitHub 原始文档）](http://raw.githubusercontent.com/deepseek-ai/deepseek-harness/master/docs/cordis-primer.md) —— 五大思想原文
3. [Cordis arxiv 论文](https://arxiv.org/abs/2608.25512) —— Cordis 设计论文
