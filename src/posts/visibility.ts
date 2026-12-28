import { audience, audienceColumn } from "./access";
import { z } from "zod";
import pool, { query } from "../db";

const postId = z.number().int().positive().max(2147483647);
export const listInput = z.object({ beforeId: postId.optional() });
export const visibilityInput = z.object({
    postIds: z.array(postId).min(1).max(100),
    isPrivate: z.boolean().optional(),
    visibility: audience.optional(),
});

export async function listPosts({ beforeId }: z.infer<typeof listInput>) {
    const { rows } = await query(
        `SELECT id, title, is_private AS "isPrivate", ${audienceColumn} FROM posts
         WHERE ($1::integer IS NULL OR id < $1)
         ORDER BY id DESC LIMIT 51`, [beforeId ?? null]
    );
    const posts = rows.slice(0, 50);
    return { posts, nextBeforeId: rows.length > 50 ? posts[49].id : null };
}

export async function setVisibility({ postIds, isPrivate, visibility }: z.infer<typeof visibilityInput>) {
    if ((visibility === undefined) === (isPrivate === undefined)) {
        throw Object.assign(new Error("공개 범위를 하나 선택해 주세요."), { status: 400 });
    }
    const scope = visibility ?? (isPrivate ? "private" : "public");
    const ids = [...new Set(postIds)];
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const locked = await client.query(
            "SELECT id FROM posts WHERE id = ANY($1::integer[]) ORDER BY id FOR UPDATE", [ids]
        );
        if (locked.rowCount !== ids.length) {
            throw Object.assign(new Error("선택한 게시글 중 일부를 찾을 수 없습니다."), { status: 404 });
        }
        const updated = await client.query(
            `UPDATE posts SET is_private = $2, friends_only = $3, updated_at = CURRENT_TIMESTAMP
             WHERE id = ANY($1::integer[]) AND (is_private <> $2 OR friends_only <> $3)`, [ids, scope !== "public", scope === "friends"]
        );
        await client.query("COMMIT");
        return { postIds: ids, visibility: scope, isPrivate: scope !== "public", changedCount: updated.rowCount };
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}
