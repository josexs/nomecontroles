from __future__ import annotations

import argparse
import json
import logging

from nomecontroles_api.api.app import build_camera_image_probe_services
from nomecontroles_api.core.config import settings
from nomecontroles_api.core.logging import setup_logging

logger = logging.getLogger(__name__)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Nomecontroles camera image probe runner (D2/D3a)")
    parser.add_argument("--once", action="store_true", help="Run one probe cycle and exit")
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    if not args.once:
        parser.print_help()
        return 2

    setup_logging(settings.log_level)

    if not settings.dgt_camera_image_probe_enabled:
        result = {
            "skipped": "disabled",
            "reason": "DGT_CAMERA_IMAGE_PROBE_ENABLED is false",
        }
        logger.info("camera_image_probe.once.skipped reason=disabled")
        print(json.dumps(result))
        return 0

    if settings.dgt_camera_image_fingerprint_enabled:
        logger.error(
            "camera_image_probe.once.config_error reason=d3a_not_allowed_for_pilot "
            "DGT_CAMERA_IMAGE_FINGERPRINT_ENABLED must be false"
        )
        print(
            json.dumps(
                {
                    "error": "config_error",
                    "reason": "DGT_CAMERA_IMAGE_FINGERPRINT_ENABLED must be false for this pilot",
                }
            )
        )
        return 2

    runtime = None
    try:
        runtime = build_camera_image_probe_services(settings)
        probe = runtime.camera_image_probe
        if probe is None:  # pragma: no cover - wiring guarantees it
            raise RuntimeError("Camera image probe is not configured")

        logger.info("camera_image_probe.once.start")
        result = probe.run_once()
        if result.get("reason_already_running"):
            logger.info("camera_image_probe.once.skipped reason=already_running")
        else:
            logger.info(
                "camera_image_probe.once.done checked=%s skipped=%s errors=%s",
                result.get("checked"),
                result.get("skipped"),
                result.get("errors"),
            )
        print(json.dumps(result, default=str))
        return 0
    except Exception:
        logger.exception("camera_image_probe.once.error")
        return 1
    finally:
        client = getattr(runtime, "mongo_client", None) if runtime is not None else None
        if client is not None:
            try:
                client.close()
            except Exception:
                logger.warning("camera_image_probe.once.mongo_close_failed")


if __name__ == "__main__":
    raise SystemExit(main())
