import type { ExtensionContext, AgentToolUpdateCallback } from "@earendil-works/pi-coding-agent";
import { Type, type Static } from "typebox";
import { callApiStream, callAntigravityStream, applyCitations, getConfig } from "./api.ts";
import { resolveExecutionTarget, fetchUrlText, formatResult, errorResult } from "./utils.ts";

export const UrlContextSchema = Type.Object({
    urls: Type.Array(Type.String(), { 
        description: "Public URLs to analyze (web pages, documents, images, YouTube videos, etc).",
        minItems: 1,
        maxItems: 20
    }),
    query: Type.Optional(Type.String({ 
        description: "Optional question or specific task to perform on the URLs. If omitted, provides a comprehensive summary and key information extraction." 
    })),
});
export type UrlContextInput = Static<typeof UrlContextSchema>;

const YOUTUBE_REGEX = /^(?:https?:\/\/)?(?:www\.)?(?:youtube\.com\/(?:watch\?v=|embed\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/;

export async function urlContext(
    id: string, 
    params: UrlContextInput, 
    signal: AbortSignal, 
    onUpdate: AgentToolUpdateCallback | undefined, 
    ctx: ExtensionContext
) {
    const targetResult = await resolveExecutionTarget(ctx);
    if (!targetResult.ok) {
        return targetResult.errorResult;
    }
    const { target } = targetResult;

    const count = params.urls.length;
    const defaultPrompt = "Provide a comprehensive summary and extract key details, structure, and main points from the provided URL(s).";
    const userPrompt = params.query?.trim() || defaultPrompt;

    onUpdate?.({ 
        content: [{ type: "text", text: `Analyzing ${count} URL${count > 1 ? 's' : ''}...` }], 
        details: {} 
    });

    try {
        const isAntigravity = target.type === "antigravity";
        const isGoogle = target.type === "model" && getConfig(target.model).kind === "google";

        // 1. Native Gemini / Antigravity URL Context Pipeline
        if (isAntigravity || isGoogle) {
            const youtubeUrls: string[] = [];
            const otherUrls: string[] = [];

            for (const url of params.urls) {
                if (YOUTUBE_REGEX.test(url)) {
                    youtubeUrls.push(url);
                } else {
                    otherUrls.push(url);
                }
            }

            let contents: any[] = [];
            const tools: any[] = [{ url_context: {} }];

            if (youtubeUrls.length > 0) {
                const parts: any[] = [];
                for (const url of youtubeUrls) {
                    parts.push({
                        file_data: { file_uri: url, mime_type: "video/mp4" }
                    });
                }
                let promptText = userPrompt;
                if (otherUrls.length > 0) {
                    promptText += `\n\nURLs:\n${otherUrls.join("\n")}`;
                }
                parts.push({ text: promptText });
                contents = [{ role: "user", parts }];
            } else {
                const combinedPrompt = `${userPrompt}\n\nURLs:\n${params.urls.join("\n")}`;
                contents = [{ role: "user", parts: [{ text: combinedPrompt }] }];
            }

            const result = isAntigravity
                ? await callAntigravityStream({ contents, tools }, target.modelId, onUpdate, signal, ctx)
                : await callApiStream(ctx, target.model, { contents, tools }, onUpdate, signal);

            const cited = applyCitations(result.text, result.groundingMetadata);
            const text = cited.text;
            const sources = result.sources?.length ? result.sources : cited.sources;
            const extraSearchResults = (result.searchResults || []).filter((item) => item.url && !sources.some((source) => source.url === item.url));

            const urlMeta = result.urlContextMetadata?.urlMetadata 
                || result.urlContextMetadata?.url_metadata || [];

            const retrieved = urlMeta
                .filter((m: any) => (m.urlRetrievalStatus || m.url_retrieval_status) === "URL_RETRIEVAL_STATUS_SUCCESS")
                .map((m: any) => m.retrievedUrl || m.retrieved_url || m.url);

            const failed = urlMeta
                .filter((m: any) => (m.urlRetrievalStatus || m.url_retrieval_status) !== "URL_RETRIEVAL_STATUS_SUCCESS")
                .map((m: any) => ({ 
                    url: m.retrievedUrl || m.retrieved_url || m.url, 
                    status: m.urlRetrievalStatus || m.url_retrieval_status 
                }));

            let summary = text;
            if (failed.length > 0) {
                summary += `\n\n## URL Status\n✅ Retrieved: ${retrieved.length}\n❌ Failed: ${failed.length}`;
                failed.forEach((f: any) => { summary += `\n- ${f.url}: ${f.status}`; });
            }

            if (sources.length > 0 && !summary.includes("## Sources")) {
                summary += `\n\n## Sources\n${sources.map((s, i) => `${i + 1}. [${s.title}](${s.url})`).join("\n")}`;
            }

            if (extraSearchResults.length) {
                const visibleResults = extraSearchResults.slice(0, 8);
                summary += `\n\n## Additional Search Results\n${visibleResults.map((r, i) => {
                    const label = r.title || r.url || `Result ${i + 1}`;
                    const url = r.url ? ` - ${r.url}` : "";
                    const meta = [r.source, r.type, r.status, r.query ? `query=${r.query}` : undefined].filter(Boolean).join(", ");
                    return `${i + 1}. ${label}${url}${meta ? ` (${meta})` : ""}`;
                }).join("\n")}`;
                if (extraSearchResults.length > visibleResults.length) {
                    summary += `\n... and ${extraSearchResults.length - visibleResults.length} more results in tool details.`;
                }
            }

            return formatResult(summary, {
                sources,
                providerKind: result.providerKind,
                nativeSearchUsed: result.nativeSearchUsed,
                nativeSearchEvents: result.nativeSearchEvents,
                nativeSearchCalls: result.nativeSearchCalls,
                searchQueries: result.searchQueries,
                searchResults: result.searchResults,
                citations: result.citations,
                retrieved,
                failed: failed.length > 0 ? failed : undefined,
                model: isAntigravity ? target.modelId : target.model.id,
                grounded: sources.length > 0 || (result.searchResults?.length || 0) > 0,
                resultCount: result.searchResults?.length || sources.length
            });
        }

        // 2. Fallback Pipeline (fetch webpage content directly for non-Gemini models)
        if (target.type === "model") {
            const fetchedResults = await Promise.allSettled(
                params.urls.map(url => fetchUrlText(url, signal))
            );

            const retrieved: string[] = [];
            const failed: { url: string; status: string }[] = [];
            const pageContents: string[] = [];
            const fallbackSources: { title: string; url: string }[] = [];

            fetchedResults.forEach((res, idx) => {
                const url = params.urls[idx];
                if (res.status === "fulfilled") {
                    retrieved.push(url);
                    const title = res.value.title || url;
                    fallbackSources.push({ title, url });
                    pageContents.push(`### Content from ${title} (${url}):\n${res.value.text}`);
                } else {
                    failed.push({ url, status: res.reason?.message || "Fetch failed" });
                }
            });

            if (pageContents.length === 0) {
                return formatResult(
                    `Failed to retrieve any content from the provided URLs:\n${failed.map(f => `- ${f.url}: ${f.status}`).join("\n")}`,
                    { failed, retrieved: [] }
                );
            }

            const fallbackPrompt = `${userPrompt}\n\nHere is the extracted content from the requested URL(s):\n\n${pageContents.join("\n\n---\n\n")}`;
            const fallbackBody = {
                contents: [{ role: "user", parts: [{ text: fallbackPrompt }] }]
            };

            const result = await callApiStream(ctx, target.model, fallbackBody, onUpdate, signal);
            let summary = result.text;

            if (failed.length > 0) {
                summary += `\n\n## URL Status\n✅ Retrieved: ${retrieved.length}\n❌ Failed: ${failed.length}`;
                failed.forEach((f: any) => { summary += `\n- ${f.url}: ${f.status}`; });
            }

            if (fallbackSources.length > 0 && !summary.includes("## Sources")) {
                summary += `\n\n## Sources\n${fallbackSources.map((s, i) => `${i + 1}. [${s.title}](${s.url})`).join("\n")}`;
            }

            return formatResult(summary, {
                sources: fallbackSources,
                providerKind: result.providerKind,
                retrieved,
                failed: failed.length > 0 ? failed : undefined,
                model: target.model.id,
                grounded: true,
                resultCount: retrieved.length
            });
        }

        return formatResult("No valid execution backend found for URL context.", { error: "no_backend" });
    } catch (e: any) {
        return errorResult(e);
    }
}
