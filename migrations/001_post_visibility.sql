ALTER TABLE public.posts ADD COLUMN IF NOT EXISTS is_private boolean NOT NULL DEFAULT false;
