# Security policy

## Public repository rule
Assume every committed byte is permanently public. Do not commit:
- API keys, access tokens, passwords, session cookies or OAuth client secrets.
- Private keys, certificates, signing material or recovery codes.
- Production environment files, private hostnames, internal IPs or infrastructure diagrams containing sensitive details.
- Database exports, logs, backups, user uploads or personal data.
- Real user coordinates, location history or identifiable journey records.

## Configuration
- Keep local .env files untracked.
- Use .env.example only for variable names and clearly fake placeholders.
- Keep production secrets in a dedicated secret manager or deployment platform.
- Never expose backend secrets through frontend build-time variables.
- Rotate any credential that is accidentally committed; deleting the file in a later commit does not revoke the exposed credential.

## Data protection
- Use synthetic fixtures in public examples and screenshots.
- Do not collect or persist precise location history by default.
- Request location permission only when a user-facing feature needs it.
- Explain why location is used and provide a non-location fallback where feasible.
- Apply retention limits and access controls to any future user-submitted reports.

## External data sources
Before integration, review provider terms, licence, attribution, rate limits, caching rules, redistribution rights and privacy implications. Do not publish undocumented endpoints or credentials.

## Reporting a vulnerability
Do not publish exploitable details or secrets in public issues. Contact the repository owner privately through GitHub's available private reporting channel. Include affected component, impact and reproducible steps without including real user data.
