import crypto from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import type { AgentIdentity, AgentRole } from "@/types/database";

export function hashAgentToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function generateAgentToken(): { rawToken: string; prefix: string; hash: string } {
  const secret = crypto.randomBytes(24).toString("hex");
  const rawToken = `sk_kb_${secret}`;
  const prefix = rawToken.slice(0, 12);
  const hash = hashAgentToken(rawToken);
  return { rawToken, prefix, hash };
}

export interface AuthenticatedAgent {
  agent: AgentIdentity;
  groupId: string;
  role: AgentRole;
}

export async function authenticateAgentRequest(
  authHeader: string | null,
  db?: SupabaseClient
): Promise<AuthenticatedAgent | null> {
  if (!authHeader) {
    return null;
  }

  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!bearerMatch) {
    return null;
  }

  const rawToken = bearerMatch[1].trim();
  if (!rawToken.startsWith("sk_kb_")) {
    return null;
  }

  const hash = hashAgentToken(rawToken);
  const admin = db ?? createAdminClient();
  const nowIso = new Date().toISOString();

  // Atomically verify active token and persist last_used_at in one awaited roundtrip
  // (PostgREST builders are lazy and never execute HTTP requests unless awaited).
  const { data, error } = await admin
    .from("agent_tokens")
    .update({ last_used_at: nowIso })
    .eq("token_hash", hash)
    .is("revoked_at", null)
    .select(
      "id, group_id, name, token_prefix, role, last_used_at, revoked_at, created_by, created_at"
    )
    .maybeSingle();

  if (error || !data) {
    return null;
  }

  return {
    agent: data as AgentIdentity,
    groupId: data.group_id,
    role: data.role as AgentRole,
  };
}

export function agentHasRole(agentRole: AgentRole, required: "read" | "write" | "admin"): boolean {
  const rank: Record<AgentRole, number> = { read: 1, write: 2, admin: 3 };
  return rank[agentRole] >= rank[required];
}
