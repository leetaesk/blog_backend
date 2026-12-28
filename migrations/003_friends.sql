-- Keep friends-only posts hidden from legacy public queries, sitemaps and notifications.
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS is_friend boolean NOT NULL DEFAULT false;
ALTER TABLE public.posts ADD COLUMN IF NOT EXISTS friends_only boolean NOT NULL DEFAULT false
    CHECK (NOT friends_only OR is_private);
ALTER TABLE public.drafts ADD COLUMN IF NOT EXISTS visibility text NOT NULL DEFAULT 'public'
    CHECK (visibility IN ('public', 'friends', 'private'));
