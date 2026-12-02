# islamiq-masjid-times

Masjid iqamah times for the IslamIQ Spark app, scraped from each masjid's own web page into small public JSON files. A GitHub Action runs every hour and checks only the masjids that are due. GitHub Pages serves the files. Phones download one small file, anonymously. Nothing is ever sent to the masjids, and they don't have to do anything.

- `masjids.json`: the list of masjids. Each one has its page URLs, its parser, its time zone, `updateWeekday` and `enabled`.
- `parsers/`: one parser per site. `ianwc.mjs` reads the IANWC table (Maryam Masjid), and `themasjidapp.mjs` reads "The Masjid App" pages (Akram Jomaa).
- `scrape.mjs`: the job. It runs the due-check, fetches (robots.txt first), parses, checks every value, merges, and writes `public/<id>.json` and `public/index.json`.
- `state.json`: per masjid, the last attempt and the last success.
- `public/`: what Pages serves, and what the app reads.
- `test/`: `node --test test/*.test.mjs`, run against pages saved on 2026-12-02 (`test/snapshots/`).

## How it decides (the owner's rules)

- **Never erase.** A new value replaces an old one slot by slot. An empty, half-filled or unbelievable page keeps the last good values. An iqamah must fall after its athan and before the next prayer, and `+N` must be 0–90.
- **When to check.** With `updateWeekday: null` (the setting for every masjid until you give the weekdays), a masjid is checked **once a day**. The day's first complete scrape ends checking until the next day. An incomplete page is retried hourly that day.
  With a weekday such as `"wednesday"`, it is tried **every hour from the start of that day** until the new week's times are in, and then left alone until next Wednesday. "In" means complete **and** different from last week. A page that stays complete but unchanged all of that day counts as done at 23:00.
- **Polite.** It fetches each masjid at most once an hour, with a generic User-Agent, and only where robots.txt allows. A site that blocks bots is left alone.
- **A broken parser** (the site was redesigned) marks that masjid `"status": "parser-broken"` and keeps its old times. A red **error** line naming the masjid appears in the Actions log. Other statuses: `"ok"`, and `"stale"` (no success in 2 days in daily mode, 8 in weekly mode).

## Set it up (once)

You need a GitHub account (`amrahmed93`) and Git on your PC.

1. On github.com, click **New repository**.
   - Name: `islamiq-masjid-times`.
   - Visibility: **Public**. Pages is free only for public repos, and the data is public timetables anyway.
   - Don't add a README, .gitignore or licence. Click **Create repository**.
2. In a terminal, copy this folder somewhere outside the mascot project and push it:
   ```
   cp -r "C:/Users/amrah/dev/IslamIQ/mascot/masjid-times" "C:/Users/amrah/dev/islamiq-masjid-times"
   cd "C:/Users/amrah/dev/islamiq-masjid-times"
   git init -b main
   git add .
   git commit -m "masjid-times: first version"
   git remote add origin https://github.com/amrahmed93/islamiq-masjid-times.git
   git push -u origin main
   ```
3. On the repo page, go to **Settings → Pages**. Under **Build and deployment → Source**, choose **GitHub Actions**.
4. Go to **Settings → Actions → General**. Under **Workflow permissions**, choose **Read and write permissions** and click **Save**. This lets the job commit the new times.
5. Go to the **Actions** tab. If GitHub asks, click **I understand my workflows, go ahead and enable them**. Then open **scrape** and click **Run workflow** to run it once now.
6. When the run is green, open https://amrahmed93.github.io/islamiq-masjid-times/index.json. It should list Maryam Masjid and Akram Jomaa Islamic Centre. The Spark app reads from this address.

From then on it runs every hour by itself, and you don't need to do anything.

## Good to know

- **The 60-day rule.** GitHub pauses scheduled workflows in a public repo after 60 days with no activity. The job's own data commits count as activity, and in daily mode it commits about once a day (the `checkedAt` time changes). If it ever pauses, GitHub emails you; click **Enable workflow** on the Actions tab.
- **Free.** Public repos get Actions minutes and Pages for free. An hourly run that finds nothing due takes about 15 seconds.
- **When a site changes.** When an error line says `parser-broken`, the app keeps the last good times, and its parser under `parsers/` needs a fix. Ask the agent in a mascot session, then push the fix here.
- **Adding a masjid** (S25 or later): add an entry to `masjids.json`. A site that is already supported reuses its parser; a new site needs a new parser plus a saved page under `test/snapshots/`.
- **Update weekdays** (S25): set `"updateWeekday": "wednesday"` (or the right day) for each masjid, run the tests, and push.

## Masjids

| id | Page | Status in this version |
|---|---|---|
| `maryam-masjid` | ianwc.ca (table, plus /jumaa-prayer/) | **on**. Jumu'ah 12:15, 13:00 and 13:45 are stored as the page lists them ("Salah@") |
| `akram-jomaa` | akramjomaa.com, whose timetable comes from the-masjid-app.vercel.app/129172/prayers | **on**. A daily table for the next 14 days, with khutbahs at 13:30 and 14:45 |
| `ranchlands-musallah` | ianwc.ca | off: closed for renovation |
| `cic-sw` | cicsw.ca | off: the times load in the browser from Masjidal. The owner is asking whether a script may read that feed |
| `iisc-ne`, `iisc-downtown`, `iisc-se`, `iisc-sw` | iisc.ca/iqamah | off: the site answers scripts with a 403 bot check (even for robots.txt). Waiting for a feed or permission from IISC |

Check it locally (Node 20 or newer; no `npm install` is needed, since there are no dependencies):
```
node --test test/*.test.mjs
node scrape.mjs --offline test/snapshots --root <empty folder with a copy of masjids.json> --now 2026-12-02T19:16:00Z
```
