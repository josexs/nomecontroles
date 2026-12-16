from __future__ import annotations

import uvicorn

from nomecontroles_api.core.config import settings


def run() -> None:
    # Factory mode: the application (and any MongoDB connection) is created
    # inside the server startup, never at import time.
    uvicorn.run(
        "nomecontroles_api.api.app:create_app",
        factory=True,
        host=settings.api_host,
        port=settings.api_port,
        reload=settings.app_env == "development",
    )


if __name__ == "__main__":
    run()
