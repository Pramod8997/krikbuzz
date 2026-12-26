interface IconProps {
  size?: number;
  className?: string;
}

export function CricketBallIcon({ size = 18, className = "" }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9.25" stroke="currentColor" strokeWidth="1.75" />
      <path
        d="M6.2 7.2C9.5 10.1 14.5 13.9 17.8 16.8"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeDasharray="2 2"
        strokeLinecap="round"
      />
      <path
        d="M8.1 5.3C11.4 8.2 15.9 12.1 18.9 14.9"
        stroke="currentColor"
        strokeWidth="1.15"
        strokeDasharray="1.5 2.2"
        strokeLinecap="round"
        opacity="0.7"
      />
    </svg>
  );
}

export function StumpsWicketIcon({ size = 16, className = "" }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M7 20V8.5M12 20V7.5M17 20V9"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M6 6.2L10.8 4.8M13.8 4.5L18.8 7.1"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function LivePulseIcon({
  size = 14,
  active = true,
  className = "",
}: IconProps & { active?: boolean }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <circle
        cx="8"
        cy="8"
        r="6.25"
        stroke="currentColor"
        strokeWidth="1.35"
        opacity={active ? 0.45 : 0.25}
        className={active ? "animate-pulse" : ""}
      />
      <circle cx="8" cy="8" r="3" fill="currentColor" />
    </svg>
  );
}

const TEAM_PALETTE: Record<string, { fill: string; stroke: string; text: string }> = {
  IND: { fill: "#1D4ED8", stroke: "#60A5FA", text: "#FFFFFF" },
  AUS: { fill: "#CA8A04", stroke: "#FDE047", text: "#0F1115" },
};

export function TeamCrestBadge({
  code,
  size = 28,
  className = "",
}: {
  code: string;
  size?: number;
  className?: string;
}) {
  const short = code.slice(0, 3).toUpperCase();
  const palette = TEAM_PALETTE[short] ?? { fill: "#334155", stroke: "#94A3B8", text: "#F8FAFC" };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M5 5.5C5 4.4 5.9 3.5 7 3.5H25C26.1 3.5 27 4.4 27 5.5V15.4C27 21.8 21.9 26.5 16 28.5C10.1 26.5 5 21.8 5 15.4V5.5Z"
        fill={palette.fill}
        stroke={palette.stroke}
        strokeWidth="1.5"
      />
      <text
        x="16"
        y="18.2"
        textAnchor="middle"
        fill={palette.text}
        fontSize="9.2"
        fontWeight="800"
        fontFamily="system-ui, -apple-system, sans-serif"
        letterSpacing="0.03em"
      >
        {short}
      </text>
    </svg>
  );
}

export function TrophyCrownIcon({ size = 16, className = "" }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M4.5 17.5L3.5 7.5L8.5 11.5L12 5.5L15.5 11.5L20.5 7.5L19.5 17.5H4.5Z"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path d="M5.5 20H18.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
    </svg>
  );
}

export function VoiceWaveIcon({
  size = 18,
  active = true,
  className = "",
}: IconProps & { active?: boolean }) {
  const bars = [
    { x: 4, delay: "0ms" },
    { x: 9, delay: "120ms" },
    { x: 14, delay: "240ms" },
    { x: 19, delay: "80ms" },
  ];
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      {bars.map((bar) => (
        <rect
          key={bar.x}
          x={bar.x}
          y="5"
          width="2.4"
          height="14"
          rx="1.2"
          className={active ? "kb-wave-bar" : ""}
          style={active ? { animationDelay: bar.delay } : undefined}
        />
      ))}
    </svg>
  );
}
