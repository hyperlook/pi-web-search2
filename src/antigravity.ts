import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

export const ANTIGRAVITY_HOSTS = [
    "https://daily-cloudcode-pa.sandbox.googleapis.com",
    "https://daily-cloudcode-pa.googleapis.com",
    "https://cloudcode-pa.googleapis.com",
];
export const ANTIGRAVITY_HOST = ANTIGRAVITY_HOSTS[0];
export const ANTIGRAVITY_DEFAULT_MODEL = "gemini-3.7-flash-tiered";
export const ANTIGRAVITY_PROVIDERS = ["antigravity", "google-antigravity"] as const;

export type AntigravityAuth = {
    accessToken: string;
    project: string;
    hosts: string[];
    headers: Record<string, string>;
};

function platformMetadata() {
    if (process.platform === "darwin") {
        return process.arch === "arm64" ? "DARWIN_ARM64" : "DARWIN";
    }
    if (process.platform === "linux") return "LINUX";
    if (process.platform === "win32") return "WINDOWS";
    return "PLATFORM_UNSPECIFIED";
}

function authHeaders(accessToken: string): Record<string, string> {
    const os =
        process.platform === "darwin" ? "darwin" : process.platform === "win32" ? "windows" : "linux";
    const arch = process.arch === "x64" ? "amd64" : process.arch;

    return {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        "User-Agent": `antigravity/1.15.8 ${os}/${arch}`,
        "X-Goog-Api-Client": "google-cloud-sdk vscode_cloudshelleditor/0.1",
        "Client-Metadata": JSON.stringify({
            ideType: "ANTIGRAVITY",
            platform: platformMetadata(),
            pluginType: "GEMINI",
        }),
    };
}

export async function getAntigravityAuth(ctx?: ExtensionContext): Promise<AntigravityAuth> {
    // 1. 优先通过 Pi 运行时上下文获取（会自动通过 pi-antigravity 的 OAuth 流程刷新 Token）
    if (ctx?.modelRegistry) {
        try {
            const rawKey = await ctx.modelRegistry.getApiKeyForProvider("antigravity");
            if (rawKey) {
                try {
                    const parsed = JSON.parse(rawKey);
                    if (parsed.token) {
                        return {
                            accessToken: parsed.token,
                            project: parsed.projectId || "antigravity-default",
                            hosts: ANTIGRAVITY_HOSTS,
                            headers: authHeaders(parsed.token),
                        };
                    }
                } catch {
                    return {
                        accessToken: rawKey,
                        project: "antigravity-default",
                        hosts: ANTIGRAVITY_HOSTS,
                        headers: authHeaders(rawKey),
                    };
                }
            }
        } catch {
            // 继续向下尝试 fallback
        }
    }

    // 2. 尝试从 ~/.pi/agent/auth.json 读取
    try {
        const authPath = join(homedir(), ".pi", "agent", "auth.json");
        if (existsSync(authPath)) {
            const content = readFileSync(authPath, "utf8");
            const parsed = JSON.parse(content);
            const ag = parsed?.antigravity;
            if (ag?.access) {
                return {
                    accessToken: ag.access,
                    project: ag.projectId || "antigravity-default",
                    hosts: ANTIGRAVITY_HOSTS,
                    headers: authHeaders(ag.access),
                };
            }
        }
    } catch {
        // 继续向下尝试 fallback
    }

    // 3. 环境变量支持
    const envToken = process.env.ANTIGRAVITY_TOKEN || process.env.ANTIGRAVITY_ACCESS_TOKEN;
    if (envToken) {
        return {
            accessToken: envToken,
            project: process.env.ANTIGRAVITY_PROJECT_ID || "antigravity-default",
            hosts: ANTIGRAVITY_HOSTS,
            headers: authHeaders(envToken),
        };
    }

    throw new Error("未找到 Antigravity 认证凭证。请在 Pi 中运行 `/login antigravity` 进行授权登录。");
}

export async function getAntigravityAuthSafe(ctx?: ExtensionContext): Promise<AntigravityAuth | null> {
    try {
        return await getAntigravityAuth(ctx);
    } catch {
        return null;
    }
}

export function isAntigravityProvider(provider: string): boolean {
    return (ANTIGRAVITY_PROVIDERS as readonly string[]).includes(provider);
}
