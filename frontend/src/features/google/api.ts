import { useQuery } from "@tanstack/react-query";

import { api } from "@/lib/api";

export interface GoogleAccount { id: string; email: string; status: string; last_error: string | null; last_used_at: string | null; connected_at: string; can_draft: boolean; can_drive: boolean }
export interface GoogleState { configured: boolean; redirect_uri: string; accounts: GoogleAccount[] }
export interface Guess { property: { id: string; label: string } | null; deal: { id: string; label: string } | null; property_options: { id: string; label: string }[] }
export interface MailItem {
  id: string; thread_id: string; subject: string; from: string | null; to: string | null; date: string | null; snippet: string; unread: boolean; link: string;
  attachments: { name: string; mime: string; size: number; inline: boolean }[];
  saved: { document_id: string | null; opportunity_id: string | null; property_id: string | null; attachments: number; saved_at: string } | null;
  guess: Guess | null;
}
export interface DriveItem { id: string; name: string; mime_type: string; modified_at: string | null; link: string | null; size: number | null; saved: { document_id: string | null; saved_at: string } | null }

export function useGoogle() {
  return useQuery({ queryKey: ["google"], queryFn: () => api.get<GoogleState>("/integrations/google") });
}
