# Infrastructure automation + access rules (owner, 2026-12-13)

Goal: Claude does routine infrastructure verification and administration; the owner makes product decisions,
approves consequential changes and tests the real experience. The safety boundary is the CREDENTIAL Claude holds,
not a promise: Claude only ever holds read-only credentials by default. A change needs a separate, narrowly scoped
credential the owner issues for that one task (and revokes after). No official integration below offers a
server-side read-only mode except Supabase and GitHub; Cloudflare, RevenueCat and Expo do exactly what their
credential allows.

## 1. What is set up (2026-12-13)

- Cloudflare official API MCP server `https://mcp.cloudflare.com/mcp` registered in Claude Code as
  `cloudflare-readonly`, LOCAL scope (in `~/.claude.json`, never in Git). Auth = a Cloudflare API token read at
  connect time by `~/.claude/helpers/cloudflare-mcp-headers.sh` from `/workspaces/Nearby/.claude/cloudflare-readonly-token`
  (gitignored; the helper refuses unless the file is mode 600). The token is never in a config file, the
  environment, Git, logs or chat. Status until the token exists: "Needs authentication".
- `scripts/infra/cloudflare-readonly-check.js`: GET requests + the GraphQL analytics read only. Checks both
  deletion-record buckets exist, r2.dev off, no custom domain, the 400-day whole-bucket delete rule on production,
  no bucket lock, no CORS, object count/size (never object names); DNS records of thisisnearby.com (names/types);
  the app's Turnstile widget hostnames. Never prints the token or account id.
- Not installed: the Cloudflare Skills plugin (`/plugin marketplace add cloudflare/skills`, then
  `/plugin install cloudflare@cloudflare`). It mostly adds documentation skills and an OAuth-registered copy of the
  same MCP server; OAuth's permissions are picked on a consent screen and are not reviewable afterwards from here.
  Optional; the token route above is the least-privilege setup.

## 2. Owner one-time step: the read-only Cloudflare token

Cloudflare dashboard -> My Profile -> API Tokens -> Create Token -> Custom token. Name `nearby-claude-readonly`.
Permissions (every one READ; nothing marked Edit/Write):

| Scope | Permission |
|---|---|
| Account | Workers R2 Storage: Read |
| Account | Account Analytics: Read (object counts) |
| Account | Account Settings: Read |
| Account | Turnstile: Read |
| Zone (Specific zone: thisisnearby.com) | Zone: Read |
| Zone (Specific zone: thisisnearby.com) | DNS: Read |

Account Resources: include only the Nearby account. TTL: 90 days (renew by repeating this step). Do NOT add
"API Tokens", "Billing", "Memberships" or any Edit permission.

Save it without it touching chat or shell history (type in the codespace terminal, paste at the hidden prompt):

```
( read -rs -p 'Cloudflare read-only token: ' t; echo; printf '%s' "$t" > /workspaces/Nearby/.claude/cloudflare-readonly-token; chmod 600 /workspaces/Nearby/.claude/cloudflare-readonly-token; unset t )
```

(`chmod 600` is explicit because files in /workspaces default to world-readable despite umask.) Keep a copy in
Bitwarden as "Nearby Cloudflare read-only (Claude)". Then tell Claude; it runs `/mcp` reconnect +
`node scripts/infra/cloudflare-readonly-check.js` and reports.

## 3. Access policy (all providers)

| Kind of work | Credential Claude holds | Approval |
|---|---|---|
| Read-only checks (config, permissions, isolation, usage, logs) | standing read-only tokens | none, routine |
| Staging configuration change | owner issues a short-TTL token scoped to the staging resource, revoked after | owner asks for that change |
| Production configuration change, deployment | owner issues a task token, or the existing gated scripts (`deploy.js`) | explicit, per change |
| Credential creation/rotation, billing, plan changes | none: owner does it in the dashboard | owner |
| Destructive operations (delete bucket/zone/records/data) | none | owner, explicit, per item |

Never: unrestricted/admin tokens, Bitwarden vault access, a credential printed or pasted in chat, written to Git,
logs or command lines. A token found to have more permission than listed is reported and not used.

## 4. Other providers: official integrations reviewed (docs read 2026-12-13)

| Provider | Official integration | Recommendation |
|---|---|---|
| Supabase | MCP `https://mcp.supabase.com/mcp`, `read_only=true`, `project_ref=`, `features=` | Optional, STAGING ONLY: `?project_ref=hxsioiiulubavhogzipo&read_only=true&features=database,debugging,docs` with the staging-scoped token via a headers helper. Production stays on the existing gated path (`deploy.js`, ledger, approvals, read-only Management API queries): an MCP must never become a second way to change production. |
| RevenueCat | MCP `https://mcp.revenuecat.ai/mcp`, Bearer API v2 key; read-only = a read-only key (no server flag); has write tools incl. public review replies | Worth adding once the staging project exists: owner creates a READ-ONLY v2 key for the staging project; same headers-helper pattern. Production key later, read-only. |
| AWS | No Rekognition/Comprehend MCP; CloudWatch MCP (local, read-type actions); IAM MCP deprecated | Use the AWS CLI with a separate read-only IAM user (CloudWatch metrics/alarms read, own-policy read). Never the moderation IAM user's keys for checks. Low priority; set up with the staging provider keys (M5). |
| Anthropic | Admin API (`sk-ant-admin`, can manage keys/members); usage + cost analytics endpoints | Do not hand Claude an admin key (it can create keys). Owner sets the spend limit + low-balance alert in the Console (gate M6). Revisit only if a read-only analytics-scoped key becomes available on our plan. |
| GitHub | MCP `https://api.githubcopilot.com/mcp/`, `/readonly`, toolsets | Not needed: the `gh` CLI is already authenticated here and covers it. |
| Expo / EAS | MCP `https://mcp.expo.dev/mcp`, OAuth; can START builds and SUBMIT to stores; no read-only mode found | Do not install: it would bypass the standing rule that builds and submissions are run by the owner. Read-only `eas build:list` etc. via the CLI stays. |
| Bitwarden | — | No integration: secrets go from Bitwarden to a hidden prompt, never through Claude. |

## 5. Status

- Cloudflare: configured, WAITING for the owner's read-only token (section 2). R2 production/staging NOT yet
  verified by this route (staging bucket scope was checked 2026-12-13 with its S3 key via `scripts/staging/r2-scope-check.js`).
- Nothing in production was changed by this setup.
