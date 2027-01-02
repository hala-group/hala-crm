# Hala CRM v2

Hala's CRM, started from a copy of Orca CRM. `api` is the NestJS and MongoDB backend, `web` the React interface (React 19, Vite, TypeScript). `web-angular-backup` is the earlier Angular copy, kept for reference only; it is not built or deployed. The system in `../Front-end` remains in service until v2 replaces it. Decisions are in [`../docs/DECISIONS.md`](../docs/DECISIONS.md).

v2 has its own ports, database, uploads folder and secrets, so it runs beside both Orca and the current Hala system.

| | v2 | Current Hala |
|---|---|---|
| Web | 4300 | 4200 |
| API | 3100 | 3000 |
| Database | MongoDB `hala_crm_v2`, port 27018 | MongoDB `hala_crm`, port 27017 |

## Run locally

Needs Node.js 24 or later, and MongoDB 8 from `api/docker-compose.yml` or your own server. MongoDB must run as a replica set, because orders are saved in transactions; one member is enough, and the Compose file sets it up.

1. In `api`, copy `.env.example` to `.env`. Set `JWT_SECRET` and the `BOOTSTRAP_ADMIN_*` values. With your own MongoDB, set `MONGO_URI` too. The first start creates the collections and indexes.
2. In `api`: `docker compose up -d`, `npm ci`, `npm run seed`, `npm run start:dev`.
3. For WhatsApp, set `WHATSAPP_ENCRYPTION_KEY` in `api/.env`, then run `npm run start:worker` in `api` in a second terminal, after `npm run build` or while `start:dev` runs. Without it the rest of the system works, but numbers cannot be linked and mailboxes cannot be added.
4. In `web`: `npm ci`, `npm start`, then open `http://localhost:4300`. To use an API elsewhere, copy `.env.example` to `.env` and set `VITE_API_URL`.

API documentation is at `http://localhost:3100/api/docs`, outside production only.

## Tests

`npm test` and `npm run test:e2e` in `api` start a temporary MongoDB of their own, so nothing needs to be running. The first run downloads it. `npm test` in `web` covers the shared functions in `src/core/utils`; `npm run build` also checks the types.

## Access rules

- Every API route needs a valid session unless it is marked `@Public()`.
- There are two roles: administrators and sales employees (see `docs/DECISIONS.md`, 2027-01-02). When the API starts, accounts with a former role (sales supervisor, technical support) become sales employees and what was shared with such a role is taken back; the activity log says which.
- The company, role and active status are read from the database on each request. Tenant headers are ignored.
- The database layer adds the company to every query and refuses a query that has none. Work outside a request must choose `runAsTenant` or `runAsSystem`.
- Business data belongs to a domain (`مجال`). Users see only the domains and WhatsApp numbers given to them; administrators see all. A user without a domain sees no business data. Changes apply at once, also to open pages.
- `X-Domain-Id` narrows a list or report to one domain. It never gives access.
- Both Socket.IO namespaces verify the token before connecting. Team conversations can be joined only by their members.
- The API does not start without a `JWT_SECRET` of at least 32 characters, or with a database whose name begins with `orca`.
- Sign-in allows five attempts a minute for each address and email.

## WhatsApp

Numbers are linked by scanning a QR code from the phone, under Settings → Integrations. This uses Baileys, an unofficial connection: WhatsApp may ban a number, so test with one you can afford to lose, and do not send in bulk.

- The engine is a program of its own, `dist/worker.js`. It holds the connections, receives messages and sends the ones the API has stored. It needs no Redis; it works through MongoDB.
- It must run all the time, with the same database and the same file storage as the API: the same uploads folder, or Hostinger (`STORAGE_DRIVER`).
- If it stops, messages written in the interface wait and are sent when it starts again. Those older than an hour are marked as failed instead, and can be sent again by hand.
- Do not run a number in v2 and in the current Hala system at the same time.
- Groups, broadcasts, reactions, calls and messages from before linking are not brought in. Opening a conversation in the CRM does not mark it as read on WhatsApp.
- When a number moves to another domain, the administrator chooses whether its earlier conversations stay or move too. For numbers that moved before, the old domain has a button "نقل المحادثات" (`POST /api/inbox/accounts/:id/move-conversations`). Leads and orders always stay.
- Labels of WhatsApp are read from the phone, shown on the conversations and used to filter them. They are changed on the phone only.

## E-mail

Administrators add mailboxes under Settings → Integrations, each to one domain. Everyone who may see a customer in that domain may read the linked e-mail and reply, unless the administrator picks the employees who use the mailbox ("من يستخدم هذا البريد"). The others then neither see its e-mail nor send from it; invoices that leave by themselves are not affected.

- The engine reads INBOX over IMAP every minute, from the moment the mailbox was added, and sends replies over SMTP. It changes nothing in INBOX, and adds a copy of each reply to the folder for sent messages.
- Port 143 for IMAP and every port but 465 for SMTP must offer STARTTLS. Unencrypted connections are refused.
- Passwords are encrypted with `WHATSAPP_ENCRYPTION_KEY`, so the API and the engine need the same key.
- An e-mail is linked by the exact address of the customer (`email` or `other_emails`). Others wait for an administrator under "يحتاج إلى ربط". There is no button to undo a link.
- Users can also write first: text without files, to one customer at a time, from a mailbox in a domain of that customer. A new address is saved with the customer.
- A message that cannot be handed over is tried again for an hour, then marked as failed. When nobody knows whether it arrived, it is marked as uncertain and not sent again.
- Messages over 40 MB are announced without their content. HTML is shown as plain text; the original can be downloaded.
- Invoices leave from one of these mailboxes too, or from `SMTP_*` in `api/.env`. See below.

### Invoices of a domain

Under settings → المجالات → "الفاتورة", a domain can have its own company name, tax number, address, logo and footer on invoices. What is left empty comes from the company settings. It also has a usual mailbox.

- Whoever sends an invoice by e-mail chooses the sender among the mailboxes that they may use. The API sends it at once and stores it with the customer's e-mail.
- **New orders are mailed by themselves once their domain has a usual mailbox**, or when `SMTP_*` is set.

## For the employees

- "إعلانات الإدارة": an administrator writes to everyone, to roles, domains or persons. The announcement stays at the top of the page until the employee presses "قرأته", and the administrator sees who has.
- "كلمات المرور": an administrator stores passwords and chooses who may see each. They are encrypted with `WHATSAPP_ENCRYPTION_KEY`, shown only on request, and every look is logged. Someone who loses the access may still know the password, so the page tells the administrator who has seen it.
- Working hours: an employee can have days and hours of their own (settings → the team). Without them, those of the company count. Attendance, lateness and absence follow them.

## Directories

"الشركات والأفراد" holds companies and individuals the team means to contact. Records come from Excel or CSV files of up to 500 rows; the import compares them with what is there and asks about possible duplicates. Administrators import, assign and delete; sales employees see the records assigned to them.

## Leads and services

- "تسجيل نتيجة التواصل" on a lead stores how the contact went, its outcome, a note, the services and the next follow-up in one step (`POST /api/leads/:id/contacts`). The history keeps the services by the names they had then.
- The menu of a WhatsApp conversation makes a lead in the domain of the conversation, or links the open lead that the customer already has there.
- A service can have an explanation and a link (settings → المجالات). The ⓘ button next to a service opens them wherever it is chosen or shown, and the same button in a WhatsApp conversation puts them into the message.
- The Excel template has the columns "المجال" and "الخدمات"; its second sheet lists the names that are accepted. Files made with the old template still work.
- A service that leads use cannot be deleted, only stopped.

### Lists given out in batches

Under "توزيع الأرقام" (`/leads/distributions`) an administrator uploads an Excel or CSV file of up to 5,000 rows, matches its columns, picks employees and sets how many numbers make a batch (1 to 100).

- Rows are given out in turn. Each employee sees one batch at a time on top of "العملاء المحتملون"; the next opens when every number of the current one has an outcome.
- A written note is required, except for "لم يرد" and "رقم خاطئ".
- A number of the batch is left out of the columns and the table below until it has an outcome, unless the employee searches or filters.
- Numbers that have not appeared yet are kept in `lead_queue_items`, not among the leads. The customer and the lead are made when the batch opens.
- Refused rows: invalid numbers, numbers repeated in the file, waiting in another list, or with an open lead in the domain.
- The page shows the progress and the feedback, moves what is left to another employee and cancels numbers that have not appeared.

### Tasks

The page "المهام" holds what an employee has to do, with a start and, if wanted, an end, for a whole day or without a date. Each can have one of the 11 colors of Google Calendar. Administrators can give tasks to anyone. Only the employee and the one who gave a task see it. Whoever was given one can only mark it as done.

- `GET /api/tasks?view=mine|given&status=open|done`, `POST /api/tasks`, `PATCH /api/tasks/:id`, `DELETE /api/tasks/:id`.
- For administrators who connect Google, the tasks are also in the calendar "HG TASK", described next.

### Google Drive in the file manager

An administrator connects one Google account for the company in "مدير الملفات" → "Google Drive". The CRM has access to its whole Drive. The files stay at Google; the CRM keeps only a list of them. What is done in the CRM happens at Google at once, and the API reads changes made at Google every 30 seconds.

- Employees see nothing until an administrator gives access to a folder, under "الصلاحيات", to an employee or a role: "عرض" opens files, "تعديل" also uploads, makes folders, renames and replaces files, "إدارة" also moves and deletes. Administrators can do everything.
- Folders below follow, unless they have their own access, which then replaces that of the folder above. An own access without anyone hides the folder from all but administrators.
- This access holds only inside the CRM. It does not change who can open the files at Google.
- Deleting moves to the trash of Google Drive. A folder that holds something the employee may not see can be deleted only by an administrator.
- Documents of Google are sent as PDF, and its spreadsheets as Excel. The Excel editor of the CRM does not open files of Drive: they are changed at Google, or by "رفع نسخة جديدة", which is refused when the file changed in the meantime.
- Disconnecting removes the list and withdraws the access. The files stay at Google, and the access of the folders returns when the same account is connected again.

Setup, once for the company, at https://console.cloud.google.com:

1. Take the project of the calendar, described below, or make one for this alone, and enable "Google Drive API" in it. Hala uses the project of the calendar: a new one asked for a billing account. Both features then share the consent screen and its limit of 100 users. For the contacts, also enable "People API".
2. Under "Google Auth Platform", choose "External" for an ordinary Gmail account, and publish the app. While its status is "Testing", Google ends the connection after 7 days.
3. Add the scope `https://www.googleapis.com/auth/drive`, besides `openid` and `email`, and `https://www.googleapis.com/auth/contacts` for the contacts.
4. Make an OAuth client of the type "Web application" with the redirect URI `<address of the interface>/files/google`, such as `https://crm.halagr.com/files/google`.
5. Give the API `GOOGLE_DRIVE_CLIENT_ID` and `GOOGLE_DRIVE_CLIENT_SECRET`. The address of the interface must be in `CORS_ORIGINS`. Restart the API.

Google shows a warning that the app is not verified, because the scope covers the whole Drive. The administrator who made the project can go on through "Advanced". The connection has not yet been tried with a real account.

### Customers in Google Contacts

An administrator turns this on in the same card. Google then asks for one more permission, and the API puts all customers into the contacts of that account every minute: name, phone, e-mail, and a label for each of their domains.

- It works in one direction. What someone changes at Google stays, until the same value changes in the CRM.
- A contact that already has the phone number is not added twice: it gets the label and a missing e-mail, and keeps its name.
- A contact deleted at Google does not come back. Deleting a customer deletes the contact that the CRM made.
- Turning it off or disconnecting leaves the contacts there. Connecting again recognizes them.
- It has only been tried with a stand-in for Google.

### Follow-ups and tasks in Google Calendar

Only administrators connect their Google account, in "الملف الشخصي" or "المهام". When someone is no longer an administrator, the API deletes the two calendars from that account and withdraws the access; tasks and follow-ups stay in the CRM. The CRM makes two calendars there and compares them every 30 seconds. The API does this, so the WhatsApp engine is not needed for it.

- "HG SOCIAL" has the follow-ups of the employee's open leads. It works in one direction: changes made in Google do not come back.
- "HG TASK" has the tasks that have a date, and works in both directions. An event that the employee writes, changes or deletes in this calendar does the same to the task. When both sides changed, the later change wins. Start, end and color are the same on both sides; a task without an end takes 30 minutes at Google. "✓" before the title means done, on both sides. Of a task that someone else gave, only "done" is taken over.
- Not taken over: events in the other calendars of the employee, which the CRM cannot see; repeating events; the separate "Tasks" of Google.
- The names are in `calendar-sync.service.ts` and `task-sync.service.ts`. When they change, existing calendars are renamed once, in the next round.
- Deleting the whole calendar "HG TASK" in Google deletes no tasks; the CRM makes the calendar again.

The code is in `api/src/modules/calendar`: `calendar-sync.service.ts` runs the rounds and sends the follow-ups, `task-sync.service.ts` compares the tasks.

Setup, once for the company, at https://console.cloud.google.com:

1. Make a project and enable "Google Calendar API" in it.
2. Under "Google Auth Platform", choose the audience. "Internal" suits a company whose employees all have accounts of its Google Workspace. Otherwise choose "External" and publish the app: while its status is "Testing", Google ends every connection after 7 days and only lets in the test users that you name. Publishing needs the addresses of a public home page and a privacy policy, with their domain under "Authorized domains". These scopes need no review by Google. Until the branding is verified, for which the domain has to be verified in Google Search Console, Google does not show the name of the app to users. Both are in the project of the website, `hala-group/public/crm`, for `https://halagr.com/crm/` and `https://halagr.com/crm/privacy/`. Change the policy whenever the data that is read, sent or kept changes.
3. Add the scope `https://www.googleapis.com/auth/calendar.app.created`, besides `openid` and `email`.
4. Make an OAuth client of the type "Web application" with the redirect URI `<address of the interface>/calendar/google`, such as `https://crm.halagr.com/calendar/google`, or `http://localhost:4400/calendar/google` for the system of `scripts/trial.mjs`.
5. Give the API `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`; for the trial system, in the file `.env` of its data folder (`hala-local-data`). The address of the interface must be in `CORS_ORIGINS`. Restart the API.

For a follow-up, the name of the customer, the domain, the reminder note, the time and a link go to Google, but not the phone number. For a task, its title, notes and time go there as they were written. Disconnecting deletes both calendars, and so does stopping or deleting the employee; the tasks stay in the CRM.

## Who is connected

The interface calls `POST /api/attendance/heartbeat` every minute while it is open, which sets `last_seen_at`. The call also says whether there was a movement of the mouse, a touch or a key since the last one (`last_active_at`), but not which. A user counts as connected for three minutes after it. Administrators see this in "الإعدادات ← الفريق".

`api/src/modules/attendance/presence.service.ts` checks every minute and notifies all administrators once when an employee has done nothing in the CRM for `absence_alert_minutes` during working hours, whether it is closed or left open. The minutes (30 at first, 0 turns it off), the working days and the hours are in "الإعدادات ← الشركة". Administrators, stopped employees and test accounts are not watched. The count starts again when the API was stopped or its computer was asleep.

## Service reports
- Administrators see everything, sales employees their own. Domains narrow all of them.
- `GET /api/service-reports` gives the numbers, `/records` the list behind one number, and `/export` the Excel file. All three share their conditions in `service-reports.service.ts`, so change them there only.
- Leads count on the day a service was recorded for them, orders on the day they were made. Sales come from the items of orders that are not cancelled.
- Exports are written to the audit log.

## Production

v2 is to run on the hosting of the current Hala system: Northflank, MongoDB Atlas and Hostinger. Steps, consequences and the way back are in [`deploy/README.md`](deploy/README.md). What follows is for a server of your own. The data of the current system is moved by `api/src/migration`, described there too.

The production web build calls `/api` on its own domain. Set `CORS_ORIGINS`, `TRUST_PROXY`, `APP_URL` and `MONGO_URI` on the API, and the same `WHATSAPP_ENCRYPTION_KEY` for the API and the engine.

`pm2 start ecosystem.config.js` in `api` runs both the API and the engine. `app.js` starts the API only, so hosting that runs a single Node.js application is not enough for WhatsApp.

## Known limits

- Domain images open by link without signing in, under a random name. Files of customer and team conversations need a session that may see the conversation.
- The built-in phone, SMS and browser calls were removed in phase 2.
- Company name, invoice data, logo, country, currency and the renewal message are edited in the settings, and the domains with their services and prices too. Nothing about them is in the code.
- Countries, their calling codes and time zones are in `countries.ts`, once in `api` and once in `web`; a test of `web` fails when the two differ.
- WhatsApp by QR has been tested with one real number on a local computer, not yet with several numbers together or on the server.
- E-mail was tried with one real mailbox on 2026-12-29 (ports 993 and 465): a new message was sent, and two answers, one with a picture, were read and linked to the customer. Other mail providers have not been tried. WhatsApp labels have not been read from a real phone yet.
- Google Calendar was tried with one real account on 2026-12-31: a task went to the calendar for tasks (then "مهام Hala"), and an event written there on a phone became a task. Changing, finishing and deleting, and renaming existing calendars, have only been tried with a stand-in for Google.
- Work outside the CRM, such as a phone call or another program, counts as no movement, so a long one is reported as an absence. The CRM does not know about leave, so an employee on leave is reported as absent once in each shift.
- Push notifications are off until Hala has its own Firebase project.
