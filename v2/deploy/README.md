# Deploying v2 on the hosting of the current Hala system

v2 takes the place of the current system at `crm.halagr.com`. **Decided by the user on 2026-12-31: it starts clean. Only the users and the WhatsApp numbers are moved.** The old database, files, secret group and branch stay as they are; they are also the way back.

| Part | Where |
|---|---|
| Interface and API | Northflank service `web-api`, `northflank/Dockerfile.web-api`, port 8080 |
| WhatsApp engine | Northflank service `worker`, `northflank/Dockerfile.worker`, no port, one instance |
| Database | MongoDB Atlas, same cluster, new database `hala_crm_v2` |
| Files | Hostinger, new folder `public_html/api-v2` |

Redis is not used. The build context of both Dockerfiles is the v2 folder.

## What the switch means

- Users keep their e-mail, password, role and access. Customers, conversations, follow-ups and e-mail of the current system do not appear in v2.
- The numbers move with their links to the phones, without a new QR code. A number whose link WhatsApp refuses has to be linked again. The domain of a number is its name in the current system.
- Everyone except administrators has their device approved once.

## Before the switch (does not touch the running system)

1. **Setup:** in `api`, after `npm run build`, run `node scripts/setup-live.mjs https://<site>/api-v2`. It asks for `MONGO_URI` of the current system and for the first administrator, shows none of the answers, creates that administrator in the empty database `hala_crm_v2` on the same cluster, and makes the secrets. It refuses a database that already holds something else. It writes `northflank.env` and `api-v2.zip` to the folder `hala-live-data` beside `CRM`; both hold secrets.
2. **Hostinger:** upload `api-v2.zip` to the folder above `public_html`, unpack it there and move the folder `api-v2` into `public_html`, with its hidden files. Then delete the zip. It holds the key, so it must never lie in `public_html`, where anyone could download it. `https://<site>/api-v2/files.php` must then answer `{"error":"unauthorized"}`.
3. **Secrets:** create a new secret group on Northflank, runtime only, with the contents of `northflank.env`. Do not edit the current group: going back needs it.

   | Variable | Value |
   |---|---|
   | `MONGO_URI` | the Atlas address, with `/hala_crm_v2` as the database. The setup uses the database user of the current system; a user limited to `hala_crm_v2` is safer |
   | `JWT_SECRET` | new, random, at least 32 characters |
   | `WHATSAPP_ENCRYPTION_KEY` | new; see `api/.env.example`. Both services need the same one. Keep a copy elsewhere |
   | `STORAGE_DRIVER` | `hostinger` |
   | `HOSTINGER_STORAGE_API_URL` | `https://<site>/api-v2` |
   | `HOSTINGER_STORAGE_API_KEY` | the `api_key` in `config.php` |
   | `CORS_ORIGINS`, `APP_URL` | `https://crm.halagr.com` |
   | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | optional, for follow-ups in Google Calendar; see `../README.md` |
   | `GOOGLE_DRIVE_CLIENT_ID`, `GOOGLE_DRIVE_CLIENT_SECRET` | optional, for Google Drive in the file manager; see `../README.md` |
   | `TRUST_PROXY` | `2`: Northflank and nginx. Check after the switch that sign-ins record the address of the visitor |

4. **Code:** put v2 on a branch of its own. Do not push it to the branch that Northflank deploys now.

## Moving the data (not used for this switch)

Run it from a computer that reaches Atlas and Hostinger, in `api` after `npm run build`, with Node 24.7 or later. It takes the variables of the table above and these. Set them for this window only and keep them out of files that are shared:

| Variable | Value |
|---|---|
| `OLD_MONGO_URI` | the Atlas address with `/hala-crm` and the user that can only read |
| `OLD_HOSTINGER_STORAGE_API_URL`, `OLD_HOSTINGER_STORAGE_API_KEY` | the values that the current system uses for its files |
| `OLD_STORAGE_LOCAL_PATH` | only when old files are on a disk. Files in S3 cannot be read |
| `OLD_ENCRYPTION_KEY` | `ENCRYPTION_KEY_BASE64` of the current system. Optional: without it, the password of the mailbox is entered again |
| `OLD_TENANT_SLUG` | only when the old database has several companies |

To see the counts before anything else is set up, run `npm run migration:check`. It asks for the address of the old database without showing or keeping it (or only for the password, after `npm run migration:check <cluster host> <user>`), refuses a user that can write, compares with a temporary empty database on this computer, and needs none of the variables above. It does not read the files.

Then try the copy on this computer: `node scripts/trial.mjs copy <cluster host> <user>` copies and compares, and `node scripts/trial.mjs view` opens the result at `http://localhost:4400`, without the WhatsApp engine or e-mail. It holds data of real customers, in the folder `hala-trial-data` beside `CRM`; delete that folder after the trial. The files are left out unless the storage address and key of the current system are given.

To open an empty system on this computer instead, run `node scripts/trial.mjs start`; its data is in `hala-local-data`, and it asks for the administrator the first time.

1. `node dist/migration/migrate.js check` changes nothing. It counts what will move and what stays behind, and writes `migration-choices.json`.
2. Fill in that file: the domain of each number, the domain of the mailbox, and a role (`admin`, `sales_supervisor`, `sales_rep`, `tech_support`) where it says `null`. Add `"other_contacts_domain": "<name>"` to take along contacts without a conversation.
3. `node dist/migration/migrate.js copy` copies. It can be stopped and run again at any time, and continues with the files that are missing.
4. `node dist/migration/migrate.js verify` builds everything again and compares it, files included.

`problems` must be empty: the program then ends with code 0. `notes` are counts of what stays behind or changes; read them before the switch. Neither holds names, numbers or messages. What is not moved is listed in `docs/DECISIONS.md`.

The first copy can be made days earlier, while the current system is in use. **Do not link a number or turn a mailbox on in v2 until the last copy:** the tool refuses to copy after that. A record that is deleted in the current system between two copies stays in v2; for an exact copy, empty `hala_crm_v2` first.

## The switch

Choose a quiet hour.

1. Start `node scripts/move-live.mjs` in `api`, after `npm run build`. It asks for `MONGO_URI` and `ENCRYPTION_KEY_BASE64` of the current system, checks, and waits. Stop the current `worker` and then the current API. Make the empty file `hala-live-data/engine-stopped`; the copy starts then, and ends with `DONE`. **The old `worker` must not start again after this:** two engines would break the links.
2. Point both services to the branch, Dockerfile, build context and secret group of v2. Set the health check of `web-api` to HTTP `/api/health` on port 8080.
3. Start `web-api`, sign in with the administrator of the setup, then start `worker`. Settings → Integrations must not say that the engine is stopped.
4. Check in Settings that the numbers connect. With one of them, send and receive text, an image and a recording.
5. Link the numbers that did not connect by QR code. On those phones, remove the old linked device.
6. Set up the mailbox in Settings → Integrations.

Browsers that opened the current system keep a copy of it. `northflank/retired-sw.js` removes that copy; the page may reload once.

## Updating v2

v2 has been live since 2026-12-31, built from the branch `v2` of `hala-group/hala-crm`. The v2 folder itself is not a git repository, so an update goes through a clone. Building and deploying on Northflank are started by hand.

1. Clone the branch to an empty folder, copy `v2` over it without `.env`, `node_modules`, `dist`, `hala_uploads` and `web-angular-backup`. Leave `docs` of the branch alone: its `DECISIONS.md` is the one of the old system. Read `git status`: only the intended files may appear. Commit and push to `v2`, never to `main`.
2. Note the build that is deployed now; it is the way back.
3. Build the newest commit of `web-api`, and deploy the build once it has succeeded.
4. Do the same with `worker` only when something that it uses has changed (`api/src/worker`, or code it imports in a way that matters to it). Its restart interrupts all WhatsApp numbers for a moment. Keep one instance.
5. Check `/api/health`, and the change itself in the interface after Ctrl + F5.

To undo an update, deploy the noted build again. This is not the way back to the old system, which follows.

## Going back

Point both services to the previous branch, Dockerfiles, build context, health check and secret group, and start them. The database and files of the current system are unchanged. The links of the numbers that v2 has used are out of date there, so expect to link them again by QR code, and messages received in the meantime are only in v2.

## Memory

Measured on Windows with the production packages, not in the container: the API uses about 150 to 210 MB, the engine about 110 to 170 MB with one simulated number. One file of 45 MB takes the API to about 400 MB, and three at the same moment to about 500 MB. The free plan gives each service 512 MB, shared with nginx in `web-api`, so several large files at once may restart it. Northflank says that this plan is for trials. Use 1 GB for `web-api` for daily work.
