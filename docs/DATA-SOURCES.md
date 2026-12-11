# Data source validation register

This document is a review checklist, not a claim that any provider has approved use or is currently integrated.

## Candidate source review
For each candidate source, record:
- Provider and official dataset/API page.
- Terms of use and licence, including version/date reviewed.
- Whether commercial use is allowed.
- Whether caching, transformation and redistribution are allowed.
- Attribution wording and placement.
- Authentication requirements and credential handling.
- Rate limits and fair-use requirements.
- Geographic coverage and known exclusions.
- Update frequency, timestamp semantics and expected latency.
- Image availability, hotlinking restrictions and retention rules.
- Contact or support route for questions.

## Integration gate
A source must not enter production until the review is complete and the intended use is permitted. If rights are unclear, treat the source as unavailable for public redistribution and seek clarification from the provider.

## Data quality
Track source availability, last successful ingestion, record age, parse failures and coverage gaps. Distinguish source update time from the time Nomecontroles retrieved the record.

## Display requirements
Every time-sensitive item should show its source and update time. If the timestamp is absent or the source is stale, show an explicit unknown/stale state rather than implying real-time accuracy.
