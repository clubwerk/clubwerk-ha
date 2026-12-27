# Members
<!-- kurz: Master data, families, fees, direct-debit collection and reminders – the club's membership management. -->

## What is this module for? {#wofuer}

Everything the club knows about its members is kept here: name, address, departments, fee, bank details and SEPA mandate, families, honours and positions. From this the module bills the fees, collects them by SEPA direct debit, writes invoices and reminders and handles membership applications digitally. Members see and change their own details in the member app (“My data”).

In the sidebar the module has **two menu items**: **Members** (members, applications, congratulations, fees & departments, statistics, settings) and **Fees & payments** (fee run, direct debits, open items, invoices & reminders, bank statement, settings).

All other modules work with the same people. Without this module there are only first and last names everywhere; fees, families and direct debits do not exist then.

## Setting up {#einrichten}

1. **Settings › Modules:** switch “Members” on. With “Demo” you can try the module with made-up data first.
2. **Give permissions:** under Settings › Users & permissions, give everyone who should help the matching permissions (see the “Permissions” section). For department heads, a role has the tick box “Own department(s) only”.
3. **Create fees and departments:** “Fees & departments” tab. There are deliberately no templates, because every club calculates differently.
4. **Club account and direct debit:** enter the account under Settings › Bank accounts, and the creditor ID and mandate reference under “Fees & payments › Settings”.
5. **Bring in members:** with “Import …” from your previous system, or one by one with “+ New member”.

> The “Setup” item in the sidebar walks you step by step through fees, club account, direct debit, membership and import, and ticks off what is done.

## Admin area {#verwaltung}

> Tip: Next to every button that sends an email (welcome, leaving, invoices, reminders, pre-notification, certificate, replies to notifications from the app) there is **Preview**. It shows the email exactly as it arrives with the member – with their real values, to page through when there are several recipients, as phone or PC, light or dark. **Send to me** sends the same email as a test email with “[Test]” in the subject to your own address. The preview sends nothing and books nothing.

### “Members” tab {#mitglieder}

![The member list, here filtered on “Hofmann”: tabs at the top, buttons on the right, warning box, filters and the list.](bild: seite=mitglieder; fuelle=#mvQ::Hofmann)

The page shows all members as a list, sorted by last name and first name. The columns:

- **Name** (“Last name, first name”), below it the leaving date for anyone who is leaving, or the status for passive, dormant and honorary members.
- **No.** (the member number), **Age** and **Departments**. A click on the heading **Name**, **No.** or **Age** sorts the list, a second click reverses it (▲/▼); on the phone use the “Sort” box. Members without a number or date of birth always come last. Clubwerk remembers the choice per device.
- **Fee:** the fee type. For family members it says “Family” with the name of the head of the family.
- **Payment:** direct debit, invoice or cash. If somebody else pays, it says “via name”. A “+3” shows how many relatives this person also pays for.
- **Notes:** yellow labels below the name where something is missing or needs checking, e.g. “Check age bracket” or “Revoke mandate”.

At the top you see a **red warning box** if members are missing required details (member data, fee, bank details or SEPA mandate). “Show” jumps to the “With note” filter. Anyone missing required details is missing from the fee run.

If two members pay for each other (or a longer chain runs in a loop, e.g. from an older import), a second red box **“Invalid payment chain: … pay for each other”** appears at the top; the people affected carry the note “Invalid payment chain”, on the member as well. The fee run skips them until the chain is repaired. **Repair …** opens a window: you choose **who pays themselves**; the others then pay via this person (family members always via the head of the family), as does anyone who has paid via a member of the loop so far. Every change is recorded in the history and the log. Clubwerk does not change any of this by itself at start-up.

![The “Repair payment chain” window: who pays themselves?](bild: seite=mitglieder; klick=[data-ring]; ziel=dialog)

A **missing date of birth** also appears in the list as the note “Geburtsdatum fehlt” (filter “With note”) and under Settings › Data quality. Such members are missing from the LSB report and count as adults for age bands and the family rate; the fee run warns about this in its preview.

For searching and filtering there are:

- the **search** by name, number, email or town. It also finds former names: searching for “Müller” finds Anna Schmidt, who used to be called Müller – the result shows “Schmidt, Anna (formerly Müller)”. The same applies to the search at the top of the admin area,
- the **filters** “Current”, “With note”, “Left” and “All” (each with its count) plus a selection field each for **department** and **fee**.

Clicking a row opens the member. “← All members” takes you back, with the filters you last set.

#### + New member

![The “New member” window.](bild: seite=mitglieder; klick=#mvNew; ziel=dialog)

Required fields carry the note “(required)” – the same throughout the admin area. A member is only created **completely**: name, date of birth, joining date, address, email, mobile, fee, department and payment method. For direct debit, the account holder (Clubwerk suggests the name), IBAN and the date of the SEPA mandate are needed as well. On top comes the **signed membership application** as a PDF or photo (choose the file or drag it into the box).

- Clubwerk assigns the **member number** itself if the field stays empty.
- **First year:** “as fee type (default)”, “free (beginner)”, “charge pro rata” or “charge in full”. If the fee type or the additional fee of the chosen department has “Joining year free”, the window asks explicitly “beginner or transferring from another club?”: beginners pay nothing in the first year, members transferring from another club pay pro rata.
- For the **fee** only the types that fit the age can be chosen; the rest are greyed out. Enter the date of birth first.
- If “Direct debit is required” is set in the settings, direct debit is the only payment method.
- If the new member is to sign on the tablet, use “+ Membership application” on the “Applications” tab instead.
- **Take over from member …** (button at the top of the window) saves retyping when someone belongs to an existing member. You search for the member (shown as “Surname, First name”) and tick what goes into the form: address, surname and landline are pre-ticked, email and mobile are not. “Take over” only fills in the form; nothing is saved until “Create”. **Bank details are never copied.** Instead, in the same window you choose “Add to the family of …” or “Pays via …”. The new member then needs no fee of its own (family) or no account of its own; it pays via the head of family or the payer. The family rules apply (see “Family membership”): Clubwerk warns you if there is already a partner or if a “child” is over 18. Children need no email and no mobile.
- **Send welcome email** (tick box at the bottom of the window): ticked as soon as an email address is entered and a mailbox is set up; otherwise greyed out with the reason. You set subject and text under Settings › “Welcome email”. If a new family member (e.g. a child) has no address of their own, the email goes to the head of the family. For direct debit Clubwerk adds the mandate reference and creditor ID, and the membership application is attached as a PDF.
- **Include invitation to the member app** (below, unticked by default): puts the personal authorisation link straight into the welcome email. This only works with the member's own address. If the new member shares the address with others (e.g. the head of the family), only one of them gets the invitation by email under the rule of the member app; the tick box is then greyed out (“Email address belongs to … – please authorise via QR code”). Without an address for the member app the tick box is not shown. With the app invitation, **“Attach guide as PDF”** appears below it (ticked by default): the two-page guide “Setting up the member app” is included.
- The same applies to **“Add new partner”** and **“Add new child”** (“Payment & family” tab).
- The same takeover is at the top of the “Address & contact” card of an existing member (“Master data” tab) and with “+ Membership application” on the “Applications” tab (there without family and payer).

#### Import …

![The import window: choose the file first.](bild: seite=mitglieder; klick=#mvImp; ziel=dialog)

The import takes over members from **S-Verein/SPG-Verein**, **WISO Mein Verein**, **verein.cloud** or your own list (CSV, TXT or Excel). It runs in three steps:

1. **Choose the file.** Clubwerk recognises the program from the column headings and suggests which column goes where. On the right, the values of one person are shown as an example. Where the suggestion is wrong, set the column yourself. At the bottom you enter up to when the fees were already billed in the old program (“Fees billed so far until”) and whether the SEPA mandates have already been used. That way the next fee run does not bill anything twice.
2. **Preview.** Tiles show how many people are created or updated. Below that you check what Clubwerk cannot decide on its own. For departments and fee types with “similar names” you must choose.
3. **Apply.** Clubwerk recognises existing people (also those from sales) by number or name and updates them; PINs are kept. Payers and families are linked. “Back to mapping” goes back one step at any time.
   If a “different payer” would close a loop (A pays via B, B via A), Clubwerk does not link that row: the preview warns about it, and after applying it is listed with row and reason under “Not linked”. You then set the payer for the member.

In the first step **First year of new members** sets how the first fee year of newly created people is billed (default: as fee type). Existing members keep their setting.

The preview has four check cards:

- **Similar names already on file** (e.g. “Benni” and “Benedikt”): merge them or create a new member.
- **Departments from the file:** assign an existing one, create a new one or do not take it over.
- **Fee types from the file:** the same. “Do not take over” means the member comes without this fee. There is also “merge with …” (see below).
- **Field check with an example:** this is how the columns of one person end up in Clubwerk.

**Merging fee types.** If the old program keeps the same fee type under several names (e.g. “Youth up to 18” and “Juniors up to 18”), choose “merge with “…”” for one of them. The chosen one is the target: it is created, under a new name if you like (“create as”), or you assign it to an existing fee type. All members of the merged types end up in the target type, each exactly once.

- If fee types look the same (same amount, frequency and department, similar name), Clubwerk suggests merging them: a blue note appears at the top, the group is framed in colour and marked “similar”.
- The amount, frequency, age limits, family setting and department of the target apply. If anything differs, a yellow warning box states who will pay how much in future. Nothing is imported without ticking “Understood – import like this”.
- Chains are allowed (A with B, B with C), loops are not.
- The “Result” line shows before importing which fee types will be created and with how many members.

#### Excel

![The “Member list as Excel” window with the columns to choose from.](bild: seite=mitglieder; klick=#mvXls; ziel=dialog)

Downloads the list as an Excel file with the columns you tick. The filter of the list applies (e.g. only one department).

#### Documents (ZIP) …

![The “Documents as ZIP” window with number, size and password field.](bild: seite=mitglieder; klick=#mvZip; ziel=dialog)

Downloads all documents of the members **currently shown in the list** as one ZIP file – so all of them or only the filtered ones (search, department, fee, “Left” …). The ZIP contains one folder per member (“Surname, First name”; with the membership number if names are the same) and the file “Overview.xlsx” with member, number, document, type, date, size and origin. It includes everything listed under “Documents” on the member, including key records (only with the “Keys” permission).

- The window shows beforehand how many members and documents there are and roughly how big the ZIP will be.
- To download, you enter **your own password**. The export is logged (number and selection, no contents), and everyone with the “Security warnings” permission gets a warning straight away.
- At most 10 such exports per hour and user, at most 2 GB per ZIP – otherwise narrow down the list and export in parts.
- Anyone who looks after just one department only gets the members of their department(s).

### Opening a member {#mitglied}

On a wide screen (from 1500 pixels, such as a large monitor) a card sits to the right of the list: clicking a name shows the essentials there – date of birth, joining date, departments, fee, payment, “Billed until”, open items, contact details and notes. **Open** (or double-clicking the name) opens the member; the buttons below jump straight to the matching tab. The list’s “Payment” and “Notes” columns are then hidden, as both are shown in the card. On narrower screens, on the tablet and on the phone, a click opens the member directly.

![An opened member: name and key facts at the top, below them “← All members” and the tabs.](bild: seite=mitglieder/mitglied/7; tab=stamm; tabkey=detail_mitglied; ziel=.detailrow)

Above the tabs is the name; below it a line with number, age, status, planned leaving date, “pays via …” or “Family of …” and a note if change requests from the app are waiting. If the member used to have a different name, “formerly …” comes first. The tabs are **Master data**, **Membership**, **Payment & family**, **Account & mandate**, **Documents** and **History**. Anyone who looks after just one department only sees “Master data”, “Membership”, “Documents” and “History”.

If required details are missing, a red box appears at the top. For a person who is not a club member at all (for example a coach), the button **Convert to “Not a member” …** converts them. Their account stays in sales; they no longer appear in the member list.

### Member › Master data {#mitglied-stamm}

The first tab has three cards and one common “Save” button below them.

#### Person

![The “Person” card.](bild: seite=mitglieder/mitglied/7; tab=stamm; tabkey=detail_mitglied; ziel=.detbody > div:nth-child(1))

Salutation, title, first name, last name, date of birth, gender (male or female), member number and **status**: active, passive/supporting, honorary member or dormant.

**Change of name:** if you change the first name or last name, Clubwerk asks when you save whether it is a **change of name** (for example after marriage or divorce) or just a **correction** (typo). For a change of name Clubwerk keeps the previous name with the date; for a correction it does not. If the account holder of the bank details has exactly the member's previous name, the window also asks “Change the account holder to the new name as well?” (preselected). The mandate reference and mandate remain valid; no new mandate is needed. Only users with the “Bank details” permission see this question. It is the same window as when applying a change of name from the app (picture in the “Applications” tab).


Former names appear at the bottom of the card under **Former names** (“last name, first name” and “until” with the date). If one was created by mistake or the name should no longer appear, **Remove …** deletes it. The name then disappears completely: from the search, the history, completed change requests, the data access request and the log. The history only shows “Former name removed”. This cannot be undone. Signed documents (such as a mandate under the old name) and emails already sent stay as they are.

#### Address & contact

![The “Address & contact” card.](bild: seite=mitglieder/mitglied/7; tab=stamm; tabkey=detail_mitglied; ziel=.detbody > div:nth-child(2))

Street, postcode, town, address line 2, country, email, mobile, landline phone and the **letter salutation** (e.g. “Dear Anna”). Also the joining date, the key number and **notes** that only the board sees.

With **Take over from member …** (button at the top of the card) you copy address, surname, landline, email or mobile from another member into the form – nothing is saved until you click “Save”, and bank details are never copied. Instead of bank details you can also choose “Add to the family of …” or “Pays via …” there; this is applied when you save.

**Moving house:** if you change the address and other active members live at the old address, Clubwerk asks when you save: “Also living at the same address: …” – with a tick per person (surname, first name). Everyone left ticked gets the new address too. Without a tick only this member changes; “Cancel” saves nothing. Every change appears in the person's history and in the log.

#### Consents

![The “Consents” card.](bild: seite=mitglieder/mitglied/7; tab=stamm; tabkey=detail_mitglied; ziel=.detbody > div:nth-child(3))

One tick box per consent with its date (“since …”), e.g. for photos. Which ones exist is set under “Settings”.

#### More cards and buttons

- **Tablet PIN:** shows whether the member has a PIN. “Reset PIN” deletes it; next time the member sets a new one on the tablet. The member can switch on “Others may book for me” at the tablet (then booking works without the PIN, but without any insight); the accounts list shows the badge “Booking without PIN allowed”, and the committee can switch it off there.
- **Welcome email:** shows when it was last sent and which address it goes to. “Send welcome email …” asks for confirmation and offers to include the invitation to the member app. Every sending is recorded in the member's history and in the log. In the window, **Preview** shows the email as it arrives (with the app invitation if the tick box is set; the personal link is a placeholder there). Every email sent this way is listed exactly as it was sent under Messages › Sent › Automatic.

![“Welcome email” card on the member.](bild: seite=mitglieder/mitglied/7; tab=stamm; tabkey=detail_mitglied; ziel=#sWel)

- **Profile picture:** appears when the member has uploaded one in the app. “Remove profile picture …” deletes it.
- **Caution:** “Delete …” only works if nothing is attached to the member any more (meant for members created by mistake or twice). “Anonymize …” only exists after leaving. It permanently deletes name, former names, address, account, documents and history; for the statistics, birth year, gender, joining and leaving and departments remain. The name also disappears from the door log, the irrigation and floodlight logs, guest lists and the recipient list of sent emails. It is **kept** where the club must or wants to retain it: on receipts (invoices, donation receipts, direct debits, bank statement), for court fees and in the tournaments' roll of honour. Clubwerk does not search free text such as notes or subject lines. For safety you type the word ANONYMISIEREN.
- **Data access request** (button on the right of the tab bar): downloads a file with everything Clubwerk has stored about the person, including former names and data from other modules. Without the “Bank details” permission the IBAN in it is masked.

### Member › Membership {#mitglied-mitgliedschaft}

The tab has four cards: Fees, Departments, Honours and Positions & roles.

#### Fees

![A member's “Fees” card.](bild: seite=mitglieder/mitglied/24; tab=mitgliedschaft; tabkey=detail_mitglied; ziel=.detbody > div:nth-child(1))

Which fee types the member has, with amount, frequency, “from”, “to” and **billed until**. If a fee type does not (or no longer) fit the age, it says “does not match age”. “+ Fee” assigns another type, “Edit” changes one:

![The “Assign fee” window.](bild: seite=mitglieder/mitglied/24; tab=mitgliedschaft; tabkey=detail_mitglied; klick=#fAdd; ziel=dialog)

- **From / To:** start and end (empty = no end date).
- **Different amount:** applies instead of the amount of the fee type, e.g. for a reduction.
- **Billed until:** set by the fee run itself. Only change it if you billed outside Clubwerk.
- **Remove fee …:** only sensible as long as nothing has been billed. Otherwise enter an end date.

If the member is a family member, they have no fee of their own; it is part of the head of the family's family fee.

Below the list is the **first year** with its period (fee year of joining) and the choice: “as fee type (default)”, “free (beginner)”, “charge pro rata” or “charge in full”. It applies to all fees and additional fees of the member in the first year. **Change …** works as long as nothing has been billed in the first year. If part of it is already marked as free (“billed until” without items), Clubwerk asks whether to revert that mark; the next fee run then bills the period, with a preview. If the first year is marked as free and the period after it has already been billed, it can no longer be changed – charge the fee for the first year via “Create claim” instead. Every change is recorded in the member's history and in the log.

#### Departments

![A member's “Departments” card.](bild: seite=mitglieder/mitglied/24; tab=mitgliedschaft; tabkey=detail_mitglied; ziel=.detbody > div:nth-child(2))

For each department you see status, joining, leaving and the **add-on fee** (by age, “fixed” or “exempt”). “+ Department” and “Edit” open the window for it:

![The “Assign department” window.](bild: seite=mitglieder/mitglied/24; tab=mitgliedschaft; tabkey=detail_mitglied; klick=#dAdd; ziel=dialog)

The add-on fee normally follows the age automatically. But you can set it to a fixed fee type or **exempt** the member (e.g. a coach). Someone who leaves the department is better given a leaving date than removed. Then the statistics are right.

If someone moves into another fee type because of their age, a yellow **age bracket note** with “Keep as is” and “Switch” appears at the top of the tab. Until you decide, the current fee continues.

#### Honours and Positions & roles

![The “Honours” and “Positions & roles” cards.](bild: seite=mitglieder/mitglied/24; tab=mitgliedschaft; tabkey=detail_mitglied; ziel=.detbody > .mv-two)

Two cards side by side. With “+ Honour” and “+ Position” you enter a name and date, “Remove” deletes the entry. Positions (e.g. treasurer) are also available to other modules, for example for permissions when booking courts. Under “Honours” there is also the tick box **No congratulations wanted** (see the “Congratulations” tab).

#### Leaving

![The “Leaving” window.](bild: seite=mitglieder/mitglied/24; tab=mitgliedschaft; tabkey=detail_mitglied; klick=#mvExit; ziel=dialog)

The **Leaving …** button on the right of the tab bar records the leaving: date (the earliest date based on notice period and financial year is suggested, counted from when the cancellation was received), date the cancellation was received, reason and, if you like, the cancellation letter as a file. You decide whether fees and departments end at the leaving date and whether relatives leave too. The **Let relatives leave too** tick box names everyone who pays via the member or belongs to their family; with the tick they leave on the same day, and their fees and departments end as for the member. Without the tick, Clubwerk asks before the member leaves alone. If the last child or the partner of a family leaves, the window points out that the head of the family will then be alone in the family fee. A member via whom others still pay cannot be anonymised. Until the leaving date everything stays as before. After that the member disappears from the tablet and the app; the data stays until anonymised. A leaving that has not yet taken effect can be withdrawn with **Revert leaving**, one that has been completed with **Rejoin …** (the member gets a new number and needs a new mandate for direct debit).

Under **Confirmation to the member** you choose whether the member gets an email: **Send default text** (preselected, text from Settings › “Leaving confirmation”), **Edit before sending** (subject and text with the values filled in appear in the dialogue and can be changed for this one time) or **No email** (e.g. after a death). Below it you see which address the email goes to; without their own address it goes to the head of family, otherwise to the payer. If there is no address or no mailbox is set up, only “No email” remains, with the reason. Sending is recorded in the member's history and in the log; if it fails, the leaving is still recorded and the message names the reason. If a department head reports the leaving, the club administration chooses when confirming. **Preview email** shows it below exactly as it arrives (also with the adjusted text). Every email sent this way is listed exactly as it was sent under Messages › Sent › Automatic.

### Member › Payment & family {#mitglied-zahlung}

There are two **separate** assignments here, side by side in two cards.

#### Who pays?

![The “Who pays?” card with the payer group.](bild: seite=mitglieder/mitglied/7; tab=zahlung; tabkey=detail_mitglied; ziel=.detbody > .mv-two > div:nth-child(1))

This is purely a money relationship: fees, add-on fees and sales run through the account and mandate of the **payer**. It can also be a father paying for his adult child. Below it is the payer group. Under “Sales on the tablet” you set whether a relative books on the tablet via the main payer or has their own entry. The **payment method** (direct debit, invoice, cash) applies to the payer.

A payment chain always ends with someone who pays themselves. Setting a payer who already pays (also via others) for this person is refused – the message appears right at the “Payer” field. The same check applies when creating a member, with “Take over from member …”, for families, membership applications, the import and merging.

#### Family membership

![The “Family membership” card.](bild: seite=mitglieder/mitglied/7; tab=zahlung; tabkey=detail_mitglied; ziel=.detbody > .mv-two > div:nth-child(2))

A **head of family** with a family fee covers partner and children. One partner and any number of children up to 18 are allowed (adjustable). Anyone assigned needs no fee type of their own; department add-on fees stay per person. On the head of family you add existing members via “Add relative …”; “Remove” takes them out again. Relatives not yet recorded you create with **“Create partner”** or **“Create child”**: the “New member” form opens, pre-filled with the head's address, surname and landline, the family and payment via the head of family. If there is already a partner, “Create partner” is blocked (with a reason); the form clearly flags a child over 18. Names appear everywhere as “Surname, First name”. On a relative you choose the head of family under “Family membership with”.

#### Claims & payments

![A payer's “Claims & payments” card.](bild: seite=mitglieder/mitglied/7; tab=zahlung; tabkey=detail_mitglied; ziel=.detbody > div:nth-child(2))

All items of the payer (columns Position, Due, Type, Status, Amount). “Paid”, “Change” and “Cancel” work here as under “Open items” (see there). “+ Charge” on the tab bar creates a new item, “Invoice (PDF)” prints the open items as an invoice.

#### Reminders

![A payer's “Reminders” card with the reminder history.](bild: seite=mitglieder/mitglied/11; tab=zahlung; tabkey=detail_mitglied; ziel=.detbody > .card:last-child)

The reminder letters so far (date, letter, amount, fee). “Reminder hold …” stops reminders for all items of this payer (with a reason and an optional date, e.g. for an agreed payment plan). After two returned debits a note says the payer is no longer collected from; “Collect again …” cancels that. Reminders sent by email are listed with their full text under Messages › Sent › Automatic.

### Member › Account & mandate {#mitglied-konto}

![The “Bank account” and “SEPA direct debit mandate” cards.](bild: seite=mitglieder/mitglied/7; tab=konto; tabkey=detail_mitglied)

At the top is the **bank account** (account holder, IBAN with check, BIC, bank), next to it the badge “Mandate valid” or the reason why not. The **SEPA direct debit mandate** card has the mandate reference, date of signature and “last used”.

- Never used means: the next direct debit is a **first-time debit**. For a mandate from the previous system you enter “last used”, then it is a recurring debit.
- A mandate reference that has been used once cannot be changed any more (the bank knows it). For a new bank account or a newly signed form use **New mandate …**.
- **Revoke mandate …** blocks direct debits from this account; “Undo revocation” takes it back.
- A mandate **expires** if it has not been used for 36 months.

For family members and members with a different payer the tab is greyed out: account and mandate belong to the head of family or payer. Without the “Bank details” permission the IBAN is masked.

### Member › Documents {#mitglied-dokumente}

![The “Documents” tab: file document and the filing.](bild: seite=mitglieder/mitglied/7; tab=dokumente; tabkey=detail_mitglied)

Membership application, SEPA mandate, cancellation, proofs and correspondence are kept here as files. With **File document** you choose the type, optionally a name, and the file (PDF, photo, Word or text, up to 15 MB). In the **Filing**, “Open …” opens the file or deletes it. **All documents as ZIP** (on the right above the filing) downloads all documents of this member in one go, with an overview as Excel; this is logged. The documents are stored only on the club computer and are included in the backup. For family members the membership application and mandate are with the head of family.

### Member › Card {#mitglied-ausweis}

![The “Card” tab: status and issued cards, one of them blocked.](bild: seite=mitglieder/mitglied/12; tab=ausweis; tabkey=detail_mitglied)

The tab is there when the membership card is switched on (Settings › Membership card). At the top it says whether the card is valid and whether it has a photo. A photo only appears if the member releases their profile picture for the membership card in the app. The list **Issued cards** shows the serial number of each card, when it was issued, until when it is valid and whether it is valid or blocked. The member’s phone issues the card itself as soon as the member opens “My data” › “Card” in the app, and renews it by itself.

**Block / reissue card …** (top right) makes the serial number invalid immediately, for example after a lost phone. When the member opens the app with a connection again, they get a new card with a new serial number. For a lost phone, also invite the member to the app again; the old phone then loses access. Blocking is recorded in the log and in the member’s history. After a member leaves, the card stops being valid from the day after the leaving date without you having to do anything.

### Member › History {#mitglied-verlauf}

![The “Change history” card.](bild: seite=mitglieder/mitglied/7; tab=verlauf; tabkey=detail_mitglied; ziel=.detbody > div:nth-child(2))

At the top it says whether a phone is authorised for the member app (and when it was last used). Below is the **change history**: every changed field with time, before, after and who changed it.

### “Applications” tab {#mv-antraege}

![The “Applications” tab with a new membership application and two change requests.](bild: seite=mv-antraege)

Membership applications and change requests arrive here. The number on the tab shows how many are waiting for you. The buttons at the top right:

- **Form (PDF):** the empty paper form to print. Wherever you choose from fixed options there are boxes to tick (gender, partner or child with the age limit from the settings, fee type, consents). “Place, date” stays blank; only the PDF signed online or on the tablet fills in the member's town and the date of signing.
- **Online application …:** switches the application on via the address of the member app and shows the link to copy (it ends in `/p/mitglieder/`). A trap for automatic forms, a minimum filling-in time and a limit per device and day protect against misuse.
- **+ Membership application:** you enter the data, and the new member signs on the tablet with a code.

#### Enter membership application

![The “Enter membership application” window.](bild: seite=mv-antraege; klick=#aNew; ziel=dialog)

You enter people, address, membership and SEPA mandate (with “Take over from member …” you copy address, surname, email and mobile from an existing member). For a **family**, add partner and children with “+ Person (family)”; then the family fee applies and the applicant becomes main payer. At the end there is “Generate code for the tablet” (the code is valid for three hours; after ten wrong entries it is locked for 5 minutes, “New code” lifts this straight away). On the tablet the new member taps “Join” › “I have a code”, checks their data, ticks the consents and signs the membership application and the SEPA mandate. With the tick box “Accept as member immediately after signing” they are created right away afterwards and get a welcome email with member number and mandate reference.

#### Awaiting confirmation

Signed applications (from the tablet or online) wait here. “Review & accept” opens them:

![The membership application to review: people, match with existing members and fee.](bild: seite=mv-antraege; klick=[data-ap]; ziel=#dialog .split table)

For each person Clubwerk suggests whether they are **created new** or **merged** with an existing member (e.g. if someone is already known in sales), and which fee applies. On the right of the window is the signed application as a PDF with a check value. Below “Joining on” you choose the **first year**; if a chosen fee type or department has “Joining year free”, the question “beginner or transferring from another club?” must be answered. “Accept & create members” creates everything; “Reject” rejects it (with an internal reason). A department head can only endorse an application; the club administration then has to accept it.

#### Awaiting signature on tablet

Applications with a code that have not been signed yet. “New code” creates a fresh one (it expires after three hours), “View” shows the application, and in the window “Delete application …” deletes it.

#### Changes & Reports

Requests from the member app and reports from department heads:

- **Data change** (e.g. new address): “Apply” shows old and new for confirmation, “Reject” sends the member an email with the reason if you want. In both windows **Preview** shows the email to the member (when rejecting, with the reason entered).
- **Change of name:** the member reports a new first or last name. “Apply” shows old and new and, as in the master data, asks whether it is a change of name or a correction and, if relevant, about the account holder. The previous name is kept as a former name; the member gets a confirmation by email.
- **New bank details:** with the member's signature. On applying, a new mandate is created (first-time debit); the signed mandate is filed as a PDF and sent to the member.
- **Cancellation:** Clubwerk suggests the earliest possible leaving date: the end of the financial year, keeping to the notice period (notice 0 and financial year = calendar year: cancel by 31.12. → leave on 31.12.; notice 3 months: received by 30.09.). The app shows the same date when cancelling, and so does the confirmation of receipt by email. A fee year that has started is charged in full; you confirm or change it. When confirming, you choose as for a leaving: send default text, edit before sending or no email.
- **Joining, leaving and return to a department** are reported by the department head; “Confirm” applies them.
- **Certificate requested:** a member would like a membership certificate, for example for their health insurer's bonus scheme. The row shows the year, the member's note and – for families – who requested it and who it goes to. “Sign …” opens the window for it (see below), “Decline” asks for a reason for the email.

![Window “Change of name from …”: old and new, change of name or correction, with the account holder below.](bild: seite=mv-antraege; klick=[data-cok="16"]; ziel=dialog)

#### Signing a membership certificate

![The “Membership certificate” window: details, name and role and the signature field.](bild: seite=mv-antraege; klick=[data-cok="12"]; ziel=#ceForm)

On the right you see the certificate as a PDF preview. It only contains what the club knows: name, date of birth, address, “Member since”, status (active, passive …), the departments in that year and the period of membership in the chosen year – nothing about training or attendance. At the top is your letterhead from Settings › Club (logo, name, address; phone, email and website in the footer).

On the left you enter **Name** and **Role** (Clubwerk remembers your role for next time) and sign in the field with your finger or mouse; “Delete” starts again. The signature appears only on this certificate and is not stored anywhere else. **Sign & send** creates the PDF with place, date, club stamp and signature, files it under the member's documents, sends it by email and shows it in the app. **Preview email** shows the email beforehand (the attached PDF there still without signature). For a family, the email goes to the head of family. Without a club stamp you cannot sign – the window points this out. Name, role and signature are required: if something is missing, the message appears in red right at the field. If the email cannot be sent, the window says so; the certificate is still available in the app.

Only users with the “Members” permission without a restriction to a department may sign. Department heads see their department's requests with the preview, but cannot sign or decline them.

#### Archive

“Show all applications” also lists accepted and rejected applications.

### “Congratulations” tab {#mv-gratulationen}

![The “Congratulations” tab: upcoming occasions and your own reminder.](bild: seite=mv-gratulationen)

A list of the birthdays and anniversaries of the next 30 days: name, date, occasion, planned congratulation (e.g. “Flowers”), who takes care of it and the status (“today”, “past”, “done”). “Open” and “All” filter. The tab only appears with the “Congratulations” permission.

#### Editing an occasion

![The “Congratulations” window for editing.](bild: seite=mv-gratulationen; klick=[data-cg]; ziel=dialog)

“Edit” opens the occasion. You enter **who takes care of it** and a note, and tick **Done**. For anniversaries, the tick box “Add to the member as an honour” saves the honour in the member right away. “No congratulations wanted …” removes the person from all occasions (undo on the member). Occasions you created yourself can be deleted.

#### + Occasion

![The “Add occasion” window.](bild: seite=mv-gratulationen; klick=#cgNew; ziel=dialog)

For occasions no rule knows, such as a golden wedding: member, date, occasion and congratulation.

#### Your reminder

Everyone with the “Congratulations” permission chooses for themselves whether to get an **email** or a **push message** in the member app a few days before each occasion (once per occasion). For this, your user account must be linked to your own member under Users & permissions. The rules themselves are under “Settings”.

### “Fees & departments” tab {#mv-stamm}

This page is the club's price list. At the top right are the buttons **+ Department**, **+ Add-on fee** and **+ Fee type**. The number on the tab shows how many members are currently changing age bracket.

#### Main club fees

![The fee types of the main club.](bild: seite=mv-stamm; ziel=#cBody > div:nth-child(1))

For each fee type: name, amount, frequency (yearly, half-yearly, quarterly, monthly, one-off) with the rule for the joining year, age limits, whether it is a **family fee**, work hours, whether it is on the membership application, and the number of members. With ↑ and ↓ you set the order; that is also the order in selection fields and on the form.

![The “New fee type” window.](bild: seite=mv-stamm; klick=#fNew; ziel=dialog)

The fields in the window:

- **Type:** “Main club fee” or “Department add-on fee”.
- **Name** (as on the form) and **Amount**.
- **Frequency:** yearly to monthly or “one-off”, e.g. for an admission fee.
- **In joining year:** “pro rata (full months)”, “full amount” or “Joining year free”.

> Tip “Joining year free”: only the **fee year in which the member joined the club** is free – never a later one. The free year is meant for **beginners**: anyone transferring from another club gets “First year: charge pro rata” (or “charge in full”) on the member. With a fee year from 01.05. to 30.04. that means: joining in March → free until 30.04. of the same year; joining in July → free until 30.04. of the following year. From the next 01.05. fees are charged and collected as usual, whether yearly, half-yearly, quarterly or monthly, also for additional fees and in families. If someone only gets their fee later (assigned later, new age group, added to a department later), there is no further free year. The fee run marks the free time as “billed until”, without items; the member shows “Joining year free – next fee from …” below it. What counts is the **fee year** (Settings › “Fee year starts on the 1st”), not the financial year.
- **Work hours per year:** empty = default of the “Duties & dates” module, 0 = none.
- **from … years** and **up to and including … years:** a note in the fee run and a suggestion for new applications. The age at the start of the fee period is used; under the field it says what the upper limit means (“up to and including 18 → applies until the day before turning 19”). The same wording is used everywhere: “from 19”, “up to and including 18”, “12 to 18 inclusive”. If the age ranges of two fee types of the same kind overlap (e.g. “Youth up to 19” and “Adults from 19”), the window warns (“Overlaps with … – did you mean up to and including 18?”; saving is still possible) and Settings › Data quality lists it. With an overlap the higher tier always applies, including the suggestion for children growing out of the family fee.
- **Family fee:** applies to the main payer and all relatives.
- **Offered for selection on the membership application:** only these types are offered to new members on the tablet and online.
- **Active** and **Note (internal)**. “Delete fee type …” only exists if no member has it any more. A type that has already been billed is better deactivated.

#### Department add-on fees

![The department add-on fees.](bild: seite=mv-stamm; ziel=#cBody > div:nth-child(2))

Every person who belongs to the department pays an add-on fee on top of the main club fee, namely the amount for **their age**. For this you create several fees per department with age limits (e.g. “Tennis Jugend” up to 17 and “Tennis Erwachsene” from 18). In families the main payer pays the add-on fee only for the relatives who are in the department.

#### Departments

![The departments.](bild: seite=mv-stamm; ziel=#cBody > div:nth-child(3))

Name, federation and number of members. “+ Department” creates a new one (name, federation, order); inactive departments are no longer offered for selection, empty ones can be deleted.

#### Age brackets

![The “Age brackets” card with two suggestions.](bild: seite=mv-stamm; ziel=#cAges)

Anyone who gets older and no longer fits their fee, grows out of the family fee or moves into a higher level of the add-on fee is listed here – as is a head of family who is alone in the family fee (**Family fee without relatives**: no relatives left, or all of them are leaving; “from” is then the period after the last leaving date). The list shows the occasion, current and new fee and date. **Switch** moves to the new fee from the next period, **Keep as is** remembers the decision. Until then the current fee continues.

### “Statistics” tab {#mv-auswertung}

Figures for the board and the federations. The **Reference date** field at the top sets the day the figures apply to.

#### Tiles, departments, joinings and leavings

![Members on the reference date, average age and gender.](bild: seite=mv-auswertung; ziel=#mvBody > div:nth-child(2))

![Departments and joinings and leavings per year.](bild: seite=mv-auswertung; ziel=#mvBody > .mv-two)

- **Tiles:** members on the reference date, average age and gender.
- **Departments:** members per department.
- **Joinings and leavings:** per year with balance, plus “Leaving announced”.

#### Membership census (state sports federation)

![The membership census for the state sports federation.](bild: seite=mv-auswertung; ziel=#mvBody > div:nth-child(4))

The table by age group and gender, as the state sports federation requires it. “Excel as of 01.01.…” downloads it as a file. Clubwerk does not count members without a date of birth. The note names them (a click opens the member), and “Show in the list” shows exactly these members in the member list.

#### Milestone birthdays & anniversaries

![Milestone birthdays and anniversaries of the next twelve months.](bild: seite=mv-auswertung; ziel=#mvBody > div:nth-child(5))

The occasions of the next twelve months with date and years. The planning for them is on the “Congratulations” tab.

#### Consents

![How many members have agreed to the consents.](bild: seite=mv-auswertung; ziel=#mvBody > div:nth-child(6))

Shows for each consent (e.g. photos) how many members have agreed and how many have not. “List (Excel)” downloads the names, e.g. for the press officer.

### “Settings” tab {#mv-einstellungen}

The cards are stacked; each has its own “Save”.

#### Membership

![The “Membership” card.](bild: seite=mv-einstellungen; ziel=[data-set="mitgliedschaft"])

- **Member numbers from:** the first number assigned automatically.
- **New number:** “from the start value” never assigns a number below the start value; “after highest number” assigns the highest existing number plus 1, whether the start value is higher or lower (handy after an import with your own numbers). In both cases nobody is given a number twice. Only the numeric part is compared: “007” counts as 7, numbers without digits are skipped.
- **Fee year starts on the 1st:** the month your fee year begins – the period of the membership fees.
- **Financial year starts on the 1st:** the month your financial year begins (usually January). It applies to cancellations, annual reports (e.g. “received” under Fees & payments) and DATEV and is the same field as under Settings › Bookkeeping. Fee year and financial year may differ, for example fees May to April and financial year January to December.
- **Notice period (months):** the basis for the earliest leaving date; members leave at the end of the financial year.
- **Direct debit is required:** new members then need bank details and a SEPA mandate; “invoice” and “cash” can no longer be chosen. Family members and anyone paying via a payer are exempt. Existing members with another payment method appear under “With note”.
- **Joining and leaving reported by department heads is confirmed by the club admin:** if a department head reports a new member, a leaving or a return, it lands under “Applications” and only counts after confirmation by an admin. If relatives who do not belong to the department leave too, confirmation is always needed, even if the tick box is off.

#### Membership application & online application

![The “Membership application & online application” card.](bild: seite=mv-einstellungen; ziel=[data-set="antrag"])

Here you switch on where people can join: **on the tablet** (“Join”) and **online** via the address of the member app. In addition:

- **Greeting** at the top of the form, **Note on fee & due date**, **Work assignment note** and a **link to the statutes**.
- **Consents:** per line a short name, the text on the form and “Required”. “+ Consent” adds one; “+ Template …” offers common texts (photos, press & notice board, birthday in the club magazine) to adapt. Changes only apply after “Save”.

![The templates for consents.](bild: seite=mv-einstellungen; klick=#eConsTpl; ziel=dialog)

#### Welcome email

![“Welcome email” card.](bild: seite=mv-einstellungen; ziel=#eWel)

Subject and text of the email new members receive – when a membership application is accepted, when created with the tick box and via the button on the member. You insert the **placeholders** with a click at the cursor: {Vorname}, {Nachname}, {Mitgliedsnummer}, {Verein}, {Eintritt}, {Beitrag} (first name, surname, membership number, club, joining date, fee). Clubwerk reports unknown placeholders before saving; subject and text must not be empty. **Preview …** shows the email with the text in the field (even unsaved) and sample values exactly as it arrives. For direct debit Clubwerk always adds the mandate reference and creditor ID itself – this part cannot be changed. **Restore default text …** puts the supplied text back. The text is not translated; it goes out exactly as you write it. Every change is logged with before and after.


#### Leaving confirmation

![“Leaving confirmation” card.](bild: seite=mv-einstellungen; ziel=#eAus)

Subject and text of the email a member receives on leaving – when you record a leaving, confirm a cancellation from the members' app or confirm a leaving reported by a department head. **Placeholders:** {Vorname}, {Nachname}, {Mitgliedsnummer}, {Verein}, {Austritt} (leaving date), {Kündigungseingang} (date the cancellation was received) and {Personen} (everyone leaving together, e.g. “Anna and Max Beispiel”). Preview, placeholder check, “Restore default text …” and log as for the welcome email. In the leaving dialogue you decide each time whether this text is sent, whether you edit it first or whether no email is sent.
#### “My data” in the app

![The “My data” card in the app.](bild: seite=mv-einstellungen; ziel=#eApp)

Sets what members can **view** in the app (fee, items, address, contact, date of birth, bank details, consents) and what they may **change** or request (address, contact, bank details, consents, cancellation, membership certificate, change of name). The board always confirms changes to data. If the consents are hidden in the app, members withdraw them informally with the board.

#### Certificate for the health insurer

![The “Certificate for the health insurer” card with the club stamp.](bild: seite=mv-einstellungen; ziel=#eStamp)

Upload the **club stamp** here once (PNG or JPG, 2 MB maximum; ideally a scanned stamp as a PNG with a transparent background). It appears on every membership certificate, because some health insurers require a stamp. “Upload a different stamp …” replaces it, “Remove” deletes it – then certificates can no longer be signed. Whether members may request the certificate in the app is set under “My data” in the app.

#### Membership card

![The “Membership card” card in the settings.](bild: seite=mv-einstellungen; ziel=#eAusweis)

**Offer the membership card in the app** switches the card on for all members. Every card has a signed QR code. It is stored on the phone and works without a connection; the code is valid for 30 days, then the app fetches a new one with a connection. Name and date of birth are not in the code.

- **Photo on the card:** “if the member chooses it for the card” or “never”.
- **Valid until:** end of the membership year or of the financial year. After a notice of termination the card is only valid until the leaving date.
- **Show on the card:** departments, age group (the fee type) and “Member since”.
- **Block all cards …** makes all previous codes invalid immediately; every phone fetches a new card the next time the app is opened.
- **Change key …** creates a new signing key. Previous codes remain valid until they expire. The key is kept in the vault; if the vault is locked after a restart, the cards stay valid and only new ones wait until an admin logs in.

Cards can be checked by members you give the **Check cards** switch under **Member app** for that member (area “My data”), for example bar duty or coaches. Checks are not stored.

#### Notifications

![The “Notifications” card.](bild: seite=mv-einstellungen; ziel=[data-set="benachrichtigung"])

The email addresses (separated by commas) that are told about new applications and app changes.

#### Congratulations

![The “Congratulations” card with the rules.](bild: seite=mv-einstellungen; ziel=#eCg)

The rules: per line the **Occasion** (birthday, club anniversary, department anniversary), **When** in years (“70, 75, from 80” means: at 70, 75 and every year from 80) and **What** (e.g. “Flowers”). Below that you set how many days before to remind and see who is reminded.

#### Data protection & retention

![The “Data protection & retention” card.](bild: seite=mv-einstellungen; ziel=[data-set="daten"])

After leaving, the club usually needs name and address only for a short time. With **Remind after … years** Clubwerk reports members who have been gone that long and offers **View list …**. There you can **anonymise** everyone without an open claim at once (type ANONYMISIEREN to confirm). Amounts and bookings stay for the statutory retention (receipts 8 years, books 10 years). Receipts, court fees and the tournament roll of honour keep the name.

#### Transfer settings

Exports settings, fee types and departments as a file and reads them into another Clubwerk installation (without members). On import, entries with the same name (ignoring upper/lower case) are updated, new ones are created and nothing is deleted. The message says for each kind how many were new and how many were updated.

### “Fees & payments” menu {#zahlungen}

This second menu item belongs to the module and only appears with the “Fees & collection” permission. At the top of every page are **four tiles**:

![The tiles: open, of which overdue, in collection and received in the current year.](bild: seite=mv-beitraege; ziel=.kpis)

**Open** (all unpaid claims), **of which overdue** (the part whose due date has passed), **in collection** (in a submitted direct debit) and **received** in the current year. The usual way: fee run, create the direct debit and submit it to the bank, book the payment, send reminders if needed.

If a member has a credit, it is shown under “Open”: “less €40.00 credit” and below it what remains after offsetting. “Open” and “of which overdue” count claims only, so “of which overdue” is always part of “Open”.

### “Fee run” tab {#mv-beitraege}

![The “Fee run” card with the preview below it.](bild: seite=mv-beitraege; klick=#rPrev; ziel=#fBody)

The fee run creates the fees as **open items**: for all members, pro rata from joining, each period only once. You choose:

- **Bill until:** the reference date (today is suggested).
- **Payment method only:** all, or only direct debit, invoice or cash.
- **Also debit open sales accounts:** includes the members' open sales accounts (only with the Sales module).
- **Include unworked work hours in billing:** only with the “Duties & dates” module.

**Preview** shows what would be created: for each payer the positions with type, due date and amount, total and warnings (e.g. missing details). A note names free periods in the joining year together with the day the fee starts; with a reference date in the next fee year you already see these fees in the preview. With the tick boxes you take single positions out. Members with an invalid payment chain (loop) are skipped by the run; the warning names them until they are repaired. If reported hours are still waiting for confirmation, a note above the list says so as soon as the run bills work hours: until then these hours count as not worked. **Confirm hours** takes you straight there; you can still bill. **Bill fees** creates the items. After that “Continue to collection” leads to the direct debits; whoever pays by invoice or cash gets their invoice under “Invoices & reminders”.

#### Previous runs

Each run is listed with date, type, reference date, number of positions and total. “Items” shows the items of the run. As long as none of them has been collected, **Undo run …** reverses it (the sales accounts are then open again too).

#### Free joining year: marked too far

This card only appears if a fee run of earlier versions marked more than the joining year as free for “Joining year free” (the fee started later than the joining). The list shows for each member (“Surname, first name”) the fee, the joining date, until when it was marked free and from when it is charged again. Nothing changes by itself. **Correct** resets “billed until” to the end of the joining year after asking you and records this in the member's history and in the log. The fees are only created in the next fee run, with a preview. Only periods are included that a Clubwerk fee run marked without items and that nobody changed afterwards with “Set billed until for everyone”.

#### Set “billed until” for everyone

![Preview “billed until” with figures, notes and list.](bild: seite=mv-beitraege; klick=#bkPrev; ziel=#bkOut)

For switching from another program: if the fees up to a certain day were already billed or collected there (often called “booked until”), you enter that here for everyone at once. The next fee run then does not bill that time again. **No items** are created and existing items stay as they are – only the “billed until” date changes.

- **Billed until:** the end of the last fee year is suggested.
- **Fee types** and **Departments:** nothing ticked means all. Department add-on fees count too (including those of family members paid by the head of the family).
- **Also set back:** normally the date only moves forward. With this tick it is set exactly to the date, even where a later date is already billed. The next run then bills the time after it again – careful, otherwise members pay twice. It never goes back behind items Clubwerk itself has already billed.

**Preview** shows how many assignments of how many members change, from which date to which, who is skipped (already billed later, left the club, starts later, exempt, covered by the family, no fee) and how much a fee run up to the date will therefore no longer bill. Notes warn if the date is in the future or in the middle of a fee period. Open the lists or download them with **List as Excel**.

**Set …** opens the safety check: type **SETZEN** and confirm with your **own password**. If anything has changed since the preview, Clubwerk asks for a new preview. Only users with the right “Fee run, direct debits …” may do this.

**Previous “billed until” changes** lists every change. The latest one can be reversed with **Undo …** (with password) as long as no fee run has happened since; whatever someone has changed individually in the meantime stays. A fee run from **before** such a change can only be undone once the change has been undone. Every change appears in the log, in the members' history and in the change journal (Bookkeeping).

### “Direct debits” tab {#mv-einzug}

#### New collection

![The “New collection” card after “Check”.](bild: seite=mv-einzug; klick=#kPrev; ziel=#fBody > div:nth-child(1))

A collection combines the due items of each payer into **one direct debit**. Clubwerk separates first-time and recurring debits itself. You choose the **collection day**; the earliest day that respects the pre-notification period is suggested (a later one always works). **Check** shows what will be collected: payer, account, mandate, type (First/Recurring), items and amount. Tick boxes take single payers out. Red and yellow notes say what does not work: not a banking day, too early, payer without a valid mandate, items only due after the collection day. Payers with invoice or cash do not appear here. **Create collection** creates the collection and opens it.

#### Collections

![The list of collections.](bild: seite=mv-einzug; ziel=#fBody > div:nth-child(3))

The list shows date, status (created, booked, discarded), number of direct debits, total and whether the pre-notification has gone out. **Details** opens the collection with its three steps:

![A collection with the steps pre-notification, SEPA file and payment received.](bild: seite=mv-einzug; klick=[data-kopen="2"]; ziel=.mv-schritte)

Each step shows whether it is open or done and since when. The button that comes next is highlighted.

- **1. Pre-notification:** **Send by email** sends each payer amount, date, mandate reference and creditor ID; **Preview** lets you page through the emails first. For payers without an email there are **letters** as a PDF to print. If you have informed people another way, you can skip this step; Clubwerk only points it out.
- **2. SEPA file:** **Get SEPA file** downloads the file (pain.008.001.08), which you upload in online banking under “Bulk direct debit / upload SEPA file”. Afterwards the step shows when it was fetched. You can fetch it again at any time – but submit it to the bank only once.
- **Returned debit:** you record it per payer with a reason, a fee to pass on and, if you like, blocking the mandate right away. The items become open again, the fee is added as an item. After two returned debits the payer is no longer collected from; they then pay by bank transfer and get reminders.
- **3. Payment received:** after asking you, books all direct debits without a returned debit as paid. The step is locked until the collection day, because no money can have arrived before then. It is best to book only when nothing more comes back (usually after 1–2 weeks). Clubwerk reminds you on the overview.
- **Discard collection …** (at the very bottom, separate from the steps): only if the file was **not** submitted to the bank. The items become open again, and if you want the run is undone too.

Below that are the payers of the collection (name, email, items, amount) with the **Returned debit** button:

![The “Record returned debit” window.](bild: seite=mv-einzug; klick=[data-kopen]; klick2=[data-ret]; ziel=dialog)

#### Collect sales

![The “Collect sales” card.](bild: seite=mv-einzug; ziel=#fBody > div:nth-child(2))

Only with the Sales module. Collects the members' open sales accounts separately from the fees, at any time and in one flow up to the SEPA file. The window shows who pays by direct debit and who does not (with the reason and what you can do, e.g. collect cash). The accounts count as billed afterwards. The same route exists in Sales under “Billing”.

### “Open items” tab {#mv-posten}

![The filters “Open”, “Overdue”, “In collection”, “Paid” and “All” above the list.](bild: seite=mv-posten; klick=[data-f="ueber"]; ziel=.filterbar)

All claims and credits of the members with their status. At the top the chips **Open**, **Overdue**, **In collection**, **Paid** and **All** filter; on the right are the count and total. If there are open credits, “Open” shows claims, credits and what remains after offsetting; “Overdue” lists claims only. In the list: payer, position, due date, type (fee, sales, work hours, admission, returned debit, reminder fee, other), status and amount. A red status names the dunning level; “Reminder hold” shows a hold. The same list is on the payer's “Payment & family” tab (“Claims & payments” card).

![The “Record payment” window.](bild: seite=mv-posten; klick=[data-f="ueber"]; klick2=[data-cpay]; ziel=dialog)

- **Paid:** records a payment with amount, date and payment method (bank transfer, cash, direct debit, offset). If somebody pays less, it is a **part payment** and the rest stays open. If you cancel afterwards, only the rest is dropped.
- **Change:** change text, amount and due date; also **Cancel item …** and the **reminder hold** for this item.
- **Cancel** (for paid items): with a reason. For a fee you can have the period billed again in the next fee run. Because the club already has the money, you choose what happens to it: **not yet refunded** (stays as a credit and is offset in the next collection), **refunded in cash today** or **transferred back today**. The window names the amount and whether the cash box goes down. The payment received stays with its date and the refund is a separate booking dated today – earlier months do not change. For a part payment only the paid part is concerned.
- **+ Charge** (top right) creates a new item:

![The “Create claim” window.](bild: seite=mv-posten; klick=#cNew; ziel=dialog)

You choose the member and enter text, amount (with a minus sign for a credit), due date and type. For relatives the claim lands with the payer. Better book sales amounts to the account in Sales under “Billing”.

The **In collection** filter shows items in a submitted direct debit. There you tick them and book **Payment received** with the date of the credit. The bank statement matches incoming payments to the items (see the core guide).

### “Invoices & reminders” tab {#mv-mahnung}

![Invoices and reminders: who is due now.](bild: seite=mv-mahnung; ziel=#fBody)

The tab has four parts. At the top a box warns if the last bank statement is older than 7 days or bookings have not yet been matched to an item. Then read in the bank statement first, otherwise someone who has already paid gets a reminder.

#### Invoices

For payers with **invoice or cash** (and payers who are no longer collected from after two returned debits). Each payer shows number of items and amount in the list. “PDF” shows the invoice, **Send selected by email** sends it with the PDF, **Preview** shows the emails of the selected payers beforehand.

> Invoices, reminders and the pre-notification are sent in the background. A window shows the progress (“Sending emails … 12 of 80”) and at the end how many were sent, are waiting or failed – with the reason for each payer. You can close the window, sending continues, even after a restart. While it is running, a second click does not start a second dispatch.

Invoices and reminders carry a **QR code for the banking app** next to the bank details. Scanning it fills in payee, IBAN, amount and invoice number. Because the invoice number then appears unchanged in the payment reference, the bank statement assigns the payment with certainty.

#### Reminders – due now

The reminder run: Clubwerk shows who gets a letter now, with the **level per item** (e.g. payment reminder, 1st reminder, 2nd reminder), due date, number of items, open amount and fee. You keep the tick boxes and choose:

- **Send emails:** the letter goes as a PDF to everyone with an email address.
- **Preview:** shows the reminder emails of the selected payers one by one, with the PDF attached. Nothing is booked and no invoice number is assigned.
- **Letters as PDF:** one combined PDF for everyone without email. Afterwards Clubwerk asks whether the letters have been printed.

Only after sending (or after “Letters printed”) does Clubwerk book level and fee. If something changed in the meantime (e.g. a payment), that payer is skipped and named. Payers with a direct debit mandate are not sent reminders; their items go into the next collection.

#### Final reminder without payment

Whoever has reached the last level and whose deadline has passed is listed here. What happens then is for the board to decide; “Open” jumps to the member.

#### Reminder holds

All holds that are set with reason and date. “Lift” takes a hold back. They are set on the payer (“Payment & family” tab) or on a single item.

### “Bank statement” tab {#mv-kontoauszug}

The bank statement reads in the bank transactions and matches them to the open items, including returned debits. It belongs to the core of Clubwerk; its guide is there. Here the reminders and the items show whether the bank statement is up to date.

### “Settings” tab (Fees & payments) {#mv-zeinst}

#### Direct debit (SEPA)

![The “Direct debit (SEPA)” card.](bild: seite=mv-zeinst; ziel=[data-set="sepa"])

- **Name as payee** and the **club address** (you change it under Settings › Club).
- **Creditor ID:** the club gets it from the Bundesbank.
- **Mandate reference = prefix + no.:** the prefix is the start of every mandate reference; the member number follows.
- **Pre-notification (days before):** how early you announce the direct debit. The earliest collection day depends on it.
- **Direct debit payment reference:** template for the text on the member's bank statement (at most 140 characters). Placeholders: {Jahr} (year), {Posten} (the fee types without period, e.g. “Erwachsene, Tennis”), {Nr} (membership number), {Name}, {Verein} (club). Left empty, the default “Mitgliedsbeitrag {Jahr}: {Posten} · Mitgl.-Nr. {Nr}” applies. The template is used when a membership fee is part of the debit; the sales collection lists only the items.
- **Direct debit account:** one of the club accounts (Settings › Bank accounts); otherwise the default account.
- **Sales collection usually on:** day and month for collecting the sales accounts.
- **Returned debit fee:** the amount you pass on for a returned debit.

If the BIC is missing on the club account, Clubwerk points it out: that is allowed, but some banks require it.

#### Invoices

![The “Invoices” card.](bild: seite=mv-zeinst; ziel=[data-set="rechnung"])

An **additional text** appears on invoices and reminders, e.g. tax number or club register.

#### Reminders

![One reminder stage with name, days, fee and text.](bild: seite=mv-zeinst; ziel=#eLv > div:nth-child(1))

The **payment deadline** in the letters (days) and up to five **reminder stages**. For each stage: **Name**, **Days** (the first comes that many days after the due date, each further one that many days after the previous), **Fee** (charged once per letter) and the **text**. In the text Clubwerk replaces `{name}`, `{betrag}` (total open) and `{frist}`. “+ Stage” adds one, “Remove last stage” deletes the last one.

#### Transfer settings

As on the “Settings” tab under “Members”: save the settings as a file or read them into another installation.

## Tablet and app {#tablet-app}

![“My data” in the member app.](bild: app=mitglieder)

![The “Join” tab on the tablet.](bild: tablet=Join; hoehe=430)

**In the app** (“My data”, top right via the profile button under “My account”) every member sees their membership with fees and departments, the family, their payments with status (open, being debited, paid), address, contact and bank details. What is visible and what may be changed is set under “Settings”. The member can:

- **Change contact details.** The board confirms the change. A new email address is confirmed by the member with their PIN.
- **Report a change of name** (“My name has changed” in the “Contact” card), for example after marriage or divorce: new first and last name. The board confirms the change; until then the top shows “Being processed by the board: Change of name”. This applies to every member for themselves, family members included.
- **Give new bank details** on the phone with a signature as a new SEPA mandate. The board applies it.
- **Give or withdraw consents** (takes effect at once, with PIN).
- **Request the data access:** it arrives as a PDF by email.
- **Request a membership certificate** (card “Certificate for the health insurer”): choose the year (current or previous, as far as they were a member then) and add a note if they like, e.g. the name of the health insurer. The head of family can also request it for family members. The card shows whether it is with the board, ready (with “View”) or was declined (with the reason). When it is ready, a push notification arrives if the club has enabled it.
- **Pay by bank transfer:** Anyone who pays by invoice or cash, or has received a reminder, finds the button “Pay by transfer” under “Payments”. It shows a QR code for the banking app and the payee, IBAN, amount and payment reference to copy. Open items without an invoice number get one, so the bank statement recognises the payment. Members paying by direct debit do not see the button.
- **Cancel**, if allowed. The app names the earliest leaving date; Members can only cancel for themselves; as head of family also for their family members and for children they pay for. Adults they merely “pay for” cancel themselves (Clubwerk refuses it even if a request tries).

Signatures, cancellation and changes that concern money or email require the member's PIN.

![The “New bank details” window with the signature field.](bild: app=mitglieder; klick=#mdBank)

![The “Request certificate” sheet with year and note.](bild: app=mitglieder; klick=#mdCert)

![The “My name has changed” sheet with first and last name.](bild: app=mitglieder; klick=#mdName)

**Membership card:** When it is switched on, “My data” has the tabs **Membership** and **Card**. The card shows the club name, photo (only if released), “Last name, First name”, number, “Member since”, departments, age group, status, “valid until”, the QR code and a running clock with seconds. The clock and the moving shine show that it is not a screenshot. The card is stored on the phone: without a connection the “No connection” page shows the button **Show membership card**. In “For me” the line **Show membership card** leads straight to the card. Anyone who has left sees “Your membership ended on …” without a code; “Log out” deletes the card from the phone.

![The membership card in the app.](bild: app=mitglieder; klick=[data-tab="ausweis"])

**Checking cards:** With the “Check cards” switch the tab **Check** is added. Tap **Start camera** and hold the other phone’s QR code in front of it. The result is shown in large letters, with symbol and text: **Valid** (with photo, name, number, status, departments, “valid until”), **Expired**, **No longer a member**, **Card blocked** or **Invalid code**. If the photo matches the person, the card is valid. A membership number deliberately cannot be typed in. After many invalid codes checking is blocked for a while and the board gets a security warning. The camera only works if the app is opened via https (the club’s address).

![The “Check” tab in the app.](bild: app=mitglieder; klick=[data-tab="pruefen"])

**On the tablet** the “Join” tab appears if it is switched on. Interested people fill in the membership application themselves and sign with a finger, or enter the **code** from the admin area. For privacy reasons the tablet deletes everything after 4 minutes without input and 25 seconds after sending. Anyone who is already a member books on the tablet with their PIN as before; the PIN is reset by the admin area on the member.

**Online:** via the address of the member app (`/p/mitglieder/`) there is the same application for the phone, if “Online application” is switched on.

## Permissions {#rechte}

| Permission | What it allows |
|---|---|
| Members | See and change members, handle applications and change requests, sign membership certificates (not with “Own department(s) only”), plus fees & departments, statistics, settings, import, Excel, data access request, delete and anonymise |
| Tick box “Own department(s) only” (in the role) | Addition to “Members” for department heads: only their own department, only the “Members” and “Applications” tabs, on the member no “Payment & family” and “Account & mandate”, no import and Excel |
| Bank details | See and change bank details and SEPA mandate in full (otherwise the IBAN is masked) |
| Fees & collection | “Fees & payments” menu: fee run, direct debits, open items, invoices & reminders, settings, claims, reminder holds |
| Documents | “Documents” tab on the member: view and upload |
| Congratulations | “Congratulations” tab, ticking off and reminders |
| “Check cards” switch (Member app › member, area “My data”) | check other members’ cards with the camera in your own app – not a permission in the admin area |

## Working with other modules {#zusammenspiel}

- **Sales:** The members are the people in sales. With this module the account list (“Accounts & PINs”) is in Sales. The fee run can also debit sales accounts, “Collect sales” collects them by direct debit, and the item type “Sales” exists then. Someone who pays via a payer books on the tablet in the payer's name. Without the Sales module these choices disappear.
- **Duties & dates:** The fee run bills unworked work hours; the hours per fee type are set on the fee type.
- **Accounting:** Invoices to members appear here as an open item (payable by direct debit or bank transfer). When the item is paid or cancelled, Accounting takes over the status.
- **Courts:** Fees for courts and guests become claims and are collected like a fee. Positions from this module can determine permissions when booking courts.
- **Match play:** Birth year and gender come from here (for age groups).
- **Messages:** Recipients can be chosen by department, position or fee type.
- **Member app:** “My data”, the membership card (with the line “Show membership card” in “For me”) and the online application. The profile picture from “My account” appears on the card if the member ticks “Membership card”.
- **Bank statement and bank accounts (core):** Imported bank statements book items as paid and record returned debits. You choose the account for direct debits from the bank accounts.
- **Privacy (core):** The data access request collects the data of all modules. Anonymised members stay in the statistics, bookings continue under “Anonymous …”.
- **Setup and overview (core):** Setup guides you through the first steps. The overview warns about new applications, missing mandates, upcoming age brackets, members who left long ago and direct debits still to be booked as paid.
