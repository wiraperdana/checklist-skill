# `project-config.json` Schema Reference

The builder script (`scripts/build_checklist.py`) validates `project-config.json` before generating a standalone HTML checklist or a Cloudflare Pages + D1 project. See `examples/sample-launch.json` for a complete working example.

## Top-level fields

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | object | Yes | Metadata: `slug` (kebab-case), `title`, optional `kicker`, `subtitle`, `lang` (`"en"` or `"id"`), `uiLabels` (partial label overrides), `kanbanColumns[]` (`{id, label, tone, isDone}`), `tableColumns[]` (`{id, label, type, currency?, options?}`), `deadlineIso` or `deadlines[]` (`{label, iso}`), `referenceLinks[]` (`{label, url}`) |
| `owners` | array | Yes | Stakeholders or PIC groups: `id`, `name`, optional `shortName`, `priority` (`P1`/`P2`/`P3`), `priorityLabel`, `summary` |
| `categories` | array | Yes | Phases or checklist sections: `id`, `title`, optional `desc` |
| `items` | array | Yes | Deliverable cards: `id`, `code`, `category`, `title`, `assignments[]` (`{ownerId, action, status?, fields?}`), optional `status` (`"todo"` / `"in_progress"` / `"blocked"` / `"done"` or custom column id), `fields` (custom column key-value map), `urgency` (`"urgent"` or `"soon"`), `deadline`, `format`, `tags[]`, `notes`, `defaultLink` + `defaultLinkLabel`, or multi-slot `links[]` (`{id, label, url}`) |
| `timelines` | array | No | One or more Gantt schedule tables: `title`, optional `subtitle`, `rows[]` (`label`, `owner`, `window`, `startPct`, `widthPct`, `tag`, `tone` in `""`/`"navy"`/`"amber"`/`"urgent"`) |

## Validation rules

- `project.slug` must match `^[a-z0-9][a-z0-9-]{1,62}$`.
- Every `owners[].id`, `categories[].id`, `items[].id`, and `items[].links[].id` (within an item) must be non-empty and unique.
- If `project.kanbanColumns` is set, every `id` must be unique and match `^[a-z0-9][a-z0-9_-]{0,31}$`, `label` must be non-empty, and `tone` (optional) must be one of `""`, `"slate"`, `"navy"`, `"teal"`, `"amber"`, `"rose"`, `"green"`.
- If `project.tableColumns` is set, every `id` must be unique and match `^[a-z0-9][a-z0-9_-]{0,31}$`, `label` must be non-empty, and `type` must be one of `"text"`, `"number"`, `"currency"`, `"percent"`, `"date"`, or `"select"`.
- Every optional `items[].fields` and `items[].assignments[].fields` must be a JSON object.
- Every optional `items[].status` and `items[].assignments[].status` must match a valid Kanban column id (`todo`, `in_progress`, `blocked`, `done` by default, or the ids defined in `project.kanbanColumns`).
- Every `items[].category` must exist in `categories[].id`.
- Every `items[].assignments[].ownerId` must exist in `owners[].id`.
- Every URL (`referenceLinks[].url`, `items[].defaultLink`, `items[].links[].url`) must start with `https://` or `http://`.

## Markdown import syntax (`--from-markdown`)

`build_checklist.py --from-markdown <file.md>` supports two formats:

1. **Standard Markdown checklists:**
   ```markdown
   # Sprint Release Checklist

   ## Phase 1: Verification
   - [ ] Run staging smoke tests @Engineering [due: Jan 12] #urgent #in-progress https://example.com/qa
   - [x] Approve privacy update @Legal [due: Jan 13] #compliance
   ```
   - `## Heading` becomes a phase/category.
   - `@Owner` assigns the task owner.
   - `[due: ...]` populates the due badge.
   - `#tag` adds filter chips (`#urgent`, `#p1`, or `#blocker` marks urgency as `"urgent"`; `#blocked`/`#waiting` maps initial Kanban status to `"blocked"`; `#in-progress`/`#wip` maps to `"in_progress"`).
   - Checked boxes (`- [x]`) map initial Kanban status to `"done"`.
   - Any `http://` or `https://` URL becomes the item's default link.

2. **YAML frontmatter task lists (`STATUS.md`):**
   - Reads top-level `title`, `project`, `owner`, and `tasks:` entries (`id`, `title`, `status`) automatically, mapping `open`, `in_progress`, `blocked`, and `done` to Kanban columns.
