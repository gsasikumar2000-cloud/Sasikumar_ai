import logging
from datetime import datetime
from datetime import timedelta, timezone

import aiohttp

logger = logging.getLogger("sasikumar-gold-rate")

GOLD_RATE_URL = (
    "https://sasikumar-ai-9wdq.onrender.com/api/gold-rate"
)


async def get_live_gold_rates() -> str:
    timeout = aiohttp.ClientTimeout(total=10)

    try:
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.get(
                GOLD_RATE_URL,
                params={
                    "state": "Tamil Nadu",
                    "district": "Thanjavur",
                },
            ) as response:
                if response.status != 200:
                    logger.warning("Gold API HTTP %s", response.status)
                    return ""

                data = await response.json(content_type=None)

        if not isinstance(data, dict) or data.get("ok") is not True:
            return ""

        rates = data.get("rates")
        if not isinstance(rates, dict):
            return ""

        keys = ("24K", "22K", "20K", "19K", "18K")
        if any(
            not isinstance(rates.get(key), (int, float))
            or rates[key] <= 0
            for key in keys
        ):
            return ""

        updated = data.get("updatedAt", "")
        try:
            parsed = datetime.fromisoformat(
                updated.replace("Z", "+00:00")
            )
            updated = parsed.astimezone(
                timezone(timedelta(hours=5, minutes=30))
            ).strftime("%d-%m-%Y %I:%M %p IST")
        except (ValueError, TypeError):
            updated = "Not available"

        return (
            "VERIFIED LIVE GOLD REFERENCE RATE (INR per gram)\n"
            + "\n".join(
                f"{key}: Rs. {rates[key]:,.0f}"
                for key in keys
            )
            + f"\nSource: {data.get('source', 'Not available')}"
            + f"\nUpdated: {updated}"
            + "\nNote: Reference/spot rate only. Local jewellery "
              "retail price, GST and making charges may differ."
        )

    except Exception as error:
        logger.warning("Live gold lookup failed: %s", type(error).__name__)
        return ""
