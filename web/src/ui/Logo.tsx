// The mark: a sharp sign (♯). Two rails, two sleepers: tracks crossing, and the name itself.
export function Mark({ size = 28, tile = true }: { size?: number; tile?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      {tile && <rect width="64" height="64" rx="18" fill="#C6FF3A" />}
      <g fill="#1D1A17" stroke="#1D1A17" strokeLinecap="round" strokeLinejoin="round">
        <path d="M24.5 19 L24.5 53" strokeWidth="5" fill="none" />
        <path d="M39.5 11 L39.5 45" strokeWidth="5" fill="none" />
        <path d="M15 31 L49 19.5 L49 27.5 L15 39 Z" strokeWidth="2.5" />
        <path d="M15 46 L49 34.5 L49 42.5 L15 54 Z" strokeWidth="2.5" />
      </g>
    </svg>
  );
}

export function Logo({ size = 28 }: { size?: number }) {
  return (
    <span className="logo">
      <Mark size={size} />
      <span className="logo-word">sharp</span>
    </span>
  );
}
