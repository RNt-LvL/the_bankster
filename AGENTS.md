# Agent skills for THE BANKSTER

These project-local skills guide future UI work. Read the relevant skill before changing the interface:

- `.agents/skills/impeccable/SKILL.md` — design direction, critique, polish, accessibility, responsive and UX quality.
- `.agents/skills/design-taste-frontend/SKILL.md` — distinctive visual design and anti-template frontend craft.
- `.agents/skills/motion-react/SKILL.md` — restrained, accessible React animation using Motion.

## Product-specific constraints

- Preserve THE BANKSTER's minimalist black-and-white finance-dashboard identity. Visual ambition must not compromise scanability, trust, or speed.
- Prioritize task completion and information hierarchy over marketing-style spectacle.
- Do not invent balances, transaction activity, business metrics, payment status, or other financial facts.
- The wallet remains read-only. Never add transfer, custody, payment, or signing claims without a separate explicit product/security decision.
- Respect the existing seven-language support and Arabic RTL behavior.
- Keep mobile layouts usable at narrow widths; avoid motion that blocks access to controls or financial information.
- Honor `prefers-reduced-motion`; use subtle, purposeful transitions only.
- Keep dependencies free/open-source and avoid paid APIs or services.
- Do not merge to `main`; work on the active feature branch and preserve the draft PR workflow.
