# Koi Market Wiki: setup and how it works

## How it works
- **This repo is only the app.** No wiki content lives here. GitHub Pages serves it at
  https://ivansgame.github.io/koi-market-wiki/
- **Content = Google Docs** in the `00 KOI MARKET WIKI` folder (Operations Hub). Each top-level
  folder is a section (`05 Service` → "Service"). Sub-folders become groups inside a section.
- People sign in with their Koi Market Google account. The app reads the folder with *their*
  permission, so they only see what's shared with them (e.g. `99 Leadership Only`).
- The app reads only (`drive.readonly`). It never writes to Drive.
- Pages are cached on each device and only re-downloaded when the Doc changes.

### Writing pages
- First line of the Doc: the title as **Heading 1**.
- Optional second line: `Owner: Name · Last reviewed: Nov 3, 2026 · Source: …`
- Use **Heading 2** for sections (these feed the table of contents and search) and Heading 3 for sub-sections.
- Page header image: put `KM-Wiki-Header-<Page-Name>.jpg` in the `Brand` folder
  (e.g. `KM-Wiki-Header-HubSpot.jpg`). Newest file wins.
- Non-Doc files (PDFs, Sheets) show in their section and open in Drive.

### Controlled editing
| Role | Drive access on the wiki folder | Can |
|---|---|---|
| Everyone | **Commenter** | Read, search, *suggest* edits (tracked, nothing goes live) |
| Section owner | **Editor** on their section folder | Accept/reject suggestions, edit directly |
| Admin (Ivan) | Owner | Everything |

"Suggest an edit" opens the Google Doc. Commenters automatically land in Suggesting mode.

## One-time setup (Ivan)
1. Sign-in uses the Google Cloud project **KMC Team Apps** (`kmc-team-apps`), owned by
   ivan@koimarket.com inside the koimarket.com organization (client `1078461198215-…`). The Google
   Drive and Sheets APIs are on, and the audience is **Internal**, so every koimarket.com account can
   sign in with no test-user list. (The old project `kmc-tech-status` under a personal Gmail is retired.)
2. Accounts outside koimarket.com can't sign in to an Internal app.
3. The client's *Authorized JavaScript origins* already include `https://ivansgame.github.io`
   (same as the tech app), so no change there.
4. **Share** `00 KOI MARKET WIKI` with staff as **Commenter**; give section owners **Editor** on their section folder.
5. GitHub → this repo → Settings → Pages → Deploy from branch `main`, folder `/ (root)`.

## Files
- `js/config.js`: team defaults, section blurbs, search nicknames, quick picks
- `js/library.js`: loads folders/Docs from Drive, caching
- `js/content.js`: turns a Doc into clean page HTML + search chunks
- `js/search.js`: smart search (typos, prefixes, nicknames, section-level hits)
- `js/app.js`: screens
