import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import type { OAuthServerProvider } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import { InvalidClientMetadataError, InvalidGrantError, InvalidScopeError, InvalidTargetError, InvalidTokenError, UnsupportedGrantTypeError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { createOAuthMetadata, mcpAuthRouter, getOAuthProtectedResourceMetadataUrl } from "@modelcontextprotocol/sdk/server/auth/router.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import { isAdminMiddleware } from "../auth/auth.middleware";
import pool from "../db";

const issuer = new URL(process.env.BLOG_API_ORIGIN ?? "https://api.leetaesk.com");
const frontend = new URL(process.env.BLOG_WEB_ORIGIN ?? "https://leetaesk.com");
const resource = new URL("/mcp", issuer);
const scope = "posts:manage";
const random = () => randomBytes(32).toString("base64url");
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const consentPath = "/api/mcp/consent";
const cookieOptions = { httpOnly: true, secure: issuer.protocol === "https:", sameSite: "lax" as const, path: consentPath };
const invalidGrant = () => new InvalidGrantError("연결 요청이 만료되었거나 유효하지 않습니다.");

function validateResource(requested?: URL) {
    if (requested && requested.href !== resource.href) throw new InvalidTargetError("Invalid MCP resource");
}

const provider: OAuthServerProvider = {
    clientsStore: {
        async getClient(id) {
            const result = await pool.query("SELECT metadata FROM mcp_clients WHERE id=$1", [id]);
            return result.rows[0]?.metadata;
        },
        async registerClient(metadata) {
            for (const uri of metadata.redirect_uris) {
                const url = new URL(uri);
                const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
                if (url.username || url.password || url.hash || !(url.protocol === "https:" || (local && url.protocol === "http:"))) {
                    throw new InvalidClientMetadataError("HTTPS 또는 로컬 HTTP 콜백 주소가 필요합니다.");
                }
            }
            const client = { ...metadata, client_id: randomUUID(), client_id_issued_at: Math.floor(Date.now() / 1000) };
            await pool.query("INSERT INTO mcp_clients(id,metadata) VALUES($1,$2)", [client.client_id, client]);
            return client;
        },
    },
    async authorize(client, params, res) {
        validateResource(params.resource);
        if (params.scopes?.some(s => s !== scope)) throw new InvalidScopeError("Unknown scope");
        const requestId = random();
        const browser = random();
        await pool.query("DELETE FROM mcp_grants WHERE expires_at <= now()");
        await pool.query(
            `INSERT INTO mcp_grants(credential_hash,stage,client_id,browser_hash,redirect_uri,state,challenge,expires_at)
             VALUES($1,'pending',$2,$3,$4,$5,$6,now()+interval '10 minutes')`,
            [hash(requestId), client.client_id, hash(browser), params.redirectUri, params.state, params.codeChallenge]
        );
        res.cookie(`mcp_${requestId}`, browser, { ...cookieOptions, maxAge: 600000 });
        res.redirect(new URL(`/mcp/connect#${requestId}`, frontend).href);
    },
    async challengeForAuthorizationCode(client, code) {
        const result = await pool.query(
            "SELECT challenge FROM mcp_grants WHERE stage='code' AND client_id=$1 AND credential_hash=$2 AND expires_at>now()",
            [client.client_id, hash(code)]
        );
        if (!result.rowCount) throw invalidGrant();
        return result.rows[0].challenge;
    },
    async exchangeAuthorizationCode(client, code, _verifier, redirectUri, requestedResource) {
        validateResource(requestedResource);
        const token = random();
        const result = await pool.query(
            `UPDATE mcp_grants g SET stage='token', credential_hash=$4, expires_at=now()+interval '6 months'
             FROM users u WHERE u.id=g.user_id AND u.role='admin' AND stage='code' AND client_id=$1
             AND credential_hash=$2 AND redirect_uri=$3 AND expires_at>now()
             RETURNING floor(extract(epoch FROM (g.expires_at - now())))::integer AS expires_in`,
            [client.client_id, hash(code), redirectUri, hash(token)]
        );
        if (!result.rowCount) throw invalidGrant();
        return { token_type: "Bearer", access_token: token, expires_in: result.rows[0].expires_in, scope };
    },
    async exchangeRefreshToken() {
        throw new UnsupportedGrantTypeError("새 관리자 승인이 필요합니다.");
    },
    async verifyAccessToken(token) {
        const result = await pool.query(
            `SELECT client_id, expires_at FROM mcp_grants g JOIN users u ON u.id=g.user_id
             WHERE stage='token' AND credential_hash=$1 AND expires_at>now() AND u.role='admin'`, [hash(token)]
        );
        if (!result.rowCount) throw new InvalidTokenError("Expired or unauthorized MCP session");
        const row = result.rows[0];
        return { token, resource, clientId: row.client_id, scopes: [scope], expiresAt: Math.floor(row.expires_at.getTime()/1000) };
    },
    async revokeToken(client, { token }) {
        await pool.query("DELETE FROM mcp_grants WHERE stage='token' AND client_id=$1 AND credential_hash=$2", [client.client_id, hash(token)]);
    },
};

export const mcpBearerAuth = requireBearerAuth({
    verifier: provider, requiredScopes: [scope], expectedResource: resource,
    resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(resource),
});
export const oauthRouter = Router();
const authOptions = { provider, issuerUrl: issuer, resourceServerUrl: resource, scopesSupported: [scope], resourceName: "Leetaesk Blog" };
oauthRouter.get("/.well-known/oauth-authorization-server", (_req, res) => {
    res.json({ ...createOAuthMetadata(authOptions), grant_types_supported: ["authorization_code"] });
});
oauthRouter.use(mcpAuthRouter(authOptions));

const consent = Router();
oauthRouter.use(consentPath, consent);
consent.use((_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
consent.use(isAdminMiddleware);
consent.use("/:id", (req, res, next) => {
    const cookie = req.cookies?.[`mcp_${req.params.id}`];
    if (!/^[A-Za-z0-9_-]{43}$/.test(req.params.id) || typeof cookie !== "string") {
        return res.status(400).json({ message: "연결을 시작한 브라우저에서 다시 시도해주세요." });
    }
    res.locals.binding = [hash(req.params.id), hash(cookie)];
    next();
});
const pending = "stage='pending' AND credential_hash=$1 AND browser_hash=$2 AND expires_at>now()";
consent.get("/:id", async (_req, res) => {
    const result = await pool.query(
        `SELECT c.metadata->>'client_name' AS name, g.redirect_uri FROM mcp_grants g
         JOIN mcp_clients c ON c.id=g.client_id WHERE ${pending}`, res.locals.binding
    );
    if (!result.rowCount) return res.status(410).json({ message: invalidGrant().message });
    const row = result.rows[0];
    res.json({ name: row.name, destination: new URL(row.redirect_uri).origin });
});
consent.post("/:id", async (req, res) => {
    const decision = z.object({ approve: z.boolean() }).safeParse(req.body);
    if (!decision.success) return res.sendStatus(400);
    const code = random();
    const approved = decision.data.approve;
    const sql = approved
        ? `UPDATE mcp_grants SET stage='code', credential_hash=$3, browser_hash=NULL, user_id=$4,
           expires_at=now()+interval '1 minute' WHERE ${pending}`
        : `DELETE FROM mcp_grants WHERE ${pending}`;
    const args = approved ? [...res.locals.binding, hash(code), req.user!.userId] : res.locals.binding;
    const result = await pool.query(sql + " RETURNING redirect_uri, state", args);
    if (!result.rowCount) return res.status(410).json({ message: invalidGrant().message });
    res.clearCookie(`mcp_${req.params.id}`, cookieOptions);
    const callback = new URL(result.rows[0].redirect_uri);
    callback.searchParams.set(approved ? "code" : "error", approved ? code : "access_denied");
    if (result.rows[0].state) callback.searchParams.set("state", result.rows[0].state);
    res.json({ redirect: callback.href });
});
