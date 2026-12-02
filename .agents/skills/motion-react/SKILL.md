---
name: motion-react
description: Use when implementing, reviewing, or tuning React interface animation with Motion for React (the motion package imported from motion/react): transitions, variants, AnimatePresence, layout animation, gestures, scroll-linked animation, and reduced-motion behavior.
---

# Motion for React

Use Motion deliberately to make state, hierarchy, and interaction easier to understand. Motion is the React animation library from motion.dev (formerly Framer Motion).

## Official documentation

- React quick start: https://motion.dev/docs/react
- Motion component: https://motion.dev/docs/react-motion-component
- Transitions: https://motion.dev/docs/react-transitions
- Variants: https://motion.dev/docs/react-animation
- AnimatePresence: https://motion.dev/docs/react-animate-presence
- Layout animations: https://motion.dev/docs/react-layout-animations
- Gestures: https://motion.dev/docs/react-gestures
- Scroll: https://motion.dev/docs/react-scroll-animations
- Accessibility: https://motion.dev/docs/react-accessibility

## Project rules

1. **Check the existing stack first.** Prefer CSS transitions/keyframes for simple hover, focus, opacity, and transform effects. Use Motion when React state, exit animations, spring physics, gestures, shared layout, or scroll-linked values materially simplify the implementation.
2. **No dependency by default.** Before using `motion/react`, check whether `motion` is already installed. If not, add the open-source `motion` package only when the task benefits from it; do not add a second animation library or a paid service.
3. **Keep the dashboard calm.** THE BANKSTER is a minimalist finance dashboard. Favor restrained 120–240ms transitions, subtle opacity/translate changes, and clear state feedback. Avoid decorative parallax, bouncing numbers, perpetual loops, noisy page transitions, and motion that delays access to balances or controls.
4. **Animate meaning, not decoration.** Use `AnimatePresence` for meaningful mount/unmount transitions, variants for coordinated groups, `layout` for genuine reordering/resizing, and gestures only when the interaction has a clear user benefit.
5. **Respect reduced motion.** Use `useReducedMotion` or CSS `prefers-reduced-motion`. Remove large spatial movement, parallax, scale overshoot, and nonessential loops when reduction is requested. Preserve immediate state feedback with opacity/color changes where appropriate.
6. **Protect performance.** Prefer transform and opacity. Avoid animating layout-heavy properties on large lists. Keep animation state local; do not turn animation frames into React state updates. Avoid animating every row in large customer/invoice lists.
7. **Preserve semantics and usability.** Motion must not alter keyboard behavior, focus order, accessible names, contrast, or hit targets. Do not make users wait for an animation to use a control.
8. **SSR and hydration.** Follow the current Motion React docs for Next.js client boundaries. Keep components that use Motion hooks/client interactivity inside appropriate client components; avoid introducing hydration mismatches.
9. **Verify the real interface.** Check desktop and narrow mobile widths, keyboard focus, touch behavior, and reduced-motion mode. Confirm that content remains usable if animation is skipped.

## Preferred patterns

```tsx
"use client";

import { motion, useReducedMotion } from "motion/react";

export function SubtleReveal({ children }: { children: React.ReactNode }) {
  const reduceMotion = useReducedMotion();

  return (
    <motion.div
      initial={reduceMotion ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: "easeOut" }}
    >
      {children}
    </motion.div>
  );
}
```

This is an illustrative pattern, not a mandate to animate every component. Prefer no animation when it adds no clarity.

## Workflow

1. Identify the user action or state change the motion should clarify.
2. Decide whether CSS is sufficient or Motion is justified.
3. Read the relevant official documentation page above before using an unfamiliar API.
4. Implement the smallest coherent animation, including reduced-motion behavior.
5. Verify responsiveness, keyboard/touch use, and performance.
6. Explain any new dependency and keep the change isolated.
