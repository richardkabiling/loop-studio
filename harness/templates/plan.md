---
epic_id: "000"
intent_ref: "./intent.md"
branch_mode: epic # epic (standard default) | trunk (explicit opt-in)
epic_branch: epic/000-slug # epic/<epic-num>-<slug> when branch_mode is epic; null when trunk
status: draft
---

# Plan: <Epic Title>

## Branching & Sequencing Strategy

<!-- Standard epics quietly default to branch_mode: epic; keep slicing and verify commands proportional to loop.yaml targets -->
- **Branch mode:** `epic` (`epic/<epic-num>-<slug>` off `main`; dynamic DAG via `depends_on[]` + exclusive runtime `owned_paths[]` leasing)
- **Machine-readable manifest:** `./work-items.json`

## AC Coverage Matrix

| AC ID | Work Item(s) | Verification |
| :--- | :--- | :--- |
| `AC-001` | `WI-1` | <!-- Observable check / test command --> |

## Dependency Graph & Owned Paths

- **WI-1 — <Title>** (`target: <id>`, GitHub Issue `#TBD`)
  - **Depends on:** none
  - **Owned paths:** `<glob>`
  - **ACs:** `AC-001`
  - **Tasks:**
    - [ ] Task 1
    - [ ] Task 2
  - **Verify:** `<command>`
