// ctx.fx —— 框架内置核心 Service（后处理链注册中心）

import type { Context, FXNode } from '../core/types.js';

export interface FXRegistry {
  nodes: Map<string, FXNode>;
  register(n: FXNode): void;
  unregister(id: string): void;
  list(): FXNode[];
}

export function createFXRegistry(ctx: Context): FXRegistry {
  const nodes = new Map<string, FXNode>();
  return {
    nodes,
    register(n) {
      nodes.set(n.id, n);
      ctx.emit('fx:registered', n);
    },
    unregister(id: string) {
      nodes.delete(id);
      ctx.emit('fx:unregistered', id);
    },
    list() {
      return [...nodes.values()];
    }
  };
}
