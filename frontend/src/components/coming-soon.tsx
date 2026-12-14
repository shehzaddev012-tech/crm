import { ContextBar } from "@/components/context-bar";

/** Stand-in for a module that is built later. */
export function ComingSoon({ title, kicker }: { title: string; kicker: string }) {
  return (
    <>
      <ContextBar location={title} />
      <main id="main" tabIndex={-1}>
        <div className="page-head">
          <p className="wv-kicker" style={{ margin: 0 }}><span style={{ width: 24, height: 2, background: "var(--brand)" }} />{kicker}</p>
          <h1>{title}</h1>
          <p>This section is built in a later module.</p>
        </div>
      </main>
    </>
  );
}
