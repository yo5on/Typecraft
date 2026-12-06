<div align="center">
<samp><b>TYPECRAFT</b></samp>

<samp>typescript · preact · vite · touch typing · game development</samp>

</div>

---

<div align="center"><samp>**Learn to type. Then fight with it.**</samp></div>

<div align="center"><samp>**Play:** [itch.io](https://yo5on.itch.io/typecraft-learn-touch-typing-then-fight-with-it) · [GitHub Pages](https://yo5on.github.io/Typecraft/)</samp></div>

<samp>Typecraft is a free, browser-based touch-typing trainer in three modes:</samp>

- <samp>**Learn Typing**: a calm, guided course with animated hands, from the home row to code.</samp>
- <samp>**Free Practice**: timed tests, weak-key drills and your own text.</samp>
- <samp>**Fight**: an arcade fighting game where typing is how you attack, guard and finish.</samp>

<samp>All three modes share one typing engine and one progress store. Progress stays in your browser, so there are no accounts and no backend. You can export your progress to a file at any time.</samp>

> **Status:** Free Practice and Learning Mode (Units 0–8, Finger Gym, animated hands, fading guidance) and the Stats & Progress dashboard are built and unit-tested. Fight is a prototype on the `feature/fight-lab` branch. See [the plan](docs/PLAN.md) and the open items below.

---

<div align="center"><samp><b>Open items (not yet verified)</b></samp></div>

<samp>Each item stays open until someone checks it by hand. Passing unit tests don't close it.</samp>

- <samp>**Browser compatibility:** Playwright runs the main flows in Chromium, Firefox (CI only: Windows blocks its Playwright build here) and WebKit, which is not Safari. Still open: real Safari and Edge, the WebKit per-key slowness seen on Windows only, and a WebKit bug where Space on the first intro step of a lesson opened with Enter from the previous summary is sometimes ignored (the first-launch spec is `fixme` on WebKit until this is checked in real Safari), and a hand check that typing shortcuts (`'`, `/`, Backspace, Tab, Space) don't trigger browser actions in real Chrome, Firefox, Edge and Safari. The keyboard and hands still need a cross-browser rendering check.</samp>
- <samp>**Accessibility:** a check of the colour-blind finger palette with a simulator or colour-blind players; a keyboard-only run through Learning; a screen-reader pass on menus, settings, summaries and stats; a reduced-motion check; Lighthouse accessibility ≥ 95.</samp>
- <samp>**Hand poses:** visual sign-off of every key pose against reference photos, 60 fps on a mid-range laptop, and static poses under reduced motion.</samp>
- <samp>**Curriculum:** a hand-typed pass through Units 6–8 (punctuation, numbers, symbols) to judge the generated text, multi-line code snippets (the code tracks are one line per prompt until the engine has an Enter key), the onboarding keyboard check (PLAN §4.1 step 3), and tuning the placement pass mark.</samp>
- <samp>**Fight-dependent stats:** the pressure split, fight record and the Fight rows of the recommendation rules (PLAN §4.5) wait for Fight mode.</samp>

---

<div align="center"><samp><b>Parallel development</b></samp></div>

<samp>Use one git worktree for each parallel effort, and never switch branches in a shared checkout. Learning and stable features go on `main`. Experimental Fight work goes on `feature/fight-lab` (`git worktree add ../type-fight-lab feature/fight-lab`).</samp>

---

<div align="center"><samp><b>Requirements</b></samp></div>

- <samp>Node.js 22 or newer</samp>
- <samp>A physical keyboard. US QWERTY is supported for now.</samp>

---

<div align="center"><samp><b>Getting started</b></samp></div>

```sh
npm install
npm run dev        # http://localhost:5173
```

---

<div align="center"><samp><b>Scripts</b></samp></div>

| Command                           | What it does                                                                                 |
| --------------------------------- | -------------------------------------------------------------------------------------------- |
| `npm run dev`                     | Start the dev server with hot reload                                                         |
| `npm run build`                   | Type-check and build to `dist/`                                                              |
| `npm run preview`                 | Serve the production build locally                                                           |
| `npm test` / `npm run test:watch` | Run unit tests (Vitest)                                                                      |
| `npm run test:e2e`                | End-to-end tests (Playwright: Chromium, Firefox, WebKit). First run `npx playwright install` |
| `npm run lint`                    | ESLint, including the module-boundary rules                                                  |
| `npm run typecheck`               | TypeScript only                                                                              |
| `npm run format`                  | Format with Prettier                                                                         |
| `npm run check`                   | Everything the CI check job runs (the e2e job runs separately)                               |

---

<div align="center"><samp><b>Tech</b></samp></div>

<samp>TypeScript, Vite, Preact and `@preact/signals`. Phaser 3 is added in Phase 5 and loads only when you open Fight. Fonts (Inter, JetBrains Mono, Space Grotesk; SIL Open Font License) are bundled, so the app makes no third-party requests.</samp>

---

<div align="center"><samp><b>Documentation</b></samp></div>

- <samp>[docs/PLAN.md](docs/PLAN.md): the full product and technical plan</samp>
- <samp>[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how the code is organised and why</samp>

---

<div align="center"><samp><b>Deployment</b></samp></div>

<samp>`npm run build` produces a static site in `dist/` that works from any path, using hash routing and relative asset URLs. It can be hosted on GitHub Pages, Cloudflare Pages, Netlify or any static file server.</samp>

---

<div align="center"><samp><b>Privacy</b></samp></div>

<samp>Typecraft stores progress and settings in your browser's `localStorage` (`typix.progress`, `typix.settings`). Nothing is sent anywhere. Clearing site data deletes your progress, so use **Settings → Data → Export** to keep a backup.</samp>
