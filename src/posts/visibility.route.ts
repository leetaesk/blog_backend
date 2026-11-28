import { Router } from "express";
import { isAdminMiddleware } from "../auth/auth.middleware";
import { listInput, listPosts, setVisibility, visibilityInput } from "./visibility";

const router = Router();
router.use(isAdminMiddleware);
router.get("/", async (req, res) => {
    const parsed = listInput.safeParse({ beforeId: req.query.beforeId === undefined ? undefined : Number(req.query.beforeId) });
    if (!parsed.success) return res.status(400).json({ message: "페이지 기준 ID가 올바르지 않습니다." });
    res.set("Cache-Control", "no-store").json(await listPosts(parsed.data));
});
router.patch("/", async (req, res) => {
    const parsed = visibilityInput.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "게시글 ID 1~100개와 공개 여부가 필요합니다." });
    res.json(await setVisibility(parsed.data));
});
export default router;
