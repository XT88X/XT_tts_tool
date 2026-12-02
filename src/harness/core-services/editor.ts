// ctx.editor —— 主文本框状态（框架内置核心 Service）
// 让插件面板能读写用户正在编辑的文本，实现"无缝衔接"

import type { EditorApi } from '../core/types';

export function createEditorService(initial = ''): EditorApi {
  let text = initial;
  const subs = new Set<(t: string) => void>();
  return {
    getText: () => text,
    setText(next: string) {
      if (next === text) return;
      text = next;
      for (const cb of subs) {
        try { cb(text); } catch (e) { console.error('[ctx.editor] subscriber error', e); }
      }
    },
    subscribe(cb: (t: string) => void) {
      subs.add(cb);
      cb(text);
      return () => { subs.delete(cb); };
    },
  };
}
