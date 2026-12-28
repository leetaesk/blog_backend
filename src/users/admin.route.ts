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
