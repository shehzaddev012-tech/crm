import type { ReactNode } from "react";

/** Breadcrumb on the left; page controls (search, scope) on the right. */
export function ContextBar({ location, children }: { location: string; children?: ReactNode }) {
  return (
    <div className="context-bar">
      <div className="crumb" aria-label="Location">
        <span>Workspace</span>
        <span className="crumb-sep" aria-hidden="true">/</span>
        <span>{location}</span>
      </div>
      {children && <div className="workspace-controls">{children}</div>}
    </div>
  );
}
