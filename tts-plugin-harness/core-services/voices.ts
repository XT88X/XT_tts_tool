// ctx.voices —— 框架内置核心 Service
// 统一音色发现。各 channel 插件 listVoices() 后注册到这里；
// voice-pack 插件可以补充额外音色（比如后端缓存的方言包）。

import type { Context, VoiceItem, VoiceList } from '../core/types.js';

export interface VoicesRegistry {
  /** 按 channelId 缓存 */
  voicesByChannel: Map<string, VoiceList>;

  merge(list: VoiceList, channelId: string): void;
  all(): VoiceItem[];
  filter(opts: {
    dialect?: string;
    gender?: 'male' | 'female' | 'unknown';
    lang?: string;
    channelId?: string;
  }): VoiceItem[];
  find(id: string): VoiceItem | undefined;
}

export function createVoicesRegistry(ctx: Context): VoicesRegistry {
  const voicesByChannel = new Map<string, VoiceList>();

  function merge(list: VoiceList, channelId: string) {
    voicesByChannel.set(channelId, list);
    ctx.emit('voices:updated', { channelId, count: list.voices.length });
  }

  function all(): VoiceItem[] {
    const out: VoiceItem[] = [];
    for (const [, l] of voicesByChannel) out.push(...l.voices);
    return out;
  }

  function filter(opts: Parameters<VoicesRegistry['filter']>[0]): VoiceItem[] {
    return all().filter(v => {
      if (opts.dialect && v.dialect !== opts.dialect) return false;
      if (opts.gender && v.gender !== opts.gender) return false;
      if (opts.lang && !v.lang.startsWith(opts.lang)) return false;
      if (opts.channelId && v.channelId !== opts.channelId) return false;
      return true;
    });
  }

  function find(id: string): VoiceItem | undefined {
    return all().find(v => v.id === id);
  }

  return { voicesByChannel, merge, all, filter, find };
}
