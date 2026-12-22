# ShipGage Media, Font & Icon License Manifest

This manifest inventories all visual assets, icons, fonts, and test media shipped in the repository.

| Asset / Resource                                              | Location                                                                                   | Origin / Attribution                                                   | License Status                         |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- | -------------------------------------- |
| ShipGage Brand Mark SVG                                       | `index.html`, `src/components/Header.tsx`, `src/components/marketing/MarketingLayout.tsx`  | Original inline vector geometric mark created for ShipGage             | Project repository license (`LICENSE`) |
| UI Iconography                                                | `lucide-react` (`^0.468.0` via `package.json`)                                             | Lucide Contributors                                                    | ISC License (commercial use permitted) |
| Typography Stacks                                             | `tailwind.config.js` (`Newsreader`, `IBM Plex Sans`, `IBM Plex Mono`, system UI fallbacks) | System-installed or OS fallback fonts; zero external font CDN requests | No external font binaries bundled      |
| Synthetic Test Fixtures & Mock Targets                        | `src/data/mockTargets.ts`, `tests/**`, `scripts/**`                                        | Generated locally against fixture HTML servers during E2E execution    | Project repository license (`LICENSE`) |
| Stock Photography / Third-Party Illustrations / Audio / Video | None                                                                                       | Audited repository tree (`src/`, `public/`, `index.html`)              | N/A (none present)                     |
