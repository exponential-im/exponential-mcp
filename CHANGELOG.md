# Changelog

Changes to `exponential-mcp` that agents and their operators need to act on.
Releases before this file existed are described in their pull requests.

## 0.23.0 — 2026-11-30

### Added

- **Named views for databases** (ADR-0089). The `databases` tool gains
  `add_view`, `update_view`, `remove_view` and `reorder_views`, and `viewId`
  on `list_rows`. A block shows a named view when its marker names it:
  `<!-- database:<id> view:<viewId> -->`.

### Deprecated — removed in the next release

- The `view` field in database results: now the first of `views`.
- `databases update` with `view`: now replaces the **first** view's settings.
  Use `update_view`.

Both stay for one release, while the SDK, this server and the app update one
after another. The release after this one removes them.
