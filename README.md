# Local X Pruner for Firefox

Unsigned, local-only WebExtension (Manifest V3, Firefox 128+). No Python, Playwright, external services, passwords, or developer API required to **use** it. The optional tests/test-page.py developer test uses Playwright only to simulate web pages; it is not part of extension execution.

**Warning:** X's [automation rules](https://help.x.com/en/rules-and-policies/x-automation) prohibit non-API scripting of X and say permanent suspension is possible. No batch size or delay guarantees safety. Deletion is irreversible. The extension does not spoof fingerprints, conceal automation, bypass CAPTCHAs, or retry restrictions. For a policy-compliant alternative, use manual deletion or X's official API.

## Installation (Firefox)

Build or update the unsigned install ZIP from a local checkout (Python 3.9+, no third-party dependencies):

```sh
git pull --ff-only && python3 tools/package-preview.py x-pruner-install.zip
```

For a first checkout, run `git clone https://github.com/sigbrk/x-pruner.git` and `cd x-pruner` first.

1. Open Firefox and go to `about:debugging#/runtime/this-firefox`.
2. Select **Load Temporary Add-on**, then select `x-pruner-install.zip` directly. The build packages the contents of `preview/` with the manifest at the ZIP root. No extraction is needed.
3. Open X and sign into the account you want to prune, in English. Do not provide your password to the extension. Click **Local X Pruner** in Firefox's extensions menu (puzzle-piece icon) to open its dashboard.

This is not a Mozilla-signed add-on. Firefox removes temporary extensions on restart. Reload the same package using the same stable extension ID to continue. The extension ID remains unchanged across builds. Storage persistence is not guaranteed when unloading or reinstalling temporary add-ons; check the inventory, attempt log and budget before resuming; do not reinstall or clear storage to bypass limits. Use **Recheck** to inspect an interrupted attempt. Permanent installation requires Mozilla signing; no signature is included. See [Mozilla's installation guide](https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/).

## Deletion method and pacing (1.3.0)

Section 4 defaults to **GraphQL** on installation and upgrade. Selecting **Page controls (DOM)** explicitly saves that choice independently of pacing. GraphQL submits one request per eligible ID through the signed-in x.com tab. Keep the dashboard and X tab open. It uses the inventory and saved filters without opening each post for a live pre-check. Review your archive and exclusions before starting. A separate background tab checks each outcome. An unavailable post is recorded separately from a confirmed deletion. Inconclusive verification goes to the retry queue. A failed submission or restriction stops the run. There is no automatic switch to DOM.

| Preset | Attempts per rolling 24h | Batch | Minimum interval |
| --- | ---: | ---: | ---: |
| Original | 30 | 5 | 60s |
| 10k in 60 days | 167 | 167 | 60s |
| 10k in 30 days | 334 | 334 | 60s |

Edit any field for a custom pace. The method and limits save automatically. The daily limit counts attempts across both methods. Leave the run target blank to start one batch capped by the remaining daily allowance. Enter a target to schedule multiple batches. The estimate assumes full batches, enough active time and successful requests. The presets are planning targets, with no guarantee of throughput or account safety.

## Workflow

1. Enter your handle. Leave **Delete before** blank for all dates, including posts without timestamps. Enter a date to keep posts from midnight UTC on that date onward and posts with unknown dates. Add any excluded thread URLs or IDs, one per line. Exclusions still apply with a blank date. The separate **Delete all discovered posts** override ignores both filters. Reposts default to **skip**. **Undo all discovered reposts** includes native reposts regardless of date. Save.
2. The dashboard automatically matches your profile URL, Replies tab, or search scoped to your handle; unrelated tabs are ignored. **Open own profile** focuses an existing exact profile tab or opens a new one, even before a deletion cutoff is set. **Detect profile tab** refreshes the match without changing tabs. **Search my posts** opens `from:your_handle` in Latest view and adds `until:YYYY-MM-DD` only when a cutoff applies. Return to the dashboard after the results load. **Scan loaded posts** collects currently rendered posts; **Scan 10 screens** additionally scrolls up to nine times. **Browse & collect** activates your selected X tab and samples rendered posts once per second while you browse and scroll normally. It produces no scroll or click events. It ends when you switch away from X, navigate, stop, or reach 10 minutes. Switch back to the dashboard to review. Existing single-screen and 10-screen scan modes remain available. Repeat or scroll manually to discover further results. Search can omit old posts or replies. You can also scan your own profile and Replies tab. Native reposts can be discovered from your own profile when an explicit “You reposted” indicator is visible. There is no guarantee of full history coverage.
3. Optional archive: extract your X archive, select its `data/account.js` and all `data/tweets.js`, `tweets-part1.js`, etc. in the multi-file picker, and import. JSON is parsed locally without evaluating JS. Account mismatch is rejected. Archive entries without an identifiable native repost source ID require manual review. Numeric IDs without exact string representation are not guessed.
4. Review the inventory if desired. The default **All ready posts** batch scope includes every ready, unattempted post without individual selection. Use a checkbox to switch to **Selected posts only**, **Deselect all** to start an empty manual selection, or **Select all** to restore the default queue. Selected-only runs exclude earlier retry queue items. Export the preview as JSON if useful.
5. When not in all-posts mode, thread exclusion: archive parent/conversation links are treated as connected components to protect known ancestors, descendants and branches. Missing exclusion IDs are flagged in the inventory summary. Posts without a known connection remain eligible, including live-only posts and replies with missing parents. List each individual post to keep when thread links are incomplete. Quote posts are distinct authored posts, not native reposts. If a thread crosses the cutoff, exclude it to keep older members as well.
6. Optionally test a single post by selecting it and enabling **Require confirmation for each post**. Otherwise, all ready posts enter the queue and per-post confirmation is off by default. Click **Start batch**. In DOM mode the dashboard leaves tab selection and window focus unchanged, checks the signed-in handle, exact status ID and ownership (and timestamp/cutoff in filtered mode), opens the explicit Delete confirmation (or Undo Repost), and records the attempt before clicking. Reposts require a verified current repost state; the dashboard shows the date exception. A missing More button or unavailable Delete action queues the post without submitting a removal. An unidentified post or ambiguous confirmation still stops the run. If the confirmation popup closes without a success notification, the extension checks the exact URL up to twice in a temporary background tab. An explicitly open popup stops the batch. A lost reply triggers an independent read without reusing the confirmation. A still-visible or inconclusive result joins the retry queue. Use **Stop** to prevent further actions; a click already sent may finish. Inspect the log and X page after every batch.
7. Defaults: maximum 5 attempts per batch, 60 seconds between attempts, 30 recorded attempts per rolling 24 hours. These are arbitrary conservative local limits, NOT X-approved thresholds. One operation runs at a time. Closing the dashboard ends the schedule. The dashboard must stay open. Restrictions, challenges and account mismatches retain a timestamped hold. Clear it only after confirming the account is unrestricted. Ordinary page errors clear between runs. Use **Recheck** for a failed attempt. It checks the original ID without clicking Delete. A still-visible post goes behind fresh work if it matches your filters. An explicitly unavailable post stays out of the queue. If the result remains ambiguous, inspect the post manually before marking it reviewed. Clearing the inventory preserves the attempt log.

## Architecture / privacy

The dashboard plans from the local inventory. In DOM mode the content script uses visible controls. GraphQL mode uses X's unofficial web API and can break if X changes its client. The added abs.twimg.com host permission lets the dashboard read public client scripts as text without cookies to identify operations and public client metadata. It never executes downloaded scripts. The X content script reads the CSRF value and sends same-origin requests with the existing browser session. The extension never exports your login cookie or saves session credentials. Your archive stays local. Firefox stores configuration, inventory, pacing, review decisions and attempt history unencrypted. Treat those records and exports as private. The background script monitors HTTP restriction responses. Web Locks prevent simultaneous batches.

## Validation / limitations

- `node --test tests/test-core.cjs tests/test-dashboard.cjs tests/test-target.cjs` — 119 offline logic, mocked dashboard and target lookup tests, covering cutoff, exclusions, repost options, attempt budget, exact account matching and profile/search navigation.
- `python3 tests/test-page.py` — 11 offline simulated X DOM checks in Chromium using synthetic pages with no external navigation. For this optional test, install Python Playwright and run `python3 -m playwright install chromium`; alternatively set `CHROMIUM_PATH` to an installed Chromium executable. They are not required for installing or using the add-on.
- The live X UI and actual Firefox installation have not been tested in this environment. X selectors may change. If the script stops, do not weaken safety checks merely to make it continue. The browser fixture tests are not evidence of live compatibility, completeness, or account safety.
- No permanent signing, no automatic thread reconstruction from live conversation pages, no guarantee of discovering all historical reposts/posts. A live repost timestamp cannot be independently verified, hence the skip/all modes only.

## Version 1.4.0

- GraphQL is the default. Older versions automatically saved the DOM default inside pacing settings, so the legacy method field is ignored. The new method preference is saved separately. Check the Start button or the plan in the log to see which method will run.
- DOM mode leaves the original profile open and uses an inactive post tab in the same Firefox container. If More fails to open, the extension checks the post again and retries opening the menu once. A missing action joins the retry queue for a later run and does not use a daily deletion attempt. The scheduler still respects the minimum interval.

## Version 1.3.9

- Automated DOM removal navigates the X tab without activating it or focusing its window. Explicit commands such as **Open own profile** and **Browse & collect** still switch to X.
- Menu lookup scrolls the matched article into view if its header controls are missing. It checks again after delayed background timers and recognizes a caret inside the actual button. It revalidates the exact post and control after scrolling. A missing or ambiguous menu still stops before any click. **Selector diagnostics** now includes tab visibility, whether the article is present and the number of raw caret elements and usable controls.

## Version 1.3.8

- A lost GraphQL response triggers a check of the existing tab before opening a replacement. Verification still uses a separate tab. The outstanding item stays in the retry queue if the outcome is unclear.
- Firefox requires the `cookies` permission to set `cookieStoreId` on new tabs. The extension uses this permission for tab placement, without calling the cookies API. Replacement and verification tabs retain the run’s container even when the original tab closes. Verification checks the browsing context before reading the result.
- After updating, use **Recheck** for an interrupted attempt. It verifies the post without sending a new deletion.

## Version 1.3.7

- Before each removal, the scheduler validates its tab. GraphQL checks the signed-in client again so a reload can reattach the content script before sending a removal. The scheduler can recover from a closed, discarded, disconnected or repurposed tab by finding the configured profile or opening it. It tries up to two replacements per recovery and checks the Firefox browsing context. The dashboard reports **Reconnecting**.
- DOM preparation can restart on a replacement tab before confirmation. A lost confirmation or GraphQL reply instead gets a read-only post check. If the post remains visible or the check is inconclusive, it stays queued for a later run. The scheduler never resubmits that item in the same run after a lost reply.
- The run still stops for login challenges, account or ownership mismatches, HTTP restrictions, explicit submission failures, unsafe or ambiguous DOM controls, missing client operation metadata, exhausted reconnection attempts, or storage errors. Closing the dashboard ends the schedule. Use the live log to identify the failed step.

## Version 1.3.6

- To refresh the archive, leave the inventory intact. Select the latest export’s extracted `data/account.js` and all `data/tweets*.js` parts together, then click **Merge selected files**. Existing items retain their positions. Only new IDs are appended. The summary separates new records, already known records and duplicates within the export. Saved filters and attempt history still determine which items can run. A merge does not remove records absent from the latest export.
- Background verification waits up to 15 seconds for the account link before timing the post check. If the link stays missing, the read is inconclusive. The retry queue handles unresolved items while the batch continues. Wrong accounts, restrictions and failed pre-deletion account checks still stop the run.

## Version 1.3.5

- **Items to remove this run** caps the number of distinct matching posts and reposts. Uncertain results reserve slots, so the final number removed can be lower. The target applies to this run only. Leave it blank for one batch.
- A scheduled run waits for the minimum interval, the batch pause (default 300 seconds) and the rolling daily allowance. Each attempt counts, including retries. Timing varies by up to five seconds, clamped at the minimum. The displayed earliest finish excludes verification, jitter and retries. Keep the dashboard and signed-in X tab open. Stop cancels future work.
- Fresh items run first. After at least one minute, a queued item must still be visible on a fresh read before one retry per run. Gone items are counted without sending another removal. Remaining uncertainty survives reloads in the attempt history. Use **Run retries only** with **All ready posts** to revisit that queue under current filters. A blank target still limits retries to available batch capacity.
- The run panel and footer show running, waiting, stopped or completed state. Expand the live log for diagnostics. Failed submissions, an open confirmation dialog and account restrictions still stop the run.

## Version 1.3.4

A saved hold at batch start shows the original time and reports that no request was sent. After checking X for restrictions, use **Acknowledge hold after manual inspection** to clear it. Use **Recheck** for any pending attempt. Earlier versions did not record which request returned 429. New HTTP 429 holds identify the DeleteTweet or DeleteRetweet POST. Background reads cannot create a persistent 429 hold. Other restriction checks still apply.

## Version 1.3.3

Saved exclusions protect listed IDs and their known connected threads without requiring manual review of unrelated posts. Existing inventory is reclassified on dashboard load. Reimport to pick up additional reply links from referenced_tweets.

## Version 1.3.2

**Start batch** runs immediately. Per-post prompts remain opt-in. The dashboard and pop-out count matching inventory items across batches, including prior attempts. Done includes confirmed deletions, undone reposts and posts X now reports unavailable after an attempt. Unavailability alone cannot establish why a post disappeared. Remaining includes unresolved items and reflects your saved filters and inventory, not a live profile count.

## Version 1.3.1

Verification uses an inactive copy of the matching profile, replies or search tab when available. Otherwise it opens the post directly. If Firefox closes or replaces the verification tab, only the read is retried once. Use **Recheck** for interrupted attempts from earlier builds. If the post is still present, Recheck returns it to the queue for a future approved batch.

## Version 1.2.9

The live log shows a countdown during the 60-second minimum interval. The interval starts when the attempt is recorded just before confirmation. Verification uses part of that time. Loading and preparing the next post may add time. The batch tracks the cleanup tab by ID and can open the next post from Home without revisiting the profile.

**Live log → Copy log** masks post IDs, URLs, @handles and the configured username when it appears on its own. Current run and attempt history still show post IDs locally.

## Version 1.2.8

The cutoff is optional across archive import, discovery, search and deletion. Existing saved dates remain active until cleared and saved. The batch prompt shows the date range and whether thread exclusions apply.

## Version 1.2.7

In section 4, choose **Live log → Pop out** before **Start batch** to watch alongside X. Keep the dashboard open. **Copy log** works during a wait. The log shows UTC timestamps, elapsed time, tab loading and connection attempts, account and article matches, menu controls, popup readiness, confirmation, dismissal and verification. During a stall, check the most recent step and time since the last event. The trace keeps up to 600 lines in memory and resets for each new batch, recheck or scan. It masks URLs, @handles and post IDs. The saved attempt history is separate.

The extension activates the X tab during navigation and starts checking the requested page while media loads. It can match a post by its own analytics link when the timestamp link is absent. It reacquires the control after scrolling and checks the exact ID and author again. Only read-only commands reconnect automatically. A failed menu or confirmation stops the batch on that post.

## Version 1.2.6

Delete waits for the popup button to become visible, enabled and unobstructed. The extension clicks it once, then waits for the popup to close. It never reloads the deletion tab for verification. Missing confirmation responses pause the batch and leave the original tab in place for inspection. Use **Recheck** for a read-only check when needed.

## Version 1.2.5

The extension activates the X tab before opening the menu. It watches for the confirmation dialog and checks again when a delayed timer fires. It rechecks the dialog, button, account and target before the final click. If the sheet cannot be verified, the batch stops on that post and shows selector diagnostics. A confirmed pre-click failure leaves the post queued without charging an attempt. A lost response still triggers read-only verification.

## Version 1.2.4

Current-run messages and previous attempts are separate. Recheck supports older reviewed attempts that logged “Could not verify” and releases stale UI holds. A new run resets diagnostics and keeps the attempt budget. A missing toast or disconnected tab triggers read-only verification. The dashboard waits for reload completion and checks again if the first read still shows the post. A status page reporting unavailability does not prove deletion. Archive batches can open a cleanup tab if no matching tab is open.

## Version 1.2.3

Finds action menus by scoped button semantics as well as test IDs, including bounded wrappers that contain just the target article. If the inactive tab lacks the control, focus it once and retry the lookup before any deletion click. Waits for the control; a selector mismatch stops the batch without skipping the post or creating an account hold, and shows local button diagnostics. Clears only the exact legacy pre-action zero-menu hold when no attempt is uncertain.

## Version 1.2.2

Accepts more deletion-success notification variants. If a notification never arrives or X navigates away, reopen the exact status URL and check the result without attempting deletion again. A visible unavailable notice is logged as unavailable-after-attempt, not definitive proof of deletion; a still-present or ambiguous post stops with its exact ID and explanation.

## Version 1.2.1

Removed typed batch approval and the repost acknowledgment checkbox. Uses one batch confirmation. Exact post lookup waits for rendering and matches the outer status permalink and author independently of the timestamp. Full-purge mode has no date verification; filtered mode can decode modern post IDs when the detail timestamp is absent. Opens canonical author/status URLs when known. Missing posts are reported without placing the account on hold.

## Version 1.2.0

All ready posts are included by default; individual selection and per-post confirmation are optional. Select all and Deselect all are explicit controls. The full-purge checkbox bypasses date and thread filtering only when enabled. Account/ID verification, repost settings, attempt logging, pacing and batch confirmation remain in place.

## Version 1.1.1

Automatic exact-account tab matching instead of a tab picker; profile navigation works independently of cutoff/deletion configuration.

## Version 1.1.0

Adds foreground-only, user-driven discovery. Inspired by the visible-tab guard in your discord-collector runner; no trace replay, artificial wheel/mouse input, fingerprint spoofing, or other detection evasion is included. The existing deletion mechanism, approval, cutoff, exclusions, repost settings, and limits are unchanged. This reduces the need for automated scrolling but does not make automated deletion undetectable or policy-compliant.
