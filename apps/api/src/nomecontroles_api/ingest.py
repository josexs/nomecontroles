from __future__ import annotations

import argparse
import asyncio
import sys

from nomecontroles_api.api.app import build_services
from nomecontroles_api.core.config import settings
from nomecontroles_api.core.logging import setup_logging


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Nomecontroles ingestion runner")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--once", action="store_true", help="Run one ingestion cycle and exit")
    mode.add_argument("--loop", action="store_true", help="Run periodic ingestion loop")
    parser.add_argument(
        "--cameras",
        action="store_true",
        help="Ingest the DGT camera catalog instead of incidents (use with --once or --loop)",
    )
    parser.add_argument(
        "--interval",
        type=int,
        default=(settings.dgt_incidents_poll_interval_seconds if settings.dgt_incidents_poll_interval_seconds > 0 else 90),
        help="Polling interval in seconds for --loop (default: 90; env DGT_INCIDENTS_POLL_INTERVAL_SECONDS if > 0)",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    if not args.once and not args.loop:
        parser.print_help()
        return 2

    if args.loop and args.interval < 10:
        parser.error("--interval must be >= 10 seconds when using --loop (safety minimum to avoid aggressive polling)")

    setup_logging(settings.log_level)
    _incident_repo, _source_status_repo, ingestion, _camera_repo, camera_ingestion = build_services(settings)
    svc = camera_ingestion if args.cameras else ingestion
    run_once = svc.run_dgt_cameras_once if args.cameras else svc.run_dgt_incidents_once

    if args.once:
        status = run_once()
        print(status.model_dump_json(indent=2))
        return 0

    asyncio.run(svc.run_periodic(args.interval))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
