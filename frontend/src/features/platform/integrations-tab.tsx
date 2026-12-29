"use client";

import { useMutation } from "@tanstack/react-query";
import { ExternalLink, Mail } from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/misc";
import { api, errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatRelative } from "@/lib/utils";

import { useGoogle } from "@/features/google/api";

/** The live connections: the Google accounts (Gmail and Drive) used by Mail & Drive and the on-market scan. */
export function IntegrationsTab() {
  const { can } = useAuth();
  const { data, isLoading } = useGoogle();
  const connect = useMutation({
    mutationFn: () => api.post<{ url: string }>("/integrations/google/connect", {}),
    onSuccess: (r) => { window.location.href = r.url; },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (isLoading) return <Skeleton className="h-40 w-full max-w-2xl" />;

  const configured = !!data?.configured;
  const accounts = data?.accounts ?? [];

  return (
    <Card className="max-w-2xl">
      <CardHeader
        title={<span className="flex items-center gap-2"><Mail className="size-4" /> Google (Gmail and Drive)</span>}
        description="Files email and Drive files against deals, drafts letter-of-intent replies, and reads Crexi and LoopNet alert emails for On-market."
        actions={
          can("platform", "edit") ? (
            <Button size="sm" onClick={() => connect.mutate()} loading={connect.isPending} disabled={!configured}>
              Connect Google account
            </Button>
          ) : undefined
        }
      />
      <div className="divide-y divide-line">
        {!configured && (
          <p className="px-4 py-3 text-sm text-negative">Google sign-in is not set up on the server (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET).</p>
        )}
        {configured && accounts.length === 0 && (
          <p className="px-4 py-3 text-sm text-ink-3">No account connected yet. Connect hisham@equitify.net so alert emails reach On-market.</p>
        )}
        {accounts.map((a) => (
          <div key={a.id} className="flex items-start justify-between gap-3 px-4 py-2.5">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-ink">{a.email}</p>
              <p className="truncate text-xs text-ink-3">
                {a.last_error ? (
                  <span className="text-negative">{a.last_error}</span>
                ) : (
                  <>
                    Gmail{a.can_draft ? " and drafts" : ""}{a.can_drive ? ", Drive" : ""}
                    {" · "}
                    {a.last_used_at ? `last used ${formatRelative(a.last_used_at)}` : `connected ${formatRelative(a.connected_at)}`}
                  </>
                )}
              </p>
            </div>
            <Badge tone={a.status === "connected" ? "green" : "red"} dot>
              {a.status === "connected" ? "Connected" : a.status}
            </Badge>
          </div>
        ))}
      </div>
      <div className="border-t border-line px-4 py-2.5">
        <Link href="/mail" className="inline-flex items-center gap-1 text-xs font-medium text-accent-ink hover:underline">
          Open Mail & Drive <ExternalLink className="size-3" />
        </Link>
      </div>
    </Card>
  );
}
