import type { ExtensionContext, AgentToolResult } from "@earendil-works/pi-coding-agent";
import type { Api, Model } from "@earendil-works/pi-ai";
import { truncateHead, DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES } from "@earendil-works/pi-coding-agent";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { getProviderKind } from "./api.ts";
import { isAntigravityProvider, getAntigravityAuthSafe } from "./antigravity.ts";

// --- Formatting ---

export function formatResult(text: string, details: any): AgentToolResult<any> {
    const { content, truncated } = truncateHead(text, { maxLines: DEFAULT_MAX_LINES, maxBytes: DEFAULT_MAX_BYTES });
    return {
        content: [{ type: "text", text: content + (truncated ? "\n\n[Truncated]" : "") }],
        details
    };
}

// --- Model Selection & Target Resolution ---

export const SUPPORTED_PROVIDERS = ["antigravity", "google-generative-ai", "openai-responses", "openai-codex-responses", "xai", "anthropic-messages"];
const WEB_SEARCH_CONFIG_PATH = join(homedir(), ".pi", "agent", "web-search.json");

export type ExecutionTarget =
    | { type: "antigravity"; modelId: string }
    | { type: "model"; model: Model<Api> };

type WebSearchModelConfig =
    | { status: "missing"; path: string; }
    | { status: "configured"; path: string; provider: string; modelId: string; }
    | { status: "invalid"; path: string; error: string; };

export function isSupportedSearchModel(model: Model<Api> | undefined): model is Model<Api> {
    if (!model) return false;
    return getProviderKind(model) !== "unsupported";
}

export function describeModel(model: Model<Api>): string {
    return `${model.id} (${model.provider}/${model.api})`;
}

function getWebSearchConfigPath(): string {
    return process.env.PI_WEB_SEARCH_CONFIG || WEB_SEARCH_CONFIG_PATH;
}

export function readWebSearchModelConfig(): WebSearchModelConfig {
    const path = getWebSearchConfigPath();
    let raw: string;
    try {
        raw = readFileSync(path, "utf8");
    } catch (error: any) {
        if (error?.code === "ENOENT") return { status: "missing", path };
        return { status: "invalid", path, error: error?.message || String(error) };
    }

    let parsed: any;
    try {
        parsed = JSON.parse(raw);
    } catch (error: any) {
        return { status: "invalid", path, error: `Invalid JSON: ${error?.message || String(error)}` };
    }

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return { status: "invalid", path, error: "Expected a JSON object with provider and model fields" };
    }

    const provider = parsed.provider;
    const modelId = parsed.model ?? parsed.modelId;
    if (typeof provider !== "string" || provider.trim() === "") {
        return { status: "invalid", path, error: "Missing required string field: provider" };
    }
    if (typeof modelId !== "string" || modelId.trim() === "") {
        return { status: "invalid", path, error: "Missing required string field: model" };
    }

    return { status: "configured", path, provider: provider.trim(), modelId: modelId.trim() };
}

export function getAntigravityWebSearchTarget(): { path: string; modelId: string } | undefined {
    const config = readWebSearchModelConfig();
    if (config.status !== "configured") return undefined;
    if (!isAntigravityProvider(config.provider)) return undefined;
    return { path: config.path, modelId: config.modelId };
}

function getAvailableSupportedModels(ctx: ExtensionContext): string[] {
    try {
        return ctx.modelRegistry.getAvailable()
            .filter(isSupportedSearchModel)
            .map(describeModel);
    } catch {
        return [];
    }
}

/**
 * Resolves the execution target according to the 4-tier resolution chain:
 * 1. Explicit configuration file (~/.pi/agent/web-search.json)
 * 2. Current conversation model (ctx.model)
 * 3. Auto-discovered Antigravity authorization
 * 4. Missing / Unsupported configuration
 */
export async function resolveExecutionTarget(ctx: ExtensionContext): Promise<
    | { ok: true; target: ExecutionTarget }
    | { ok: false; errorResult: AgentToolResult<any> }
> {
    const config = readWebSearchModelConfig();
    if (config.status === "invalid") {
        return {
            ok: false,
            errorResult: formatResult(`Failed: Invalid web search model config at ${config.path}: ${config.error}. Fix the file or remove it to use the current conversation model.`, {
                error: "invalid_config",
                configPath: config.path,
                configError: config.error,
                supportedProviders: SUPPORTED_PROVIDERS,
            })
        };
    }

    // 1. Explicit config
    if (config.status === "configured") {
        if (isAntigravityProvider(config.provider)) {
            return { ok: true, target: { type: "antigravity", modelId: config.modelId } };
        }
        const model = ctx.modelRegistry.find(config.provider, config.modelId);
        if (!model) {
            return {
                ok: false,
                errorResult: formatResult(`Failed: Configured web search model ${config.provider}/${config.modelId} from ${config.path} was not found. Fix the file or remove it to use the current conversation model.`, {
                    error: "configured_model_not_found",
                    configPath: config.path,
                    configuredProvider: config.provider,
                    configuredModel: config.modelId,
                    supportedProviders: SUPPORTED_PROVIDERS,
                })
            };
        }
        if (!isSupportedSearchModel(model)) {
            return {
                ok: false,
                errorResult: formatResult(`Failed: Configured web search model ${describeModel(model)} from ${config.path} does not support native web search. Configure a model backed by ${SUPPORTED_PROVIDERS.join(", ")}, or remove the file to use the current conversation model.`, {
                    error: "unsupported_model",
                    configPath: config.path,
                    configuredModel: describeModel(model),
                    configuredProvider: config.provider,
                    supportedProviders: SUPPORTED_PROVIDERS,
                })
            };
        }
        return { ok: true, target: { type: "model", model } };
    }

    // 2. Current conversation model
    if (ctx.model) {
        if (isAntigravityProvider(ctx.model.provider) || ctx.model.api === "antigravity-api") {
            return { ok: true, target: { type: "antigravity", modelId: ctx.model.id } };
        }
        if (isSupportedSearchModel(ctx.model)) {
            return { ok: true, target: { type: "model", model: ctx.model } };
        }
    }

    // 3. Auto-discovery of Antigravity auth
    const auth = await getAntigravityAuthSafe(ctx);
    if (auth) {
        return { ok: true, target: { type: "antigravity", modelId: "gemini-3.7-flash-tiered" } };
    }

    // 4. Missing configuration
    return { ok: false, errorResult: missingConfigResult(ctx) };
}

export async function getModel(ctx: ExtensionContext): Promise<Model<Api> | undefined> {
    return isSupportedSearchModel(ctx.model) ? ctx.model : undefined;
}

export async function getWebSearchModel(ctx: ExtensionContext): Promise<Model<Api> | undefined> {
    const target = await resolveExecutionTarget(ctx);
    if (target.ok && target.target.type === "model") {
        return target.target.model;
    }
    return getModel(ctx);
}

// --- Universal HTTP Fetch Helper for Fallback URL extraction ---

export async function fetchUrlText(url: string, signal?: AbortSignal): Promise<{ url: string; title?: string; text: string }> {
    const res = await fetch(url, {
        headers: {
            "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.7",
        },
        signal,
    });
    if (!res.ok) {
        throw new Error(`Failed to fetch ${url} (HTTP ${res.status}: ${res.statusText})`);
    }
    const html = await res.text();
    const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    const title = titleMatch ? titleMatch[1].trim() : undefined;

    let cleaned = html
        .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, " ")
        .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, " ")
        .replace(/<noscript\b[^<]*(?:(?!<\/noscript>)<[^<]*)*<\/noscript>/gi, " ")
        .replace(/<svg\b[^<]*(?:(?!<\/svg>)<[^<]*)*<\/svg>/gi, " ")
        .replace(/<!--[\s\S]*?-->/g, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, " ")
        .trim();

    if (cleaned.length > 50000) {
        cleaned = cleaned.slice(0, 50000) + "\n...[Content truncated]";
    }

    return { url, title, text: cleaned };
}

// --- Error Results ---

export function missingConfigResult(ctx: ExtensionContext): AgentToolResult<any> {
    const availableSupportedModels = getAvailableSupportedModels(ctx);
    const supportedList = SUPPORTED_PROVIDERS.join(", ");

    if (ctx.model) {
        const availableHint = availableSupportedModels.length > 0
            ? ` Select one of these configured supported models manually: ${availableSupportedModels.join(", ")}.`
            : ` Configure and select a supported provider: ${supportedList}.`;
        const msg = `The current model ${describeModel(ctx.model)} does not support native web search. pi-web-search will not switch to another configured model automatically to avoid unexpected API costs.${availableHint}`;
        return {
            content: [{ type: "text", text: `Failed: ${msg}` }],
            details: {
                error: "unsupported_model",
                currentModel: describeModel(ctx.model),
                availableSupportedModels,
                supportedProviders: SUPPORTED_PROVIDERS,
            }
        };
    }

    const availableHint = availableSupportedModels.length > 0
        ? ` Select one of these configured supported models manually: ${availableSupportedModels.join(", ")}.`
        : ` Configure and select a supported provider: ${supportedList}.`;
    const msg = `No current model selected for web search.${availableHint}`;
    return {
        content: [{ type: "text", text: `Failed: ${msg}` }],
        details: {
            error: "missing_config",
            availableSupportedModels,
            supportedProviders: SUPPORTED_PROVIDERS,
        }
    };
}

export function missingWebSearchConfigResult(ctx: ExtensionContext): AgentToolResult<any> {
    const config = readWebSearchModelConfig();
    const availableSupportedModels = getAvailableSupportedModels(ctx);
    const supportedList = SUPPORTED_PROVIDERS.join(", ");

    if (config.status === "invalid") {
        return {
            content: [{ type: "text", text: `Failed: Invalid web search model config at ${config.path}: ${config.error}. Fix the file or remove it to use the current conversation model.` }],
            details: {
                error: "invalid_config",
                configPath: config.path,
                configError: config.error,
                supportedProviders: SUPPORTED_PROVIDERS,
            }
        };
    }

    if (config.status === "configured") {
        const model = ctx.modelRegistry.find(config.provider, config.modelId);
        if (!model && !isAntigravityProvider(config.provider)) {
            return {
                content: [{ type: "text", text: `Failed: Configured web search model ${config.provider}/${config.modelId} from ${config.path} was not found. Fix the file or remove it to use the current conversation model.` }],
                details: {
                    error: "configured_model_not_found",
                    configPath: config.path,
                    configuredProvider: config.provider,
                    configuredModel: config.modelId,
                    availableSupportedModels,
                    supportedProviders: SUPPORTED_PROVIDERS,
                }
            };
        }
    }

    return missingConfigResult(ctx);
}

export function errorResult(e: Error): AgentToolResult<any> {
    return { content: [{ type: "text", text: `Error: ${e.message}` }], details: { error: true } };
}
