/// <reference types="vite/client" />

// 构建期注入的后端接口前缀（前后端分离部署时使用）
interface ImportMetaEnv {
  readonly VITE_TTS_API_BASE?: string;
}
