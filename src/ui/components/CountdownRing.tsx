import React from 'react';

interface CountdownRingProps {
  remaining: number;
  period: number;
  size?: number;
}

export const CountdownRing: React.FC<CountdownRingProps> = ({
  remaining,
  period,
  size = 28,
}) => {
  if (period <= 0) {
    return (
      <span className="pill" title="HOTP (Counter)">
        HOTP
      </span>
    );
  }

  const radius = (size - 4) / 2;
  const circumference = 2 * Math.PI * radius;
  const fraction = Math.max(0, Math.min(1, remaining / period));
  const dashOffset = circumference * (1 - fraction);

  const color =
    remaining <= 4 ? '#ef4444' : remaining <= 8 ? '#f59e0b' : 'var(--accent)';

  return (
    <div
      style={{
        position: 'relative',
        width: size,
        height: size,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
      }}
      title={`${remaining}s`}
    >
      <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }}>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--border)"
          strokeWidth={2.5}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={2.5}
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          strokeLinecap="round"
          style={{ transition: 'stroke-dashoffset 0.35s linear, stroke 0.2s' }}
        />
      </svg>
      <span
        className="mono"
        style={{
          position: 'absolute',
          fontSize: size >= 32 ? '11px' : '9.5px',
          fontWeight: 700,
          color: remaining <= 8 ? color : 'var(--text-secondary)',
        }}
      >
        {remaining}
      </span>
    </div>
  );
};
