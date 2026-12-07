# AGENTS.md — medflow-ai-backend

Backend rules (.NET 10). Root rules in `../AGENTS.md` still apply. Layers: `src/MedFlow.{API,Application,Domain,Infrastructure}`, tests in `tests/MedFlow.{UnitTests,IntegrationTests}`. Standards: `../docs/backend-code-standards.md`.

## Commands (run from `medflow-ai-backend/`)

- Build: `dotnet build MedFlow.slnx --nologo`
- Test all: `dotnet test MedFlow.slnx --nologo`
- Test one project: `dotnet test tests/MedFlow.UnitTests` or `dotnet test tests/MedFlow.IntegrationTests`
- Format check: `dotnet format whitespace MedFlow.slnx --verify-no-changes --no-restore`
- Gate before push: `dotnet build` clean + `dotnet test` pass.

## Hard rules

- **`MedFlow.Application` uses EF Core only through `IApplicationDbContext`** — DbSet + async LINQ OK; never `MedFlowDbContext`, `new DbContext`, or connection/options config (those live in Infrastructure).
- **Two-layer authz**: `[Authorize]` is layer 1 only. Every endpoint touching owned data needs a service-level ownership check (`../.claude/rules/authorization-two-layers.md`).
- **API contract & errors**: thin controllers, typed domain exceptions → `ProblemDetails` (`../.claude/rules/api-contract-and-errors.md`).
- **Schema**: SQL files in `../database/` are the source of truth; never edit a committed migration, add `NNN_desc.sql` (`../.claude/rules/ef-migration-and-schema.md`).
- **No secrets in repo** — conn strings, JWT secret, SMTP creds via user-secrets/env only.
- Before changing a public symbol with multiple callers (`IAuthService`, `IApplicationDbContext`, ...), trace references first (`../.claude/rules/impact-analysis-before-edit.md`).
