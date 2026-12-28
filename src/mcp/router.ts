import { mcpBearerAuth } from "./oauth";
import { Router } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { listInput, listPosts, setVisibility, visibilityInput } from "../posts/visibility";

const router = Router();
const toolResult = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value) }] });

router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
});
router.use(mcpBearerAuth);
router.post("/", async (req, res) => {
    const server = new McpServer({ name: "leetaesk-blog", version: "1.0.0" });
    server.registerTool("list_posts", {
        description: "공개·비공개 게시글 ID와 제목을 최신 ID 순으로 조회합니다. 다음 페이지는 nextBeforeId를 beforeId로 전달하세요.",
        inputSchema: listInput.shape,
        annotations: { readOnlyHint: true },
    }, async (input) => toolResult(await listPosts(input)));
    server.registerTool("set_post_visibility", {
        description: "지정한 게시글의 공개 여부를 일괄 변경합니다. visibility에 public, friends, private 중 하나를 입력하세요. 기존 isPrivate와 동시에 지정할 수 없습니다.",
        inputSchema: visibilityInput.shape,
        annotations: { idempotentHint: true },
    }, async (input) => toolResult(await setVisibility(input)));

    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.once("close", () => { void server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
});
router.all("/", (_req, res) => res.set("Allow", "POST").sendStatus(405));
export default router;
