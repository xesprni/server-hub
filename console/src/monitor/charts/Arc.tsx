import { format } from "../../telemetry";
export function Arc({ value, color }: { value?: number; color: string }) {
  const length = Math.max(0, Math.min(value ?? 0, 100));
  return (
    <svg width="76" height="70" viewBox="0 0 76 72" aria-hidden>
      <g
        transform="rotate(150 38 40)"
        fill="none"
        strokeWidth="5.5"
        strokeLinecap="round"
      >
        <circle
          cx="38"
          cy="40"
          r="28"
          pathLength="150"
          strokeDasharray="100 150"
          stroke="var(--bg-well)"
        />
        {!!length && (
          <circle
            cx="38"
            cy="40"
            r="28"
            pathLength="150"
            strokeDasharray={length + " 150"}
            stroke={color}
          />
        )}
        <path
          d="M62 40h9"
          transform="rotate(204 38 40)"
          strokeWidth="1.5"
          stroke="var(--border-strong)"
        />
      </g>
      <text
        textAnchor="middle"
        x="38"
        y="44"
        className="mono"
        fontSize="12"
        fontWeight="600"
        fill="currentColor"
      >
        {format(value, "%")}
      </text>
    </svg>
  );
}
