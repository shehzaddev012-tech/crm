import { redirect } from "next/navigation";
import type { ReactNode } from "react";

import { AppHeader } from "@/components/app-header";
import { getSession } from "@/lib/auth";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await getSession();
  if (!user) redirect("/login");

  return (
    <>
      <a className="skip-link" href="#main">Skip to workspace</a>
      <AppHeader user={{ name: user.name, email: user.email }} />
      <div className="frame">
        {children}
        <footer className="footer">
          <span><i />EquitiFy Assets CRM</span>
          <p>Signed in as {user.name}.</p>
        </footer>
      </div>
    </>
  );
}
