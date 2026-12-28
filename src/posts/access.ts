import { z } from "zod";

export const audience = z.enum(["public", "friends", "private"]);

// Only SQL aliases/parameter positions are interpolated. Identity comes from the verified token.
export const readable = (position: number) =>
    `(NOT p.is_private OR EXISTS (
        SELECT 1 FROM users viewer WHERE viewer.id = $${position}
        AND (viewer.role = 'admin' OR (p.friends_only AND viewer.is_friend))
    ))`;

export const audienceColumn = `CASE WHEN friends_only THEN 'friends'
    WHEN is_private THEN 'private' ELSE 'public' END AS visibility`;
