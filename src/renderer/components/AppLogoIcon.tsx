import React, { useId } from 'react';

interface AppLogoIconProps {
  className?: string;
}

export const AppLogoIcon: React.FC<AppLogoIconProps> = ({ className = 'w-5 h-5' }) => {
  const uid = useId().replace(/:/g, '');
  const bgId = `ivc-bg-${uid}`;
  const cardClipId = `ivc-card-${uid}`;
  const leftClipId = `ivc-left-${uid}`;
  const rightClipId = `ivc-right-${uid}`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="96 96 832 832"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={bgId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#191d27" />
          <stop offset="100%" stopColor="#12151d" />
        </linearGradient>
        <clipPath id={cardClipId}>
          <rect x="236" y="276" width="552" height="472" rx="68" />
        </clipPath>
        <clipPath id={leftClipId}>
          <rect x="236" y="276" width="276" height="472" />
        </clipPath>
        <clipPath id={rightClipId}>
          <rect x="512" y="276" width="276" height="472" />
        </clipPath>
      </defs>

      <rect
        x="96"
        y="96"
        width="832"
        height="832"
        rx="186"
        fill={`url(#${bgId})`}
        stroke="#ffffff"
        strokeOpacity="0.1"
        strokeWidth="8"
      />

      <g clipPath={`url(#${cardClipId})`}>
        <g clipPath={`url(#${leftClipId})`}>
          <rect x="236" y="276" width="276" height="472" fill="#172542" />
          <circle cx="348" cy="382" r="38" fill="#7dd3fc" />
          <polygon points="220,748 446,436 620,748" fill="#38bdf8" />
          <polygon points="446,436 512,554 512,748 340,748" fill="#0284c7" />
          <polygon points="220,748 330,540 436,748" fill="#0ea5e9" opacity="0.88" />
        </g>

        <g clipPath={`url(#${rightClipId})`}>
          <rect x="512" y="276" width="276" height="472" fill="#112e2b" />
          <polygon points="220,748 446,436 620,748" fill="#34d399" />
          <polygon points="446,436 740,748 512,748" fill="#059669" />
          <polygon points="540,748 672,518 810,748" fill="#10b981" />
        </g>
      </g>

      <rect
        x="236"
        y="276"
        width="552"
        height="472"
        rx="68"
        fill="none"
        stroke="#334155"
        strokeWidth="12"
      />

      <line
        x1="512"
        y1="228"
        x2="512"
        y2="796"
        stroke="#f8fafc"
        strokeWidth="20"
        strokeLinecap="round"
      />

      <circle cx="512" cy="512" r="54" fill="#141820" />
      <circle cx="512" cy="512" r="42" fill="#f8fafc" />
      <polyline
        points="501,497 487,512 501,527"
        fill="none"
        stroke="#141820"
        strokeWidth="9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <polyline
        points="523,497 537,512 523,527"
        fill="none"
        stroke="#141820"
        strokeWidth="9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
};
