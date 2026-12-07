# Stage 15: Ethiopian-inspired visual theme

Visual change only. No behaviour, API, permission or text changes. Requested: make the look more Ethiopian and modern, add motion, a proper front page, and fresher analysis screens.

## What changed
- **`src/app/globals.css` (rewritten).** Light, warm parchment pages with a forest-green header; palette from the Ethiopian colours (green, gold, red) plus clay and blue for charts. Display headings use a serif stack; the Ethiopic script falls back to Noto Sans/Serif Ethiopic, Nyala or Abyssinica where installed.
- **Tibeb band.** A woven-border pattern of gold and red diamonds on green, drawn as an inline SVG data URI. It runs under the header, above each page, on the hero and as a footer band. A quieter diamond weave tiles the page background.
- **Motion.** Pages and cards rise in, stat tiles and findings stagger, bars and trend columns grow, the tibeb band drifts slowly, buttons and nav links lift on hover, the hero ornament turns and floats. All of it stops under `prefers-reduced-motion`.
- **Front page (`src/app/page.tsx`).** Hero with "እንኳን ደህና መጡ · Welcome", calls to action (Sign in, Register as a supplier, Go to your dashboard), the "people decide" notice, four feature cards and a four-step "how a tender moves" strip. Static; no data access.
- **Analysis screens.** Dashboard and Reports charts moved from inline styles to theme classes (`panel`, `bars`, `trend`), with a green/gold/red tricolour rule on each panel. The AI analysis card now has a green header with an "AI" chip and risk badge, the summary in a callout, facts and AI observations side by side, severity chips (High/Medium/Low/Info), a gold "for human review" recommendation box and follow-ups as a chat.

## Constraints kept
- No new dependency, no web font, no external image: the Content-Security-Policy from Stage 11 allows only this origin. The screenshots showed no CSP violations.
- Every chart value is still printed as text; colours carry no meaning alone. Severity is written in each chip.
- The wording the tests and users rely on is unchanged.

## Honest limits
- The Amharic greeting renders in a proper Ethiopic face only where the device has one; elsewhere it uses the system fallback.
- The feature icons are emoji, so they differ by operating system.
- Checked visually in Chromium at desktop width and by the automated 375/768 px overflow tests; not checked in other browsers or with a screen reader.
- Contrast was judged by eye, not measured with a tool.
