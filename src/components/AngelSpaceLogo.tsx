/**
 * NASA-inspired "AngelSpace" aerospace insignia ("meatball" motif):
 * - Deep space cobalt sphere (#0b3d91) with crisp white border & starfield
 * - Vermilion aerodynamic angel-wing chevron (#fc3d21)
 * - Tilted white orbital ellipse + bold "ANGELSPACE" typography
 */
export function AngelSpaceLogo({
  size = 34,
  showWordmark = false,
  subtitle,
}: {
  size?: number;
  showWordmark?: boolean;
  subtitle?: string;
}) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 120 120"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        role="img"
        aria-label="Insignia AngelSpace"
      >
        <defs>
          <radialGradient id="angelspace_sphere" cx="35%" cy="30%" r="72%">
            <stop offset="0%" stopColor="#1657c9" />
            <stop offset="62%" stopColor="#0b3d91" />
            <stop offset="100%" stopColor="#061e4d" />
          </radialGradient>
        </defs>

        {/* Main NASA-style cobalt sphere */}
        <circle cx="60" cy="60" r="46" fill="url(#angelspace_sphere)" stroke="#e2e8f0" strokeWidth="2.5" />

        {/* Starfield speckles */}
        <circle cx="34" cy="38" r="1.6" fill="#ffffff" opacity="0.9" />
        <circle cx="46" cy="28" r="1.3" fill="#ffffff" opacity="0.8" />
        <circle cx="72" cy="29" r="1.8" fill="#ffffff" opacity="0.95" />
        <circle cx="84" cy="40" r="1.4" fill="#ffffff" opacity="0.85" />
        <circle cx="32" cy="82" r="1.3" fill="#ffffff" opacity="0.75" />
        <circle cx="79" cy="84" r="1.6" fill="#ffffff" opacity="0.9" />
        <circle cx="64" cy="91" r="1.2" fill="#ffffff" opacity="0.7" />

        {/* White orbital halo */}
        <ellipse
          cx="60"
          cy="60"
          rx="54"
          ry="21"
          transform="rotate(-24 60 60)"
          stroke="#f8fafc"
          strokeWidth="2.8"
          fill="none"
        />

        {/* Red aerodynamic Angel-Wing chevron */}
        <path
          d="M23 79 C39 58, 57 38, 93 26 C73 43, 62 56, 57 67 L77 77 C60 67, 45 70, 23 79 Z"
          fill="#fc3d21"
          stroke="#ffffff"
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        {/* Secondary angel feather accent */}
        <path
          d="M41 44 C55 37, 71 31, 93 26 C75 35, 62 42, 49 52 Z"
          fill="#ff6b4a"
          opacity="0.85"
        />

        {/* Bold centered AngelSpace lettering */}
        <text
          x="60"
          y="64"
          textAnchor="middle"
          fill="#ffffff"
          fontFamily="'Plus Jakarta Sans', system-ui, sans-serif"
          fontWeight="800"
          fontSize="13.5"
          letterSpacing="0.8"
          style={{ paintOrder: 'stroke', stroke: '#061e4d', strokeWidth: '2.5px' }}
        >
          ANGELSPACE
        </text>
      </svg>

      {showWordmark && (
        <span style={{ display: 'inline-flex', flexDirection: 'column', lineHeight: 1.15 }}>
          <span
            style={{
              fontSize: 11,
              fontWeight: 800,
              letterSpacing: '0.12em',
              color: '#f8fafc',
            }}
          >
            ANGELSPACE
          </span>
          {subtitle && (
            <span
              className="font-mono-tabular"
              style={{ fontSize: 9, color: '#94a3b8', letterSpacing: '0.04em' }}
            >
              {subtitle}
            </span>
          )}
        </span>
      )}
    </span>
  );
}
