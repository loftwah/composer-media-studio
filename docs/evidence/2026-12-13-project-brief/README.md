# Project brief and planning

Start in Work. Save a project goal and put each deliverable on its own line. Choose Plan deliverables, adjust the tasks and set dates or assign work. A connected agent can propose a different brief. Open the proposal on Studio home and compare the changed fields before recording a reason. A task from an older brief shows the difference. Project decisions stay in the project.

Codex used the local Impeccable 4.9.1 launcher at .agents/skills/impeccable with project-work.tsx, PRODUCT.md, DESIGN.md, the critique, audit and craft guidance. An early phone pass exposed a long single-column planner and a missing brief after switching sections. Paired the smaller controls and updated the current project as the brief changes.

Headless Chrome and an isolated Worker passed keyboard entry, empty state, editing, planning, assignment, section navigation, proposal review, adoption, history after reload, reuse as a draft and comparison against an earlier task. Rechecked at 390 dark, 768 light and 1366 light with reduced motion. Document widths matched the viewports. Focus and contrast were inspected visually. OAuth tests covered grants, conflicting versions, atomic planning and rejection of duplicate delivery. These checks exclude physical devices, production writes and third-party agent execution. Hook execution and upstream parity were not verified.

The first-edit budget ran over during implementation and browser checks. Keep the isolated browser check for the next release. After building the frontend, set PLAYWRIGHT_MODULE to the installed Playwright index.mjs and run `node --import ./tests/support/workers-runtime.mjs scripts/check-brief.mjs` from the repository root with Chrome installed.
