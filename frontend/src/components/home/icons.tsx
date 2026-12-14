const PATHS = {
  chevron: "m9 6 6 6-6 6",
  file: "M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6",
  offer: "M3.5 8h15m-4-4 4 4-4 4M20.5 16h-15m4-4-4 4 4 4",
  call: "m5 3 3-1 3 5-2.5 2.5a13 13 0 0 0 6 6L17 13l5 3-1 3c-.5 1.5-2 2.5-3.5 2C10 19 5 14 2.8 6.5 2.4 5 3.5 3.6 5 3Z",
  clock: "M12 3.3a8.7 8.7 0 1 0 0 17.4 8.7 8.7 0 0 0 0-17.4ZM12 7v5l3.5 2",
  calendar: "M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM7 3v5m10-5v5M3 10h18",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.65} strokeLinecap="round" strokeLinejoin="round">
      <path d={PATHS[name]} />
    </svg>
  );
}
