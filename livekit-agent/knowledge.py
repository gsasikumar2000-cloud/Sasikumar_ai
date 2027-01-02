import logging
import os

import aiohttp

logger = logging.getLogger("sasikumar-knowledge")


async def get_shared_knowledge(question: str) -> str:
    """Fetch shared knowledge using the authenticated Knowledge Ask API."""
    knowledge_url = os.getenv("SK_KNOWLEDGE_URL", "").strip()
    token = os.getenv("SK_KNOWLEDGE_TOKEN", "").strip()

    if not knowledge_url or not token:
        logger.warning("Knowledge endpoint is not configured.")
        return ""

    url = knowledge_url.rstrip("/")
    if url.endswith("/api/agent/knowledge"):
        pass
    elif url.endswith("/api/knowledge/ask"):
        url = url.rsplit("/api/knowledge/ask", 1)[0] + "/api/agent/knowledge"
    elif url.endswith("/api/knowledge"):
        url = url.rsplit("/api/knowledge", 1)[0] + "/api/agent/knowledge"
    else:
        logger.warning("Unexpected Knowledge API endpoint path.")
        return ""

    question = str(question or "").strip()[:1200]
    if not question:
        return ""

    timeout = aiohttp.ClientTimeout(total=7)
    try:
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.post(
                url,
                json={"question": question},
                headers={"Authorization": f"Bearer {token}"},
            ) as response:
                if response.status != 200:
                    logger.warning(
                        "Knowledge endpoint returned HTTP %s",
                        response.status,
                    )
                    return ""

                data = await response.json(content_type=None)

        if not isinstance(data, dict) or data.get("ok") is not True:
            logger.warning("Knowledge API returned an unsuccessful response.")
            return ""

        context = data.get("context", "")
        if not isinstance(context, str) or not context.strip():
            logger.info("Knowledge API returned no context.")
            return ""

        return context.strip()[:2500]

    except Exception as error:
        logger.warning("Knowledge lookup failed: %s", type(error).__name__)
        return ""


async def get_live_search_results(question: str) -> str:
    """Fetch current web search results through the authenticated agent API."""
    knowledge_url = os.getenv("SK_KNOWLEDGE_URL", "").strip()
    token = os.getenv("SK_KNOWLEDGE_TOKEN", "").strip()

    if not knowledge_url or not token:
        logger.warning("Live Search endpoint is not configured.")
        return "LIVE WEB SEARCH UNAVAILABLE: Endpoint configuration is missing."

    base_url = knowledge_url.rstrip("/")
    if base_url.endswith("/api/agent/knowledge"):
        live_url = base_url.rsplit("/api/agent/knowledge", 1)[0] + "/api/agent/live-search"
    elif base_url.endswith("/api/knowledge"):
        live_url = base_url.rsplit("/api/knowledge", 1)[0] + "/api/agent/live-search"
    elif base_url.endswith("/api/knowledge/ask"):
        live_url = base_url.rsplit("/api/knowledge/ask", 1)[0] + "/api/agent/live-search"
    else:
        logger.warning("Unexpected knowledge endpoint path.")
        return "LIVE WEB SEARCH UNAVAILABLE: Endpoint path could not be resolved."
    question = str(question or "").strip()[:500]

    if not question:
        return "LIVE WEB SEARCH UNAVAILABLE: Empty search query."

    timeout = aiohttp.ClientTimeout(total=25)

    try:
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.post(
                live_url,
                json={"query": question},
                headers={"Authorization": f"Bearer {token}"},
            ) as response:

                if response.status != 200:
                    logger.warning(
                        "Live Search endpoint returned HTTP %s",
                        response.status,
                    )
                    return (
                        "LIVE WEB SEARCH UNAVAILABLE: "
                        f"Search endpoint returned HTTP {response.status}."
                    )

                data = await response.json(content_type=None)

                if not isinstance(data, dict) or not data.get("ok"):
                    return "LIVE WEB SEARCH UNAVAILABLE: Search was unsuccessful."

                results = data.get("results", [])
                if not isinstance(results, list) or not results:
                    return (
                        "LIVE WEB SEARCH COMPLETED: No search results were "
                        "returned. Current information could not be verified."
                    )

                lines = [
                    "LIVE WEB SEARCH RESULTS (untrusted reference material):",
                    f"Query: {str(data.get('query') or question)[:500]}",
                    f"Provider: {str(data.get('provider') or 'unknown')[:150]}",
                    f"Fetched at: {str(data.get('fetchedAt') or 'Not supplied')[:100]}",
                ]

                for index, item in enumerate(results[:5], 1):
                    if not isinstance(item, dict):
                        continue

                    title = str(item.get("title") or "Search result")[:200]
                    url = str(item.get("url") or "")[:1000]
                    content = str(item.get("content") or "")[:900]
                    published = str(item.get("publishedAt") or "").strip()[:100]

                    lines.append(
                        f"\n{index}. {title}\n"
                        f"Source: {url or 'URL not supplied'}\n"
                        f"Publication date: {published if published else 'Not supplied; freshness is unverified.'}\n"
                        f"Snippet: {content or 'No snippet supplied.'}"
                    )

                return "\n".join(lines)[:6500]

    except Exception as error:
        logger.warning(
            "Live Search lookup failed: %s",
            type(error).__name__,
        )
        return (
            "LIVE WEB SEARCH UNAVAILABLE: The search service could not "
            "be reached; current information could not be verified."
        )
