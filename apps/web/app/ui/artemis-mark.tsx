// Stand-in mark drawn from the draft logo (crescent moon in an orbit ring).
// Swap for the final logo file when it exists.
export function ArtemisMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <circle cx="16" cy="16" r="15.25" fill="var(--mark-ground)" stroke="var(--mark-moon)" strokeOpacity="0.55" strokeWidth="1" />
      <path d="M19.2 7.2a9.6 9.6 0 1 0 0 17.6 8 8 0 1 1 0-17.6z" fill="var(--mark-moon)" />
      <ellipse
        cx="16"
        cy="17"
        rx="12.5"
        ry="4.2"
        fill="none"
        stroke="var(--mark-orbit)"
        strokeWidth="1.6"
        transform="rotate(-18 16 17)"
      />
    </svg>
  );
}
