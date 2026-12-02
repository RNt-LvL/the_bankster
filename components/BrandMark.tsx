type BrandMarkProps = { className?: string };

export default function BrandMark({ className = "" }: BrandMarkProps) {
  return (
    <svg
      className={`brand-mark ${className}`}
      viewBox="0 0 128 112"
      role="img"
      aria-label="THE BANKSTER snow leopard"
      xmlns="http://www.w3.org/2000/svg"
    >
      <g fill="#c8cbd2" stroke="#eef0f4" strokeWidth="1.25" strokeLinejoin="round">
        {/* A calm, symmetrical snow-leopard head silhouette. */}
        <path d="M25 35 17 10 43 23Q64 14 85 23L111 10 103 35Q115 48 110 69 105 91 83 101L64 107 45 101Q23 91 18 69 13 48 25 35Z" />
      </g>

      {/* Ear shadows and the two characteristic forehead markings. */}
      <g fill="#343741">
        <path d="m23 18 15 10-7 12Z M105 18 90 28l7 12Z" />
        <path d="M43 32q9-8 17-4l-8 10-11 3Z M85 32q-9-8-17-4l8 10 11 3Z" />
      </g>

      {/* Rosettes: deliberately simplified so the mark stays legible at small sizes. */}
      <g fill="none" stroke="#555965" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <path d="M31 48q7-9 15-3l-2 8q-8 5-13-5Z M97 48q-7-9-15-3l2 8q8 5 13-5Z" />
        <path d="M39 69q7-8 14-2l-2 8q-8 4-12-6Z M89 69q-7-8-14-2l2 8q8 4 12-6Z" />
        <path d="M54 43q4-5 9-2 M74 43q-4-5-9-2" />
      </g>

      {/* Eyes and nose form one restrained violet signature. */}
      <path d="M34 57Q45 48 56 56Q47 65 34 57Z" fill="#8176df" />
      <path d="M94 57Q83 48 72 56Q81 65 94 57Z" fill="#8176df" />
      <circle cx="47" cy="57" r="2.1" fill="#17181e" />
      <circle cx="81" cy="57" r="2.1" fill="#17181e" />
      <path d="M56 72Q64 67 72 72L64 80Z" fill="#343741" />
      <path d="M64 80v7m0 0q-7 8-14 2m14-2q7 8 14 2" fill="none" stroke="#555965" strokeWidth="2" strokeLinecap="round" />
      <path d="M24 49 17 56m87-7 7 7" fill="none" stroke="#8176df" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
