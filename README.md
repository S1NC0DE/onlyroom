# Onlyrooms: Common Room booking for Yugo Navale

Residents see when the common room is taken, pick a time on the 24-hour dial and book it. Management blocks dates for residence events and manages residents.

- **Website:** React (Vite). Hosted free on GitHub Pages: https://s1nc0de.github.io/onlyrooms/
- **Database and logins:** Supabase (free plan, EU region). All booking rules are checked in the database, so they can't be bypassed from the browser.
- **Login:** an emailed link, no passwords. You sign up once while on the **Navale Wi-Fi**; that's how the app knows you live in the building.

Until the database is connected, the site runs in **demo mode** with sample bookings, so you can click around straight away.

---

## Setup (about 30 minutes, all free)

You need two free accounts: **GitHub** (you have one) and **Supabase** (sign in with GitHub).

### 1. Database (Supabase)
1. Go to supabase.com → **Start your project** → sign in with GitHub.
2. **New project**: name `onlyrooms`, pick a strong database password (save it in your password manager), region **Central EU (Frankfurt)**. Wait about 2 minutes.
3. Left menu → **SQL Editor** → **New query** → paste the whole of `supabase/schema.sql` → **Run**. It should say *Success. No rows returned*.
4. Left menu → **Project Settings → API**. Keep this tab open: you need the **Project URL** and the **anon public** key in step 3.

### 2. Website (GitHub Pages)
The code lives in the GitHub repo `onlyrooms`. Every change to `main` is built and published automatically by `.github/workflows/pages.yml`.
1. Repo → **Settings → Pages** → under *Build and deployment*, set **Source** to **GitHub Actions** (one time).
2. Repo → **Settings → Secrets and variables → Actions → New repository secret**, add:
   - `VITE_SUPABASE_URL` = the Project URL from step 1.4
   - `VITE_SUPABASE_ANON_KEY` = the anon public key from step 1.4
3. Repo → **Actions → Deploy to GitHub Pages → Run workflow**. After about a minute the site is live at **https://s1nc0de.github.io/onlyrooms/**. Without the secrets it runs in demo mode.

### 3. Connect logins to the website
In Supabase → **Authentication → URL Configuration**:
- **Site URL**: `https://s1nc0de.github.io/onlyrooms/`
- **Redirect URLs**: add the same address.

### 4. (Skipped: no separate hosting account needed)

### 5. Make yourself the manager
1. Open your site, tap **Log in**, enter your email, open the link from your inbox, and create your account (name + apartment).
2. Supabase → **SQL Editor**, run (with your email):
   ```sql
   update profiles set status = 'approved', is_admin = true where email = 'you@example.com';
   ```
3. Reload the site. You now have a **Manage** tab. Do the same for a reception staff member's email.

### 6. Turn on the Navale Wi-Fi check
1. Connect your phone or laptop to the **Navale Wi-Fi** (not mobile data) and open **https://api.ipify.org**. It shows the building's internet address, e.g. `203.0.113.10`.
2. Check again on another day and from another floor. If the number changes, ask management or the Wi-Fi provider for the building's address range.
3. Supabase → SQL Editor:
   ```sql
   update settings set building_networks = '{203.0.113.10/32}';
   -- several addresses or a range: '{203.0.113.10/32, 198.51.100.0/28}'
   ```
From then on, sign-ups from the building Wi-Fi are approved instantly and sign-ups from anywhere else are refused. Until you do this step, every sign-up waits in **Manage** for you to approve it by hand.

### 7. Before real residents use it: reliable login emails
Supabase's built-in email sender only handles a few emails an hour, which is fine for testing but not for a whole building. Connect a free email service (for example **Brevo**, free tier around 300 emails a day):
Supabase → **Authentication → Emails → SMTP Settings** → enable custom SMTP → paste the server, port, user and password from Brevo.

---

## Everyday changes

**Booking rules** (Supabase → SQL Editor):
```sql
update settings set max_hours = 6, max_active = 2, days_ahead = 14;
```
**Logo:** put the file in `public/logo.png`, then in the repo add the Actions *variable* (not secret) `VITE_LOGO_URL` = `./logo.png` and run the workflow again.
**Colours:** the top of `src/styles.css` (taken from the Yugo Navale website, approved by management).
**Remove a resident** (e.g. moved out): **Manage → Residents → Remove**. Their upcoming bookings are cancelled.

## Good to know
- **Free Supabase projects pause after a week with no activity** (for example over the summer break). Open the Supabase dashboard and press **Restore** if the site stops loading data.
- **Privacy:** the app stores first name, email, apartment number and bookings, in the EU (Frankfurt). Other residents only see first names; visitors who aren't logged in only see "Booked". Add a short privacy notice with management, saying what's stored and who to contact for deletion.
- **When you leave Navale:** add a management account as manager, transfer the GitHub repo and Supabase project to management, and remove yourself.

## Running it on your laptop (optional)
```bash
npm install
cp .env.example .env.local   # fill in the two Supabase values, or leave as is for demo mode
npm run dev
```

## What's where
| File | What it does |
|---|---|
| `supabase/schema.sql` | Tables, booking rules, Wi-Fi check, security. Safe to run again after changes. |
| `src/App.jsx` | All screens: Room, My bookings, Manage, log in, sign-up |
| `src/Dial.jsx` | The 24-hour dial |
| `src/api.js` | Talks to Supabase; demo mode when not configured |
| `src/time.js` | Hamburg time handling (also correct around daylight-saving changes) |
| `src/styles.css` | Look and colours |
