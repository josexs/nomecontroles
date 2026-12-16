from __future__ import annotations

import argparse
import asyncio
import sys

from nomecontroles_api.api.app import build_services
from nomecontroles_api.services.ingestion import AlreadyRunningError
from nomecontroles_api.core.config import settings
from nomecontroles_api.core.logging import setup_logging


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Nomecontroles ingestion runner")
    parser.add_argument(
        "--check-db",
        action="store_true",
        help="Check MongoDB connectivity and collection stats, then exit (requires MONGODB_URI)",
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--once", action="store_true", help="Run one ingestion cycle and exit")
    mode.add_argument("--loop", action="store_true", help="Run periodic ingestion loop")
    parser.add_argument(
        "--cameras",
        action="store_true",
        help="Ingest the DGT camera catalog instead of incidents (use with --once or --loop)",
    )
    parser.add_argument(
        "--radars",
        action="store_true",
        help="Ingest the DGT published speed-control catalog instead of incidents (use with --once or --loop)",
    )
    parser.add_argument(
        "--interval",
        type=int,
        default=(settings.dgt_incidents_poll_interval_seconds if settings.dgt_incidents_poll_interval_seconds > 0 else 90),
        help="Polling interval in seconds for --loop (default: 90; env DGT_INCIDENTS_POLL_INTERVAL_SECONDS if > 0)",
    )
    return parser


def check_db() -> int:
    """Check MongoDB connectivity and report collection stats (sanitized).

    Requires MONGODB_URI. Prints only the host, database name and document
    counts — never the URI, username, password or other secrets.
    """
    import json

    from nomecontroles_api.repositories.mongo import create_mongo_client

    if not settings.mongodb_uri:
        print("MONGODB_URI is not set (in-memory backend active).", file=sys.stderr)
        return 2
    try:
        from urllib.parse import urlparse

        host = urlparse(settings.mongodb_uri).hostname or "configured host"
    except Exception:
        host = "configured host"
    try:
        client = None
        client = create_mongo_client(settings.mongodb_uri)
        client.admin.command("ping")
        db = client[settings.mongodb_db]
        report = {
            "ok": True,
            "host": host,
            "database": settings.mongodb_db,
            "collections": {
                name: db[name].estimated_document_count()
                for name in ("incidents", "cameras", "speed_controls", "source_status", "ingestion_runs")
            },
        }
        print(json.dumps(report, indent=2))
        return 0
    except Exception as exc:
        print(f"MongoDB check failed for host {host}: {type(exc).__name__}", file=sys.stderr)
        return 1
    finally:
        try:
            if client is not None:
                client.close()
        except Exception:
            pass


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    if args.check_db:
        return check_db()

    if not args.once and not args.loop:
        parser.print_help()
        return 2

    if args.loop and args.interval < 10:
        parser.error("--interval must be >= 10 seconds when using --loop (safety minimum to avoid aggressive polling)")

    setup_logging(settings.log_level)
    # build_services() opens connections (MongoDB ping); it is only called
    # here, never at import time. The single shared client is always closed.
    services = build_services(settings)
    try:
        ingestion = services.ingestion
        camera_ingestion = services.camera_ingestion
        radar_ingestion = services.radar_ingestion
        if args.radars:
            if radar_ingestion is None:  # pragma: no cover - wiring guarantees it
                raise RuntimeError("Radar ingestion is not configured")
            svc = radar_ingestion
            run_once = svc.run_dgt_radars_once
        else:
            svc = camera_ingestion if args.cameras else ingestion
            run_once = svc.run_dgt_cameras_once if args.cameras else svc.run_dgt_incidents_once

        if args.once:
            try:
                status = run_once()
            except AlreadyRunningError:
                # Only reachable if another thread in this process holds the
                # source lock (the CLI runs a single shot in one process).
                print('{"skipped": "already_running"}')
                return 0
            print(status.model_dump_json(indent=2))
            return 0

        asyncio.run(svc.run_periodic(args.interval))
        return 0
    finally:
        client = services.mongo_client
        if client is not None:
            try:
                client.close()
            except Exception:
                pass


if __name__ == "__main__":
    raise SystemExit(main())
