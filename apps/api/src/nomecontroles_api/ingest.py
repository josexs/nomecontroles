from __future__ import annotations

import argparse
import asyncio
import logging

from nomecontroles_api.api.app import build_services
from nomecontroles_api.core.config import settings
from nomecontroles_api.core.logging import setup_logging

logger = logging.getLogger(__name__)


def main() -> None:
    parser = argparse.ArgumentParser(description="Nomecontroles ingestion runner")
    parser.add_argument("--once", action="store_true", help="Run one ingestion cycle and exit")
    parser.add_argument("--loop", action="store_true", help="Run periodic ingestion loop")
    parser.add_argument(
        "--interval",
        type=int,
        default=(settings.dgt_incidents_poll_interval_seconds if settings.dgt_incidents_poll_interval_seconds > 0 else 90),
        help="Polling interval in seconds for --loop (default: 90; env DGT_INCIDENTS_POLL_INTERVAL_SECONDS if > 0)",
    )
    args = parser.parse_args()

    setup_logging(settings.log_level)
    _incident_repo, _source_status_repo, ingestion = build_services(settings)

    if args.once or (not args.once and not args.loop):
        status = ingestion.run_dgt_incidents_once()
        print(status.model_dump_json(indent=2))
        return

    if args.loop:
        asyncio.run(ingestion.run_periodic(args.interval))


if __name__ == "__main__":
    main()
