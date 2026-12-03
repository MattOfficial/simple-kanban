import type { SupabaseClient } from "@supabase/supabase-js";

export interface VerifiedAuthUser {
  id: string;
  email?: string;
  user_metadata?: Record<string, unknown>;
}

interface CachedJwk {
  kty: string;
  key_ops: string[];
  alg?: string;
  kid?: string;
  [key: string]: unknown;
}

interface CachedJwks {
  keys: CachedJwk[];
  fetchedAt: number;
}

const JWKS_CACHE_TTL_MS = 30 * 60 * 1000;
let cachedJwks: CachedJwks | null = null;
let inflightJwksPromise: Promise<CachedJwks | null> | null = null;

async function getProjectJwks(): Promise<CachedJwks | null> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!supabaseUrl) return null;

  const now = Date.now();
  if (cachedJwks && cachedJwks.keys.length > 0 && now - cachedJwks.fetchedAt < JWKS_CACHE_TTL_MS) {
    return cachedJwks;
  }

  if (!inflightJwksPromise) {
    inflightJwksPromise = fetch(
      `${supabaseUrl.replace(/\/+$/, "")}/auth/v1/.well-known/jwks.json`,
      { cache: "force-cache" }
    )
      .then(async (res) => {
        if (!res.ok) return null;
        const body = (await res.json()) as { keys?: CachedJwk[] };
        if (!body?.keys || body.keys.length === 0) return null;
        const entry: CachedJwks = { keys: body.keys, fetchedAt: Date.now() };
        cachedJwks = entry;
        return entry;
      })
      .catch(() => null)
      .finally(() => {
        inflightJwksPromise = null;
      });
  }

  return inflightJwksPromise;
}

/**
 * Verifies the user's Supabase JWT using cached asymmetric JWKS via WebCrypto (< 2ms warm)
 * and falls back to supabase.auth.getUser() when needed (e.g. symmetric JWT or key rotation).
 */
export async function getVerifiedAuthUser(
  supabase: SupabaseClient
): Promise<VerifiedAuthUser | null> {
  const jwks = await getProjectJwks();
  const { data: claimsData, error: claimsError } = await supabase.auth.getClaims(
    undefined,
    jwks ? { jwks: { keys: jwks.keys } } : undefined
  );

  const claims = claimsData?.claims as Record<string, unknown> | undefined;
  if (!claimsError && claims && typeof claims.sub === "string" && claims.sub) {
    return {
      id: claims.sub,
      email: typeof claims.email === "string" ? claims.email : undefined,
      user_metadata:
        claims.user_metadata && typeof claims.user_metadata === "object"
          ? (claims.user_metadata as Record<string, unknown>)
          : undefined,
    };
  }

  cachedJwks = null;
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return null;
  return {
    id: user.id,
    email: user.email,
    user_metadata: user.user_metadata,
  };
}
