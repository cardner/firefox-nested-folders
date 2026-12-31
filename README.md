# Nested Folders for Firefox

Arc- and Zen-style folders for Firefox's own vertical tabs:

- **Folders inside folders.** Name a tab group `Work / Design` and it shows as
  **Design** inside **Work**.
- **Tabs that act like saved pages.** Rename them, see when you've browsed away
  from where they started, and click to go back. Open a saved page again from
  a new tab and you're taken to its tab, with its folder opened.
- **Live folders** that fill themselves with your open GitHub pull requests
  or Jira issues.
- **Upcoming meetings from Google Calendar** under your pinned tabs, with a
  **Join** button that opens Zoom in its app.
- **Folders and pinned tabs on all your devices,** through Firefox Sync.
- **A Zen-style look:** a floating, rounded page, folder icons and smooth
  open-and-close animations. It works with Firefox themes: a theme's colours
  and header image show behind the folders and tabs.

Firefox's sidebar stays in place. The add-on changes how folders are drawn and
ordered, and nothing else.

![Firefox's vertical tabs with a Projects folder holding an Ideas subfolder, and a GitHub folder holding a live Pull Requests folder](docs/screenshot.png)

## What you need

- **Firefox Developer Edition or Firefox Nightly**, version 139 or newer.
  It was built and tested on Developer Edition 163 on macOS.
- **It won't run on regular Firefox or Firefox ESR.** To change the sidebar,
  part of the add-on runs with full access to the browser. Mozilla doesn't sign
  add-ons like that, and regular Firefox only runs signed add-ons.

## Install

It takes about five minutes.

1. **Download** `nested-folders-<version>.xpi` from the
   [Releases](../../releases) page, or get the file from whoever shared it with
   you.

2. **Let Developer Edition run it.** Type `about:config` in the address bar and
   accept the warning. Search for each of these settings and double-click it to
   change it:

   | Setting                          | Change it to | Why |
   | -------------------------------- | ------------ | --- |
   | `xpinstall.signatures.required`  | `false`      | Allows add-ons Mozilla hasn't signed. |
   | `extensions.experiments.enabled` | `true`       | Allows the part that changes the sidebar. |

3. **Install it.** Open `about:addons`, click the gear button ⚙︎, and choose
   **Install Add-on From File…**. Pick the `.xpi` file and click **Add**.
   Firefox points out that the add-on isn't verified. That's expected, because
   it isn't signed by Mozilla.

4. **Turn on vertical tabs.** A **Set up Nested Folders** tab opens. Click
   **Turn on** next to **Vertical tabs**. When it says **On**, you're done. To
   open this page again later, use the link at the top of the add-on's
   settings.

5. **Make a folder.** Right-click a tab and choose **Add Tab to New Group**.
   Name it `Projects / Ideas`. A **Projects** folder appears with **Ideas**
   inside it.

## Using it

### Folders

- **A folder is a tab group, and its name is its path.** `Work / Design` puts
  **Design** inside **Work**. You can nest as deep as you like, for example
  `Projects / Alpha / Docs`.
- **Parent folders are made for you.** If you name a group `Projects / Alpha`,
  a **Projects** folder appears even if you never made one.
- **To move a folder, rename it.** Right-click the folder, choose **Edit**, and
  change its path. The editor shows the full path, while the sidebar shows only
  the last part.
- **Click a folder's name or icon to open or close it.** Closing a folder also
  hides the folders inside it. The tab you're on stays visible.
- **Folders stay above your loose tabs.** You can drag folders to reorder the
  ones at the same level.
- **Live folders stay at the bottom** of the folder list, below your own
  folders, whenever you add or drag a folder. So does a parent that holds only
  live folders, and a `GitHub` or `Jira` folder with a live folder in it, even
  if you've added tabs or other folders to it. A live folder inside any other
  folder that has its own tabs goes to the bottom of that folder.
- **Making a subfolder:** right-click a tab inside a folder and choose
  **Move to New Subfolder**.
- **Moving a tab into a folder:** right-click it and choose
  **Add Tab to Group**. The menu lists every folder by its full path.
- **Giving a folder its own icon:** right-click the folder and choose
  **Change Icon…**, then pick one of about 130 icons. The icon takes the
  folder's colour and stays with the folder when you rename or move it. To go
  back to the plain folder, choose **Folder (default)** or press **Reset** on
  the settings page. Icons are part of the Zen-style look. Live folders keep
  their pull-request or ticket icon. A folder named `GitHub` or `Jira` gets
  that service's logo unless you pick another icon.

### Tabs inside folders

- **Rename a tab:** double-click its title, or right-click it and choose
  **Rename Tab…**. Press Enter to save or Escape to cancel. To get the page's
  own title back, clear the name.
- **Go back to where it started:** a tab remembers the page it had when it went
  into the folder. When you browse away from that page, a faint **/** appears
  before its title. Click the tab's icon, which turns into a back arrow when you
  point at it, to go back. You can turn this off in the settings.
- **Keep the new page instead:** right-click the tab and choose
  **Make This the Original Page**.
- **⌘W closes the folder, not the tab.** Use Ctrl+W on Windows and Linux. To
  really close a tab in a folder, click its × or right-click it and choose
  **Close Tab**. Tabs outside folders close as usual. You can turn this off in
  the settings.
- **New tabs open below the folders.** When you're on a tab in a folder, a link
  you open in a new tab, or a blank new tab, goes to the first spot under the
  folders, not into the folder. Duplicating a tab keeps the copy in the folder.
- **Dragging a tab out of its folder** makes it an ordinary tab again, and it
  forgets its name and original page.
- **Opening a page that's already in a folder** takes you to its tab. In a new
  tab, type or pick an address in the address bar, and if a tab in a folder is
  on that page, or was saved with it, you go to that tab instead: its folder
  and the folders around it open, and the empty new tab closes. If the tab had
  browsed away, it goes back to its original page. The match ignores
  `#section` parts, trailing slashes, `www.` and http vs https.
  - Typing part of a folder tab's name, title or address also lists it near
    the top of the address bar, with its folder beside it. Pick it to go there.
  - To open a second copy anyway, press **Option+Enter** (Alt+Enter on Windows
    and Linux).
  - Typing over a page you're already on still goes there as usual, and links
    or pages that other add-ons open are left alone. You can turn this off in
    the settings.

Names and original pages survive restarts when Firefox reopens your tabs: turn
on **Open previous windows and tabs** in Firefox's settings, or use the button
on the setup page. Without it, Firefox drops all your tabs when it quits. Folder
sync then brings back only folder tabs, with their names and original pages,
and pinned tabs.

### Settings

Open `about:addons`, click **Nested Folders**, then **Options**. Under
**Folders and tabs** you can:

- **Turn off "⌘W closes the folder instead of the tab"** to get Firefox's
  normal ⌘W back.
- **Turn off "Mark tabs that leave their original page"** to hide the faint
  **/** and make clicking a tab's icon just select it. Original pages are still
  remembered, so turning it back on picks up where it left off.
- **Turn off "Go to a page's folder tab instead of opening it again"** to
  have the address bar always open pages where you ask.
- **Turn off "Use the Zen-style look"** to keep the folders in Firefox's own
  style.
- **Turn off "Use my Firefox theme's colours"** to keep the Zen grey even
  with a theme on. With it on (the default), a theme you pick in
  **Settings → Extensions & Themes** shows through: its frame colour, header
  image, selected tab and address bar colours. The System, Light and Dark
  themes always use the Zen grey, in light or dark.
- **Set "Folder animation"** to Off, Fast, Normal or Slow.

Under **Folder icons** you'll find every folder with its icon; press
**Change** to pick a new one, with a search box. Changes apply at once, with
no restart. The same page has the live folder settings, and a link back to the
setup checklist.

### Upcoming meetings from Google Calendar

When Google Calendar reminds you of a meeting, it shows under your pinned
tabs with a countdown, and stays until the meeting ends. If the meeting has a
Zoom or Google Meet link, a **Join** button opens it: Zoom in its desktop app
if it's installed (Firefox asks the first time whether to open Zoom), Meet in
a new tab. Click the meeting's name to go to your Calendar tab, or × to hide
it.

To set it up:

1. Open the settings and, under **Meetings**, turn on **Show upcoming meetings
   from Google Calendar**. Firefox asks for access to calendar.google.com.
2. Open Google Calendar in a tab and pin it (right-click the tab, **Pin
   Tab**).
3. In Calendar's settings, under **Notification settings**, choose **Desktop
   notifications**, and allow notifications when Firefox asks.

How it works, and its limits:

- **It uses Calendar's own reminders.** A meeting shows when Calendar would
  remind you, so set reminders in Calendar the way you want them. A reminder
  set more than an hour ahead shows from 15 minutes before.
- **The Calendar tab has to be open.** Calendar works out reminders in its
  page. The add-on keeps a pinned Calendar tab loaded: Firefox is told never to
  unload it to save memory, and if it's unloaded anyway it's loaded again in
  the background.
- **If reminders stop,** because the Calendar tab stopped responding or Google
  signed you out, a **Reminders paused** row appears with a button to reload
  the tab or sign in. The settings page shows the same status.
- **The meeting's details come from the reminder:** its title, its time range
  and the first Zoom or Meet link in its location. Ends are read from times
  like "10:15pm – 10:30pm" or "22:15 – 22:30"; if that fails, a meeting is
  shown for 30 minutes.
- **It depends on how Google Calendar's page shows reminders.** If Google
  changes that, meetings stop appearing, and nothing else is affected.

### Live folders

A live folder fills itself with your open GitHub pull requests or Jira issues
and keeps the list current.

- **Starter folder:** the add-on adds one, `GitHub / Pull Requests`. It shows
  pull requests waiting for your review and ones you opened, and refreshes every
  30 minutes.
- **No token needed:** it uses your github.com sign-in in this browser. If
  you're not signed in, its icon turns red. The settings page says why and links
  to the sign-in page.
- **How tabs come and go:**
  - New pull requests open as tabs that don't load until you click them.
  - Merged and closed ones are removed, except the tab you're looking at.
  - A tab you close stays closed.
- **Changing it:** open `about:addons`, then **Nested Folders**, then
  **Options**. For each live folder you can set its name and colour, and choose
  which pull requests it shows. You can also hide repositories, add GitHub
  search terms like `org:my-org`, and pick how often it refreshes. You can add
  more live folders, or remove them.
- **Removing it:** if you don't use GitHub, remove the starter folder in the
  settings. Closing the group in the sidebar only brings it back.
- **Renaming:** rename a live folder in the settings, not in Firefox's group
  editor.

**Jira folders** work the same way, with your Jira issues:

- **Adding one:** on the settings page, press **Add Jira folder** and enter
  your Jira site, like `yourco.atlassian.net`. Pasting any Jira link works
  too.
- **No token needed:** it uses your Jira sign-in in this browser. If you're
  signed out, its icon turns red and the settings page links to your site.
- **What it shows:** open issues (anything not in a Done status) assigned to
  you, reported by you or watched by you, as you choose, newest change first.
  **Only in open sprints** narrows that to your boards' current sprints. Add
  your own JQL, like `project = ENG`, or paste a saved filter's link to show
  that filter. Your JQL can have its own `ORDER BY`.
- **Tabs:** each issue opens at `https://yoursite/browse/KEY-123`, titled with
  its key and summary. An issue moved to Done is removed.
- **Works with Jira Cloud** (`atlassian.net`), and with Jira Server and Data
  Center on your own address.
- **Its icon is a ticket,** not Jira's logo.

### Syncing folders between devices

Firefox Sync doesn't sync open tabs or tab groups: other devices only list
them. So the add-on keeps your folders and pinned tabs in a bookmark folder,
which Sync carries everywhere.

**To set it up:**

1. On each device, sign in to the same Firefox account. In Firefox's settings,
   under **Sync**, make sure **Bookmarks** and **Add-ons** are ticked.
2. On one device, open the add-on's settings and tick **Sync folders and
   pinned tabs between devices with Firefox Sync** under **Sync**. Firefox asks for access to your
   bookmarks.
3. Give Sync a minute (or choose **Sync Now** from your account menu), then do
   the same on your other devices. Their folders merge with the first one's:
   the same page in the same folder counts once.

**What syncs:**

- Folders and subfolders, the tabs in them and their order, each tab's name
  and original page.
- Pinned tabs and their order, each saved with the page you pinned it at. They
  are kept in **Pinned Tabs** inside the **Nested Folders** bookmark folder.
- Folder colours, folder icons and the settings on the settings page, if
  **Add-ons** is ticked in Sync.
- Tabs from another device open unloaded in their folder or among your pinned
  tabs, so they cost almost nothing until you click them.

**What stays on each device:** live folders (each device makes its own),
which folders are open, pages a tab has browsed to since it was saved, and
loose tabs. Meetings and the sync setting itself are also set per
device.

**How it behaves:**

- Closing a folder tab or pinned tab, taking a tab out of its folder, or
  unpinning it removes it on your other devices. Pinning a folder tab moves it
  to your pinned tabs everywhere.
- To change the page a pinned tab syncs, unpin it and pin it again on the page
  you want.
- Closing a whole window doesn't remove its tabs: its folders and pinned tabs
  open again in another window, so you can't lose them by closing a window.
- If another device removes the tab you're looking at, it's taken out of its
  folder here instead of closed.
- If the **Nested Folders** bookmark folder is deleted, or most of it vanishes
  at once, the add-on rebuilds it from your folders rather than closing tabs.
- You can also look at your folders in the Library window (**Bookmarks →
  Manage Bookmarks**, under **Other Bookmarks**). Edits made there apply to
  your folders, like edits from another device.
- Turning sync off leaves the bookmarks where they are. Turning it on again
  matches tabs to them by folder and page.

## Updating

How you get updates depends on how the add-on was shared with you:

- **From a GitHub release that turned on updates:** Firefox checks for new
  versions about once a day and installs them by itself. To check now, open
  `about:addons`, click the gear ⚙︎, and choose **Check for Updates**.
- **From a file someone sent you:** install the new `.xpi` the same way as the
  first one. Your folders, names and settings are kept.

The **Updates** section of the add-on's settings says which kind you have.

## Privacy

- **Live folders talk only to github.com and your Jira site.** They load your
  pull requests or issues with your existing sign-in. The add-on refuses
  requests to any other address: for Jira, only the sites you entered for a
  Jira folder, only Jira's `/rest/api/` addresses there, and only to read.
  Remove all live folders and it contacts neither.
- **Meetings stay in Firefox.** With meetings turned on, the add-on reads the
  reminders Google Calendar shows in its tab. It doesn't contact Google
  itself, and meetings are kept only until they end.
- **Update checks:** if your copy has automatic updates, Firefox also checks
  the release page for a newer version.
- **Folder sync uses only Firefox Sync.** With it on, folder names, tab names
  and addresses are saved as bookmarks, and colours, icons and settings in the
  add-on's synced storage. Firefox Sync encrypts both before they leave your
  computer. The add-on reads and changes only its own **Nested Folders**
  bookmark folder.
- **Nothing else leaves your computer.** Without sync, folder names, tab names
  and settings stay in your Firefox profile.
- **Why it needs full access:** the part that changes the sidebar runs with
  full access to the browser. That's why it's unsigned and needs the
  experiments setting. The code is all in this folder:
  `experiment/parent.js` is the privileged part.

## Troubleshooting

- **Meetings don't show up.** Check the **Meetings** status on the settings
  page. Calendar must be open in a tab, with **Desktop notifications** chosen
  in its settings and notifications allowed for calendar.google.com in
  Firefox (click the icon at the left of the address bar on the Calendar tab).
  Reload the Calendar tab once after turning meetings on if it was already
  open and still nothing appears.
- **Folder tabs don't show up in the address bar's list.** That part hooks into
  Firefox's address bar, which changes between versions. If a Firefox update
  moves it, the rows are left out (the Browser Console shows "folder tabs won't
  show in the address bar"), but opening a saved page still takes you to its
  tab.
- **"This add-on could not be installed because it has not been verified."**
  `xpinstall.signatures.required` is still `true`, or you're using regular
  Firefox rather than Developer Edition or Nightly.
- **It installed, but folders aren't nested and there's no new look.**
  `extensions.experiments.enabled` is still `false`. The setup page says so
  too. Change it, then turn the add-on off and on again in `about:addons`.
- **Tabs are gone after quitting or upgrading Firefox.** Turn on **Open
  previous windows and tabs**, either from the setup page or in Firefox's
  settings under **General › Startup**. Clearing history when Firefox closes
  also drops your tabs.
- **Folders aren't indented.** Turn on vertical tabs, either from the setup
  page or in Settings → General → Browser Layout. Also widen the sidebar:
  folders only show nested when it's expanded, not as a strip of icons.
- **The look is half-applied or doubled.** You may have an old
  `userChrome.css` from an earlier version of this look in your profile's
  `chrome` folder. Delete it and restart Firefox. To find the profile folder,
  open `about:support` and look under **Profile Folder**.
- **Folders don't reach my other device.** Check the **Sync** status on the
  settings page on both devices. Each must be signed in to the same Firefox
  account with **Bookmarks** ticked, and have sync turned on in the add-on.
  Firefox Sync runs every few minutes; **Sync Now** in the account menu runs it
  at once.
- **A live folder's icon is red.** The settings page says why. Usually you need
  to sign in to github.com or your Jira site in this browser, then press
  **Refresh now**. For Jira, check the site address, and that your JQL works
  in Jira's own issue search. **Only in open sprints** needs Jira Software
  (boards and sprints).
- **It stopped working after a Firefox update.** The add-on uses parts of
  Firefox that can change between versions. Check for a newer release.

## Turning it off or removing it

Open `about:addons`, find **Nested Folders**, and turn it off or click
**Remove**. The look and the extra menu items go away at once:

- Folders that only held subfolders disappear.
- Their subfolders stay as ordinary tab groups, named with the full path, like
  `Work / Design`.
- Tabs show their page titles again.

Vertical tabs stay on. To turn them off, go to Settings → General → Browser
Layout. You can also reset the `about:config` settings from the table above.

## For developers

### Building

You need macOS or Linux, with `zip` and `shasum`.

```bash
bash build.sh
```

This makes a build for your own computer at `dist/nested-folders.xpi`. Install
it once. After that, every `bash build.sh` is picked up by the installed copy
within a minute, with no restart.

**Don't share these builds.** Each one records its file path on your computer,
which includes your user name.

```bash
bash build.sh release
```

This makes a build to share at `dist/release/nested-folders-<version>.xpi`.
It uses the plain version from `manifest.json` and contains nothing about your
computer.

### Checks

Every pull request, and every push to `main`, runs
`.github/workflows/check.yml`. It fails if:

- a script or JSON file doesn't parse;
- the manifest, a page or a script refers to a file that doesn't exist;
- `experiment/schema.json` and `experiment/parent.js` don't list the same
  functions and events (either way, the add-on wouldn't start);
- the release package is missing a file, usually a new one not added to
  `FILES` in `build.sh`.

It warns, without failing, when a pull request changes the add-on but not its
version, since Firefox only updates to a higher version. It also runs
Mozilla's `web-ext lint` for advice. That never fails the check, because it
also flags the privileged experiment, which is on purpose.

Run the same checks before you push (you need Node.js):

```bash
node tools/check.mjs && bash build.sh release && node tools/check.mjs --package
```

To stop failing pull requests from being merged, open the repository's
**Settings → Rules → Rulesets** on GitHub (or **Branches** on older
settings pages), protect `main`, and require the **check** status check.

The checks don't run Firefox, so they can't tell whether a Firefox update has
broken the add-on. Try a build in Firefox before releasing.

### Sharing on GitHub with automatic updates

A GitHub Action (`.github/workflows/release.yml`) builds and publishes each
release for you.

**Once:** push this folder to a public GitHub repository. Firefox downloads
updates without signing in, so a private repository won't work. The action
warns you if the repository is private.

**For each release:**

1. Raise `"version"` in `manifest.json`, for example to `0.7.0`, and commit
   it.
2. Tag that commit with the same version and push the tag:

   ```bash
   git tag v0.7.0
   ```

   ```bash
   git push origin v0.7.0
   ```

The action checks that the tag matches `manifest.json`. It then builds the
package with your repository's update address and creates a release with two
files: the `.xpi` and `updates.json`. If you already made a release for that
tag on github.com, it adds the two files to that one instead. Publish it
rather than leaving it as a draft, or Firefox won't see it. Follow the action
in the repository's **Actions** tab.

Point people at the repository's Releases page for their first install. From
then on, Firefox checks
`https://github.com/<owner>/<repo>/releases/latest/download/updates.json`
about once a day and installs each new release by itself. Pre-releases and
drafts are skipped. Keep the add-on ID in `manifest.json`
(`nested-folders@local`) the same, or Firefox treats a new version as a
different add-on.

**Without the action:** run
`GITHUB_REPO=owner/repo bash build.sh release`, then create a release tagged
`v<version>` and attach both files from `dist/release/`. To host somewhere
other than GitHub, set `UPDATE_URL` to where `updates.json` will be, and
`DOWNLOAD_BASE` to the folder the `.xpi` will be in, instead of
`GITHUB_REPO`. Both must be `https` addresses.

### Changing the look

The look is in `theme.css`. The settings you're most likely to change are
grouped at the top:

- spacing, roundness and tab height
- folder indent
- the space around the divider between folders and loose tabs
- `--zs-tab-text-opacity`, how strong the titles of tabs you're not on are
  (Firefox fades them to 0.6; this file uses 0.9)
- `--nf-fold-duration` and `--nf-fold-ease`, which set how folders open and
  close. The duration is what **Normal** means in the settings; Off, Fast and
  Slow override it.

The colours at the top are the Zen grey, used with the System, Light and Dark
themes. The "Firefox themes" section below them sets what changes when a
theme is on.

The add-on loads `theme.css` into Firefox's main window only, never into web
pages. Rebuild to see a change.

### Files

- `manifest.json`: the add-on's ID, version and permissions.
- `background.js`: keeps parent folders, placeholder tabs and the tab order in
  step with folder names. It uses only the public `tabs` and `tabGroups` APIs.
- `folder-icons.js`: custom folder icons. It saves each folder's choice by
  path, follows renames, and sends the icons to the privileged part.
- `icons.js`: the icon library, about 130 icons from
  [Lucide](https://lucide.dev). It's generated: to change which icons are
  offered, edit the list in `tools/make-icons.mjs` and run
  `node tools/make-icons.mjs <path to lucide-react or lucide-static>`.
- `live.js`: live folders. It fetches the pull request list from GitHub or the
  issue list from Jira, then opens, closes and remembers their tabs.
- `calendar.js` and `calendar-content.js`: upcoming meetings. The content
  script runs in Google Calendar's page and passes on each reminder;
  `calendar.js` works out the end time and Zoom or Meet link, keeps pinned
  Calendar tabs loaded, and tells the sidebar what to show.
- `tools/calendar-probe/`: a separate test add-on that records what Google
  Calendar's notifications contain, for checking after a Google change. Build
  it by zipping the folder's files into an `.xpi`.
- `sync.js`: folder sync. It mirrors folders and pinned tabs into the
  **Nested Folders** bookmark folder and back, comparing both with what they last agreed on to
  tell which side changed, and syncs colours, icons and settings through
  `storage.sync`.
- `update.js`: for builds made on your own computer, installs new builds from
  `dist/`. It also opens the setup page after a first install.
- `experiment/parent.js` and `experiment/schema.json`: the privileged part.
  - Draws nested folders, animates them, and loads `theme.css`.
  - Handles renaming, original pages and ⌘W.
  - Draws custom folder icons, and adds **Change Icon…** to Firefox's folder
    panel.
  - Draws upcoming meetings under the pinned tabs, and opens Zoom links in
    the Zoom app.
  - Applies the settings page's options. It also keeps them in the Firefox
    setting `extensions.nestedFolders.options`, so the right look shows at
    startup. Removing the add-on clears it.
  - Makes the signed-in request to github.com.
  - For folder sync: reads and sets tabs' names and original pages, and
    creates the **Nested Folders** bookmark folder with a fixed id, so every
    device shares one.
  - Turns on vertical tabs, or reopening tabs at startup, when you click its
    button on the setup page.

  This is the part most likely to need fixing after a Firefox update.
- `theme.css`: the look.
- `options.*`: the settings page. `background.js` passes its options to the
  privileged part.
- `setup.*`: the setup checklist.
- `folder.*`: the page that hidden placeholder tabs load. A parent folder that
  only holds subfolders needs one, because Firefox deletes a group when its last
  tab leaves.
- `build.sh`: packaging, described above.
- `.github/workflows/release.yml`: builds and publishes a release when you
  push a version tag.
- `.github/workflows/check.yml` and `tools/check.mjs`: the checks on pull
  requests, described above.
- `.gitignore`: keeps built packages out of git. Local builds contain your
  file path.
- `docs/`: the screenshot in this README.

## License

MIT. See [LICENSE](LICENSE). The GitHub logo is from GitHub's Octicons,
also under the MIT license. The Jira logo is Atlassian's, and is used only to
mark folders named Jira; GitHub and Jira are trademarks of their owners. The folder icons are from Lucide, under the ISC
license, which is included in `icons.js`.
