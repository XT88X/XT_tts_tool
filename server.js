import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ---------------- 环境变量 ----------------
function loadEnvFile(file) {
  try {
    const content = fs.readFileSync(file, 'utf-8');
    content.split(/\r?\n/).forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) return;
      const index = trimmed.indexOf('=');
      if (index === -1) return;
      const key = trimmed.slice(0, index).trim();
      const value = trimmed.slice(index + 1).trim();
      if (key && process.env[key] === undefined) process.env[key] = value;
    });
  } catch {
    // .env 不存在时忽略
  }
}

loadEnvFile(path.join(__dirname, '.env'));

const PORT = Number(process.env.PORT || 5001);
const HOST = process.env.HOST || '0.0.0.0';

// ---------------- 纯 Node 语音合成（无需 Python） ----------------
// 通过 msedge-tts 直连微软 Edge 朗读接口，输出 24kHz/48kbps 单声道 MP3。
// 说明：每次合成新建一个实例（每个实例持有一条 WebSocket），完成后立即关闭。

const VOICE_CACHE_TTL_MS = 30 * 60 * 1000;
let voicesCache = null;
let voicesCacheAt = 0;
let voicesInflight = null;

function detectDialect(locale) {
  const map = {
    'zh-CN': '普通话',
    'zh-CN-liaoning': '东北话',
    'zh-CN-shaanxi': '陕西话',
    'zh-HK': '粤语',
    'zh-TW': '台湾国语',
    'zh-SG': '新加坡华语',
  };
  return map[locale] || undefined;
}

/** 展示名：FriendlyName 形如 "Microsoft Xiaobei Online (Natural) - Chinese (Northeastern Mandarin)" */
function displayName(voice) {
  const fromName = /Microsoft\s+([A-Za-z]+)\s+Online/i.exec(voice.FriendlyName || '');
  if (fromName) return fromName[1];
  const tail = String(voice.ShortName).split('-').pop() || voice.ShortName;
  return tail.replace(/Neural$/, '');
}

async function fetchZhVoices() {
  const tts = new MsEdgeTTS();
  try {
    const all = await tts.getVoices();
    return all
      .filter((v) => String(v.Locale || '').startsWith('zh'))
      .map((v) => ({
        id: v.ShortName,
        name: v.ShortName,
        display: displayName(v),
        gender: String(v.Gender || 'unknown').toLowerCase(),
        lang: v.Locale,
        dialect: detectDialect(v.Locale),
        friendlyName: v.FriendlyName,
      }));
  } finally {
    try { tts.close(); } catch { /* ignore */ }
  }
}

async function getZhVoices() {
  if (voicesCache && Date.now() - voicesCacheAt < VOICE_CACHE_TTL_MS) return voicesCache;
  if (!voicesInflight) {
    voicesInflight = fetchZhVoices()
      .then((list) => {
        voicesCache = list;
        voicesCacheAt = Date.now();
        return list;
      })
      .finally(() => { voicesInflight = null; });
  }
  return voicesInflight;
}

// 前端参数 → SSML 韵律参数
function pitchToSSML(pitch) {
  const hz = Math.round(Number(pitch || 0) * 50);
  return `${hz >= 0 ? '+' : ''}${hz}Hz`;
}
function rateToSSML(rate) {
  const pct = Math.round((Number(rate || 1) - 1) * 100);
  return `${pct >= 0 ? '+' : ''}${pct}%`;
}
function volumeToSSML(vol) {
  const n = Math.max(0, Math.min(1, Number(vol == null ? 1 : vol)));
  return `+${Math.round(n * 100)}%`;
}

// ---------------- HTTP 工具 ----------------
// 前后端分离部署时前端在另一个域名，必须显式放行跨域
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
  'Access-Control-Expose-Headers': 'X-Trace-Id, X-TTS-Provider',
};

function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS });
  res.end(JSON.stringify(payload));
}

function readBody(req, limit = 1e6) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > limit) { reject(new Error('请求体过大')); req.destroy(); }
    });
    req.on('end', () => resolve(raw));
    req.on('error', reject);
  });
}

// ---------------- TTS 接口 ----------------
async function handleTTS(req, res, url) {
  // 健康检查：部署平台/运维可用
  if (url.pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, service: 'xiaohui-tts', engine: 'msedge-tts' });
  }

  // GET /api/tts/voices
  if (url.pathname === '/api/tts/voices' && req.method === 'GET') {
    try {
      const voices = await getZhVoices();
      return sendJson(res, 200, { version: 'msedge-tts', cached: voicesCacheAt > 0, voices });
    } catch (error) {
      return sendJson(res, 503, { error: `音色列表获取失败: ${error.message}` });
    }
  }

  // POST /api/tts/synthesize —— 流式返回 audio/mpeg
  if (url.pathname === '/api/tts/synthesize' && req.method === 'POST') {
    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      return sendJson(res, 400, { error: '请求体必须是 JSON' });
    }

    const { text, voiceId, pitch = 0, rate = 1, volume = 1 } = body || {};
    if (!text || typeof text !== 'string' || text.length > 5000) {
      return sendJson(res, 400, { error: 'text 必须存在且不超过 5000 字符' });
    }
    if (!voiceId) {
      return sendJson(res, 400, { error: 'voiceId 必须存在' });
    }

    const traceId = `tts-${Date.now().toString(36)}`;
    const tts = new MsEdgeTTS();

    try {
      await tts.setMetadata(voiceId, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    } catch (error) {
      try { tts.close(); } catch { /* ignore */ }
      return sendJson(res, 400, { error: `音色不可用: ${error.message}` });
    }

    let audioStream;
    try {
      ({ audioStream } = tts.toStream(text, {
        pitch: pitchToSSML(pitch),
        rate: rateToSSML(rate),
        volume: volumeToSSML(volume),
      }));
    } catch (error) {
      try { tts.close(); } catch { /* ignore */ }
      return sendJson(res, 500, { error: `合成失败: ${error.message}` });
    }

    res.writeHead(200, {
      'Content-Type': 'audio/mpeg',
      'Cache-Control': 'no-store',
      'X-TTS-Provider': 'msedge-tts',
      'X-Trace-Id': traceId,
      ...CORS_HEADERS,
    });

    audioStream.on('data', (chunk) => res.write(chunk));
    audioStream.on('end', () => {
      try { tts.close(); } catch { /* ignore */ }
      res.end();
      console.log(`[tts] done trace=${traceId} voice=${voiceId}`);
    });
    audioStream.on('error', (error) => {
      console.error(`[tts] stream error trace=${traceId}: ${error.message}`);
      try { tts.close(); } catch { /* ignore */ }
      res.end();
    });
    // 客户端提前断开时释放 WebSocket
    res.on('close', () => {
      if (!res.writableEnded) {
        try { tts.close(); } catch { /* ignore */ }
      }
    });
    return;
  }

  return sendJson(res, 404, { error: 'TTS 接口不存在' });
}

// ---------------- 静态资源（本地一体化运行时使用） ----------------
const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function serveStatic(res, pathname) {
  const distDir = path.join(__dirname, 'dist');
  if (!fs.existsSync(distDir)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('未找到 dist（接口服务无需静态资源；本地预览请先 pnpm build）');
  }
  let filePath = path.join(distDir, decodeURIComponent(pathname));
  if (!filePath.startsWith(distDir)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  fs.readFile(filePath, (error, content) => {
    if (error) {
      fs.readFile(path.join(distDir, 'index.html'), (err, fallback) => {
        if (err) { res.writeHead(404); res.end('Not Found'); }
        else { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(fallback); }
      });
      return;
    }
    res.writeHead(200, { 'Content-Type': mimeTypes[path.extname(filePath).toLowerCase()] || 'application/octet-stream' });
    res.end(content);
  });
}

// ---------------- 服务入口 ----------------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  // 跨域预检
  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS_HEADERS);
    return res.end();
  }

  if (url.pathname.startsWith('/api/')) {
    try {
      await handleTTS(req, res, url);
    } catch (error) {
      console.error('[api] 未捕获错误:', error);
      if (!res.headersSent) sendJson(res, 500, { error: error.message || '服务器内部错误' });
      else res.end();
    }
    return;
  }

  serveStatic(res, url.pathname);
});

server.listen(PORT, HOST, () => {
  console.log(`小汇语音工具 · 后端已启动: http://${HOST}:${PORT}/`);
  console.log('引擎: msedge-tts（纯 Node，无需 Python）');
  console.log('接口: GET /api/tts/voices  POST /api/tts/synthesize  GET /api/health');
});

// 容器化部署时优雅退出
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    console.log(`收到 ${sig}，关闭服务`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000);
  });
}
