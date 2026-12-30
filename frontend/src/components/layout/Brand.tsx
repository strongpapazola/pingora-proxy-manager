import mark from "@/assets/ppnicon.png";

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <img src={mark} className={compact ? "size-6" : "size-9"} alt="" />
      <div>
        <div className="text-[1.25rem] font-extrabold leading-tight tracking-[-0.045em]">Pingora</div>
        {!compact && <div className="font-mono text-[0.66rem] tracking-wider uppercase opacity-75">Proxy Manager</div>}
      </div>
    </div>
  );
}

// Draw the converging and diverging paths in the same coordinate system as the route markers.
export function RoutingArt() {
  const paths = Array.from({ length: 33 }, (_, i) => i - 16);
  return (
    <svg aria-hidden="true" viewBox="0 0 640 580" preserveAspectRatio="none" className="routing-art" fill="none">
      <defs>
        <pattern id="grid" width="32" height="32" patternUnits="userSpaceOnUse">
          <circle cx="1" cy="1" r="1" fill="currentColor" opacity=".22" />
        </pattern>
      </defs>
      <path d="M0 0H640V580H0Z" fill="url(#grid)" />
      {paths.map(i => {
        const y = 290 + i * 15;
        const center = 290 + i * 3;
        const output = 290 - i * 12;
        return (
          <path key={i} vectorEffect="non-scaling-stroke" d={`M-8 ${y} H70 C180 ${y} 192 ${center} 282 ${center} H358 C448 ${center} 460 ${output} 570 ${output} H648`}
            stroke={i % 4 === 0 ? "var(--signal)" : "currentColor"} strokeWidth={i % 4 === 0 ? 2 : 1}
            opacity={i % 4 === 0 ? 1 : .35} />
        );
      })}
      {[[-12, 64], [0, 64], [12, 64], [-8, 576], [8, 576]].map(([i,x]) => (
        <circle key={i} className="hidden lg:block" cx={x} cy={290 + i * (x < 320 ? 15 : -12)} r="5" stroke="var(--signal)" strokeWidth="2" fill="var(--ink)" />
      ))}
    </svg>
  );
}
