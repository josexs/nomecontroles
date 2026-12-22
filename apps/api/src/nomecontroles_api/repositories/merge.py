"""Conservative merge for incident upserts (Phase 4 / T2).

A re-observed incident must never lose valid information just because the
new snapshot carries absent, empty or unknown fields. The rules below are
deliberately explicit per field family — no generic truthiness checks, so
``False`` and ``0`` survive wherever they are real values.

Policy summary (``old`` = stored record, ``new`` = incoming observation):

- Identity (``id``, ``source.name``, ``sourceId``): never written by the
  merge. They stay in the repository filter/dedup key.
- ``firstSeenAt``: set on insert only (from the inserting observation),
  never touched on update. Old records without it keep lacking it: no
  backfill, ever.
- ``observedAt``: set when the incoming value exists and is not older
  than the stored one. Never rewound by a missing or stale date.
- ``updatedAt``: set only when the incoming value is strictly newer than
  the stored one. Never rewound. (It tracks source version time, not
  observation time — see ``observedAt``.)
- Informative text (road/province/municipality/autonomousCommunity/
  direction/laneInfo/title/description/location): set only when the
  incoming value is informative — not ``None``, not blank, not
  ``"unknown"`` (any case, the adapter's missing marker).
- ``severity``/``category``: set only when the incoming value is known
  (not ``"unknown"``); known values always win, including changes
  between two known values.
- ``status``: set unless the incoming value is ``"unknown"``. An explicit
  ``"cleared"`` passes through, but it never sets ``resolvedAt`` on its
  own (resolution logic is out of T2 scope).
- ``geometry``: set only when the incoming value is a structurally valid
  Point/LineString. ``None`` or invalid geometries keep the stored one;
  absence never deletes.
- ``resolvedAt``: passes through when explicitly present, otherwise kept.
  Nothing here ever invents a resolution.
- ``lastRunId``: passes through when explicitly present, otherwise kept.
  (T3 wires it; T2 never invents it.)
- ``raw``: deep merge — new keys are added, present values win (except
  ``None``, which keeps the old value), nested dicts merge recursively,
  lists replace wholesale. Inputs are never mutated.
- ``source``/``freshness``: set wholesale (adapter constants / display
  value recomputed on read; no unknown-markers exist for them).
- Everything else (``reportedAt``/``startAt``/``endAt``): set when the
  incoming value exists, kept otherwise. Source timestamps are taken as
  the feed's current statement.

``False`` and ``0`` are always treated as real values: the only
"missing" signals are ``None``, blank strings and ``"unknown"``.
"""

from __future__ import annotations

import logging
from copy import deepcopy
from datetime import datetime, timezone
from typing import Any, Optional

from nomecontroles_api.domain.models import KNOWN_INCIDENT_SUBTYPES

logger = logging.getLogger(__name__)

#: Values that mean "no information" for text/enum fields (case-insensitive).
_UNKNOWN_MARKERS = {"unknown"}


def _is_informative_text(value: Any) -> bool:
    """True for non-blank strings that are not an unknown-marker."""
    if not isinstance(value, str):
        return False
    stripped = value.strip()
    return bool(stripped) and stripped.lower() not in _UNKNOWN_MARKERS


def _is_known_enum(value: Any) -> bool:
    """True for enum values that carry information (not None/unknown)."""
    if not isinstance(value, str):
        return value is not None
    return value.strip().lower() not in _UNKNOWN_MARKERS


def _as_aware(value: Any) -> Optional[datetime]:
    if value is None:
        return None
    if not isinstance(value, datetime):
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value


def _is_newer_or_equal(new: Any, old: Any) -> bool:
    """True when ``new`` is a datetime not older than ``old`` (UTC-normalized)."""
    new_dt = _as_aware(new)
    if new_dt is None:
        return False
    old_dt = _as_aware(old)
    if old_dt is None:
        return True
    return new_dt >= old_dt


def _is_strictly_newer(new: Any, old: Any) -> bool:
    """True when ``new`` is a datetime strictly newer than ``old``."""
    new_dt = _as_aware(new)
    if new_dt is None:
        return False
    old_dt = _as_aware(old)
    if old_dt is None:
        return True
    return new_dt > old_dt


def is_valid_geometry(value: Any) -> bool:
    """Structural check for a stored/replacement geometry.

    Accepts model instances (with ``model_dump``) or plain dicts. A valid
    geometry is a Point/LineString with a non-empty coordinate list of real
    numbers (bools excluded). Anything else — ``None``, wrong type, empty
    or non-numeric coordinates — must never replace a stored geometry.
    """
    if value is None:
        return False
    if hasattr(value, "model_dump"):
        try:
            value = value.model_dump(mode="python")
        except Exception:
            return False
    if not isinstance(value, dict):
        return False
    kind = value.get("type")
    coords = value.get("coordinates")
    if kind not in ("Point", "LineString"):
        return False
    if not isinstance(coords, (list, tuple)) or not coords:
        return False

    def _is_number(v: Any) -> bool:
        return isinstance(v, (int, float)) and not isinstance(v, bool)

    if kind == "Point":
        return len(coords) >= 2 and all(_is_number(v) for v in coords)
    return (
        len(coords) >= 2
        and all(
            isinstance(pos, (list, tuple)) and len(pos) >= 2 and all(_is_number(v) for v in pos) for pos in coords
        )
    )


def merge_raw(old: Any, new: Any) -> Any:
    """Deep-merge ``new`` over ``old`` without mutating either input.

    - ``new is None`` → keep ``old`` (absence never deletes).
    - both dicts → merge recursively key by key.
    - anything else present in ``new`` (including ``False``/``0``/lists) →
      ``new`` wins wholesale; lists are never element-merged.
    """
    if new is None:
        return deepcopy(old)
    if isinstance(old, dict) and isinstance(new, dict):
        merged: dict[str, Any] = {}
        for key in old:
            merged[key] = deepcopy(old[key])
        for key, new_value in new.items():
            if key in merged:
                merged[key] = merge_raw(merged[key], new_value)
            else:
                merged[key] = deepcopy(new_value)
        return merged
    return deepcopy(new)


#: Fields written wholesale (no unknown-markers exist for them).
_WHOLESALE_FIELDS = ("source", "freshness")
#: Identity fields: matched by the repository filter, never written.
_IDENTITY_FIELDS = ("id", "sourceId", "_id")
#: Text fields kept only when the incoming value is informative.
_TEXT_FIELDS = (
    "road",
    "title",
    "description",
    "location",
    "province",
    "municipality",
    "autonomousCommunity",
    "direction",
    "laneInfo",
)
#: Enum fields kept unless the incoming value is "unknown".
_ENUM_FIELDS = ("severity", "category")
#: Timestamp fields taken as the feed's current statement when present.
_PRESENT_WINS_DT_FIELDS = ("reportedAt", "startAt", "endAt")

# HU-011: subtype catalog imported from domain.models (single source of truth, P3-1).


def _is_known_subtype(value: Any) -> bool:
    return isinstance(value, str) and value in KNOWN_INCIDENT_SUBTYPES


def merge_incident_docs(old: Optional[dict[str, Any]], new: dict[str, Any]) -> tuple[dict[str, Any], bool]:
    """Merge an incoming incident doc over the stored one.

    Returns ``(merged_doc, is_insert)``. ``old=None`` means insert: the new
    document is stored as-is, except ``firstSeenAt`` which is filled from
    the inserting observation when absent. On update, every field follows
    the policy documented at the top of this module. Inputs are never
    mutated; values in the result are deep copies.
    """
    if old is None:
        merged = deepcopy(new)
        merged.pop("_id", None)
        if merged.get("firstSeenAt") is None and merged.get("observedAt") is not None:
            merged["firstSeenAt"] = deepcopy(merged["observedAt"])
        return merged, True

    merged: dict[str, Any] = {}
    for key in old:
        merged[key] = deepcopy(old[key])

    # Fields with an explicit merge policy (everything else falls through
    # to the present-wins default at the end, so future model fields keep
    # flowing instead of being silently dropped).
    policy_keys: set[str] = set()
    for key in _TEXT_FIELDS:
        policy_keys.add(key)
        if key in new and _is_informative_text(new[key]):
            merged[key] = deepcopy(new[key])
    for key in _ENUM_FIELDS:
        policy_keys.add(key)
        if key in new and _is_known_enum(new[key]):
            merged[key] = deepcopy(new[key])
    policy_keys.add("status")
    if "status" in new and _is_known_enum(new["status"]):
        merged["status"] = deepcopy(new["status"])
    # HU-011 subtype: only a known catalog value updates; null/unknown/out-of-catalog
    # never overwrites a known stored subtype (but A->B known is allowed).
    policy_keys.add("subtype")
    if "subtype" in new and _is_known_subtype(new["subtype"]):
        merged["subtype"] = deepcopy(new["subtype"])
    policy_keys.add("geometry")
    if "geometry" in new and is_valid_geometry(new["geometry"]):
        merged["geometry"] = deepcopy(new["geometry"])
    for key in _PRESENT_WINS_DT_FIELDS:
        policy_keys.add(key)
        if key in new and new[key] is not None:
            merged[key] = deepcopy(new[key])
    for key in _WHOLESALE_FIELDS:
        policy_keys.add(key)
        if key in new:
            merged[key] = deepcopy(new[key])
    policy_keys.add("raw")
    if "raw" in new:
        merged["raw"] = merge_raw(old.get("raw"), new["raw"])

    # Monotonic timestamps.
    policy_keys.add("observedAt")
    if "observedAt" in new and _is_newer_or_equal(new["observedAt"], old.get("observedAt")):
        merged["observedAt"] = deepcopy(new["observedAt"])
    policy_keys.add("updatedAt")
    if "updatedAt" in new and _is_strictly_newer(new["updatedAt"], old.get("updatedAt")):
        merged["updatedAt"] = deepcopy(new["updatedAt"])

    # Pass-through when explicitly present, kept otherwise.
    policy_keys.update({"resolvedAt", "lastRunId"})
    if new.get("resolvedAt") is not None:
        merged["resolvedAt"] = deepcopy(new["resolvedAt"])
    else:
        # Reopen only on explicit re-observation: a fresh active observation
        # newer than the stored resolution means the source is reporting the
        # incident as active again. This avoids permanent lock-out while never
        # resolving by absence.
        old_resolved = old.get("resolvedAt")
        if old_resolved is not None:
            new_status = new.get("status")
            new_observed = new.get("observedAt")
            if (
                new_status == "active"
                and _is_strictly_newer(new_observed, old_resolved)
                and _is_newer_or_equal(new_observed, old.get("observedAt"))
            ):
                merged["resolvedAt"] = None
    if new.get("lastRunId") is not None:
        merged["lastRunId"] = deepcopy(new["lastRunId"])

    # firstSeenAt is insert-only: never touched on update (no backfill).
    policy_keys.add("firstSeenAt")

    # Unclassified future keys: present value wins (mirrors the previous
    # full-document behavior for fields without a conservative rule).
    for key in new:
        if key not in policy_keys and key not in _IDENTITY_FIELDS:
            merged[key] = deepcopy(new[key])
    return merged, False
