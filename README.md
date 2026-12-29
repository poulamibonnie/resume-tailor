# Resume Tailor

A personal iPhone app that tailors your master resume to a job description. It asks about gaps, writes bullets as
"Accomplished [X], as measured by [Y], by doing [Z]", and checks every bullet against facts you confirmed.

- `mobile/` is the iPhone app (Expo).
- `server/` runs on your PC. It holds your data and talks to the AI.
- `docs/architecture.docx` explains the design.

## Try it in demo mode (free, sample data)

1. Install **Expo Go** from the App Store. Put the iPhone on the same Wi-Fi as this PC.
2. On the PC, set your home Wi-Fi to **Private network** in Windows Settings. On **Public**, Windows blocks the iPhone.
3. Double-click `start-demo-server.cmd`. If Windows Firewall asks, allow **private networks** only.
4. Double-click `start-app.cmd`, then scan its QR code with the iPhone camera.
5. In the app, enter the address and access code from the server window. If iOS asks about your local network, tap **Allow**.
6. Tap **Create an account** and choose an email and password. No email is sent.

Demo mode always uses a made-up resume and job. It does not read your files.

## Use your own resume

This needs Claude API access through a Claude Console account, which is billed separately from a claude.ai plan.

```bash
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
```

To use an API key instead, copy `server/.env.example` to `server/.env` and add the key on the `ANTHROPIC_API_KEY=` line
(remove the `#`). Then double-click `start-server.cmd` instead of the demo one.

The server stops using AI when the month's estimated cost reaches `MONTHLY_LIMIT_USD` (default $20). One step already
running can go slightly over. Set a limit in Claude Console too if you want a hard stop.

## Your score

The AI scores your resume against the job and gives a reason for each part. The same resume can score a little differently
each time. If you change something afterwards, tap **Update score**. Each update uses a little of your AI budget.

## Accounts

- Each person signs in with their own email and password, and sees only their own resume and applications.
- To create an account, a person also needs the access code. Share it only with people you trust.
- The first account gets any data saved before accounts existed. Create yours first.
- The demo and real servers have separate accounts. Create one on each.
- **Forgot a password?** Double-click `reset-password.cmd`. For the demo, run `npm run reset-password -- --demo` in `server`.
  This signs the account out everywhere and disconnects Google, so connect it again afterwards.
- The monthly spending limit covers everyone together.

### Continue with Google (optional)

Set this up once on the PC. The sign-in button appears only after that.

1. In [Google Cloud Console](https://console.cloud.google.com/auth/clients), create or choose a project. If asked, fill in
   the app name and your email, and choose **External** users.
2. While the app is in testing, add each person's Google address as a test user on the **Audience** page.
3. On the **Clients** page, create a client of type **TVs and Limited Input devices**.
4. Put its ID and secret in `server/.env` as `GOOGLE_CLIENT_ID=` and `GOOGLE_CLIENT_SECRET=`, then restart the server.

In the app, tap **Continue with Google**, enter the code on Google's page, and come back. Never enter a code someone else
sent you. If you already have an account with that email, sign in with your password first and tap **Connect Google**.
Do the same if your account uses a different email from your Google one. Otherwise you would create a second account.

## Privacy

- Your resume, jobs and answers are stored unencrypted in `server/data/` on this PC.
- They are sent to Anthropic, which keeps them for 30 days. Deleting them in the app does not shorten that.
- Passwords are stored only as salted hashes. Accounts do not hide data from someone who can open the files on this PC.
- The connection between iPhone and PC is not encrypted, and that includes your password. Use trusted home Wi-Fi only, and a password you do not use elsewhere.

## Problems

| Problem | Try this |
|---|---|
| The app cannot reach the PC | Check both are on the same Wi-Fi, not a guest network. In Windows, open **Settings > Network & internet > Wi-Fi > your network's properties** and choose **Private network** (home Wi-Fi only). Allow Node.js on private networks in Windows Firewall. If several addresses are shown, try each. |
| The QR code does not load | Close the window, run `npx expo start --tunnel` in `mobile`, and scan again. The server still needs the same Wi-Fi. |
| Expo Go says the project is incompatible | Update Expo Go in the App Store. |

## For development

```bash
cd server && npm test && npm run typecheck
cd mobile && npm run typecheck && npx expo-doctor && npx expo export --platform ios
```

Phase 1 stores each profile and application as one JSON record in SQLite. Phase 2 needs a migration to Postgres tables.
