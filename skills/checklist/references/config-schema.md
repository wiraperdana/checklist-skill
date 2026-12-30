# `project-config.json` Schema Reference

The builder script (`scripts/build_checklist.py`) validates a single JSON file before generating either a standalone HTML checklist or a Cloudflare Pages + D1 collaborative app.

## Required top-level fields

| Field | Type | Required | Description |
|---|---|---|---|
| `project` | object | Yes | Project metadata (`slug`, `title`, optional `kicker`, `subtitle`, `lang`, `deadlineIso`, `referenceLinks`) |
| `owners` | array | Yes | Stakeholders, teams, or PIC groups (`id`, `name`, optional `shortName`, `priority`, `priorityLabel`, `summary`) |
| `categories` | array | Yes | Phases, workstreams, or checklist sections (`id`, `title`, optional `desc`) |
| `items` | array | Yes | Deliverable cards with actionable owner assignments (`id`, `code`, `category`, `title`, `assignments`, optional `urgency`, `deadline`, `format`, `notes`, `defaultLink`, `defaultLinkLabel`) |
| `timelines` | array | No | One or more Gantt schedule tables (`title`, optional `subtitle`, `rows` with `label`, `owner`, `window`, `startPct`, `widthPct`, `tag`, `tone`) |

## Validation rules

- `project.slug` must be lowercase kebab-case (`^[a-z0-9][a-z0-9-]{1,62}$`).
- Every `owners[].id`, `categories[].id`, and `items[].id` must be non-empty and unique.
- Every `items[].category` must match an existing `categories[].id`.
- Every `items[].assignments[].ownerId` must match an existing `owners[].id`.
- Every URL (`referenceLinks[].url`, `items[].defaultLink`) must start with `https://` or `http://`.

## Minimal valid example

```json
{
  "project": {
    "slug": "q3-product-launch",
    "kicker": "Launch Readiness Board",
    "title": "Q3 Product Launch Checklist",
    "subtitle": "Track engineering, documentation, legal sign-off, and rollout milestones in one board.",
    "lang": "en",
    "deadlineIso": "2026-09-30T17:00:00Z",
    "referenceLinks": [
      { "label": "Launch Brief", "url": "https://example.com/launch-brief" }
    ]
  },
  "owners": [
    {
      "id": "eng",
      "name": "Engineering Team",
      "shortName": "Engineering",
      "priority": "P1",
      "priorityLabel": "Critical path",
      "summary": "Complete staging verification, rollback drill, and production deploy."
    },
    {
      "id": "ops",
      "name": "Operations & Legal",
      "shortName": "Ops & Legal",
      "priority": "P2",
      "priorityLabel": "Parallel",
      "summary": "Finalize privacy notice, support runbook, and release announcement."
    }
  ],
  "categories": [
    {
      "id": "release",
      "title": "A. Release Gates",
      "desc": "Required sign-offs before production traffic cutover."
    }
  ],
  "items": [
    {
      "id": "R1",
      "code": "R1",
      "category": "release",
      "title": "Production readiness & rollback test",
      "urgency": "urgent",
      "deadline": "Sep 28, 2026",
      "format": "Runbook + Sign-off",
      "notes": "Verify database migration rollback in staging.",
      "defaultLink": "https://example.com/runbook",
      "defaultLinkLabel": "Open Runbook",
      "assignments": [
        { "ownerId": "eng", "action": "Run staging migration and rollback drill" },
        { "ownerId": "ops", "action": "Approve incident response escalation list" }
      ]
    }
  ],
  "timelines": [
    {
      "title": "Launch Sprint Schedule",
      "subtitle": "Two-week window leading up to release day.",
      "rows": [
        {
          "label": "Code freeze & staging QA",
          "owner": "Engineering",
          "window": "Week 1",
          "startPct": 0,
          "widthPct": 45,
          "tag": "W1",
          "tone": "navy"
        },
        {
          "label": "Legal review & launch comms",
          "owner": "Ops & Legal",
          "window": "Week 2",
          "startPct": 45,
          "widthPct": 35,
          "tag": "W2",
          "tone": "amber"
        },
        {
          "label": "Production cutover",
          "owner": "Engineering",
          "window": "Day 14",
          "startPct": 85,
          "widthPct": 15,
          "tag": "Go-Live",
          "tone": "urgent"
        }
      ]
    }
  ]
}
```
