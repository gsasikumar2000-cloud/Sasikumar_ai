import logging
from datetime import datetime, timedelta, timezone
import aiohttp

logger = logging.getLogger("sasikumar-silver-rate")
SILVER_RATE_URL = "https://sasikumar-ai-9wdq.onrender.com/api/silver-rate"


async def get_live_silver_rate() -> str:
    timeout = aiohttp.ClientTimeout(total=10)
    try:
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.get(
                SILVER_RATE_URL,
                params={"state": "Tamil Nadu", "district": "Thanjavur"},
            ) as response:
                if response.status != 200:
                    logger.warning("Silver API HTTP %s", response.status)
                    return ""
                data = await response.json(content_type=None)

        if not isinstance(data, dict) or data.get("ok") is not True:
            return ""

        silver_data = data.get("silver")
        price = silver_data.get("gram") if isinstance(silver_data, dict) else None
        if not isinstance(price, (int, float)) or price <= 0:
            price = data.get("price_gram_999")
        if not isinstance(price, (int, float)) or price <= 0:
            return ""

        updated = data.get("updatedAt", "")
        try:
            parsed = datetime.fromisoformat(updated.replace("Z", "+00:00"))
            updated = parsed.astimezone(
                timezone(timedelta(hours=5, minutes=30))
            ).strftime("%d-%m-%Y %I:%M %p IST")
        except (ValueError, TypeError, AttributeError):
            updated = "Not available"

        return (
            "VERIFIED LIVE SILVER REFERENCE RATE (INR)\n"
            f"999 silver per gram: Rs. {price:,.2f}\n"
            f"Source: {data.get('source', 'Not available')}\n"
            f"Updated: {updated}\n"
            "Reference rate only; local retail prices may differ."
        )
    except Exception as error:
        logger.warning("Silver lookup failed: %s", type(error).__name__)
        return ""
