# Duties & dates
<!-- kurz: Duty rosters, work assignments and work hours – plus club dates with replies. -->

## What is this module for? {#wofuer}

Members sign up for duties in the member app (bar, till, setting up) and report their work hours. On the tablet they clock in and out for bar duty. In the admin area you see who has done how many hours, confirm reports and have missing hours billed in the fee run. There are also club dates (e.g. Christmas party, general meeting) that members answer with “I’m coming” or “I’m not coming”.

The module works on its own. Without the Members module the same target applies to everyone; families, age, fee types and billing through the fee run need it.

## Setting up {#einrichten}

1. **Settings › Modules:** switch “Duties & dates” on. With “Demo” you can try the module with made-up data first.
2. **Assign the permission:** under Settings › Users & permissions, give whoever should manage the module the permission “Duties & dates”.
3. **Set the target and billing:** “Settings” page, cards “Target” and “Billing” (see below). The suggested values are fine to start with; the setup assistant takes you there too.
4. **Member app:** under Member app › Sections, “Duties” must be ticked for the members. They then see the section straight away.
5. **Create the first entries:** a duty roster for your next event, a work assignment or a club date (see below).

## Admin area {#verwaltung}

The admin area has six tabs at the top: **Overview**, **Duty rosters**, **Shifts**, **Tasks**, **Hours** and **Settings**. The number of hour reports you still have to confirm is shown on the “Hours” tab and in the menu.

If you switch working hours off (Settings › Working hours), only four tabs remain: “Overview” and “Hours” disappear.

### “Overview” tab {#arbeitseinsatz}

![The overview: key figures at the top, below them the list of all members with target, completed and missing hours.](bild: seite=arbeitseinsatz)

The overview shows who has already reached their target of work hours. Missing hours are added in the fee run as a “Work hours” item once the year is over.

#### Key figures and year

At the top you choose the **year** (the current one, the next one and two past ones). Next to it is the period, marked “closed” for years that are over. The four tiles show **Total target**, **completed**, **still missing** and **equals** (the money value of the missing hours at the hourly rate you set). If there are hour reports to confirm, a yellow notice above links to the “Hours” tab.

![The tiles with target, completed and missing hours.](bild: seite=arbeitseinsatz; ziel=.kpis)

#### List

The list has the columns **Member**, **Target**, **completed**, **Progress** (bar), **reported** (hours still waiting for confirmation), **missing** (with a tick once everything is done) and **Amount**. Below each name it says how the target arises, e.g. “Default” or “exempt”.

- **Search:** the “Search name” field.
- **Filter:** “Still missing”, “Done”, “Exempt” or “All”, each with the number of entries.
- **Families:** if “Count families together” is on, a family is one row (tag “Family · 3”). Use “+” to unfold the family members. The target of all of them counts together; completed is whatever anyone in the family has done.
- **Excel:** the “Excel” button at the top right downloads the list with all members and with the families as a spreadsheet.

![An unfolded family: each family member with their own target.](bild: seite=arbeitseinsatz; klick=#awSeg [data-f="alle"]; klick2=[data-tg]; fuelle=#awQ::Hofmann; ziel=#awTbl)

#### Mandatory hours for individual members

The “Mandatory hours …” button at the end of a row opens a window for exceptions. At the top it shows the current target and the reason. Below you choose:

- **Automatic:** the target follows the rules under “Settings”.
- **Custom target:** a different target in hours, for the selected year only, with a reason.
- **Exempt:** the member has no target, even if active. You can enter an end date (“Exempt until”, empty = permanently) and a reason (e.g. board office). Hours they do are still recorded; missing hours are not billed.

![The “Mandatory hours” window with the three options.](bild: seite=arbeitseinsatz; klick=[data-tgt]; ziel=dialog)

### “Duty rosters” tab {#aw-plaene}

![The “Duty rosters” tab with the upcoming events and their progress.](bild: seite=aw-plaene)

A duty roster belongs to an event over one or more days, e.g. summer festival or mulled-wine evening. It consists of **shifts** with a task, a time and a number of helpers. Members sign up in the app themselves.

#### List of duty rosters

Each card shows the first day on the left, next to it the title, period, location, number of shifts and “x of y helpers” with a bar. Tags show **Draft** (still invisible to members), **does not count as work hours** and **in Sales** (transferred as an event). “Open” takes you into the roster. The “Upcoming” and “Past” chips switch the list.

#### New duty roster

“+ New duty roster” opens a window with **Event**, **First day**, **Last day**, **Location** and **Info for all helpers** (everyone sees it in the app). Two ticks decide whether the roster **counts towards work hours** and whether it is **published**. Without the tick at “Published” the roster stays a draft until you release it. Times and tasks (bar, kitchen, till …) are not entered here: you add them per day as shifts, several at the same time if you like. Use the **Save and add shifts** button for this: the roster is saved and the “New shift” window opens straight away for the first day, with “Then add another shift” already ticked. If you do not want a shift yet, close that window; the roster is saved anyway.

![The “New duty roster” window.](bild: seite=aw-plaene; klick=#plNew; ziel=dialog)

#### Inside a roster: “Shifts” tab

A roster opens in its own view. At the top, “← All duty rosters” takes you back; on the right are the actions **Edit**, **Print**, **Excel** and, as long as the roster is a draft, **Publish**. Each day has a card with its shifts and a “+ Shift” button; a day without a shift reminds you of it.

![A duty roster with the shifts for each day: time, task, how full it is and the helpers signed up.](bild: seite=aw-plaene; klick=[data-po])

Each shift shows the time, the task, how full it is (“✓ full”, “3 missing” or “5 on board”), the helpers signed up (with a profile photo if there is one; guests are marked “· Guest”) and free places as dashed tags. The buttons on the right:

- **Helpers:** add or remove people.
- **Edit:** change the shift.
- **Credit hours:** appears once the shift is over and counts.

**Creating or editing a shift.** The window has **Day**, **From**, **To (optional)**, **What** (with suggestions such as bar, till, grill, setting up), **Helpers needed** (empty = any number), **Info about the shift** and the ticks “Counts towards work hours” and “Active”. Without an end time it reads “from 4 pm”; an end before the start counts as after midnight (23:30–02:00). “Then add another shift” carries straight on with the next one. “Delete shift …” asks in the same window and says how many helpers are removed with it.

![The “New shift” window.](bild: seite=aw-plaene; klick=[data-po]; klick2=[data-add]; ziel=dialog)

**Signing up helpers.** The window shows all active members to tick (with a filter) and below it “Helpers without membership”, e.g. from a neighbouring club: enter a name, “Add”. Members normally sign up themselves; here you can also remove people after the 24-hour deadline has passed.

![The “Helpers” window of a shift with members and helpers without membership.](bild: seite=aw-plaene; klick=[data-po]; klick2=[data-sh]; ziel=dialog)

**Credit hours.** For past shifts you book the same duration as confirmed hours for all ticked helpers at once. The duration is pre-filled from the shift time. Anyone who already has hours for the shift is skipped. Guests get no hours.

![The “Credit hours” window for a past shift.](bild: seite=aw-plaene; klick=#plSeg [data-f="vergangen"]; klick2=[data-po]; klick3=[data-sc]; ziel=dialog)

**Editing or deleting a roster.** “Edit” at the top opens the same window as when creating one. It contains “Delete duty roster …”; all shifts and sign-ups are then deleted with it (with a confirmation).

**Printing.** Produces a notice for the board: one table per day with When, What, Helpers (free places as lines to write on), Status and Info. The print window opens from the admin area; allow pop-ups for it.

#### Inside a roster: “Pass on” tab

![The “Pass on” tab: copy as a template and transfer to Sales.](bild: seite=aw-plaene; tab=weitergeben; tabkey=detail_dienstplan; klick=[data-po])

- **Copy as template …:** creates the same shifts on new days, e.g. for next year. You give a name and the first day (pre-filled: one year later, the year in the name counts up). Helpers are not copied; the new roster starts as a draft.
- **Transfer to sales …:** creates the roster as an event in Sales (all items at the normal price) so drinks and food can be booked there. The card only appears if Sales is active, you have the “Events & tabs” permission there and the roster has not been transferred yet. Afterwards the “in Sales” tag shows the name of the event.

![The “Copy as template” window.](bild: seite=aw-plaene; tab=weitergeben; tabkey=detail_dienstplan; klick=[data-po]; klick2=#plCopy; ziel=dialog)

> Copy last year’s roster instead of building a new one. Afterwards you only need to check the days and number of helpers and click “Publish”.

### “Shifts” tab {#aw-einsaetze}

![The “Shifts” tab with permanent assignments and upcoming work assignments.](bild: seite=aw-einsaetze)

This is where everything lives that does not belong to a duty roster and needs helpers: work assignments (e.g. spring clean), duties and bar duty. Club dates with replies have their own “Dates” tab. The “Upcoming” and “Past” chips switch the list. Each row shows the date, the title with its **type** as a tag, the time, the location and, for work assignments, the number of places and the helpers signed up by name.

The buttons on the right of each row:

- **Helpers** (work assignments): add or remove members, as with a roster.
- **Credit hours:** for past assignments, as with a roster.
- **Deactivate / Activate:** a deactivated entry is kept (grey, tag “deactivated”), but does not appear on the tablet or in the app, and no reminders go out. Handy as a draft or when something is cancelled.
- **Edit:** the window with all the details.

#### Permanent (all year)

The top card holds assignments without a fixed date, above all **bar duty**, which is already set up. As long as it is active, people choose it on the tablet when clocking in. It does not appear in the app (no sign-up, no reminders). No helpers are entered here; the hours come from clocking in.

![The “Permanent (all year)” card with bar duty.](bild: seite=aw-einsaetze; ziel=#main .card)

#### New assignment

“+ New shift” opens the window. The **type** decides which fields appear:

| Type | What it is for |
|---|---|
| Work assignment | Working together on one day, e.g. trimming the hedge |
| Bar duty | A duty at the bar |
| Duty | A single duty |
| Other | Anything else that counts hours |

The other fields: **Title**, **Date**, **From** and **To**, **Location / meeting point**, **Helpers needed** (empty = any number), **Note** (e.g. “bring work gloves”) and the **Active** tick. With **Permanent** (not for club dates) it becomes an all-year assignment like bar duty; date and time are dropped. With **Repeat (weeks)** you create several weeks in one go (one week apart each).

![The “New assignment” window.](bild: seite=aw-einsaetze; klick=#evNew; ziel=dialog)

An existing assignment can be changed with “Edit” or removed with “Delete shift …”; the confirmation says how many helpers disappear with it.

### “Dates” tab {#aw-termine}

![The “Dates” tab with upcoming dates, acceptances, declines and what to bring.](bild: seite=aw-termine)

Here are the club dates with replies (e.g. Christmas party, general meeting) – separate from the assignments in which helpers collect hours. The chips “Upcoming” and “Past” switch the list; the number next to them says how many there are. Each row shows date, title, time, place, reply deadline, maximum, who is invited, the number of acceptances, declines and those without a reply, and the state of the list of what to bring.

The buttons on the right of each row: **Replies** (attendance list, see below), **Invite …** (see below), **Deactivate / Activate** and **Edit**.

#### New date

“+ New date” opens the window with title, date, from and to, place, note and the **Active** tick, plus: **Reply by** (empty = until the date) and **Maximum number of people** (empty = any). With the tick **Invite after saving** (only when creating) the “Invite” window opens straight after saving (see below).

The tick **Show number of confirmations in the app** is on by default. Remove it if members should not see how many have already accepted (e.g. for a meeting). The app then shows no “… confirmed so far”; if there is a maximum, “… places left” or “fully booked” stays visible. The row of the date then says “Number of confirmations hidden in the app”.

![The window of a club date with reply deadline, maximum and what to bring.](bild: seite=aw-termine; klick=.aw-ev[data-bring] [data-eve]; ziel=dialog)

#### What to bring

If everyone should bring something (salad, dessert, cake), use **+ Item** under **What to bring (optional)** to set what is wanted: per item a name and the **Number wanted**, e.g. “Salad – 4”. At most 20 items per date. Members pick an item under “I’m coming” and write briefly what exactly they will bring.

- If an item already has entries, the number is shown (“Number wanted (3 signed up)”) and **Remove** is grey: no entry is lost silently. Change the entries under “Replies” first, then the item can be deleted.
- **Reducing the number** is always possible. Anyone already signed up stays; the item then counts as complete.
- A full item can no longer be chosen in the app. If two members accept for the last place at the same time, only one gets it; the other sees “… is already complete”.
- The row of the date shows “What to bring: 4 still wanted” or “What to bring: complete”.

#### Invited

Under **Invited**, **All members** is the default. With **Specific departments and people** you pick departments (from the member management, with the number of people) and individual members (“Surname, First name”) in the field below – also both together, e.g. “Department Football” and two honorary members. Type the start of a name or department; “×” removes an entry. Without the member management only individual people can be chosen.

- Only invited people see the date in the app (also in “For me” and the calendar subscription), can reply and get the invitation and reminders. “Without a reply” only counts invited people.
- Family members count individually.
- If you remove someone, they no longer see the date; a reply already given stays in the attendance list.
- The row of the date names the selection (“Invited: Department Football, Adler, Felix”).

#### Inviting

The **Invite …** button in the row of the date (and in the attendance list) opens the “Invite” window. Every invited person with an email address gets the email, and anyone with the member app and notifications also gets a **push** – so a person can count in both numbers. Anyone without their own email address (e.g. children) gets the invitation at the address of the head of family, otherwise of the payer: the email addresses that person, names in the subject and text who the invitation is for, and has its own buttons – replies are given per person. The window shows this number separately (“… by email to head of family/payer”). The window shows how many are reached **by push** and how many **by email**, who has neither the app nor an email address, who is already invited and who has already replied. Anyone who has replied gets nothing more; nobody gets anything twice. If you invite again later, newly invited people get both, and anyone so far invited by push only gets the email afterwards (own chip “… emails sent afterwards (so far push only)”) – without a second push.

![The “Invite” window with push, email and the choice of text.](bild: seite=aw-termine; klick=.aw-ev[data-bring] [data-evi]; ziel=dialog)

For the email to the invitees you choose, as with leaving in the member management:

- **Send default text:** greeting with first name, invitation with date, time and place, reply deadline, the items still wanted if there is a list of what to bring, the note of the date and the club name.
- **Edit before sending:** subject and text can be changed. Clubwerk fills in {Vorname} and {Verein} for each person. The text last used stays saved for this date: the next time you open “Invite” (e.g. to send emails later) it is already there, with its date below; **Restore default text** brings back the original.
- **Push only (no email):** only members with push in the app are invited.

With the checkbox **Invite new members automatically** (off by default, applies to this date) Clubwerk once a day invites members who have newly joined the “Invited” selection and have not been invited yet – by push or email as with “Invite”, using the text last saved for this date (otherwise the default text). This only happens while the reply deadline has not passed, the date is active and an invitation has been sent before; every run appears in the log. The date’s row then shows “invites new members automatically”.

**Preview** shows every email about to go out exactly as it arrives (‹ 1 of … ›, phone/PC, light/dark) – also with edited text. In the preview the buttons “I’m coming” and “I’m not coming” lead to an invalid placeholder; every member gets their own link. **Back** returns to the “Invite” window.

After **Invite** the same window shows the progress: how many were reached by push and “Sending emails … 37 of 159” with a bar. Sending runs in the background – you can close the window and carry on working, and a restart does not interrupt it either. If you open “Invite” for the same event while it is running, you see the running dispatch; a second start is blocked. At the end you see the numbers **sent**, **waiting** and **Error**, with the reason for each person below. Waiting emails (hourly limit of the mailbox, temporary error) go out by themselves. Anyone who failed gets the invitation the next time you click “Invite”.

The email contains a card with when, where, reply deadline and what to bring, and the buttons **I’m coming** and **I’m not coming**. They lead to a small page at the address of the member app (public address, otherwise the address in the club network) – without login, only for this person and this date. There you enter the number of people, the item to bring and a note; changing is possible until the reply deadline via the same link. The reply then appears in the attendance list like a reply from the app. The link only works while the date is open and the person remains invited.

Without an address of the member app (Settings › Member app), without a mailbox or without the member management there is no email, only push; the window gives the reason. Every invitation is in the log, every email under Messages › Sent (type “Date invitation”) – without the personal link.

#### Attendance list

The row of a club date shows, instead of helpers, the number of **acceptances** (with people), **declines** and those **without a reply**. The **Replies** button opens the attendance list:

![The attendance list of a club date.](bild: seite=aw-termine; klick=.aw-ev[data-bring] [data-eva2]; ziel=dialog)

- If the date has a list of what to bring, the **What to bring** block comes first: per item how many have signed up (“4 of 5”), who brings what (“Surname, First name (pasta salad)”) and on the right “1 still wanted” or “complete”.
- Three blocks: **Coming**, **Not coming**, **No reply yet**. Under “Coming” and “Not coming” the latest reply is at the top (only a changed reply counts as new, not a changed number of people); “No reply yet” is sorted by surname. Each row shows the member’s note and the chosen item (“brings Salad: pasta salad”). All rows have the same columns: name, **Reply**, **Number** (people) and **Brings**; for “not coming” and “no reply” the last two stay empty. The figures at the top and the buttons at the bottom stay in place while you scroll.
- You can **reply for a member**, e.g. after a phone call: choose “coming”, “not coming” or “no reply”; for “coming” a field takes the number of people and a further choice the item to bring (“brings nothing” or an item; full items are grey). Every change is saved straight away. With “not coming” the item is dropped.
- **Excel** downloads the list as a spreadsheet (e.g. for the caterer), with the column **Brings**.
- **Invite …** opens the “Invite” window (see above).
- **Remind those without a reply** opens the “Remind” window, much like “Invite”: at the top are the numbers (how many get a push notification, how many an email, how many neither) and when the last reminder went out (“Last reminder sent on … (to 12 members)” or “No reminder sent yet”; the time is also shown with the replies). Below you choose **Send default text**, **Edit before sending** (change subject and text; Clubwerk remembers the text last used for each date, and **Restore default text** resets it) or **Push only (no email)**. **Preview** shows the email in the mail frame without sending anything. Only **Remind** sends: push to everyone invited without a reply who has the app, and the reminder email with the buttons “I’m coming” and “I’m not coming” to everyone with an email address (the link from the invitation stays valid); progress is shown in the window. On the day of the reply deadline Clubwerk reminds them once more on its own in the same way, with the text last saved. The button is grey when everyone has replied or the date is deactivated.

> Anyone who accepted for several people or with an item to bring and then declines is asked first: the places and the item become free again.

> In the app members only see the number of acceptances (if switched on) and what is already being brought, never names. Only the admin area sees declines.

#### Club calendar: date, assignment or duty roster

If a date, an assignment (e.g. “Spring work day”) or a duty roster (e.g. “Spoon cup”) is also in the website calendar (Settings › Homepage calendar), members would otherwise see it twice in the app. Link the two and the app shows only the date with accept and decline, or the assignment or duty roster to sign up for – under “Dates” or “Duties”, in “For me” (Up next) and when tapped. An entry always belongs to only one of them. Anyone not invited to a date, or who cannot see a deactivated assignment or an unpublished duty roster, still sees the club calendar entry.

![The “From the club calendar” card below the upcoming dates.](bild: seite=aw-termine; ziel=#awKal)

- **From the club calendar:** Below the upcoming dates you see the next website entries that are not yet a date, assignment or duty roster. Each entry has three buttons:
  - **As date with replies** opens “New date”, already filled in with title, date, from, to, place and the description as note. Add the reply deadline, what to bring and who is invited, and save.
  - **As assignment** opens “New assignment” with title, date, from, to, place and note. Add the type and the helpers needed; the assignment then appears in the “Shifts” tab.
  - **As duty roster** opens “New duty roster” with event, first and last day, place and the description as information for all helpers. After saving you add the shifts as usual.

  When you save, the new date, assignment or duty roster is linked to the entry and the entry disappears from the card.
- **Same entry in the club calendar:** In the window of a date, assignment or duty roster you choose the matching entry from all entries on the same day (for a duty roster: its first day); Clubwerk puts the best match (similar title, similar time) at the top as “Suggestion:”. “not linked” removes the link. Without a subscription link, without entries on that day and for all-year duties the field is not shown.
- **Notes in the row:** “Also in the club calendar (…) – link it?” appears if there is a free entry with a similar title on the same day; **Link …** opens the window with the suggestion. A linked date, assignment or duty roster carries the label “in the club calendar” – in the “Dates”, “Shifts” and “Duty rosters” tabs and in the duty roster view.

![Notes in a date’s row: changed, no longer in the club calendar, suggestion to link.](bild: seite=aw-termine; ziel=.card:has(.aw-cal))

- **Changed in the club calendar:** If the website changes the date, start, end or place of a linked entry (for a duty roster: first or last day or place), the row shows what it says now (“Start 19:00 instead of 18:30”). Clubwerk never changes anything by itself: **Take over** puts exactly the values shown in (anything you entered yourself that stayed the same on the website is kept), **Don't take over** leaves everything as it is and hides the note. For a duty roster the last day and the shifts move along with the first day; if a shift would then lie outside the days, or hours have already been credited, change the days in the duty roster itself.
- **No longer in the club calendar:** If the entry disappears from the website, everything stays with all replies and sign-ups. **Remove link** clears the note.

![A date’s window with the field “Same entry in the club calendar”.](bild: seite=aw-termine; klick=[data-calv]; ziel=dialog)

The link is tied to the entry’s ID in the website calendar and survives every fetch. Linking, taking over and removing a link are recorded in the log.

### “Tasks” tab {#aw-aufgaben}

Tasks are the board’s little to-do list: **who does what by when?** You assign a task to one person and set a deadline. They see it in the member app and tick it off. No hours are counted, and there are no shifts.

> Looking for volunteers? Create a **duty** (tab “Shifts”) that members sign up for themselves. If the person is already decided, it is a **task**.

![The “Tasks” tab with open, overdue and assigned tasks.](bild: seite=aw-aufgaben)

#### List

- The filters at the top show **Open**, **Overdue**, **Done** and **All**, each with its count. Overdue tasks come first, then by deadline.
- Each row shows the title, the assigned person (“Last name, First name”), the deadline and a badge: **overdue**, **due today**, **due tomorrow** or **due in n days**. Tasks without a person carry the badge **no person**; if someone handed a task back, the row says who, and shows their reply.
- **Done** ticks the task off on the person’s behalf (for example after a phone call), **Reopen** takes the tick back. **Edit** opens the window.

#### New task

![The “New task” window.](bild: seite=aw-aufgaben; klick=#tkNew; ziel=dialog)

- **What needs doing?** (up to 120 characters) and **Deadline** are required.
- **Responsible:** one member, or “nobody yet”. There is always exactly one person; for several members, create several tasks.
- **Reminder:** how many days before the deadline the app reminds them (0 = no advance reminder, default 3).
- **Note** (up to 500 characters, optional). Please do not put other people’s personal data in it.
- In the window of an existing task you can change the person or the deadline, or delete the task. A new person or deadline restarts the reminders.

Only the assigned person and the admin area can see a task, other members never. At most 200 tasks can be open at once. Done tasks are removed after the retention period (Settings › Data protection, default 12 months).

### “Hours” tab {#aw-stunden}

![The “Hours” tab with the reports waiting for confirmation.](bild: seite=aw-stunden)

All hours that someone has reported or clocked end up here. Three chips filter: **To confirm** (with a number), **Clocked in** (running right now) and **All** (for the selected year).

#### List

The columns: **Member** (with the activity below), **Date** (with the time for clocked hours), **Activity**, **Source** (admin area, app or tablet), **Status** and **Duration**. The status is “to confirm”, “confirmed”, “rejected” or “running”.

#### Confirming and rejecting

Under “To confirm” every row is ticked (“all” at the top toggles them all). **Confirm selected** adds the hours to the member’s total; with **Reject selected** you give a reason, which the member sees in the app. Untick single rows you still want to check.

#### Editing an entry

“Change” at the end of a row opens a window with **Date**, **Duration in hours** and **Activity**. It contains “Delete entry …” (with a confirmation; the hours then no longer count). A running entry shows **Clock out** instead; only after that can it be edited or deleted.

![The “Edit entry” window.](bild: seite=aw-stunden; klick=[data-ed]; ziel=dialog)

#### Adding hours

The “Add hours …” button books hours for several members at once: **Date**, **Duration in hours**, optionally an **assignment**, **What was done?** and the members to tick (with a filter). Added hours count as confirmed immediately.

![The “Add hours” window.](bild: seite=aw-stunden; klick=#esAdd; ziel=dialog)

### “Settings” tab {#aw-einstellungen}

The page consists of seven cards. Each card has its own “Save”, which writes only its own fields.

#### Working hours

![The “Working hours” card.](bild: seite=aw-einstellungen; ziel=[data-set="stunden"])

- **Use working hours:** on by default. Without the tick the club uses only duties, dates and tasks. Target, hours and billing then disappear: in the administration the “Overview” and “Hours” tabs and the cards “Target”, “Billing”, “Tablet & app” and “Exempt members” are hidden; the member app has no “My hours” box and no “Report hours”; clocking in at the tablet is gone; the fee run gets no “Working hours” item, and there is no reminder about missing hours. Hours already recorded are kept and reappear as soon as you tick the box again. Switching it is recorded in the log.
- **Show in the member app:** on by default and only selectable while “Use working hours” is on. Without the tick working hours carry on in the administration as usual (target, recording, billing, fee-run item, e-mail reminders), but the member app shows nothing about them: no “My hours”, no “Report hours”, no hours card in “For me” and no hours amounts in the open items. Duties, dates and tasks stay in the app; the tablet is unchanged. While “Use working hours” is off the switch has no effect and keeps its setting. Switching it is recorded in the log.

#### Target

![The “Target” card.](bild: seite=aw-einstellungen; ziel=[data-set="soll"])

- **Hours per member and year:** the default for everyone.
- **From age / Up to age** (0 = no limit): anyone younger or older has no target.
- **Count families together:** the family’s target counts as one, billed to the main payer.
- **Passive and honorary members are exempt.**
- **Pro rata when joining or leaving during the year:** by full months.

You set a target per fee type under Members › Fees, and exceptions for single members in the overview under “Mandatory hours …”. Without the Members module only the default applies.

#### Billing

![The “Billing” card.](bild: seite=aw-einstellungen; ziel=[data-set="abrechnung"])

- **Hourly rate for missing hours** in euros (0 = nothing is billed).
- **Billing year:** calendar year, the same as the members’ fee year or the same as the club’s financial year (Settings › Bookkeeping).
- **Bill from year:** earlier years are never billed, because nobody recorded hours then.

Missing hours are added in the fee run as a “Work hours” item, with the text “x h not completed × hourly rate”.

#### Tablet & app

![The “Tablet & app” card.](bild: seite=aw-einstellungen; ziel=[data-set="tablet"])

- **Round on tablet to (minutes):** clocked time is rounded like this.
- **Hours clocked on the tablet (with PIN) count as confirmed immediately.** Without the tick you confirm them under “Hours”.
- **Members may report hours in the app.** Without the tick the “Report hours” button is missing in the app.

#### Exempt members

![The “Exempt members” card.](bild: seite=aw-einstellungen; ziel=[data-set="befreit"])

Anyone who is exempt does hours like everyone else (they are recorded) but has no target. At the top you choose the member, enter a **reason** and **Exempt until** (empty = permanently) and click “Exempt”. The list below shows everyone who is exempt; “Lift” takes the exemption back. Changes apply at once, no “Save” is needed here. The same works in the overview under “Mandatory hours …”.

#### Notifications & contact

![The “Notifications & contact” card.](bild: seite=aw-einstellungen; ziel=[data-set="benachrichtigung"])

- **Email reminder about missing hours on (DD.MM.):** on this day once a year an email goes to everyone who has not yet reached their target (to the main payer for families). Empty = off. Needs a mailbox and the Members module.
- **Remind helpers by email the day before:** before every duty and work assignment, those signed up get a reminder, in addition to the notification on their phone.
- **Send cancellations by email to:** anyone who removes themselves in the app triggers an email to these addresses (several separated by commas).
- **Contact person (cancellations, deadlines):** name and number; shown in the app when removing oneself is no longer possible or the reply deadline of a date has passed, and in the reminder email the day before. If none is entered, Clubwerk refers to the club in general.
- **Note for members (app and tablet):** a short text, e.g. “Every member from 12 years old does 4 hours a year.”

Members can remove themselves in the app up to 24 hours before the start. After that the contact person applies.

#### Homepage calendar

![The “Homepage calendar” card.](bild: seite=aw-einstellungen; ziel=[data-set="kalender"])

If your club website has a calendar to subscribe to (for example a calendar plugin or a Google calendar), enter its **subscription link** here (starting with `webcal://` or `https://`). For security reasons Clubwerk only fetches addresses on the internet, none from your own network and none unencrypted (`http://`). Clubwerk fetches the dates when you save and then every hour, and shows them in the member app in the **Dates** tab as “Club calendar” and on the “For me” start page. The dates are still maintained on the website; they cannot be changed in Clubwerk.

- **Fetch now** fetches the calendar straight away.
- Below it you see when it was last fetched, how many dates there are and the next three. If fetching fails (website not reachable, no calendar file, file larger than 2 MB), the reason is shown in red. The app then keeps showing the last state.
- Recurring, all-day and multi-day dates are recognised; cancelled dates are left out.
- If the field is empty, there is no club calendar.
- If a date, assignment or duty roster is also in the club calendar, link the two (see “Club calendar: date, assignment or duty roster”) – then it appears only once in the app.

#### Transfer settings

![The “Transfer settings” card.](bild: seite=aw-einstellungen; ziel=#sFunc)

Exports this module’s settings as a file and imports them into another Clubwerk installation (without rosters, assignments and hours). On import, entries with the same name (ignoring upper/lower case) are updated, new ones are created and nothing is deleted. The message says for each kind how many were new and how many were updated.

## Tablet and app {#tablet-app}

### Member app

![The “Duties” section in the app: work hours, own duties and free shifts.](bild: app=arbeitseinsatz)

The section is called “Duties” in the bar, and its heading is “Duties & dates”. The **Duties** tab shows:

- **Work hours:** how many hours are still open, with a bar and deadline, and what is still being checked. Once the target is reached it only says “completed – thank you!” and the duties move up. Without a target it says “Helping is welcome anyway!”. For families there is a “Family” tag.
- **My duties:** your own upcoming duties. Below each of your own shifts there is **Add to calendar**; the shift goes into the phone’s calendar with time and place.
- **Duty rosters and dates:** for each roster you pick the day, then “I’ll help”. Anyone signed up sees “you’re in” and the “Remove” button. That works up to 24 hours before the start; after that a notice with the contact from the settings appears. Full shifts show “full”, past ones “over”.
- **My hours:** your own entries with status (being checked, confirmed, rejected with a reason). The **Report hours** button is in the “Working hours” card and only appears if the setting is on.

#### Reporting hours

With **Report hours** the member reports date, duration and activity; the admin area confirms them under “Hours”.

![Reporting hours in the app.](bild: app=arbeitseinsatz; klick=#dsRep)

#### Answering club dates

If there are club dates, a **Dates** switch appears (with the number still unanswered). There people reply with **I’m coming** (the app asks “How many people are coming? (including you)”, plus a note) or **I’m not coming**. Your own reply then appears in the card (“You’re coming with 3 people · bringing salad: pasta salad”); **Change reply** reopens the same window, and after a decline the button reads **Come after all**. Changing is possible until the reply deadline; after that the reply stays visible and changes go through the club. Members see the number of acceptances (unless the board has hidden it) and free places, no names.

![The dates in the app with “I’m coming” and “I’m not coming”.](bild: app=arbeitseinsatz; klick=[data-tab="termine"])

If the date has a list of **what to bring**, it is shown on the card: per item what is already coming (without names, e.g. “pasta salad, potato salad”), and on the right “1 still wanted” or “complete”. Duplicates stand out straight away.

![What to bring on the card of a date.](bild: app=arbeitseinsatz; klick=[data-tab="termine"]; zeige=.ds-br)

In the “I’m coming” (or “Change reply”) window, choose an item under **I’ll bring (optional)** and write briefly under **What exactly?** what it will be. Full items cannot be chosen (“complete”). Until the reply deadline the item can be changed or deselected with “nothing”; with “I’m not coming” the entry is dropped.

![Accepting with guests and what to bring.](bild: app=arbeitseinsatz; klick=[data-tab="termine"]; klick2=.ds-tm:has(.ds-br) [data-ans="ja"])

#### Club calendar

If a homepage calendar is set under Settings, the **Dates** tab shows the card **Club calendar** below the dates, with date, time and place. Tapping shows the description. There is no accepting or declining here. In that window **Add to calendar** puts exactly this date into the phone’s calendar. Every date with accept/decline has the same button. Entries the club has linked to a date with accept and decline are not listed here as well – only above with the date.

![The club calendar in the “Dates” tab.](bild: app=arbeitseinsatz; klick=[data-tab="termine"]; ziel=#dsKal)

#### Completing tasks

If the board has assigned you a task, the switch **Tasks** appears in the section (with the number of open ones). Each task shows its title, deadline (with the badge “overdue”, “due in 3 days” …) and the note. **Done** ticks it off straight away; **Reopen** takes the tick back. If someone cannot take a task on, **Hand back** (with a short reply) returns it to the board. Members only see their own tasks.

![The tasks in the app with “Done” and “Hand back”.](bild: app=arbeitseinsatz; klick=[data-tab="aufgaben"])

#### Start page and notifications

On the “For me” start page your own duties, accepted dates and the next three dates of the club calendar appear under “Coming up”. Open dates appear under “To do” only as one note “Dates: n replies open” (no buttons, no time limit while the reply deadline is running); it names the date with the nearest deadline and leads to the “Dates” tab. So do missing work hours, linking to the free duties. Your own open tasks appear under “To do” with a deadline badge and a tick to mark them done straight away. There are also notifications: **Duty reminder** (the day before), **Reminder for a date** (invitation, request for a reply shortly before the deadline, reminder the day before for those who accepted) and **Reminder for a task** (a few days before the deadline and once when the deadline has passed; never more often). Members switch them on in the app under Notifications, per phone.

### Tablet

![The “Duties” tab on the tablet: who is clocked in right now and what is on today.](bild: tablet=Duties; hoehe=520)

On the tablet members clock in and out for duties:

1. **Start assignment:** type the name (matches appear from two letters), enter the PIN.
2. Choose the assignment: today’s assignments and the permanent ones such as bar duty. If there is exactly one today it is already selected and a description is optional; otherwise briefly describe what you are doing. “Clock in”.
3. **Clock out:** tap the tile with your name. A confirmation shows name, assignment and time so far, then comes the PIN. Times under 5 minutes are discarded. After clocking out the counted time is shown, confirmed or “the board will confirm it”, depending on the setting.

![The “Who are you?” choice when clocking in.](bild: tablet=Duties; klick=#startBtn; hoehe=520)

Club dates (type “Date”) do not appear on the tablet.

## Permissions {#rechte}

| Permission | What it allows |
|---|---|
| Duties & dates | See and edit all six tabs: manage rosters, assignments, club dates and tasks, confirm and add hours, change targets, exemptions and settings, enter replies for members |
| Events & tabs (Sales) | Also needed to “transfer a duty roster to Sales” |

Members need no permission: whether they see the “Duties” section in the app is set under Member app › Sections.

## Working with other modules {#zusammenspiel}

- **Members:** supplies age, fee type, status (active, passive, honorary), joining and leaving dates, families and email addresses. The module works out the target from this and adds missing hours as a “Work hours” item to the **fee run**. A member’s data report includes their sign-ups, hours, exemption and targets; open sign-ups and unconfirmed hours show in the member view.
- **Sales:** a duty roster can be transferred as an event (card “Transfer to Sales”).
- **Member app and notifications:** the “Duties” section, the “For me” start page and the occasions “Duty reminder” and “Reminder for a date”.
- **Mailbox:** reminders and cancellations by email need a mailbox to be set up.
- **Setup, search and overview:** the setup assistant has a step “Target and billing”, the search (Ctrl/⌘ K) finds duty rosters, tabs, cards and actions, and the admin start page shows hours completed and to be confirmed.
- **Data protection:** the module appears in the record of processing activities.
