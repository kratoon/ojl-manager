# ojl-manager

## Data file

The data file carries a `schemaVersion` (a file without it is version 1). On load it is migrated to the
current version, then invalid entries are repaired or dropped and the user is told what changed. When the
data model changes in a way that is not purely additive, add a migration and a fixture: see the header of
`src/data/migrations.ts` and ADR-e895414.
