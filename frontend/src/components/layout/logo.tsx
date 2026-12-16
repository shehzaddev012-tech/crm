/* The EquitiFy Assets wordmark is light-on-dark, so it always sits on the dark bar. */
export function Logo({ className = "h-[26px] w-auto" }: { className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/brand/equitify-assets.svg" alt="EquitiFy Assets" width={185} height={30} className={className} />;
}
