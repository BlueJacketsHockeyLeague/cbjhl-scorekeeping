# Blue Jackets Hockey League Scorekeeper

A web scoresheet for the Blue Jackets Hockey League. Families see live scores and standings, scorekeepers score a game with the game code from their calendar event, and league admins manage the schedule, rosters and penalty reports.

- **Public:** Scores and Standings. No login needed.
- **Scorekeepers:** enter the game code on the Score a game tab, or open the game link. The code opens only that one game. Scorekeepers set the lineup, record goals and penalties, and collect the coach and referee signatures. Once the game is finalized, it's locked.
- **Admins:** sign in with email and password. Admins get Schedule (games and codes), Penalties (report and CSV exports) and Setup (divisions, rinks, teams and rosters).

The site is plain HTML and JavaScript hosted on GitHub Pages. Data and logins live in [Supabase](https://supabase.com). Database rules in `supabase/schema.sql` enforce who can do what, so the page code holds no secrets.

## One-time setup (about 20 minutes)

### 1. Create the Supabase project
1. Sign up at supabase.com and create a new project (the free tier is fine). Save the database password it gives you somewhere safe.
2. Open **SQL Editor → New query**, paste in the whole of `supabase/schema.sql`, and click **Run**. This creates the tables, the security rules, the scorekeeper game-code functions, and this season's divisions and rinks.

### 2. Create the admin account
1. Go to **Authentication → Users → Add user → Create new user**.
2. Enter the admin email address and a **new, strong password**, and tick **Auto confirm user**.
3. Copy the new user's **UID**. Then run this in the SQL Editor, with the UID pasted in:
   ```sql
   insert into public.admins (user_id) values ('PASTE-THE-UID-HERE');
   ```
   Repeat these steps for each additional admin.
4. Turn off public sign-ups so that nobody else can create an account: **Authentication → Sign In / Providers → Email**, then switch off **Allow new users to sign up**. (Admins can still be added from the dashboard as above.)

### 3. Connect the site to Supabase
1. In Supabase, click **Connect** at the top of the project, or open **Project Settings → Data API** for the Project URL and **Project Settings → API Keys** for the key. Copy the **Project URL** and the **publishable key** (`sb_publishable_…`).
2. In this repository, edit `config.js` and paste both in. The publishable key is meant to be public. **Never** paste a secret key (`sb_secret_…`) or the `service_role` key.

### 4. Publish with GitHub Pages
1. In the repository on GitHub, go to **Settings → Pages**.
2. Under **Source**, choose **Deploy from a branch**, then branch **main** and folder **/ (root)**, and save.
3. After a minute, the site is live at `https://<your-account>.github.io/<repository-name>/`.

### 5. Load the rosters and schedule
1. Open the site, click **Admin sign in**, and sign in.
2. **Setup → Upload teams and rosters:** upload `Rosters for import.csv`. This file is **not** in the repository because it has players' names. Keep it private.
3. **Schedule:** add games one at a time with **Schedule a game**, or import a CSV with the columns `Date, Time, Rink, Home, Away, Game number`.
4. Click **Export codes CSV** to get every game's code and direct link for the calendar events.

## Game day
- The scorekeeper opens the link from the calendar event, or enters the code on the Score a game tab.
- **Lineups:** untick scratched players and change numbers for loaner jerseys. Subs need the "league-approved subs" box ticked first, and are flagged on the game sheet. CIHC players can be added directly.
- **Scoring:** goals record the period and time left on the clock. Penalties record the player, infraction, penalty type, period and time.
- **Finishing:** the home coach, visiting coach and referee each sign, then **Finalize** locks the sheet and posts it to the standings.
- If a finalized game needs a correction, an admin opens it from Schedule and clicks **Reopen game for corrections**.

## Security notes
- Only accounts listed in `public.admins` can read or change rosters, the schedule, game codes, signatures or penalty details.
- The public only sees team names, scores and penalty-minute totals.
- A game code unlocks exactly one game. Once that game is final, the code can no longer change it.
- New codes follow the league format: the first and last letters of the home team, the first and last letters of the away team, the date (MMDD) and the age group, e.g. N10A vs E10A on Dec 15 → `NAEA-1215-10`. If that code is already taken, a letter is added (`NAEA-1215-10B`). These codes are easy to recognise, but someone who knows the schedule can work them out.
- Rosters (players' names) should not be committed to this repository. The `.gitignore` excludes `.csv` files.

## Files
- `index.html`: page layout and styles
- `app.js`: all app logic
- `config.js`: your Supabase URL and anon key
- `supabase/schema.sql`: database tables, security rules and functions
