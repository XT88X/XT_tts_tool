import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'node:fs'
import path from 'node:path'

/**
 * 开发环境下把 public/plugins/** 当作 ES 模块提供。
 *
 * 背景：Vite 会把动态 import() 改写为 url?import，这类请求进入内部 transform 流程，
 * 而 public/ 下的文件会被拒绝（"should not be imported from source code"）。
 * 中间件（server.middlewares.use）在本版本里注册顺序靠后，拦不住这个请求；
 * 因此改用插件钩子 resolveId + load：它在 public 检查之前执行，可直接返回模块源码。
 *
 * 生产环境不经过 Vite：这些文件由 public/ 原样复制到 dist/，再由 server.js 托管。
 */
function externalPluginsAsModules() {
  const PUBLIC_PREFIX = '/plugins/'
  const VIRTUAL = '\0xh-plugin:'
  let publicDir = ''

  return {
    name: 'xh-external-plugins',
    enforce: 'pre' as const,
    configResolved(config: { publicDir: string }) {
      publicDir = config.publicDir
    },
    resolveId(id: string) {
      // 去掉 ?t= / ?import 等查询串后再判断
      const clean = id.split('?')[0]
      if (!clean.startsWith(PUBLIC_PREFIX)) return null
      const file = path.join(publicDir, clean.slice(1))
      if (!file.startsWith(publicDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return null
      return VIRTUAL + clean
    },
    load(id: string) {
      if (!id.startsWith(VIRTUAL)) return null
      const rel = id.slice(VIRTUAL.length)          // /plugins/xxx/index.js
      const file = path.join(publicDir, rel.slice(1))
      return fs.readFileSync(file, 'utf-8')
    },
  }
}

// 前端 5174 / 后端 5001，与 myweb（5173 / 5000）错开，两个项目可同时运行
export default defineConfig({
  build: {
    sourcemap: 'hidden',
  },
  server: {
    port: 5174,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://localhost:5001',
        changeOrigin: true,
      },
    },
  },
  plugins: [externalPluginsAsModules(), react()],
})

// 注意：修改 tailwind.config.js（如新增色板）后，正在运行的 dev server 不一定会自动重载
// PostCSS 配置，表现为页面空白、控制台报 "The 'xxx' class does not exist"。
// 此时重新运行 start-dev.bat 即可（脚本会先停掉旧实例再启动）。
