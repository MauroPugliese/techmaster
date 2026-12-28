# SMaRT User Guide

**SMaRT** (System for Operations, Maintenance, and Resource Tracking) runs the daily work of a flight-simulation test centre: test devices and their shifts, maintenance, spare parts, the technicians' roster, tasks and documentation.

1. [Getting access](#1-getting-access)
2. [Words used in SMaRT](#2-words-used-in-smart)
3. [Tools available on every page](#3-tools-available-on-every-page)
4. [Pages](#4-pages)
5. [Reports and exports](#5-reports-and-exports)
6. [Who can do what](#6-who-can-do-what)
7. [Frequent questions](#7-frequent-questions)

---

## 1. Getting access

**Create an account.** On the sign-in page choose **Create account**. The account stays disabled until an administrator activates it; before that, sign-in is refused. New accounts are read-only: ask the administrator for a different role if you need to edit. If the link is missing, registration is turned off and the administrator creates the account for you.

**Activate an account (administrators).** You receive a notification for each request. Open **Admin Settings → Users**, find the account marked **To activate**, press **Activate** and choose the right role.

**Your profile.** Click your name at the bottom of the side menu to change your details and password, and to see the devices signed in to your account. You can sign them all out from there. The normal sign-out only closes the session on the device you are using.

---

## 2. Words used in SMaRT

| Word | Meaning |
|---|---|
| **Test device** | Any device in the test lab. There are three classes: **Test Places** (TP), **IOS Consoles** and **Proc. Devices** (PD). |
| **Daily sheet** | The page of one day for one class of devices. It is divided into shifts (SHIFT 1, SHIFT 2 and so on). |
| **Shift entry** | What one device did during one shift: status, times, test program, test leader, crew and notes. |
| **In Use** | The device was used for testing. |
| **Ready** | The device was available but not used. |
| **NA** | The device was offline. |

**How hours are counted**

- **Actual testing hours** are the hours of **In Use** entries only. Ready hours never count as actual hours.
- **Scheduled hours** are the hours planned for the device on that day.
- **Utilization** is actual hours divided by scheduled hours.
- A shift that passes midnight belongs to the day it started.

Every page, chart and export uses these same rules.

---

## 3. Tools available on every page

- **Search (`Ctrl+K`)** finds devices, test shifts, work orders, assets, spare parts, tasks and wiki articles. A test shift can be found by program, test leader, crew, notes or device; opening it shows that day in the Shift Log.
- **Date filter**, in the header: all time, today, last 7, 30 or 90 days, this year, or your own range. The choice follows you from page to page. It appears only on pages that use it.
- **Export** opens a preview of the report for what you are looking at. See [Reports and exports](#5-reports-and-exports).
- **Notifications** (bell icon) arrive live: tasks assigned to you, mentions, grounded devices, spare parts running low, accounts to activate.
- **Compact view** shows more rows on the screen.
- **Keyboard:** press `?` for the list. `G` followed by a letter opens a page: `D` Dashboard, `S` Test Environment, `O` Test Schedule, `M` Maintenance, `T` Tasks, `A` Analytics, `W` Wiki.

---

## 4. Pages

### Dashboard

The state of the centre right now: testing hours of the day, readiness of each device, urgent items (overdue tasks, critical maintenance, parts below the reorder level) and who is on duty. **Quick Create** opens the most common forms, including **Log Test Shift**.

### Test Environment

Where the daily sheets are filled in.

1. Choose the device class and the day.
2. Choose the shift, or add a custom one.
3. For each device set the status, start and end time, test program and test leader. Changes are saved as you type.
4. **Bulk Times** and **Bulk Program** fill in many devices at once.
5. When the shift is over, a manager presses **Lock Shift**. A locked shift cannot be edited until a manager unlocks it.

Also on this page:

- **Import Excel** reads the weekly test place schedule (Excel or CSV) and fills in the planned programs. Locked shifts are never changed.
- **Log Fault WO**, on a device that is NA, opens a corrective work order already linked to it.
- **MNT** shows the maintenance history of a device.

### Test Schedule

The same shifts seen as a day plan:

- **Overview**: a 24-hour timeline with one row per device. It shows testing, ready, offline and maintenance periods.
- **Shift Log**: the list of entries of the day, with search and filters. Press **Edit** to correct one.
- **Log Shift Entry** adds an entry without opening the daily sheet.

### Shifts

The roster of the technicians, by week or by month.

- Managers assign standard shifts, custom hours, overtime and leave, for one day or a whole period, and can copy the previous week.
- **Check In** and **Check Out** record attendance.
- The **Handover Log** passes information to the next shift, which confirms that it has read it.
- A warning appears when test shifts have no technician on duty.

### Test Devices

The register of the devices: status, power-on hours, testing hours and replaced components. Open a device to see its configuration, subsystems and history, or to record a **replaced part** with its old and new serial number. If the part comes from the warehouse, SMaRT can take it from stock.

### Maintenance

- **Work Orders**: preventive, corrective, predictive, upgrade and inspection work, with severity (Minor, Degraded, AOG), cost, downtime, parts used and MEL deferral dates. Parts can be taken from stock when you save.
- **Assets Registry**: other equipment of the centre, with location, status and warranty.
- **QTG Compliance**: qualification tests and their results.

### Planned Maintenance

Recurring checks every so many days, weeks or months. Pick a day in the calendar and tick off what has been done. Changing one occurrence does not change the series. **Checklist** and **Daily report** prepare the two forms of the chosen day.

### Warehouse

Spare parts with quantity, reorder point, location, supplier and serviceability. Each change of quantity is a movement (in, out, transfer, adjustment or return), so the history of a part is always complete. Items below the reorder point are highlighted and can create a restock task.

### Tasks

Tasks as a board, a list or lanes by person or priority, with subtasks, comments, `@mentions`, estimated and actual hours, and optional repetition. When a repeating task is completed, the next one is created. **Private** tasks are visible only to the chosen person or team.

### Analytics & Reports

Trends for the selected period: testing hours by device class, maintenance cost and downtime, stock, attendance and task completion. **Reports Center** lists every report by subject. **Test Devices Analytics** goes into the detail of each device.

### Wiki & Docs

Procedures and manuals, organised by category and tag. The editor supports tables, checklists, code and diagrams. An article is a draft, in review, published or archived; people with the read-only role see published articles only.

### Admin Settings (administrators only)

| Group | Pages |
|---|---|
| **Platform** | System Overview, Audit Logs |
| **Users & Access** | Users (create, activate, change role, reset password), Roles & Permissions, Section Access |
| **Catalogs & Lookups** | Shift Types, Asset Categories, Item Categories, Wiki Categories, Locations |
| **Customization** | Schema & UI: visible columns, their order and names |

**Section Access** hides pages for everyone, for a role or for one person. The most specific rule wins, and a hidden page is also refused by the server.

---

## 5. Reports and exports

Every report uses the official CAE template. Most have a cover, contents, a summary, key figures and details; the daily forms are one or two pages to print and sign. You always see a report before you save it.

1. Press **Export** on a page, or choose a report in the **Reports Center**. The filters of the page are already applied.
2. Check the pages in the preview. Change the period or the filters, or untick the **pages to include** that you do not need: the preview updates by itself.
3. Choose the format and save the file.

| Format | Use it to |
|---|---|
| **PDF** | Send or print the report exactly as in the preview |
| **Word** | Edit the text before sending. The charts can be edited too |
| **Excel** | Work on the data: one simple table per sheet, without cover or charts |

A report contains only what you are allowed to see on the pages.

---

## 6. Who can do what

| Area | Admin | Manager | Tech | Viewer |
|---|:---:|:---:|:---:|:---:|
| Daily sheets and test shifts | Edit, lock, delete | Edit, lock, delete | Edit | View |
| Test devices | Add, edit, delete | Add, edit, delete | Edit | View |
| Maintenance and planned maintenance | Edit, delete | Edit, delete | Create, edit | View |
| Warehouse | Edit, delete | Edit, delete | Create, edit, move stock | View |
| Roster | Edit | Edit | Check in and out, handovers | View |
| Tasks | Edit | Edit | Edit | View |
| Wiki | Edit, pin, delete | Edit, pin, delete | Create, edit | Published articles |
| Analytics and exports | Yes | Yes | Yes | Yes |
| Admin Settings | Yes | No | No | No |

These are the defaults. **Section Access** can hide whole pages.

---

## 7. Frequent questions

**A table is empty.** Look at the date filter in the header and choose **All time**.

**I cannot edit a shift entry.** The shift is probably locked: ask a manager to unlock it. If every page is read-only, your role is Viewer.

**The actual hours look too low.** Only **In Use** entries count. Check that the entries have that status and both times.

**I registered but cannot sign in.** The account is still waiting for an administrator to activate it.

**SMaRT asks me to change the password.** Your account still uses the default one, which is public. Everything else opens after the change.
