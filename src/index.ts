import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { webSearch, WebSearchSchema } from "./web_search.ts";
import { urlContext, UrlContextSchema } from "./url_context.ts";

const WEB_SEARCH_TOOL = "web_search";
const URL_CONTEXT_TOOL = "url_context";

export default function (pi: ExtensionAPI) {
    pi.registerTool({
        name: WEB_SEARCH_TOOL,
        label: "Web Search",
        description: "Search the web using search providers (Google Gemini, Antigravity, OpenAI, xAI/Grok, or Anthropic) for current information, news, and answers. Optionally include URLs to analyze alongside search results.",
        parameters: WebSearchSchema,
        execute: webSearch
    });

    pi.registerTool({
        name: URL_CONTEXT_TOOL,
        label: "URL Context",
        description: "Directly analyze, extract, and summarize content from up to 20 public URLs (articles, documentation, web pages, documents, and YouTube videos).",
        parameters: UrlContextSchema,
        execute: urlContext
    });
}
