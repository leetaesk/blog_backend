CREATE TABLE IF NOT EXISTS public.mcp_clients (
    id text PRIMARY KEY,
    metadata jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS public.mcp_grants (
    credential_hash text PRIMARY KEY,
    stage text NOT NULL CHECK (stage IN ('pending', 'code', 'token')),
    client_id text NOT NULL REFERENCES public.mcp_clients(id),
    browser_hash text,
    redirect_uri text NOT NULL,
    state text,
    challenge text NOT NULL,
    user_id integer REFERENCES public.users(id) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS mcp_grants_expiry ON public.mcp_grants(expires_at);
