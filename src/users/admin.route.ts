import { Router } from "express";
import { z } from "zod";
import { isAdminMiddleware } from "../auth/auth.middleware";
import { query } from "../db";

const router = Router();
router.use(isAdminMiddleware);

router.get("/", async (req, res) => {
    const input = z.object({
        search: z.string().trim().max(100).default(""),
        friends: z.enum(["true", "false"]).optional(),
        page: z.coerce.number().int().min(1).max(1000000).default(1),
    }).safeParse(req.query);
    if (!input.success) return res.sendStatus(400);
    const { search, friends, page } = input.data;
    const { rows } = await query(
        `SELECT id, nickname, email, role, is_friend AS "isFriend"
         FROM users WHERE (strpos(lower(nickname), lower($1)) > 0
            OR strpos(lower(email), lower($1)) > 0 OR id::text = $1)
            AND (NOT $2::boolean OR is_friend)
         ORDER BY id DESC LIMIT 31 OFFSET $3`,
        [search, friends === "true", (page - 1) * 30]
    );
    res.json({ users: rows.slice(0, 30), hasNext: rows.length > 30 });
});

const bulkFriendInput = z.object({
    userIds: z.array(z.number().int().positive().max(2147483647)).min(1).max(100),
    isFriend: z.boolean(),
}).strict();

router.patch("/friends", async (req, res) => {
    const input = bulkFriendInput.safeParse(req.body);
    if (!input.success) {
        return res.status(400).json({ message: "회원 번호 1~100개와 친구 지정 여부가 필요합니다." });
    }
    const ids = [...new Set(input.data.userIds)];
    // 모든 대상의 자격을 확인한 뒤 같은 SQL 문에서 변경한다.
    const { rows } = await query(
        `WITH eligible AS (
            SELECT id FROM users WHERE id = ANY($1::int[]) AND role = 'user'
            ORDER BY id FOR UPDATE
         ), changed AS (
            UPDATE users SET is_friend = $2
            WHERE id IN (SELECT id FROM eligible) AND is_friend <> $2
              AND (SELECT count(*) FROM eligible) = cardinality($1::int[])
            RETURNING id
         )
         SELECT (SELECT count(*)::int FROM eligible) AS eligible,
                (SELECT count(*)::int FROM changed) AS "changedCount"`,
        [ids, input.data.isFriend]
    );
    if (rows[0].eligible !== ids.length) {
        return res.status(409).json({ message: "지정할 수 없는 회원이 포함되어 있습니다. 목록을 새로고침해 주세요." });
    }
    res.json({ changedCount: rows[0].changedCount });
});

router.patch("/:id/friend", async (req, res) => {
    const id = z.coerce.number().int().positive().max(2147483647).safeParse(req.params.id);
    const body = z.object({ isFriend: z.boolean() }).strict().safeParse(req.body);
    if (!id.success || !body.success) return res.sendStatus(400);
    const { rows } = await query(
        `UPDATE users SET is_friend = $2 WHERE id = $1 AND role = 'user'
         RETURNING id, is_friend AS "isFriend"`, [id.data, body.data.isFriend]
    );
    if (!rows.length) return res.status(404).json({ message: "지정 가능한 회원이 아닙니다." });
    res.json(rows[0]);
});

export default router;
