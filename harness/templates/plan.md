---
epic_id: "000"
intent_ref: "./intent.md"
branch_mode: trunk # trunk | epic
epic_branch: null # e.g. epic/12-slug when branch_mode is epic
status: draft
---

# Plan: <Epic Title>

## Branching & Sequencing Strategy

<!-- Keep slicing, wave ceremony, and verification commands aligned with repo & plan proportionality_notes and loop.yaml target tiers -->
- **Branch mode:** `trunk` *(or `epic` with concrete justification)*
- **Machine-readable manifest:** `./work-items.json`

## AC Coverage Matrix

| AC ID | Work Item(s) | Verification |
| :--- | :--- | :--- |
| `AC-001` | `WI-1` | <!-- Observable check / test command --> |

## Execution Waves (Disjoint Owned Paths per Wave)

### Wave 1
- **WI-1 — <Title>** (`target: <id>`, GitHub Issue `#TBD`)
  - **Depends on:** none
  - **Owned paths:** `<glob>`
  - **ACs:** `AC-001`
  - **Tasks:**
    - [ ] Task 1
    - [ ] Task 2
  - **Verify:** `<command>`
