import logging
import os

import aiohttp

logger = logging.getLogger("sasikumar-knowledge")


async def get_shared_knowledge(question: str) -> str:
    """Fetch live Website + Turso knowledge through the authenticated API."""
    url = os.getenv("SK_KNOWLEDGE_URL", "").strip()
    token = os.getenv("SK_KNOWLEDGE_TOKEN", "").strip()

    if not url or not token:
        logger.warning("Knowledge endpoint is not configured.")
        return ""

    question = str(question or "").strip()[:1200]
    if not question:
        return ""

    timeout = aiohttp.ClientTimeout(total=15)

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

                if not isinstance(data, dict) or not data.get("ok"):
                    logger.warning(
                        "Knowledge API returned an unsuccessful response."
                    )
                    return ""

                context = data.get("context", "")
                if not isinstance(context, str) or not context.strip():
                    logger.info("Knowledge API returned no context.")
                    return ""

                return context.strip()[:2500]

    except Exception as error:
        logger.warning(
            "Knowledge lookup failed: %s",
            type(error).__name__,
        )
        return ""
