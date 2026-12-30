# `project-config.json` Schema Reference

The builder script (`scripts/build_checklist.py`) validates `project-config.json` before generating a standalone HTML checklist or a Cloudflare Pages + D1 project. See `examples/sample-launch.json` for a complete working example.

## Top-level fields

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | object | Yes | Metadata: `slug` (kebab-case), `title`, optional `kicker`, `subtitle`, `lang` (`"en"` or `"id"`), `uiLabels` (partial label overrides), `deadlineIso` or `deadlines[]` (`{label, iso}`), `referenceLinks[]` (`{label, url}`) |
| `owners` | array | Yes | Stakeholders or PIC groups: `id`, `name`, optional `shortName`, `priority` (`P1`/`P2`/`P3`), `priorityLabel`, `summary` |
| `categories` | array | Yes | Phases or checklist sections: `id`, `title`, optional `desc` |
| `items` | array | Yes | Deliverable cards: `id`, `code`, `category`, `title`, `assignments[]` (`{ownerId, action}`), optional `urgency` (`"urgent"` or `"soon"`), `deadline`, `format`, `tags[]`, `notes`, `defaultLink` + `defaultLinkLabel`, or multi-slot `links[]` (`{id, label, url}`) |
| `timelines` | array | No | One or more Gantt schedule tables: `title`, optional `subtitle`, `rows[]` (`label`, `owner`, `window`, `startPct`, `widthPct`, `tag`, `tone` in `""`/`"navy"`/`"amber"`/`"urgent"`) |

## Validation rules

- `project.slug` must match `^[a-z0-9][a-z0-9-]{1,62}$`.
- Every `owners[].id`, `categories[].id`, `items[].id`, and `items[].links[].id` (within an item) must be non-empty and unique.
- Every `items[].category` must exist in `categories[].id`.
- Every `items[].assignments[].ownerId` must exist in `owners[].id`.
- Every URL (`referenceLinks[].url`, `items[].defaultLink`, `items[].links[].url`) must start with `https://` or `http://`.

## Markdown import syntax (`--from-markdown`)

`build_checklist.py --from-markdown <file.md>` supports two formats:

1. **Standard Markdown checklists:**
   ```markdown
   # Sprint Release Checklist

   ## Phase 1: Verification
   - [ ] Run staging smoke tests @Engineering [due: Jan 12] #urgent https://example.com/qa
   - [ ] Approve privacy update @Legal [due: Jan 13] #compliance
   ```
   - `## Heading` becomes a phase/category.
   - `@Owner` assigns the task owner.
   - `[due: ...]` populates the due badge.
   - `#tag` adds filter chips (`#urgent`, `#p1`, or `#blocker` marks urgency as `"urgent"`).
   - Any `http://` or `https://` URL becomes the item's default link.

2. **YAML frontmatter task lists (`STATUS.md`):**
   - Reads top-level `title`, `project`, `owner`, and `tasks:` entries (`id`, `title`, `status`) automatically.
