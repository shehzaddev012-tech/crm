import { NextResponse } from "next/server";
import { z } from "zod";

import { canViewTeam } from "@/lib/access";
import { getSession } from "@/lib/auth";
import { loadHome } from "@/server/home";

export const dynamic = "force-dynamic";

const query = z.object({ scope: z.enum(["mine", "team"]).default("mine") });

export async function GET(req: Request) {
  const user = await getSession();
  if (!user) return NextResponse.json({ detail: "Sign in required" }, { status: 401 });

  const parsed = query.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!parsed.success) return NextResponse.json({ detail: "Scope must be mine or team" }, { status: 422 });
  if (parsed.data.scope === "team" && !canViewTeam(user.role)) {
    return NextResponse.json({ detail: "Your role can only see your own work" }, { status: 403 });
  }

  try {
    return NextResponse.json(await loadHome(user, parsed.data.scope), { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    console.error("home load failed", e);
    return NextResponse.json({ detail: "Home could not be loaded" }, { status: 500 });
  }
}
