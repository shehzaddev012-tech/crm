import { redirect } from "next/navigation";
import { Suspense } from "react";

import { HomeView } from "@/components/home/home-view";
import { canViewTeam } from "@/lib/access";
import { getSession } from "@/lib/auth";

export const metadata = { title: "Home · EquitiFy Assets CRM" };

export default async function HomePage() {
  const user = await getSession();
  if (!user) redirect("/login");
  // useSearchParams (My work / Team) needs a Suspense boundary.
  return (
    <Suspense>
      <HomeView canViewTeam={canViewTeam(user.role)} />
    </Suspense>
  );
}
