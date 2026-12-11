from __future__ import annotations

import uvicorn

from nomecontroles_api.core.config import settings


def run() -> None:
    uvicorn.run(
        "nomecontroles_api.api.app:app",
        host=settings.api_host,
        port=settings.api_port,
        reload=settings.app_env == "development",
    )


if __name__ == "__main__":
    run()
