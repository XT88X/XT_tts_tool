// Node.js 后端代理：Express + Edge TTS Python 子进程
// 经验 100025203：所有前端 → 外部渠道 的请求都收敛到这里
// 经验 100017027：受控 mock 由后端根据环境变量自动启用（而不是无条件）

import express from 'express';
import { spawn } from 'child_process';

const app = express();
app.use(express.json({ limit: '1mb' }));

const PORT = process.env.PORT ?? 3001;

// 经验 100017027：受控降级开关。真实渠道不可用时，框架 bail 会让 channel-mock 接。
// 后端同样提供一个 /api/tts/mock 端点，默认关闭，显式 DANGER 环境变量才打开
const MOCK_ALLOWED = process.env.ALLOW_MOCK === 'true';

// ============================================================
// Edge TTS 适配器：调用 edge-tts Python 命令
// 安装：pip install edge-tts
// 经验 100025203：前端零直连 —— 外部 HTTP/WS 收敛到这里
// ============================================================

interface SynthesizeBody {
  text: string;
  voiceId: string;
  pitch: number;   // -4 ~ +4 semitone
  rate: number;    // 0.5 ~ 2.0
  volume: number;  // 0 ~ 1
  format?: 'mp3' | 'wav' | 'opus';
}

function pitchToEdgeTTS(pitch: number): string {
  // edge-tts --pitch 参数格式：如 +5Hz / -10Hz / +0Hz
  // 约定：semitone ±4 → Hz 映射，粗略 ×50Hz / semitone
  const hz = Math.round(pitch * 50);
  return `${hz >= 0 ? '+' : ''}${hz}Hz`;
}

function rateToEdgeTTS(rate: number): string {
  // edge-tts --rate 参数格式：如 +0% / -20% / +50%
  const pct = Math.round((rate - 1) * 100);
  return `${pct >= 0 ? '+' : ''}${pct}%`;
}

function volumeToEdgeTTS(vol: number): string {
  // edge-tts --volume 参数格式：如 +100%
  const pct = Math.round(vol * 100);
  return `+${pct}%`;
}

/**
 * 用 edge-tts CLI 合成，返回流式 mp3 给前端。
 * 真实运行：edge-tts --voice zh-HK-HiuGaaiNeural --pitch +100Hz --rate +0% --volume +80% --write-media - --text "..."
 *
 * spawn 失败（如 edge-tts 未安装）时返回 null，让调用方走受控 mock 兜底。
 * 这是经验 100017027 的实践：mock 只在明确失败条件下启用，不是无条件。
 */
function runEdgeTTS(body: SynthesizeBody): {
  proc: ReturnType<typeof spawn> | null;
  traceId: string;
} {
  const traceId = `edge-${Date.now().toString(36)}`;
  const args = [
    '--voice', body.voiceId,
    '--pitch', pitchToEdgeTTS(body.pitch),
    '--rate', rateToEdgeTTS(body.rate),
    '--volume', volumeToEdgeTTS(body.volume),
    '--write-media', '-', // stdout 流式输出
    '--text', body.text
  ];
  try {
    const proc = spawn('edge-tts', args);
    // 监听 error 事件把不可用信息透传给上层（Windows 下 edge-tts 不存在会触发 ENOENT）
    proc.on('error', (err) => {
      console.warn(`[edge-tts spawn error] ${err.message}`);
      (proc as any).__errored = true;
    });
    return { proc, traceId };
  } catch (e: any) {
    console.error(`[edge-tts] 无法 spawn，Python/edge-tts 未安装？ ${e.message}`);
    return { proc: null, traceId };
  }
}

// ============================================================
// 路由：同源 API（经验 100025203：前端只请求 /api/tts/* 同源）
// ============================================================

app.get('/api/tts/edge-tts/voices', async (req, res) => {
  // edge-tts --list-voices | grep 格式：Name: zh-CN-XiaoxiaoNeural  ... Gender: Female  ... Language: zh-CN
  // 生产里应解析 --list-voices 的输出；这里直接返回硬编码示例
  res.json({
    version: 'edge-tts-live',
    voices: [
      { name: 'zh-CN-XiaoxiaoNeural',   display: '晓晓', gender: 'female', lang: 'zh-CN' },
      { name: 'zh-CN-YunxiNeural',      display: '云希', gender: 'male',   lang: 'zh-CN' },
      { name: 'zh-CN-YunjianNeural',    display: '云健', gender: 'male',   lang: 'zh-CN' },
      { name: 'zh-HK-HiuGaaiNeural',    display: '晓佳', gender: 'female', lang: 'zh-HK' },
      { name: 'zh-HK-HiuMaanNeural',    display: '晓曼', gender: 'female', lang: 'zh-HK' },
      { name: 'zh-HK-WanLungNeural',    display: '云龙', gender: 'male',   lang: 'zh-HK' },
      { name: 'zh-CN-liaoning-XiaobeiNeural', display: '小北（东北）', gender: 'female', lang: 'zh-CN-liaoning' },
      { name: 'zh-CN-shaanxi-XiaoniNeural', display: '小妮（陕西）', gender: 'female', lang: 'zh-CN-shaanxi' },
      { name: 'zh-TW-HanHanNeural',     display: '涵涵', gender: 'female', lang: 'zh-TW' }
    ]
  });
});

app.post('/api/tts/edge-tts/synthesize', async (req, res) => {
  const body = req.body as SynthesizeBody;
  if (!body.text || body.text.length > 5000) {
    return res.status(400).json({ error: 'text 必须存在且 ≤5000 字符' });
  }
  if (!body.voiceId) {
    return res.status(400).json({ error: 'voiceId 必须存在' });
  }

  res.setHeader('Content-Type', 'audio/mpeg');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-TTS-Provider', 'edge-tts');

  const { proc, traceId } = runEdgeTTS(body);
  res.setHeader('X-Trace-Id', traceId);

  // 经验 100017027：后端也可以受控 mock（前端不知道，统一走同一个端点）
  // 但这是后端兜底 mock，只在 edge-tts 子进程 spawn 失败且 MOCK_ALLOWED=true 时启用
  if (!proc) {
    if (MOCK_ALLOWED) {
      res.status(200);
      res.setHeader('X-TTS-Mock', 'true');
      res.send(Buffer.alloc(4096)); // 假数据占位
    } else {
      res.status(500).json({ error: 'edge-tts 子进程 spawn 失败。请 pip install edge-tts。' });
    }
    return;
  }

  proc.stdout.pipe(res);
  proc.stderr.on('data', (d) => console.error(`[edge-tts stderr] ${d.toString()}`));
  proc.on('error', (err) => {
    console.error('[edge-tts spawn error]', err.message);
    if (!res.headersSent) {
      if (MOCK_ALLOWED) {
        res.status(200).setHeader('X-TTS-Mock', 'true');
        res.send(Buffer.alloc(4096));
      } else {
        res.status(500).json({ error: 'edge-tts 不可用' });
      }
    }
  });
  proc.on('close', (code) => {
    console.log(`[edge-tts] exit ${code} (traceId=${traceId})`);
    res.end();
  });
});

app.listen(PORT, () => {
  console.log(`[tts-backend] listening on :${PORT}`);
  console.log(`[tts-backend] MOCK_ALLOWED=${MOCK_ALLOWED} (env ALLOW_MOCK=true 才打开)`);
  console.log('[tts-backend] 所有前端 → 外部 TTS 的调用都收敛在这里，前端零跨协议直连。');
});
