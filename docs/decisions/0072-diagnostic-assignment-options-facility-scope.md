# 0072 — Facility-scoped diagnostic assignment options

- Status: Accepted
- Date: 2026-12-02
- Risk: High (authorization and facility data scope)

## Decision

The diagnostic assignment screen obtains its staff and service-point choices from a read-only endpoint in the assignment API. The service confirms the database-backed admin role, active account and Staff profile, active assigned hospital, and HOSPITAL_CONFIG permission. It returns only active DIAGNOSTIC staff and active DIAGNOSTIC queue service points belonging to the assigned hospital. Assignment list and write operations use the same assigned-hospital scope. The diagnostic service catalog's existing controller and its mutation routes retain their existing Hospital Admin authorization.

## Consequences

System administrators assigned to an active facility can use the screen for that facility. No global assignment scope is introduced through the UI or API. Existing create/update target validation remains in place.
