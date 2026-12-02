// 小汇语音工具 · 外部插件示例 1：文本清洗面板
// 类型 ui —— 通过 ctx.ui.registerPanel 在页面顶部加一个 Tab 面板
// 面板用原生 DOM 挂载，不依赖 React；样式使用宿主的 CSS 变量（--xh-*）保持风格统一
//
// 本文件不经过打包器，请保持单文件、无 bare import（不能写 import xxx from 'react'）

const STYLE_ID = 'xh-plugin-text-cleaner-style';
const STYLE = `
.xh-tc-stats{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px}
.xh-tc-stat{flex:1;min-width:110px;border:1px solid var(--xh-border);border-radius:14px;background:rgba(255,255,255,.03);padding:10px 12px}
.xh-tc-stat b{display:block;font:600 20px/1.2 ui-monospace,Consolas,monospace;color:var(--xh-accent)}
.xh-tc-stat span{font-size:12px;color:var(--xh-muted)}
.xh-tc-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px}
.xh-tc-btn{min-height:44px;border-radius:12px;border:1px solid rgba(255,255,255,.1);background:rgba(255,255,255,.05);color:var(--xh-text);font:600 14px/1 inherit;cursor:pointer;transition:.15s}
.xh-tc-btn:hover{border-color:var(--xh-accent);background:rgba(45,212,191,.1)}
.xh-tc-btn:active{transform:scale(.98)}
.xh-tc-btn--primary{background:linear-gradient(90deg,#19b5b0,#2dd4bf);color:#040b16;border-color:transparent;grid-column:1/-1}
.xh-tc-btn.is-done{border-color:var(--xh-accent);box-shadow:0 0 14px rgba(45,212,191,.4)}
.xh-tc-tip{margin-top:12px;font-size:12px;color:var(--xh-muted);line-height:1.6}
`;

// ---- 文本处理函数（纯函数，便于单独测试） ----
export function removeExtraSpaces(t) {
  return t
    .replace(/[ \t\u3000]+/g, ' ')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function toChinesePunct(t) {
  // 仅当前一个字符是中文时才转换，避免破坏英文句子、小数点（如 3.14）
  const map = { ',': '，', '.': '。', ';': '；', ':': '：', '?': '？', '!': '！' };
  return t.replace(/([\u4e00-\u9fa5])\s*([,.;:?!])/g, (_, pre, p) => pre + map[p]);
}

export function removeEmoji(t) {
  // emoji 区段 + 变体选择符 + 零宽字符
  return t.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200B}-\u{200D}]/gu, '');
}

export function cleanAll(t) {
  return removeEmoji(toChinesePunct(removeExtraSpaces(t)));
}

function formatDuration(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function injectStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const tag = document.createElement('style');
  tag.id = STYLE_ID;
  tag.textContent = STYLE;
  document.head.appendChild(tag);
}

function removeStyle() {
  document.getElementById(STYLE_ID)?.remove();
}

export default {
  manifest: {
    name: 'com.xiaohui.sample.text-cleaner',
    title: '文本清洗',
    version: '1.0.0',
    type: 'ui',
    author: '小汇示例',
    description: '清理待朗读文本：去多余空白、中文后的英文标点转中文标点、去表情符号，并统计字数与预计时长。直接作用于主文本框。',
  },

  apply(ctx) {
    let unsub = null;

    // 返回 disposer 即可；ctx.ui.registerPanel 内部也已自动登记，插件卸载时面板自动移除
    return ctx.ui.registerPanel({
      id: 'text-cleaner',
      title: '文本清洗',
      icon: '清',

      mount(el, host) {
        injectStyle();
        el.innerHTML = `
          <div class="xh-tc-stats">
            <div class="xh-tc-stat"><b data-stat="chars">0</b><span>字数（不含空白）</span></div>
            <div class="xh-tc-stat"><b data-stat="duration">0:00</b><span>预计时长（默认语速）</span></div>
            <div class="xh-tc-stat"><b data-stat="lines">0</b><span>行数</span></div>
          </div>
          <div class="xh-tc-grid">
            <button class="xh-tc-btn" data-act="spaces">去除多余空白</button>
            <button class="xh-tc-btn" data-act="punct">英文标点转中文</button>
            <button class="xh-tc-btn" data-act="emoji">去除表情符号</button>
            <button class="xh-tc-btn xh-tc-btn--primary" data-act="all">一键全部清理</button>
          </div>
          <p class="xh-tc-tip">处理结果直接写回「语音合成」页的文本框，切回去即可合成。</p>
        `;

        const q = (s) => el.querySelector(s);
        const refresh = () => {
          const t = host.editor.getText();
          const chars = t.replace(/\s/g, '').length;
          q('[data-stat="chars"]').textContent = String(chars);
          q('[data-stat="duration"]').textContent = formatDuration(Math.round(chars / 4));
          q('[data-stat="lines"]').textContent = String(t ? t.split('\n').length : 0);
        };
        // subscribe 会立即回调一次，完成首屏统计
        unsub = host.editor.subscribe(refresh);

        el.querySelectorAll('[data-act]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const t = host.editor.getText();
            const act = btn.dataset.act;
            let out = t;
            if (act === 'spaces') out = removeExtraSpaces(t);
            else if (act === 'punct') out = toChinesePunct(t);
            else if (act === 'emoji') out = removeEmoji(t);
            else if (act === 'all') out = cleanAll(t);
            host.editor.setText(out);
            btn.classList.add('is-done');
            setTimeout(() => btn.classList.remove('is-done'), 600);
          });
        });
      },

      unmount(el) {
        unsub?.();
        unsub = null;
        el.innerHTML = '';
        removeStyle();
      },
    });
  },
};
