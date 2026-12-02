// 品牌区：图标（图标本身含"语音工具"字样）+ 唯一标题「小汇语音工具」
export default function Brand() {
  return (
    <div className="flex items-center gap-3 min-w-0">
      <div className="w-11 h-11 md:w-12 md:h-12 shrink-0 rounded-xl bg-white overflow-hidden ring-1 ring-teal-400/50 shadow-[0_0_18px_rgba(45,212,191,0.35)]">
        <img src="/logo.png" alt="小汇语音工具" className="w-full h-full object-cover" draggable={false} />
      </div>
      <div className="text-xl md:text-2xl font-bold tracking-wide text-ice truncate">小汇语音工具</div>
    </div>
  );
}
