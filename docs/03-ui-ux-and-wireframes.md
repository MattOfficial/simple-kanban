# 03 — UI/UX Architecture & Wireframes (Desktop & Mobile-First)

## 1. Solving the Mobile Pain Point (Why Trello Fails on Phones)

On Trello mobile, a 6–7 column Kanban board forces awkward **horizontal panning** combined with **vertical column scrolling** and **touch drag-and-drop collisions**. Trying to copy captions/hashtags on a phone often triggers text-editor mode and pops up the keyboard by accident.

### Our Adaptive Layout Solution

| Surface | Desktop (`>= 1024px`) | Mobile Phone (`< 768px`, `360–430px`) |
|---------|-----------------------|---------------------------------------|
| **Board Layout** | Classic multi-column horizontal Kanban with smooth `@dnd-kit` drag-and-drop | **ZERO horizontal board scrolling!** Uses a **Sticky Status Pill Bar** (1 active column at a time in a crisp vertical list) OR a **Grouped Vertical Accordion** toggle |
| **Moving Tickets** | Drag-and-drop across columns (or card status dropdown) | **No accidental finger drags:** each card shows a **`Status ▾` pill** that opens a thumb-friendly **Quick-Move Bottom Sheet** (2 taps to move anywhere!) |
| **Copying Text** | Quick-copy pills on card + Read-only copy blocks with `Copy` button in modal | **View-first Copy Mode:** tapping `Copy Caption` or `Copy Hashtags` copies immediately without opening keyboard edit mode |
| **Calendar View** | Month / Week Grid + **Unscheduled Backlog Sidebar** (drag cards onto days) | **7-Day Horizontal Date Strip + Vertical Day Agenda** + `+ Schedule` bottom sheet |
| **Navigation** | Left Workspace Sidebar + Top Filter/Sort Toolbar | **Compact Header + Bottom Tab Bar** (`Board`, `Calendar`, `+ New`, `My Queue`, `More`) |

---

## 2. Wireframe A — Desktop Classic Kanban Board (`>= 1024px`)

```
+---------------------------------------------------------------------------------------------------+
| [StudioBoard]  Group: [YT & Insta Studio v]   |  [Board] [Calendar] [List]   | [🔍 Search] [🔔3] [M] |
+--------------------+------------------------------------------------------------------------------+
| WORKSPACES         | Content Pipeline                            [+ Card] [⚙ Board Settings]     |
| • YT & Insta (act) |------------------------------------------------------------------------------|
| • Sponsor Deals    | Filter: [All] [Me] [@matru] [@insta_mgr] [Unassigned] | Label: [All v]       |
|                    | Sort: [Manual v] (Manual / Assignee A-Z / Me First / Scheduled Date)         |
| BOARDS             | Group By: (•) Status Column   ( ) Assigned User Swimlanes                    |
| > Content Pipeline |------------------------------------------------------------------------------|
|   Channel Ideas    |                                                                              |
|   Shorts Archive   | +------------------+  +------------------+  +------------------+  +--------+ |
|                    | | Ideas (4)    [+] |  | Editing (2)  [+] |  | Ready to Post (3)|  | Sched. | |
| QUICK VIEWS        | +------------------+  +------------------+  +------------------+  +--------+ |
| 📅 Calendar        | | [IG Reel]        |  | [YT Long]        |  | [🖼️ Cover Thumb] |  |        | |
| 👤 Assigned to Me  | | Desk Tour Hooks  |  | Next.js MCP App  |  | AI Workflow Reel |  | ...    | |
| 🤖 AI Activity     | | 🤖 GPT 6.2       |  |                  |  | 📅 Dec 4 · 6:00p |  |        | |
|                    | | ☑ 0/3  👤 @insta |  | ☑ 4/6  🔗 2      |  | ☑ 5/5  📎 2      |  |        | |
| SETTINGS           | | [📋 Hook] [📋Tag]|  | 👤 @matru        |  | [📋Cap] [📋Tags] |  |        | |
| 👥 Group & Members | +------------------+  +------------------+  +------------------+  +--------+ |
| 🤖 AI / MCP Keys   | | [YT Short]       |  |                  |  | [IG Carousel]    |  |        | |
| 💾 Storage (14%)   | | 3 AI Tools 2026  |  |                  |  | 5 Tools You Need |  |        | |
|                    | | 📅 Dec 8         |  |                  |  | 📅 Dec 5 · 11:00a|  |        | |
|                    | | 👤 Unassigned    |  |                  |  | 👤 @insta_mgr    |  |        | |
+--------------------+------------------------------------------------------------------------------+
```

### Desktop Group-By Modes & Custom Swimlanes (Requirements #7 & #9)
- **Empty Board State (Initial Start):** A fresh board starts with **0 columns and 0 swimlanes**, showing a clean prompt:
  - `[+ Create First Column]` · `[+ Add Swimlane]` · `[🤖 Let AI Configure Board (Copy MCP Setup)]`
- **Group By: `Custom Swimlanes`** (e.g., user-defined rows for `Instagram Reels`, `YouTube Long`, `YouTube Shorts` across your custom columns):
  - Displays collapsible horizontal swimlane rows intersecting your columns in a crisp 2D grid (and on Mobile, you can switch between Swimlane pills or Column pills!).
- **Group By: `Assigned User`** pivots the board/list into horizontal rows or sections:
  - **Row 1: `Insta Manager` (5 tickets)** -> sorted by Status or Scheduled Date
  - **Row 2: `Matru` (4 tickets)**
  - **Row 3: `🤖 GPT 6.2 (AI Queue)` (2 tickets)**
  - **Row 4: `Unassigned` (1 ticket)**
- In standard Column mode, **Sort: `Assignee (A–Z)`** or **`Me First`** sorts tickets inside every column cleanly by assigned user!

---

## 3. Wireframe B — Mobile Phone Experience (`360px – 430px`)

### B1. Single-Column Focus Mode (Default on Mobile — Zero Horizontal Board Scroll)

```
+---------------------------------------+
| [StudioBoard]  YT & Insta v  [🔍] [🔔] |
+---------------------------------------+
| [All] [👤 Me] [IG] [YT]  | Sort:User▾ |  <- Compact 1-row quick filters
+---------------------------------------+
| [Ready (3)] [Sched (4)] [Edit (2)] .. |  <- Sticky Status Pills (tap switches view)
+---------------------------------------+
|  READY TO POST (3)           [Stack≡] |  <- Optional toggle to Vertical Stack
|                                       |
| +-----------------------------------+ |
| | [IG Reel]  🤖 GPT 6.2   [Ready ▾] | |  <- Tap [Ready ▾] to Move Status!
| |                                   | |
| | AI Workflow Reel (Desk Setup)     | |
| | 📅 Dec 4 · 6:00 PM   👤 @insta_mgr| |
| | ☑ 5/5 Done           🖼️ 2 slides  | |
| |                                   | |
| | [📋 Copy Hook] [📋 Caption] [+Tag]| |  <- 1-tap copy right on card!
| +-----------------------------------+ |
|                                       |
| +-----------------------------------+ |
| | [IG Carousel]           [Ready ▾] | |
| |                                   | |
| | 5 Free AI Tools for Creators      | |
| | 📅 Dec 5 · 11:00 AM  👤 @insta_mgr| |
| | ☑ 3/4                📎 5 PNGs    | |
| |                                   | |
| | [📋 Caption]  [📋 Hashtags]       | |
| +-----------------------------------+ |
|                                       |
+---------------------------------------+
| [Board]  [Calendar]  [+New] [Mine][⚙] |  <- Sticky Thumb Bottom Navigation
+---------------------------------------+
```

### B2. Mobile Quick-Move Bottom Sheet (Replaces Fragile Touch Drag-and-Drop)
When tapping `[Ready ▾]` on any mobile card:

```
+---------------------------------------+
| Move "AI Workflow Reel" to:           |
|---------------------------------------|
| ( ) Ideas / Backlog              (4)  |
| ( ) Scripting / Outline          (2)  |
| ( ) Filming / Asset Prep         (1)  |
| ( ) Editing                      (2)  |
| (•) Ready to Post                (3)  |
| ( ) Scheduled                    (4)  |
| ( ) Published                    (9)  |
+---------------------------------------+
```
*Two thumb taps, zero accidental scrolling!*

---

## 4. Wireframe C — Card Detail & One-Click Copy Fields

### Desktop: Wide 2-Column Modal | Mobile: Full-Screen Sheet with Sticky Action Bar

```
+---------------------------------------------------------------------------------------------------+
| [IG Reel]  [Ready to Post ▾]     AI Workflow Reel (Desk Setup)         [🤖 Created by GPT 6.2] [✕] |
+--------------------------------------------------------------+------------------------------------+
|                                                              | DETAILS & METADATA                 |
| 📋 COPY-READY FIELDS               [Copy Caption+Tags] [+Add]|------------------------------------|
| +----------------------------------------------------------+ | Assignees:                         |
| | ON-SCREEN HOOK (48 chars)               [Edit] [📋 Copy] | | [👤 @insta_mgr] [+ Assign]         |
| | Wait until you see the 1-cable trick under this desk...  | |                                    |
| +----------------------------------------------------------+ | Labels:                            |
| +----------------------------------------------------------+ | [IG Reel] [Tech] [+]               |
| | CAPTION (214 / 2,200)                   [Edit] [📋 Copy] | |                                    |
| | Clean desk, faster edits. Here is the exact 3-step setup | | Scheduled Publish:                 |
| | I use every week to film 4K videos in half the time...   | | 📅 Fri, Dec 4, 2026 · 6:00 PM [✎]  |
| +----------------------------------------------------------+ |                                    |
| +----------------------------------------------------------+ | Priority: [High ▾]                 |
| | HASHTAGS (15 tags)                      [Edit] [✓ Copied]| |                                    |
| | #desksetup #techcreator #minimalsetup #filmmaking ...    | |------------------------------------|
| +----------------------------------------------------------+ | 🔗 LINKS                     [+Add]|
|                                                              | • [Drive] Raw 4K Clips   [📋] [↗]  |
| 📝 NOTES / DESCRIPTION                                [Edit] | • [IG] Reference Inspo   [📋] [↗]  |
| Film B-roll from top-down angle; export 1080x1920 60fps.     |                                    |
|                                                              |------------------------------------|
| ☑ CHECKLIST: Reel Publish QA (4/5 · 80%)              [+Add] | 💬 COMMENTS & ACTIVITY             |
| [x] Export 9:16 60fps MP4                                    | 🤖 GPT 6.2 · 2h ago                |
| [x] Generate cover frame 1080x1920                           | Drafted caption & 15 hashtags.     |
| [x] Verify audio levels (-14 LUFS)                           |                                    |
| [ ] Upload & paste caption in Instagram app                  | 👤 @matru · 1h ago                 |
|                                                              | Looks great, ready for Friday 6pm! |
| 📎 ATTACHMENTS (Supabase Storage)                  [+ Upload]| [Write a comment... (@mention)   ] |
| [🖼️ cover.png (1.2 MB)] [Set Cover] [⬇ Download] [🗑]        |                                    |
| [🖼️ slide-1.png (0.9 MB)]           [⬇ Download] [🗑]        |                                    |
+--------------------------------------------------------------+------------------------------------+
```

**Why this fixes the Trello Copy-Paste issue:**
- Every copy block renders in **Clean Read-Only Mode** by default. Clicking **`Copy`** triggers `navigator.clipboard.writeText(field.content)` cleanly with zero extra newlines or markdown formatting, and never triggers keyboard edit mode unless **`Edit`** is explicitly clicked.
- The **`⬇ Download`** button on attached PNGs/MP4s triggers direct file download via signed URL so the Instagram manager can save slides directly to their phone's Camera Roll in one tap.

---

## 5. Wireframe D — Calendar Scheduling View (Requirements #8 & #9)

### D1. Desktop Calendar View (Month / Week + Unscheduled Backlog Drawer)

```
+---------------------------------------------------------------------------------------------------+
| [Board] [Calendar (active)] [List]   |   <  December 2026  >  [Today]  |  [Month | Week]          |
| Filter: [All] [@matru] [@insta_mgr]  |   Platform: [All v]                                        |
+----------------------------------------------------+----------------------------------------------+
| MON     TUE     WED     THU     FRI     SAT   SUN  | UNSCHEDULED BACKLOG (Ready / Editing)        |
|----------------------------------------------------| Drag onto a day to schedule!                 |
|  30      1       2       3       4       5     6   |----------------------------------------------|
|       +-----+         +-----+ +-----+              | Filter: [Ready to Post v]                    |
|       |YT   |         |IG   | |IG   |              |                                              |
|       |MCP  |         |Reel | |Car. |              | +------------------------------------------+ |
|       |@mat |         |6:00p| |11:0a|              | | ⋮⋮ [YT Short] 3 AI Tools 2026              | |
|       |✓Pub |         |@inst| |@inst|              | |    Status: Ready to Post · 👤 @matru       | |
|       +-----+         +-----+ +-----+              | +------------------------------------------+ |
|----------------------------------------------------| +------------------------------------------+ |
|  7       8       9      10      11      12    13   | | ⋮⋮ [IG Reel] Behind the Scenes Studio      | |
|       +-----+                 +-----+              | |    Status: Editing · 👤 @insta_mgr         | |
|       |YT   |                 |YT   |              | +------------------------------------------+ |
|       |Shrt |                 |Long |              |                                              |
|       |@mat |                 |@mat |              |                                              |
|       +-----+                 +-----+              | 💡 Tip: Drag any card onto the calendar,     |
|                                                    | or click [+] on any date cell.               |
+----------------------------------------------------+----------------------------------------------+
```

### D2. Mobile Calendar View (7-Day Strip + Vertical Day Agenda)

```
+---------------------------------------+
| Calendar      < Dec 2026 >    [Today] |
+---------------------------------------+
| [All] [👤 Me] [@insta_mgr]            |
+---------------------------------------+
|  M 30  T 1   W 2   T 3  [F 4] S 5  S6 |  <- Tap date (dots show scheduled count)
|                     •     ••   •      |
+---------------------------------------+
| FRIDAY, DEC 4                  [+ Add]|
| +-----------------------------------+ |
| | 6:00 PM · [IG Reel]   [Ready ▾]   | |
| | AI Workflow Reel (Desk Setup)     | |
| | 👤 @insta_mgr · ☑ 5/5             | |
| | [📋 Caption] [📋 Tags] [📅 Move]  | |  <- Reschedule date/time in 1 tap
| +-----------------------------------+ |
|                                       |
| SATURDAY, DEC 5                [+ Add]|
| +-----------------------------------+ |
| | 11:00 AM · [IG Carousel] [Ready ▾]| |
| | 5 Free AI Tools for Creators      | |
| | 👤 @insta_mgr · ☑ 3/4             | |
| +-----------------------------------+ |
|                                       |
| UNSCHEDULED & READY TO POST (2)       |
| +-----------------------------------+ |
| | [YT Short] 3 AI Tools   [📅 Pick] | |  <- Pick date right from mobile!
| +-----------------------------------+ |
+---------------------------------------+
| [Board]  [Calendar]  [+New] [Mine][⚙] |
+---------------------------------------+
```

---

## 6. Wireframe E — Login, Groups & Settings

- **Login Screen:** Clean centered card with `Email` + `Password` (no public signup link; users are added in Supabase backend).
- **Group Switcher & Management:**
  - Create a new Group (`+ New Group`)
  - View members (`Matru` Owner, `Insta Manager` Member) & add existing users by email
- **Board Customizer:**
  - Add/rename/recolor columns, edit Labels, configure **Card Templates** (default checklists & copy fields per template)
- **AI Agents, Notifications & Storage Panel:**
  - **Storage Gauge:** `142 MB / 1,024 MB used` (with quick link to large attachments on Published cards)
  - **Notifications:** Connect personal/group **Telegram Bot** (`t.me/YourBot?start=...` or Chat ID) and toggle **Gmail SMTP** email alerts alongside always-on In-App alerts.
  - **AI Agent Identities & Tokens:** Create named agents (`GPT 6.2`), assign tickets to them, copy Remote MCP URL / OpenAPI URL / `/llms.txt`.
