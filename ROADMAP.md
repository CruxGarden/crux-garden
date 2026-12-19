# Crux Garden roadmap

## TL;DR

**December 19 · Atlas design review and graph controls.** See the [draft 1.0 coverage table](ROADMAP.md#atlas-design-coverage), [graph controls](apps/home-desktop/README.md#graph-controls) and [filter measurements](docs/projects/home/import-readiness.md#populated-filters-at-one-million-files). The desktop MVP remains open. The 2,000-photo journey uses a vacation tag and linked test records. It still needs editable named collections and an explicit Show in folder round trip from an attachment. Use G from the Atlas sidebar or Files shelf for directional graph controls without dragging.

**Next.** Continue the desktop checklist. Start with named reference collections in the local owner, then Show in folder from a conversation with Back to the same attachment. Preserve the existing privacy and input checks. Physical remote, focused TV measurements and browser history remain open. Follow desktop with Parity, Migrate and then Gyro AI starting with AI Off and local-only. Leave merges, releases and live accounts to Daniel.

**December 19 · Pairing across restores and Atlas search.** See [Home pairing](docs/adr/0106-home-pairing.md) and [the loaded search comparison](docs/projects/home/import-readiness.md#global-search-with-other-work-running). A copied device file reactivated sharing on a second disposable profile. Home now checks both the author and Home from SQLite before restoring grants. Mismatches and earlier pairing files stay inactive. Devices asks the owner to pair again. A backup of the same identities can still revive an old grant, so keep the restore precaution.

**Next.** Continue the Qt desktop Atlas journey before new cross-platform work. Check linked photo privacy and input, including a physical remote when available. Measure foreground frame timing when the Mac is unlocked and measure through a visible frame for populated filters. Follow with Parity, Migrate, then Gyro AI starting with AI Off and local-only. Leave merges, releases and live accounts to Daniel.

**December 19 · Private returns in Files and Atlas.** See [100K Files history](apps/home-desktop/README.md#atlas-with-100000-files) and [photo returns](apps/home-desktop/README.md#return-to-a-photo-from-atlas). Qt Files now waits for the owner to confirm a history destination before restoring its filters. Unknown locations open the first unfiltered Library page with an unavailable notice and preserve Forward. Back closes the filter popup first in Files and Atlas. Atlas dismisses it on revision invalidation.

**Next.** Keep desktop Atlas and Files first. Check profile changes and paired device cleanup during inspection and history. Retest physical input, cold startup and global filters at scale. Continue with Parity, Migrate, then Gyro starting with AI Off and local-only. Leave merges, releases and live accounts to Daniel.

**December 19 · Home boundaries and Gyro sequence.** See [device access](docs/adr/0106-home-pairing.md) and [owner regressions](tools/home-runtime/home.test.cjs). Files ignores other Homes’ placement edges. Reading and restoring a version requires a Growth relationship in the active Home. A device revocation no longer waits behind an Atlas inspection. The owner suppresses the pending reply while an unaffected phone can still read it.

**Next.** Finish the desktop Atlas and Files MVP, then apply Parity on web and mobile and finish Migrate. Verify physical inputs, private returns across the linked-photo journey, focused timing and paired client cleanup. Test a phone losing access with a preview, search, Back history or draft on screen. Keep a recoverable unsaved draft separate from cached owner content. Leave releases, merges and live accounts to Daniel.

**After that work.** Follow [Gyro AI delivery order](#gyro-ai-delivery-order). Start with AI Off and local-only control through Ollama and LM Studio. Reuse the existing app and API for the other providers and household options. No inference integration has been activated.

**December 19 · Reduced motion in Files.** See [Columns in Files](apps/home-desktop/README.md#columns-in-files). The folder rail now follows the Columns layout and the availability of current data. Reading the list’s own visibility during startup caused a QML binding loop in all three reduced-motion trials. Shared TV and personal AI boundaries are proposed in the monorepo roadmap. No AI accounts were connected.

**Next.** Stay on desktop Atlas before cross-platform Parity work. Test paired-client revocation while inspecting and traversing history, profile changes, physical input and focused performance. Keep the isolated photo and 100K regressions. Leave live accounts, releases and merges to Daniel.

**December 19 · Keep your place in Files.** See [Columns in Files](apps/home-desktop/README.md#columns-in-files). The Qt desktop has a session-wide Columns view next to Grid, List and Gallery. It adapts to the panel width and uses the Atlas inspector’s authorized preview endpoint. Layout changes keep the selected file, filter, camera and scroll position. A successful native preference write no longer returns a whole page.

**Next.** Continue the desktop Atlas MVP before new Parity work. Prioritize client cleanup during revocation, profile boundaries, disabled motion, alternative input and safe re-entry. Keep isolated photo and 100K trials, including `--files-views`, `--atlas-history` and `--atlas-panes`. Confirm focused timing and physical controller behavior separately. Direct ChatGPT plan access is documented only. Leave live accounts, releases and merges to Daniel.

**December 19 · Connect an existing AI account.** See [Cloud AI setup](ROADMAP.md#cloud-ai-setup). Daniel prefers direct account connection. Start with OpenAI’s supported free, local, open-source flow for eligible ChatGPT plans. Keep each person’s grant separate. Hosted credits and personal API keys remain optional. This is a product decision. No live sign-in has been implemented or tested.

**December 19 · Two Atlas panes.** See [controls](apps/home-desktop/README.md#two-atlas-panes) and [measurements](docs/projects/home/import-readiness.md#two-atlas-panes). Use + to compare two places in the same Home. Each has its own history, search, selection, camera and preview. Tabs keep both places on narrower screens. Opening the second item and returning restores both panes.

**Next.** Stay on Qt. Test and preserve the active tile and scroll position through Grid, List, Gallery and the planned Columns view. Check privacy across profiles, revoked clients, pointer, keyboard, reduced motion and physical controls. Keep the 2,000-photo and 100K trials isolated. Defer Parity until the desktop MVP passes. Leave merges, releases and live accounts to Daniel.

**December 19 · Private Atlas returns.** See [local addresses](apps/home-desktop/README.md#local-atlas-addresses). Back previously replayed a query from an inaccessible visit against Home. Qt now waits for the authorized branch and search root. A missing location clears the query and shows a neutral notice. Forward still works.

**Next.** Stay on Qt. Cover independent panes, views, privacy and input before starting new Parity work. Cross-Home links and persistent history are still proposals. Use disposable profiles, keep the 100K and 2,000-photo baselines and leave merges, releases and live accounts to Daniel.

**December 19 · Atlas addresses and breadcrumbs.** See [local addresses](apps/home-desktop/README.md#local-atlas-addresses). Meta shows up to three authorized parents and can copy a local route. Paste a route in Atlas and press Enter to select it without opening it. Back restores the previous scoped search. The Home owner checks the revision, identity and optional parent, with a neutral response for missing or inaccessible targets.

**Next.** Stay on Qt. Cover access loss while following history and inspecting, independent panes, views, privacy and input before starting new Parity work. Cross-Home links and persistent history are still proposals. Use disposable profiles, keep the 100K and 2,000-photo baselines and leave merges, releases and live accounts to Daniel.

**December 19 · Cloud AI setup proposal.** See [Cloud AI setup](ROADMAP.md#cloud-ai-setup). Daniel wants an option that requires no personal API key. Offer account sign-in and explicit cloud opt-in while preserving local operation. The hosted inference work in the earlier desktop stack is a starting point. Qt integration, limits and live service availability still need verification.

**December 19 · Faster date search.** See [owner measurements](docs/projects/home/import-readiness.md#search-after-timestamp-projection). The Home service now keeps original modification times and file roles in its authorized temporary Atlas table. Global `year:1986` fell from 126.44 to 6.29 ms median at 100K and from 2,381.53 to 112.64 ms at 1M. At 100K a year with 100K matches took 20.89 ms. First open and rename showed no clear regression.

**Next.** Stay on Qt. Verify local addresses and breadcrumbs, privacy and revocation during inspection and history, independent panes, views and input before Parity. Global million-row filters still exceed 100 ms before paint. The million-row trial shares original bytes and does not change the 250K admission limit. Leave merges, releases and live accounts to Daniel.

**December 19 · Offline Atlas search.** See [Search in Atlas and Files](apps/home-desktop/README.md#search-in-atlas-and-files). Enter submits one visit and focuses results. Back and Forward restore the search including its scope. Search Here follows membership below the current container. All covers the authorized local Home. Typing 1986 matches titles. The filter offers the modification year as a separate choice. The rail shows the match reason beside the location.

**Next.** Stay on Qt. Verify remaining privacy and preview cases, input and independent histories, including pinned scope changes and inaccessible origins. Complete address and breadcrumb behavior before new Parity work. The larger trials still show slow first opening and a separate admission limit. Leave merges, releases and live accounts to Daniel.

**December 19 · Saved in Atlas.** See [Saved in Atlas](apps/home-desktop/README.md#saved-in-atlas). The Qt rail now saves Graph and Meta destinations privately in the local Home API. Reopening resolves the original identity, even after its former name is reused. Removing a bookmark leaves the Crux and Files favorites alone. Unreachable references disappear from both labels and counts.

**Next.** Stay on the Qt desktop. Complete scoped offline search with an explicit submission, kind and match reasons. Cover remaining privacy, preview, pane and input cases in the Atlas MVP before Parity. Keep the pinned trials isolated. Leave merges, releases and live accounts to Daniel.

**December 19 · Favorites and visible search results.** See [Atlas navigation MVP](ROADMAP.md#atlas-navigation-mvp). The desktop trial now saves photo 437 as a Files favorite, renames it, gives 438 the old name and reopens the original ID in Atlas Meta. Back restores Favorites. The local owner undoes all three changes. This covers the Files favorite path. General Atlas bookmarks and clearing stale client views after revocation remain open.

**Next.** Keep desktop first. Add safe saved addresses for general Atlas destinations, test client cleanup on revocation and stale replies, then finish submitted searches with scope, kind and match reasons. Cover independent panes, privacy and input cases before Parity. Keep the pinned trials isolated. No merges, releases or live account access.

**December 19 · Open and return across the desktop shell.** See [Atlas navigation MVP](ROADMAP.md#atlas-navigation-mvp). Open from Atlas into a detail page, then use Back and Forward. Qt attaches a temporary return position to the accepted visit, refreshes the branch before reopening and restores the Meta selection, Graph trail or tag result page. The Files graph now groups collision checks for all moving labels.

**Next.** Continue the desktop MVP before Parity. Measure search through the first visible result, implement saved identities in the UI and check paired revocation. Finish search scopes, private history safeguards, overlapping requests, independent panes and hardware input. Retain the 2,000-photo and 100K regressions. No merge or release.

**December 19 · Back to photo 437.** See [Atlas navigation MVP](ROADMAP.md#atlas-navigation-mvp). In Qt Files use **Show in Atlas** or press **B** on a tile. The visible Back control retraces links, then returns to the same filtered grid, keyboard focus and scroll offset. Files keeps the identity and two neighbors while Atlas is open. Late preview failures during the selection delay no longer mark the next item unavailable.

**Next.** Scaling through 1.6M has been measured. Continue the desktop MVP before Parity. Test a deliberate Open across the shell with one visit, hardware Back and Forward, saved addresses, changed permissions and unavailable destinations. Continue search, private history safeguards, input and independent pane checks. No merges, releases or live accounts.

**December 19 · Atlas at one million files.** See [navigation measurements](docs/projects/home/import-readiness.md#atlas-navigation-at-scale) and [reproduction](apps/home-desktop/README.md#scaling-atlas-navigation). The M3 Pro desktop trial navigated 1,010,243 identities after an API startup of 6.62 s, down from 17.27 s. Bulk identity indexing and indexed parent traversal also brought 1.6M from 37.02 s to 10.46 s. The 1.6M desktop missed the initial deadline and recovered. The importer still admits 250,000 entries. These are navigation measurements on fresh IDs sharing a 100K test import.

**Next.** Test index reuse or branch-first opening before raising admission limits. Validate slower devices, larger folders and real concurrent writes. Continue the desktop Atlas navigation MVP with the photo 437 grid, person, conversation and three Back steps before new Parity work.

**December 19 · Find the right page on return.** See [Atlas navigation MVP](ROADMAP.md#atlas-navigation-mvp). Desktop Atlas and paged Files now ask the local Home API service to find the focused identity or a recorded neighbor in the current results. The service owns visibility and result ordering. Qt retains the private scroll and camera state. The roadmap records coordinated views, existing local URL forms and a proposal for persistent History. No permanent visits are recorded.

**Next.** Finish the Qt desktop navigation MVP before new Parity work. Connect shell, Atlas and Files for the three-Back photo 437 journey using a real grid and safe previews, including keyboard and simulated remote. Check stale requests, removal, denied returns and profile changes. Show a counterpart when focus moves between a file and its graph without steering the camera. Track selection separately from focus. Leave account access, merges and releases to Daniel.

**December 19 · Return to the same Atlas result.** See [Atlas navigation MVP](ROADMAP.md#atlas-navigation-mvp). The desktop navigation brief is integrated into the roadmap. Keep new implementation in Qt until the desktop acceptance journeys pass. In an open Atlas session, Back and Forward now restore the focused row by identity on the returned page, its sidebar offset, graph camera, dimension and Graph or Meta mode. Mobile trials currently use fixed gradients and a compact graph. Match the animated Qt pearl, focus and branch lighting during the later client pass.

**Next.** Finish desktop Atlas before starting any new Parity work. Support lookup around an ID across page shifts, changed and revoked results, slow loads and focus after Meta. Connect shell, Atlas and Files visits for the 2,000-photo journey through person and conversation. Test photo 437 via keyboard and remote, then continue through the remaining desktop acceptance checks in the roadmap. Keep the per-surface trails distinct until their return behavior is coordinated. Defer Migrate inventory and client rollout. Continue using disposable fixtures. Leave live accounts, merges and releases to Daniel.

**December 19 · Recover a failed source review.** See [reviewing a failed source check](docs/projects/home/import-readiness.md#reviewing-a-failed-source-check). In desktop Migrate, Source checks becomes Check status when a manual review of a watched folder, My Drive or Dropbox fails or is interrupted. Keep the earlier success visible and retry from the prior checkpoint. Reconnecting the same account restores its status. No private review details are exposed to the bundled web client or paired apps.

**Next.** Prioritize desktop Atlas per the December 19 navigation brief before new Parity work. Deferred Migrate work includes a bounded source inventory for the owner. Distinguish known copied originals, pending exports, removals, unsupported items and unknown coverage when listings are partial. Prove a stopped or retried page cannot inflate counts. Keep receipt history, manual attempts and automatic hints distinct. Do not label the entire account backed up. Carry the web and paired Files checks forward. Leave live provider access, hardware, merges and releases to Daniel.

**December 19 · Inspect checked copies.** See [reviewing individual copies](docs/projects/home/import-readiness.md#reviewing-individual-copies). In desktop Migrate, choose Transfer history → Check local copies. Review unreadable files, edits or matching copies separately. Show in Library selects the exact version without opening it. Names stay out of receipts. The web and paired clients retain normal Files access. Only the desktop owner can request individual check results.

**Next.** Cover failed or interrupted source checks before a receipt exists. Show the desktop owner the last successful check and the latest attempt separately, including what to do next. Keep credentials, provider messages, account IDs and paths private. Do not move cursors on failure. Exercise restart, retry, disconnect and account changes with isolated providers and confirm web and paired clients still read committed files. Profile the first web request after the 100K commit separately from warm reads. Account-wide reconciliation, live provider testing, physical hardware and release checks remain open. Leave accounts, merges and releases to Daniel.

**December 19 · Check local copies offline.** See [checking local copies offline](docs/projects/home/import-readiness.md#checking-local-copies-offline). Open Apps → Migrate → Transfer history on the desktop and choose Check local copies on a new folder, Dropbox or Drive receipt. Home checks every linked Library version for that source, separates edits from unreadable copies and held items, and reports missing links, stopped batches, remaining pages and pending exports. Stop and repeat without changing the source or the copies. The check cannot find items never imported. Browser and paired clients can read committed files while the desktop checks them.

**Next.** Make offline results actionable. Let the desktop owner inspect individual unreadable or edited versions with their Library location and navigate to the exact Crux. Use bounded pages, protect private names and handle changed or missing identities. Test a relocated backup, repeat verification, stale selections, a missing provider and browser or paired reads. No automatic repair or deletion. Account-wide reconciliation, checks that fail before a receipt, live provider registration, hardware and release work remain open. Leave live accounts, merges and releases to Daniel.

**December 19 · Compare changed copies.** See [reviewing changed copies](docs/projects/home/import-readiness.md#reviewing-changed-copies). Desktop Migrate now compares a changed folder, Dropbox or Drive item with the latest linked Library copy. It shows local moves, renames and tags, brings edits on both sides to the front, asks to keep both versions and checks again before downloading and saving. Stale approvals stop without advancing the provider cursor. The bundled web app shows both copies with their locations together on a phone-width screen after approval. The paired Files client keeps the original tags. Provider controls stay on the desktop.

**Next.** Extend Migrate beyond individual batch counts with a reconciliation for a selected source. Identify pending exports, held removals, failed or incomplete checks and missing local copies without claiming an entire account is backed up. Check recovery offline, across restart and against a restored copy. Keep provider controls private and verify committed content in the bundled web app and paired Files. Measure large batches before changing the separate-copy policy. Provider registration, live accounts, hardware, merges and releases stay with Daniel.

**December 19 · Review transfers after disconnecting.** See the [transfer history](docs/projects/home/import-readiness.md#transfer-history). Open Apps → Migrate → Transfer history. The desktop now keeps the last 100 batch receipts per Home and member, including web drops and stopped transfers. Save a receipt as JSON without names, paths or account data. Home records the verified files and bytes, conversions, unchanged files, exclusions, missing items and deferrals. Paused copies keep their checkpoints. Receipt, provider position and job retirement commit together. Receipts describe individual batches and cannot establish that an entire cloud account was copied.

**Next.** Improve one-way change review. Show which existing Crux each changed original belongs to, distinguish changes on both sides and preserve moved and edited local copies. Exercise interrupted updates, local edits made during review, name collisions, remote removals and further changes against the same identity. Keep provider controls on the desktop and test committed content through the web and paired clients. No unattended replacements. Provider registration, live accounts, physical devices, merges and releases stay with Daniel.

**December 19 · Check connected accounts for changes.** See the [owner checks](docs/projects/home/import-readiness.md#checking-connected-accounts). In configured desktop builds, Migrate can check Drive and Dropbox every 15 minutes while connected. The owner must opt in after finishing a review. Checks read metadata only and stop on disconnect or quit. Oversized Drive exports now require a second decision before anything in the batch is added. Home saves the names locally if approved. When an excluded original could move on a later page, the current review calls out new names. Later moves cannot undo an earlier approved copy. Published builds still use extracted folders.

**Next.** Give Migrate a persistent local transfer receipt. Distinguish verified copies, deferred exports, unchanged items, local exclusions and incomplete work. Test cancellation and recovery across restarts, including smaller later revisions, while keeping provider details private. Continue the one-way workflow with explicit approval for copies. Live provider registration, account tests, physical devices, merges and releases stay with Daniel.

**December 19 · Rehearse desktop Google sign-in.** See the [Drive rehearsal](docs/projects/home/import-readiness.md#google-drive-changes-in-an-isolated-home). A configured desktop can now connect to personal Drive, renew read access in memory, review a page and disconnect. The owner checks the account and root again on renewal. A new regression test caught two same-name replacements escaping a local Trash hold when the original moved on the same page. Home now checks the whole page before offering to copy either sibling. The bundled web app shows approved files and keeps its Plasma scene. Provider controls stay on the desktop. Published builds still use extracted folders.

**Next.** A replacement seen before its original moves on a future page can still be offered as new. Exercise out-of-order pages and document what can safely be approved. Handle oversized generated exports without blocking unrelated copies. Keep one-way monitoring opt-in and distinguish checking for changes from approving downloads. Leave registration, live accounts, physical hardware, merges and releases to Daniel.

**December 19 · Review My Drive changes in Home.** See the [Dropbox rehearsal](docs/projects/home/import-readiness.md#dropbox-change-pages-in-an-isolated-home). The desktop owner can review personal Drive pages, preserve copies and Trash, and approve DOCX, XLSX, PPTX and SVG conversions within a byte limit. The bundled web app and paired clients see committed entries. The web location bar now fits Atlas, Library and Google Drive together at 390 px. The reader and HTTPS transport used simulated responses and an injected owner session. No Google sign-in or unattended cloud copy ships in the app.

**Next.** Port the desktop Google sign-in flow from `314ee31` to the owner using an isolated callback and simulated token exchange. Test cancellation, denied scopes, expiry, reconnect, wrong-account resume, retry limits and secret redaction. Keep desktop credentials out of bundles and renderer messages. Then address cross-page conflicts, oversized exports and safe opt-in one-way monitoring. Leave real registrations, live accounts, physical hardware, merges and releases to Daniel.

**December 19 · Keep outstanding exports visible.** See the [Dropbox rehearsal](docs/projects/home/import-readiness.md#dropbox-change-pages-in-an-isolated-home). In the opt-in desktop Migrate preview, a document that needs a separate export no longer stalls later Dropbox pages. Approve the count to defer, keep a private list of paths in local SQLite and copy the other files. **Pending exports** survives restart and requires the same connected account. Home clears an entry only after verifying a fresh copy of that original. Published builds still use downloaded folders. All Dropbox replies were simulated.

**Next.** Port the read-only Google Drive change and document export logic from `314ee31` with isolated provider replies. Test account changes, shortcuts, duplicate paths, expired change tokens and explicit export formats. Keep unmatched documents visible. Manual folder imports still cannot resolve the Dropbox list automatically. Unattended updates remain open. Leave registrations, live accounts, physical devices, merges and releases to Daniel.

**December 19 · Review cloud changes by path.** See the [Dropbox rehearsal](docs/projects/home/import-readiness.md#dropbox-change-pages-in-an-isolated-home). The opt-in desktop Migrate preview now shows one affected Dropbox path at a time. After an approved cloud rename, putting the original or its parent in Trash also holds replacements at the new path. The local API commits additional path associations and the cursor together. Documents needing a separate export are listed and block the batch. Published builds still use downloaded folders. All provider replies were simulated.

**Next.** One unsupported provider document can still stall all later pages. Design an explicit, durable outstanding-items list before letting an owner defer one. Test restart, cursor failure, removal, reappearance and account isolation. Never mark an unresolved item as copied. Then port Drive change tokens and explicit Google document exports from 314ee31 with isolated replies. Real registrations, accounts, hardware, merges and releases remain with Daniel.

**December 19 · Rehearse Dropbox sign-in.** See the [Dropbox rehearsal](docs/projects/home/import-readiness.md#dropbox-change-pages-in-an-isolated-home). Desktop builds with a public `HOME_DROPBOX_APP_KEY` can connect a read-only Dropbox session through Apps → Migrate. The owner holds credentials in memory. Reconnect the same account and personal namespace to resume after quitting. Default builds continue to use downloaded folders. A cloud document requiring an export stops its whole page before any downloads. A replacement at a trashed path stays excluded across case or Unicode normalization changes. All provider replies were simulated.

**Next.** Reconcile source paths and item outcomes across approved pages. A provider rename without new bytes leaves no copy recording its new path. Test replacement there after local removal, same-page conflicts, blocked documents, restart and cursor rollback. Give the owner a way to review individual issues before acknowledging a page. Then evaluate Drive change tokens and explicit document exports from 314ee31 with isolated fixtures. Keep registration, live account trials, merges and releases with Daniel.

**December 19 · Review Dropbox before downloading.** See the [Dropbox rehearsal](docs/projects/home/import-readiness.md#dropbox-change-pages-in-an-isolated-home). Qt shows a batch size, space estimate and local changes before requesting any file contents. The owner binds approval to one inventory and byte count. After interruption it checks completed downloads and restarts the interrupted file. An expired cursor can trigger a fresh review without losing the original checkpoint. The private HTTP client handles renewal and disconnect using in-memory grants. All provider replies were simulated. Public builds still require a downloaded folder.

**Next.** Rehearse read-only sign-in on the desktop owner with the original loopback flow from 314ee31 and offline replies. Test denial, disconnect, reconnect after restart, throttling and retries. Keep tokens out of settings, review messages and logs. Test provider moves, unsupported items and replacements before a live trial. Add Google Drive change tokens and explicit native document representations after this. Account registration, credential use, hardware checks and release remain with Daniel.

**December 19 · Rehearse Dropbox change pages.** See the [Dropbox rehearsal](docs/projects/home/import-readiness.md#dropbox-change-pages-in-an-isolated-home). A trusted, read-only test client can now deliver synthetic pages through the Home owner to ordinary Library files. Changes create separate batches, a local removal blocks resurrection, and remote removals require a keep-local decision. Only confirmed pages move the cursor. The shipping UI still uses downloaded folders. No live sign-in or provider polling.

**Next.** Separate metadata review from the decision to download. Today the trusted fixture stages bytes during inspection. Offer a bounded preflight for scope, byte count, conflicts, removal review and transfer cost before introducing a real account. Keep the one-way transport owner-only. Exercise expiring cursors, denied scopes, interruption during a page, account renewal and reconciliation with offline fixtures. Use commit 314ee31 for the original adapters. Add Google Drive with change tokens, stable representation IDs and explicit handling of native documents. Preserve local names, moves, content and Trash throughout. Physical screens and live accounts remain with Daniel.

**December 19 · Watch a downloaded folder.** See [Migrate on desktop](apps/home-desktop/README.md#migrate-on-desktop). Desktop Apps → Migrate → Check for changes now offers Copy and watch, or Watch folder when current. This is an explicit choice. The owner remembers one location and checks metadata at startup and every 15 minutes while running. Review changes reads and hashes the files before the user confirms a batch. Stop watching forgets the location and keeps the copies. Direct cloud access is still pending.

**Next.** Use the earlier migration engine at 314ee31 to port one-way provider reads using synthetic connections. Test source identity, verified downloads, repeated pages, cursor durability, reconnect, explicit handling of remote removals and preservation of local edits and Trash. Keep live accounts, secrets, releases and merges out of the trial. Use the Migrate section in the monorepo roadmap.

**December 19 · Check an incoming folder.** See [Migrate on desktop](apps/home-desktop/README.md#migrate-on-desktop). Use Apps → Migrate → Check for changes on the desktop. Select the same downloaded folder each time. The first review offers a full copy. Subsequent reviews copy only unseen file versions into separate numbered folders in Library, respecting local moves and Trash. Replacements may appear as new objects. A provider client must make the files available locally. Nothing runs in the background.

**Next.** Finish the local source workflow first. Offer an explicit opt-in to remember one downloaded folder privately on the owner, detect replacement or loss of access, check for changes while Home runs and allow a clean disconnect. Keep copying subject to review. Then use isolated provider fixtures with provider, account, namespace, object and representation identity and replayable change pages. Hold removals and ambiguous replacements for review. Keep local edits, user organization and Trash authoritative. Advance a cursor only after verified writes or durable review decisions. Use the older migration engine as reference, never trust an external manifest to authorize writes. Keep credentials and live accounts out of these trials. Direct cloud access, scheduling and in-place updates remain open.

**December 19 · Combine extracted export parts.** See [Migrate on desktop](apps/home-desktop/README.md#migrate-on-desktop). In Qt, choose Apps → Migrate → Choose split export and select a parent of unpacked part folders. Check the count manually. Matching folders combine. Name collisions keep both originals, even when contents match. Atlas Meta displays the part number. A changed set still copies everything on confirmation.

**Next.** Start one-way source updates with an isolated local folder fixture, stable source and object identity, durable SQLite checkpoints and conflicts that preserve local edits, moves and Trash. Never trust a downloaded manifest as authorization to overwrite Library content. See the Migrate section of the monorepo ROADMAP. No provider credentials or live authorizations. Continue to keep actual cloud integrations distinct from the offline export rehearsal.

**December 19 · Review a downloaded export in Migrate.** See [Migrate on desktop](apps/home-desktop/README.md#migrate-on-desktop). Apps now includes Migrate in the Qt preview. An existing Home gets a ninth managed app without changing other IDs. Pick one extracted folder, review the count and available space and copy verified originals into Library. Repeating an identical Migrate import leaves local edits and Trash alone. A changed export still makes a full new copy on confirmation.

**Next.** Continue Migrate with multi-part export review. Start with disjoint and overlapping extracted parts, preserve both originals on a name conflict and rehearse a restart. Follow the Migrate section of the monorepo ROADMAP for watched folders and one-way updates. The exact-match SQLite receipt is a history of successful imports. Never use it as a provider identity or evidence that every local object still exists. Keep the desktop owner, stable provider identity and separate last-applied local content and placement. Preserve both versions on conflict and retain local files on remote deletion. No live account, merge, installer refresh or release. Physical device tests and native picker interaction remain open.

**December 19 · Follow results across Atlas pages.** See [Atlas paging](tools/parity/README.md#check-atlas-return-navigation). Linked iPhone and Android previews now have one pair of Graph arrows and a range menu. A parent pearl stays separate from the six results. The bundled web graph displays the full match count and follows a search beyond the first 96 hits. Back restores the group after inspecting an item.

**Next.** Begin the included Migrate app on the desktop owner. Start with a user-selected extracted export, repeated inventory, a verified offline restore and safe handling of changed local copies. Use the existing Files engine and the port order below. Do not connect live accounts. Physical device and Wi-Fi behavior are still unqualified. The linked phone UI does not provide payload transfer or offline authoring. No merge, release or installer refresh.

**December 19 · Recover a connection to Home.** See [connection recovery](tools/parity/README.md#check-connection-recovery). The bundled web app retries Atlas, Move, Devices and Trash reads without submitting changes. An expired shelf session hides the library. The paired native previews can retry their last Files or Atlas view when Home returns. A refused grant clears navigation and hides library controls. If a save failed, copy the draft before dismissing it. Reconnect with a new code to use different permissions. Revoking the last device stops sharing, which can look like an outage.

**Next.** The five shared personal Files behaviors pass across Qt, web, iOS and Android. The 100,000-file trial exposed adjacent Next group and Next buttons on phones. Distinguish six visible neighbors from a jump to the next owner page and recheck large tag and folder traversal. Then start the included desktop Migrate port with the extracted export rehearsal in ROADMAP. Keep the SQLite owner and use isolated sources. Native payload transfer and offline authoring remain outside the personal device grant. Unsaved drafts live in memory only. Real Wi-Fi, physical device frame pacing and OS termination remain unqualified. Local trials only. No live accounts, merge, package refresh or release.

**December 19 · Protect a draft when another client saves.** See [concurrent edit checks](tools/parity/README.md#check-concurrent-edits). Qt Files could replace a newer tag edit when someone pressed Save a second time after a conflict. Forms now recheck identity, parent and the original field before retrying. Android keeps an error beside the open draft. The browser and both phone trials exercise conflicting edits through the real Home owner. Recovery still requires reviewing the latest copy and manually reapplying the draft.

**Next.** Exercise interrupted connections, device revocation, pairing again and draft recovery across suspension on the native clients. The service already checks invalidated grants. Keep the included Migrate port gated on the remaining Atlas and Files workflows. Physical-device gestures, real networks and distribution remain untested here. The preview packages predate both this check and the return-navigation changes. No merge, release or live account access.

**December 19 · Returning to a result in Atlas and Files.** See [Atlas return navigation](tools/parity/README.md#check-atlas-return-navigation). The bundled web app restores Graph, Meta, filtered groups and Files through browser history. Paired iOS and Android trials restore the previous group, page and tag when following connections. Qt Atlas can retrace searches and tag visits in both directions. Paged Qt Files restores its filter and shelf position when returning from a file. Visits are bounded, local to the session and resolved against Home.

**Next.** Exercise conflicting edits on the connected phones, interruption and reauthorization before the included Migrate app. Keep physical performance, real networks, packaging and release checks separate. Existing local preview packages predate these changes. No merge, release or live account use.

**December 19 · Atlas camera on the web and phones.** See [Atlas camera controls](tools/parity/README.md#exercise-atlas-camera-controls). The bundled React browser and the iOS and Android trials now orbit in 3D, pan in 2D, zoom and reset inside Graph. A drag leaves the selection intact. A tap follows a connection. Meta still inspects the selection. These views project a small group of neighbors. The desktop Qt force layout remains separate.

**Next.** Preserve the paired identity and page when navigating away from search results and back. Review large-library traversal and stale edits before starting the included Migrate app. The existing one-way cloud plan still applies. Hardware frame times, native pinch feel, rotation and real-network behavior need physical checks. No release, merge or real cloud access.

**December 19 · Plasma on personal devices and the bundled web app.** See the [shared shader](apps/home-scene/plasma.frag), [lighting](apps/home-scene/lighting.json) and [device checks](tools/parity/README.md#check-the-connected-plasma-scene). The earlier mobile study put Qt WebAssembly in two WebViews. These clients use SwiftUI with Metal, Kotlin with GLES 3 and React with WebGL 2. They share a compact scene with a rotating pearl, three independently turning hoops and the desktop flower folds. Graph gives the canvas to the selected Crux. The phone menus remember one of five lighting presets. The Home browser also supports local time. The public site and Qt renderer are unchanged.

**Scope.** The compact scene targets 30 background draws per second with bounded resolution. It does not render every Qt pass. Mobile controls use platform type and menus. The projected neighborhood still needs the full Atlas interaction review. Check device battery, frame pacing, legibility, real Wi-Fi, suspension and rotation before enabling weather, idle exploration or continuous local lighting on phones. Keep Migrate behind the platform review and on the host. Retain the existing Migrate plan and one-way import policy.

**December 19 · Connected Atlas and Files.** See [pairing](apps/home-desktop/README.md#pair-a-personal-phone) and [connected trials](tools/parity/README.md#connected-native-checks). The shared Files contract now has native paired trials in addition to the four-platform checks. Added tag and search graphs, paged navigation and persistent Trash recovery. Organizing a personal library is an explicit device grant. Keep physical-device qualification separate. Next take the extracted-export and repeat-import stage of Migrate first.

**December 18 · [Paired Home](docs/adr/0106-home-pairing.md).** Personal iOS and Android previews now browse the live local Home library and save Notes and tags with per-device permission. Desktop and the bundled local browser accept drops. The initial Parity contract is narrower than the full Atlas and Files experience. Finish the connected workflows and physical-device tests before porting [Migrate](#migrate--from-the-cloud-to-the-garden). Investigate one-way imports only.

**December 18 · [Atlas and Files](tools/parity/README.md#start-on-one-client).** The initial desktop test gates passed. Parity now checks search, move, recovery, Graph and Meta selection, and tags on four clients. Web uses the local Home API with paged results. Native phone control trials still use a bundled sample. Keep migration on desktop. Next cover persistent mobile changes, authorized pairing, advanced filters and the larger interactive graph on each suitable platform. See [large personal imports](#large-personal-imports).

**December 18 · [Personal library readiness](docs/projects/home/import-readiness.md).** Desktop now packs small objects in SQLite and streams larger originals. Browsing and existing Note saves continue through import. Partial media copies resume after verification. Review checks space and matches common export metadata. The [storage decision](docs/adr/0105-home-storage.md) covers compatibility. Retain originals and back up closed profiles. Use the verified desktop behaviors as the Parity reference. Keep migration desktop-only. Local build only.

**December 18 · [Desktop first](apps/home-desktop/README.md#atlas-with-100000-files).** The normal Qt owner completed the 100,000-file import. Atlas and Files now share filters, paged destinations and scoped edits. Keep Parity feature work on hold until the desktop experience is complete. Address [storage efficiency and remaining checks](#large-personal-imports) first. Local builds only.

**December 18 · [Location trial](apps/home-desktop/README.md#one-home-installation).** The Qt header keeps the Atlas globe and shows at most a parent and current location. Choose the parent to go up. The frosted name opens Home, Library, Apps and further ancestors. Atlas calls the two directions Up and Contents. Keep the API vocabulary and the Files workflow intact.

**December 18 · [Atlas views](apps/home-desktop/README.md#meta-in-atlas).** A globe left of Home opens Atlas across the primary tabs. Graph and Meta are the two Atlas views. Only Graph shows the 2D and 3D switch. Meta shows details and previews while keeping the graph camera, dimension and branch. Browse changes branch. Open visits the destination.

**December 18 · [Native typography](docs/projects/home/design/README.md#decisions-to-carry-forward).** Home, Atlas, Files, the OS menu and Installer use Outfit for interface text. Reserve Cormorant Garamond for the Crux Garden wordmark.

**December 18 · Atlas tag graphs.** [Choose a tag](apps/home-desktop/README.md#navigate-by-tag) to place it in the center and bring matching Cruxes together in 2D or 3D. Preserve original placement. The graph keeps up to 144 matches in view together, with 24 per list page and access to later groups. This is a Qt feature.

**December 18 · [Plasma listening studies](docs/projects/home/design/README.md#plasma-ambience).** Preserve Afterglow as the gentle pad. Audition Hush as a closed-mouth hum under natural sounds. At Midnight it should be barely present. Blend over local hours and keep the soundscape independent of Gyro. The original synthesis scripts are available for experiments. No change to app playback.

**December 18 · Desktop trial.** [Atlas and Files](apps/home-desktop/README.md#atlas-with-100000-files) browsed 100,000 real small files in an isolated Garden after a verified pause and resume. [Tags](apps/home-desktop/README.md#navigate-by-tag) provide cross-folder navigation for personal Cruxes. The public caps are unchanged. The [measurements](NEXT-AGENT-HANDOFF.md#tldr) still show occasional late frames.

**Personal import capacity · Design goal.** At least 95% of people should be able to import everything in the sources they connect without hitting a count limit or manually splitting the job. Measure one total per person across all their selected sources, before any preview caps or batching. Count each intended file entry even if identical bytes share storage. Budget additional Cruxes for folders, built-ins, existing work and history. Track available storage and per-file size separately.

Keep the 100,000-file trial as a regression test and one million as a provisional engineering target, with no product quota implied. Validate coverage against a representative sample of complete, opt-in import counts, including attempts that hit limits. A [study of personal collections](https://arxiv.org/pdf/2402.06421) gives context for test sizes but does not establish the 95th percentile of intended imports.

Make **Import everything** the default for each connected source, with optional exclusions. Give the person a storage estimate before starting. Never require a file shortlist, silently skip an unsupported item or require cleanup to continue a batch. When space or access runs out, preserve progress and offer a way to resume. Report unresolved items at the end.

The [capacity experiment](tools/home-runtime/atlas-scale.cjs) reached one million synthetic file records. Real imports still have preview limits. Follow the [large import plan](#large-personal-imports) before raising them. Keep Atlas within a tentative 10,000-identity working budget and a 16.67 ms frame budget independently of collection size.

**December 18 · Atlas at 10,000 Cruxes.** Atlas is the name of the shared navigation area in Qt Home. The [10,000-Crux trial](apps/home-desktop/README.md#atlas-with-10000-cruxes) now loads nearby identities and summarizes unopened branches. Search reaches the whole authorized Garden. Maintain a 16.67 ms frame budget during gestures and visits. The Mac trial averages above 60 fps but occasional late frames remain. Before raising public limits, test physical devices, move the full metadata index and Files listing to paged storage queries, and test interrupted migration at scale.

**December 18 · Large Garden trial.** The [desktop trial](apps/home-desktop/README.md#large-garden-trial) imports 900 files in 100 folders. Both Qt maps can show 1,013 identities in this installation. Preserve a minimum of 60 frames per second during interaction. For cloud migrations, page child and search results at the API, fetch content on demand, aggregate distant subtrees and test a 10,000-item mixed and wide collection before revisiting the 1,024-entry preview limit. Track cold opening, input latency and slow frames separately. Local test build only.

**December 18 · Two force views.** The [native map](apps/home-desktop/README.md#one-home-installation) now supports 2D and 3D in Garden Map and Files. The visible neighborhood responds to a drag without issuing a file operation. Both views retain selection, hover, search and the Plasma atmosphere. Local preview only. Assess the controls on a physical trackpad and TV before release.

**December 18 · Garden continuity.** Local Qt Home and device previews carry the weather into Garden Map and Files. [Panel motion](docs/projects/home/design/motion.md#route-motion) now follows trackpad displacement and interpolates between folder layouts. The local navigation check exercises both panels, four fixed weather settings and interrupted expansion.

**December 18 · Graph focus.** In [Garden Map and Files](apps/home-desktop/README.md#one-home-installation), light follows the selected Crux and one generation of children. Distant pearls remain interactive. Hover previews a single Crux and search lights the matching pearls. Projected labels give the current selection priority.

**December 18 · Home route motion.** [Native navigation](docs/projects/home/design/motion.md#route-motion) now uses paired departure and arrival phases for pages and overlays. Files animates expansion, split, side changes and compact layouts. Preserve direct camera and divider input. [Parity](parity/features/home-navigation.json) verifies the Qt journey. Future motion choices can share this policy. No new user preference or mobile implementation shipped.

**December 18 · Trackpad exploration.** [Home](apps/home-desktop/README.md#one-home-installation) supports two-finger pan, pinch, twist and camera reset in the native graphs. [Parity](parity/features/home-navigation.json) checks that panning preserves scale and resetting preserves the selected Crux. Web and mobile adaptations remain planned.

**December 18 · Map controls.** [Qt Home](apps/home-desktop/README.md#one-home-installation) uses the active Plasma light and weather for the Garden Map, Files, search and Growth panels. Both graphs support anchored two-finger pinch and wheel zoom. [Parity](parity/features/home-navigation.json) covers desktop and leaves the other three clients planned.

**December 18 · Standalone notes.** The [Qt Home workflow](apps/home-desktop/README.md#one-home-installation) runs against the bundled local API in the desktop and device builds. A personal Note Crux has editable text, a Garden placement and named Growth versions. The reference implementation supports comparing and restoring text, rejecting stale reviews and undoing a restore. [Parity](parity/features/home-navigation.json) tracks the desktop result. Browser and mobile version recovery, broader Artifact recovery and real Gyro conversations remain open.

**Parity dashboard.** The [Home workflow](tools/parity/README.md#open-the-dashboard) uses the published CLI to compare the four clients and keep a browsable report with each check run for 14 days. Planned cases remain visible alongside verified outcomes. Local mode supports feature creation and opt-in client and screenshot commands.

**Reference-first development.** Start on the most useful platform for a feature. Test a complete journey, record its outcomes in Parity, then implement the other clients with native controls and accessibility conventions. Audit each role before combining work. [Personal Files](parity/features/personal-files.json) is the first trial. [Run the workflow](tools/parity/README.md#start-on-one-client).

**Files status.** Qt and local React read and change the same Garden. The [paired mobile trials](apps/home-desktop/README.md#pair-a-personal-phone) can search, edit personal notes, manage tags, move and restore through a revocable device grant. A disconnected sample remains available. Compare desktop, browser and mobile outcomes on a real network, including revocation during a draft. Media collections browse imported files. Playback, Games, Smart Home and live inference are separate work.

**Desktop reference for personal Files.** [Home](apps/home-desktop/README.md#one-home-installation) resolves app launches through API IDs, searches the global map and personal notes, and opens imported media collections in Files. The installed Qt probe searches, moves, undoes, trashes, restores and reveals the same note by ID in a temporary profile. The new media import test covers every app role. Preserve the demo-only paths for captures. Next use Parity to check the same user outcomes with platform-specific controls.

**December 18 · [Home as a Garden](apps/home-desktop/README.md#one-home-installation).** Desktop and device service builds use API identities for the root, Library, Apps, built-in views and personal work. The force graph and shelf navigate the same graph. The owner enforces protected destinations and personal creation separately. The map follows Gates, Gardens, Growth and Grafts. Mark and read note versions. Parity requires the installed map journey on desktop and tracks the other clients as planned. Broader version authoring, user-managed Grafts and equivalent web and mobile journeys remain open.

**December 18 · [One Home installation](docs/adr/0104-home-installation.md).** Qt Files and the packaged React client now share the local API on the same computer. The [Mac preview recipe](apps/home-desktop/README.md#one-home-installation) covers the first working flow. Keep production rollout gated on dependency review and platform checks. Next connect the remaining Home surfaces to real content, then address background service lifetime and remote pairing. iOS and Android remain separate app distributions.

**December 18 · Cross-platform Home.** [Draft PR #9](https://github.com/CruxGarden/crux-garden/pull/9) brings the four client previews together with [Parity from npm](https://www.npmjs.com/package/@cruxgarden/parity/v/0.1.0-alpha.1). Qt is the primary implementation. The SwiftUI and Kotlin navigation trials use the sample Garden. React covers lighting, with web Garden navigation still planned. The separate [Qt WebAssembly experiment](https://github.com/CruxGarden/crux-garden/tree/codex/home-wasm) remains independent of the React target.

**December 18 · [Remote Task permissions](experiments/remote-task/README.md#home-permissions-in-the-trial).** The local experiment now checks both member and device permissions. AI Off pauses simulated work while leaving authorized draft reads available. Restoring permissions or enabling AI cannot restart work through a queued command. Both direct and relay tests rejected a revoked device and an out-of-scope note on existing connections and after reconnect. Remote access remains experimental and separate from the Home download.

**December 18 · Web workspace.** Updated the [Vite development dependency](package.json) and [lockfile](package-lock.json) from 6.4.3 to 6.4.6 for the [Vite advisory](https://github.com/advisories/GHSA-p4f5-76q4-ffq7). The monorepo npm audit dropped from one critical dependency to zero reported findings. The Gyro WebGL study loaded in Chromium from the development server and built preview. The public site and native packages are separate and unchanged.

**December 18 · [Migrate source changes](apps/home-desktop/README.md#migrate-on-desktop).** Paused desktop jobs check the selected folder and nested folders before adding new items. A moved folder can be returned to its original location. A replacement folder stops the transfer even if it contains the same files. Rejected bytes no longer block a retry with the original. Changing a mounted volume’s identity can require a fresh review. Physical drive removal during a write still needs testing.

**December 18 · [Desktop recovery](apps/home-desktop/README.md#recovery-in-the-files-preview).** Files now rejects a command captured before a restart. A lost reply could previously let the same Copy request run twice. Tests interrupt the owner immediately after the transaction commits and verify membership, replay refusal and exported bytes. Reopen the app to review the result before issuing a new command. The preview has no persistent Undo or automatic retry.

**December 18 · [Compact iPhone trial](tools/parity/README.md#compact-ios-trial).** SwiftUI and Kotlin now demonstrate the same read-only journey from a film to its score through the Garden. The iPhone test also opens the score, returns twice and switches to Browse at the original film. Both trials use generated illustrations and the bundled Qt sample. Keep real files on the desktop, with phone UI coverage, physical testing and full ports open.

**December 18 · [Compact Android trial](tools/parity/README.md#compact-android-trial).** A separate offline Android sample now follows a film to its score through tappable pearls. Automated taps verified selection across Browse, Preview, Map and system Back on a disposable API 35 emulator. This exercises part of the mobile UI contract. The desktop package and public builds are unchanged.

**December 18 · [Garden navigation on phones](tools/parity/README.md#garden-navigation-on-phones).** Swift and Kotlin passed six shared logic checks apiece for links, breadcrumbs, Back, move and undo, ancestor search and preview identity. Isolated simulator and emulator runs agreed. Compact touch navigation and native rendering still need evidence. These are in-memory trials only.

**December 18 · [Gyro permissions in Files](apps/home-desktop/README.md#gyro-in-files).** The desktop preview now remembers whether Gyro can open search or propose drafts. The local service enforces Off and rechecks the session limit at manual confirmation. A restricted launch leaves manual editing and Migrate available. Next check a narrow phone workflow with Parity. Household identity and full ports remain open.

**December 18 · [Pause and resume Migrate](apps/home-desktop/README.md#migrate-on-desktop).** The opt-in Qt desktop preview can pause copying between verified entries. Resume or end the job while keeping completed copies. The live child protocol, reopening and the packaged Home path passed isolated checks. Next verify service permissions for Gyro requests.

**December 18 · [Migrate recovery](apps/home-desktop/README.md#migrate-on-desktop).** Desktop Files verifies prior copies on resume and reports durable progress after injected storage errors. Recovery passed when the process stopped between saving a file and recording its checkpoint. Next exercise pausing an active copy, physical storage limits and local service permissions.

**December 18 · [Files recovery](apps/home-desktop/README.md#recovery-in-the-files-preview).** Grouped moves, Trash changes, undo, redo and subtree copies now use the local API transaction. Reopening after a forced owner exit preserves the previous database state in four tested scenarios. Undo history remains session-only. Test real disk exhaustion and interrupted Migrate transfers separately.

**December 18 · [Home and Files](apps/home-desktop/README.md#garden-view-preview).** The opt-in desktop preview now opens Files inside Apps. Multi-select, grouped Move, Copy and Trash, copying nested Gardens, session redo, reviewing edited notes and folder filtering are implemented. Gyro can open Files, find and draft by exact text command. Confirm changes manually. The production apps and OS are unchanged.

**December 18 · [Remote access to Home](#remote-access-to-home).** Daniel wants both managed and independent connections for checking ongoing work, directing Gyro and reaching files. A [local Iroh experiment](experiments/remote-task/README.md) checks separate permissions for task control and reading a stored draft over both routes. No hosted service or mobile client yet.

**December 18 · [Garden file management](#garden-file-management).** Local Apple silicon preview on `codex/garden-files`. A Crux can gain children and keep its own work. The [Files walkthrough](apps/home-desktop/README.md#garden-view-preview) covers persistent notes, verified local Migrate copies and recovery. The browser and living map are peers. Read the test criteria and review below before expanding the platform scope.

**December 18 · [Garden View](apps/home-desktop/README.md#garden-view-preview).** Local Qt experiment on `codex/garden-view`. Compare Tree, Split and Map. A leaf opens a preview, then a full-screen sample. The map uses straight connections, pearlescent points including the root, and opt-in orbit. Links are curated examples. Keep this out of release builds. Test whether following shared dependencies beats the tree on a real project before deciding on a default.

**[Crux Garden Build](tools/parity/README.md#crux-garden-build)** is the proposed developer tool with a standalone CLI and eventual in-app controls. The monorepo consumes Parity for feature checks. The local Build branch adds a job graph across Home and API. Agent handoffs are JSON data. Scheduling, a trusted execution UI and publishing remain separate work.

**December 17 · [Shared Garden navigation](apps/home-desktop/README.md#local-garden-navigation).** Local development slice in Qt Home and the desktop workspace. The API owns identity, membership, path resolution and bounded listing. Home can create nested Gardens, move an example film and follow its existing link. Keep packaging, household authorization and network transport open. Future idea for evaluation only: a read-only filesystem view over the same owner. Specify ambiguous placement, names, stable identity and access policy before attempting a mount. No second source of placement or write path.

**December 14 · [Standalone team downloads](README.md#try-the-standalone-app).** Home 0.1.50 and OS Installer 0.1.37 for Apple silicon and Windows x64 are test builds from `919c8d9`. GitHub ZIP digests, embedded package hashes and SOURCE matched across all four downloads. Links expire December 21, 2026. Refresh the table with matching successful workflow runs before the next team test. Public desktop downloads remain [Fedora 44](docs/projects/linux.md). Public signing, dependency review, Mac notarization and hardware checks remain open.

**December 14 · [Responsive Home](apps/home-desktop/README.md).** Home, OS and Installer follow the render cadence. Manual light and weather choices apply directly, including after a Clear launch. Local time and scheduled showers still progress naturally. Keep the experimental voices and desktop updater out of this release. Run `--check-demo --calm` and the live smoke test. Verify the signed OS feed and Fedora promotion against the merged revision before updating public links. The preceding quiet Garden shipped in OS alpha.23 and Fedora preview 3.

**December 13 · [Interactive Plasma preview](https://github.com/CruxGarden/crux-garden/pull/5).** Merged at `215527e`. The [signed OS preview](https://github.com/CruxGarden/crux-garden/releases/tag/os-v0.2.0-alpha.21) and [Fedora 44 Home and Installer](https://github.com/CruxGarden/crux-garden/releases/tag/fedora-preview-2) shipped for both architectures. Mac and Windows public distribution still requires platform signing and dependency review. Use Settings → Play demo or F9, Esc to take over and F8 for frame timing.

**Plasma design.** Keep the equal 0.116 radial steps, the outer silhouette and pearl, muted controls, checkmarks for saved choices, and outlines for keyboard or remote focus. Preserve Library focus on artwork. Keep “OS Preview” together. Use a pipe only between distinct shortcut groups or levels. A matching homepage with Gyro, the wordmark, newsletter and system lighting is a separate design study. Leave the live site unchanged.

**December 13 · [Screen checks and library replacement](docs/projects/dependency-review.md#rebuilding-qtsvg-for-the-mac-home-check).** Desktop and OS builds passed isolated Settings, F9 and F8 checks. Keep live TV timing open. All 167 shared source files matched across Home 29, OS 17, Installer 16 and [Installer 17](https://github.com/CruxGarden/crux-garden/actions/runs/49168568821). Installer 17 passed every job at `9b42a09`, including Windows. The combined report matched an independent replay of all five input artifacts. The previous OS and Home runs are from `9c26733`. Keep distinct revisions separate for promotion.

**December 13 · Plasma candidates.** At `9c26733`, [OS 17](https://github.com/CruxGarden/crux-garden/actions/runs/49165312308) passed including the ARM disk and [Home 29](https://github.com/CruxGarden/crux-garden/actions/runs/49165312250) passed including Windows graphics. [Installer 16](https://github.com/CruxGarden/crux-garden/actions/runs/49165312219) passed platform checks but failed the combined report. Keep Fedora's CPack staging tree inside the build container and copy only the validated RPM. Installer 17 verified the fix. No release change.

**December 13 · [4K screen tour](experiments/plasma-daylight/README.md#4k-library-timing).** Keep the large Library illustrations at up to two pixels per stage unit. In isolated 4K Mac runs, Library p95 fell from 18.28 to 15.29 ms. Run the repeatable tour from Settings or F9 and check F8 on real displays. Candidate tests are separate from public releases. Continue checking [draft #5](https://github.com/CruxGarden/crux-garden/pull/5) at the actual head.

**December 13 · [Screen testing](experiments/plasma-daylight/README.md#compare-screens).** [Draft #5](https://github.com/CruxGarden/crux-garden/pull/5) adds the Settings side panel, visual Layout and Icons choices, a live 48-second tour (F9), fullscreen on desktop (F11) and shared F8 performance measurements. Installer now checks all four candidate packages and records a combined [test report](docs/projects/distribution.md#test-one-design-on-several-screens). Confirm all three workflows for the same revision before testing. The release gates remain in force.

**December 13 · Installer capture.** Wait for a fresh Qt frame after the metadata request, log cold-start timing and check the rendered nucleus. Both lighting modes passed locally with nine lit samples on M3 Pro. Verify Fedora ARM on the next [Installer run](https://github.com/CruxGarden/crux-garden/actions/workflows/os-installer.yml). Keep all source kits for seven days and record the Mac helper digest and revision.

**December 13 · Evaluation checkpoint at cb7eb00.** [Home 27](https://github.com/CruxGarden/crux-garden/actions/runs/49161510389) passed all four package builds, Windows graphics and assembly. Publication was skipped. [Installer 13](https://github.com/CruxGarden/crux-garden/actions/runs/49161510321) passed Mac, Ubuntu and Fedora x86_64. Fedora ARM64 timed out during installed capture. Windows passed. Recheck [OS 15](https://github.com/CruxGarden/crux-garden/actions/runs/49161510320) before promotion. Public versions are unchanged.

**December 13 · [Frosted Plasma icons](https://github.com/CruxGarden/crux-garden/pull/5).** Draft #5 adds color to the same frost used by the panels. On Apps, press C or open Settings → Icons to compare Mist, Bloom (default) and Prism without leaving the screen. The normal desktop profile remembers the choice. OS choices last for the session. Review on a TV before promotion. Use the latest revision of #5 for evaluation. It targets main and includes the runtime codec change from #4.

**December 13 · [Interactive Plasma evaluation](experiments/plasma-daylight/README.md#try-the-demo).** Daniel wants the same design across OS images, standalone Home and the Installer UI. Branch `codex/plasma-evaluation` includes the desktop work and the OS codec restriction. Test Night, Daylight and Local time, Home arrangements, twelve Library and Apps previews, scripted conversations and history. The helper uses the same scene and still selects only signed releases. A merge into main starts OS publication and needs Daniel’s approval. No release or channel changes yet.

**December 13 · [Conversation performance](experiments/plasma-daylight/README.md#conversation-frame-times).** The revised Focus and Chat study on M3 Pro averaged about 116 frames/s at 1080p and 4K with the default forest. About 3.5% of Qt render intervals exceeded 16.67 ms. Check presentation on an awake 60 Hz TV, especially on integrated graphics with inference or playback. This is a native study only. Released packages are unchanged.

**December 13 · [Focus and Chat](experiments/plasma-daylight/README.md#conversations-with-gyro).** Daniel wants both views to support typing with voice off. In Focus use a smaller Gyro at 43% height above two lines of reply and the input. In Chat center the larger Gyro vertically beside a single right panel with named conversations, history, search and drafts. Keep dark selections quiet and preserve light mode. The native study uses scripted replies and opt-in local test storage. [Plasma icons](experiments/plasma-daylight/README.md#plasma-icons) belong to the Mood. Later try the same layout with [a person’s avatar or video](experiments/plasma-daylight/README.md#people-avatars-and-video). No calling, live AI or production Mood import is included.

**December 13 · [Apps in the garden](experiments/plasma-daylight/README.md#apps-in-the-garden).** Daniel prefers the more open Apps study. Eight illustrated icons sit directly on the garden. Focus lifts an icon and puts frost behind its label. The subsequent frosted version adds three color strengths. These are native visual studies. The icons do not launch apps. Review focus and contrast on TV before shipping.

**December 13 · [Gyro in the header](experiments/plasma-daylight/README.md#gyro-in-the-header).** Daniel suggested giving Library and Apps the entire content area. In the native study the live Gyro moves to the center of the top row. Both tabs use the available width, and returning Home restores the chosen layout. Try the small rotating mark from the couch before deciding. This is a design experiment with sample content. The public builds are unchanged.

**December 13 · [Home navigation and display](experiments/plasma-daylight/README.md#home-layout).** Daniel wants an open header with frost only on the active tab, a customizable Home and animated panel changes. Center Gyro when Home is empty. Offer either side for a single display or a carousel. The study moves playback to the top and softens nearby flowers until idle. Try Home, Library and Apps to reduce overlap. The labels and optional pinned shortcuts are proposals. Validate finding a film, resuming a book and scheduling an event on TV. Integrations and public builds remain unchanged.

**December 13 · [Frosted Plasma panels](experiments/plasma-daylight/README.md#frosted-panels).** Daniel wants a quieter, unified surface so Gyro and the forest lead. The native study uses deep eucalyptus at night, muted sage by day and less reflected light on night rims. Use `--night` to hold the dark treatment or `--sunrise` to compare the two. The released Mood is unchanged.

**December 13 · [Sunrise](experiments/plasma-daylight/README.md#sunrise).** The native daylight study now offers a 24-second dark-to-light preview. Warm light filters through the canopy, then settles into jade. Daniel wants the depth preserved with a quieter distant forest. A separate lens pass softens the far field while keeping the nearby flowers and Gyro sharp. No change to the released Mood.

**December 13 · [Plasma daylight study](experiments/plasma-daylight/README.md).** Preserve depth and mystery as daylight comes through a dense green canopy. Gyro and the flowers share iridescent highlights. Daniel prefers muted sage panels that blend into the scene. The artificial fern border is gone. The released dark Mood stays unchanged.

**December 13 · [Dependency review](docs/projects/dependency-review.md).** No packaging blocker found in the four Fedora preview RPMs. Mac and Windows need Qt source evidence and platform-specific review. OS alpha.12 includes OpenH264 on both architectures. Both candidate runtimes passed with the compatibility stub. The OS fix and desktop changes are together in draft #5.

**December 13 · [Desktop license checks](experiments/home-audit/sources/reviewed.tsv).** Mac and Windows packaging now checks 49 distinct Qt third-party records across four packages, requires the reviewed Qt license options and rejects unexpected binaries. Added missing credits and excluded optional DirectX compilers from Windows Installer. Release approval remains separate.

**December 13, 2026 · [Public Fedora checks](https://github.com/CruxGarden/crux-garden/actions/runs/49145760836) passed on x86_64 and aarch64.** Both installed the published Home 0.1.23 and Installer 0.1.6, rendered all three scenes and removed both apps. [Windows Installer 0.1.9](https://github.com/CruxGarden/crux-garden/actions/runs/49144988654/job/151178653497) restored the missing garden and Gyro. [Home 0.1.24](https://github.com/CruxGarden/crux-garden/actions/runs/49143662983) passed all package and assembly checks. [PR #3](https://github.com/CruxGarden/crux-garden/pull/3) remains a draft. No OS or Fedora release changed.

**December 13, 2026 · [Windows graphics](apps/os-installer/README.md#direct3d-rendering).** The Installer test accepted a screenshot despite HLSL errors X3500 and X3511. The next Windows build checks the shader log and rendered pixels. The prepared HLSL no longer has the two indexed writes.

**December 13, 2026 · [Fedora public checks](docs/projects/distribution.md#verify-a-published-fedora-preview).** Added a verified download command and separate post-publication test for both architectures. Check the branch run against the existing release. No promotion or rebuild is needed.

**December 13, 2026 · [Packaged notices and sources](experiments/home-audit/sources/README.md#packaged-notices-and-sources).** Corrected missing separate copyright records, including JPEG. All 127 texts matched the pinned Git trees for each platform. Home and Installer now prepare Qt notices before Mac signing and Windows setup. Check both branch workflows. Keep the release gates in place.

**December 13, 2026 · [Mac notarization recovery](docs/projects/distribution.md#resume-an-interrupted-apple-submission).** Local Home and Installer signing now retains the submission ID before waiting. Offline tests covered interrupted waits and ticket validation failures. [PR #3](https://github.com/CruxGarden/crux-garden/pull/3) remains a draft. Apple submission, Windows signing, clean-system checks and dependency review remain open.

**December 13, 2026 · [Living Plasma Garden OS alpha.12](https://github.com/CruxGarden/crux-garden/releases/tag/os-v0.2.0-alpha.12) and [Fedora 44 preview 1](https://github.com/CruxGarden/crux-garden/releases/tag/fedora-preview-1) are public.** PR #2 merged as `f3d42ab`. The OS preview feed and both UEFI installer and direct disk downloads were verified for x86_64 and ARM64. Home idles after 90 seconds on the OS. Desktop Home needs `--idle-seconds 90`. See [distribution and signing work](https://github.com/CruxGarden/crux-garden/pull/3) before a Mac or Windows release. Physical hardware and Secure Boot remain unverified.

**December 13, 2026 · [Fedora preview 1](https://github.com/CruxGarden/crux-garden/releases/tag/fedora-preview-1).** Home 0.1.23 and Installer 0.1.6 are public on Fedora 44 for x86_64 and aarch64. All four RPMs and both source kits passed full download and checksum checks at `f3d42ab`. [PR #3](https://github.com/CruxGarden/crux-garden/pull/3) covers test-only [Windows setup](https://github.com/CruxGarden/crux-garden/actions/runs/49137635584) and [Mac signature checks](experiments/home-audit/README.md). Apple notarization, a Windows publisher identity, clean-machine trust and source review remain open.

**December 13, 2026 · [Apple verification](docs/projects/distribution.md#apple-signing-and-notarization).** Home and Installer passed the local signature checks on mounted DMGs. The helper rejected a different team and a different app. No Apple notary submission was made.

**December 13, 2026 · [Windows Installer](apps/os-installer/README.md#windows-setup-checks).** Build a per-user setup file, check the installed application and require a publisher identity for signed packages. The first workflow test is unsigned.

**December 13, 2026 · [Fedora promotion](docs/projects/distribution.md#promote-tested-fedora-rpms).** Publish paired Fedora packages with GitHub attestations from the same main revision. The Mac Home and Installer disk images passed Developer ID signing locally. Notarization, Windows publisher signing and review of bundled dependencies remain open. See [ADR 0103](docs/adr/0103-home-desktop-distribution.md).

**December 13, 2026 · [Living Plasma Garden](docs/projects/os/preview.md#home-and-recovery).** Daniel authorized the squash merge and OS preview. Device Home now enables idle exploration after 90 seconds. Check the [signed feed](docs/projects/distribution.md#check-the-live-version) for the published tag. Keep separate signing and source checks for standalone downloads.

**December 13, 2026 · [From a code change to a download](docs/projects/distribution.md).** The [public check](os/verify_public.py) verified alpha.7 at `e2d1485` and all four image ranges. The public OS still has the earlier scene. Home, the helper and the living forest remain internal. The new read-only workflow checks main OS releases after publication.

**December 13, 2026 · [Linux compatibility](docs/projects/linux.md).** Fedora 44 is the first shared desktop target. [Home 0.1.20](https://github.com/CruxGarden/crux-garden/actions/runs/49122481092) and [Installer 0.1.4](https://github.com/CruxGarden/crux-garden/actions/runs/49133309260) passed RPM tests on x86_64 and aarch64. Both remain internal. The signed OS preview targets x86_64 and ARM64 UEFI independently of the host distro.

**December 13, 2026 · [Home Qt source review](experiments/home-audit/sources/README.md#reconstructing-the-sdk-revisions).** Changing only Git committer timestamps reproduced the Qt Declarative SDK revision and the Qt Multimedia tag hashes for Mac and Windows. Each four-module audit now accounts for 46,964 file hashes, including one inferred metadata file. Both checks still require review. Keep public Home distribution disabled.

**December 13, 2026 · [Crux Garden Installer](apps/os-installer/README.md).** Native preview in [draft PR #2](https://github.com/CruxGarden/crux-garden/pull/2). Builds and tests passed on [Mac](https://github.com/CruxGarden/crux-garden/actions/runs/49127820254/job/151123800891), [Windows](https://github.com/CruxGarden/crux-garden/actions/runs/49127820254/job/151123800897) and [Ubuntu](https://github.com/CruxGarden/crux-garden/actions/runs/49127820254/job/151123800911). The internal Apple Silicon DMG verified the live alpha.7 ISO. The helper delegates drive selection and flashing to GNOME Disks on Fedora and balenaEtcher on Mac and Windows. Keep it private pending signing, notice review and physical media testing. No change to OS publishing.

**December 13, 2026 · [Shared native Home](docs/projects/os/README.md#shared-native-home).** [OS candidates](https://github.com/CruxGarden/crux-garden/actions/runs/49122481047) and [internal Home 0.1.20](https://github.com/CruxGarden/crux-garden/actions/runs/49122481092) passed at `15bd0d8` on [draft PR #2](https://github.com/CruxGarden/crux-garden/pull/2). Both ISOs, both disk images and all four standalone packages use the living Plasma forest. Only the OS adds system controls and the recovery signal. Daniel owns the merge. The signed public preview remains alpha.7 with the earlier Home.

**December 13, 2026 · [Internal Home 0.1.18](https://github.com/CruxGarden/crux-garden/actions/runs/49115227904).** All four packages, Windows graphics and assembly passed at `ee04d63`. Windows installed 38 binaries instead of 57. Its Actions archive shrank 23.2%. All five deployed Visual C++ DLLs matched the toolchain copies. The [notice audit](experiments/home-audit/sources/README.md#license-text-checks) checked 123 license texts per platform against pinned Qt source trees. Keep public distribution disabled.

**December 13, 2026 · [Standalone Home notice review](experiments/home-audit/sources/README.md#third-party-notice-review).** Following the Qt dependency graph found three additional attribution records, including WebGradients. Collected 45 notice candidates for a local Mac bundle and 44 for the Windows 0.1.17 setup. Seven Mac and eight Windows candidates rely on license identifiers alone. Keep publication disabled.

**December 13, 2026 · [Internal Home 0.1.17](https://github.com/CruxGarden/crux-garden/actions/runs/49092087465).** All four desktop packages, Windows rendering and assembly passed at `c302c4c`. Windows restored the original executable byte for byte after upgrading to a distinct build. The operator checks the Windows file version and Fedora RPM identity before installation. [Qt source review](experiments/home-audit/sources/README.md#git-metadata-follow-up) accounts for 46,963 of 46,964 SDK file hashes per platform. Keep publication disabled.

**December 13, 2026 · [Interrupted Mac updates](apps/home-desktop/README.md#interrupted-mac-update).** [Internal Home 0.1.16](https://github.com/CruxGarden/crux-garden/actions/runs/49081432113) passed all four package jobs, Windows rendering and assembly at `7ee7bb4`. The standalone operator updater now rejects an unexpected bundle version before replacement, swaps directory names atomically, and keeps both copies recoverable through the final launch and version checks. Explicit `recover` restores an interrupted exchange. Public updates and unattended recovery remain gated.

**December 13, 2026 · [Standalone Home 0.1.15](https://github.com/CruxGarden/crux-garden/actions/runs/49076052576).** All four internal packages, Windows software rendering and assembly passed at `b24176e` in [draft PR #2](https://github.com/CruxGarden/crux-garden/pull/2). On the [M3 Pro at 1080p](experiments/home-profile/README.md#mac-gpu-follow-up), eco, default and detail all averaged about 118–119 fps with 54%, 70% and 99% whole-device GPU activity. Keep 1280 as the default forest width. Test eco on lower-power hardware. The visualizer stays a roadmap idea.

**December 13, 2026 · [Qt source and attribution review](experiments/home-audit/sources/README.md).** 46,538 SDK file hashes matched on each platform. Missing Git metadata, different tag records and unresolved revision evidence are recorded. Keep publication off until the review and independent platform checks are complete.

**December 13, 2026 · [Standalone installer tests](apps/home-desktop/README.md#standalone-installer-checks).** Added an installed Windows software OpenGL test, switched Windows to native multimedia, and included Qt inventory checks for Mac and Windows. Qt’s bundled Windows software driver failed the new test with GLSL 1.30. Plasma needs 3.30. The [isolated Mesa test](https://github.com/CruxGarden/crux-garden/actions/runs/49075658229/job/150959844148) then passed both 960×540 images and Home → Gyro → Home. The follow-up places the Visual C++ runtime beside Home and verifies its installed hashes. Keep physical Windows graphics, audio and public trust checks separate.

**December 13, 2026 · [Gyro as a music visualizer](#gyro-as-a-music-visualizer).** Explore music playback that lights Gyro and the surrounding Plasma forest. Concept only.

**December 13, 2026 · Living Plasma in [standalone Home](apps/home-desktop/README.md).** [PR #1](https://github.com/CruxGarden/crux-garden/pull/1) landed as `c04e7e3` with the story notes, logo exporter and initial installers. [PR #2](https://github.com/CruxGarden/crux-garden/pull/2) opens the desktop app over the forest. [Internal candidate 0.1.12](https://github.com/CruxGarden/crux-garden/actions/runs/49073483271) at `0bbb2b7` passed all four installer jobs and assembly with the smaller Mac package and per-platform file lists. Sound and idle exploration are opt-in. The OS keeps its previous scene. These builds remain internal.

**December 13 · [Render comparison](experiments/home-profile/README.md) and [Mac payload review](experiments/home-audit/README.md).** Home rendered at about 60 fps in a 4K Xwayland window on the RTX 5080. Frame intervals at p95 were about 23 ms. Repeat with the TV awake and on integrated graphics. The Mac inventory matched 89 binary names to Qt records. Public signing, source and notice review, paired updates and recovery are still open.

**December 13, 2026 · [Plasma wordmark](docs/projects/gyro/README.md#plasma-and-the-crux-garden-mark).** Six static PNGs and the [native exporter](experiments/plasma-garden/README.md#export-the-plasma-wordmark) are tracked. Keep animation files local.

**[Story mode](#story-mode) · deferred.** The living plasma flowers represent the energy of creation. Players use them to make things. Keep story mode optional and separate from the current Plasma Mood work.

**December 12, 2026 · Plasma is a verdant alien landscape.** Daniel selected [Understory](experiments/plasma-garden/README.md) as the reference for the default Plasma Mood. Place the viewer inside a dense, horizonless forest. Gyro lights the haze and the translucent growths around it. Its rings share their iridescence. Home overlays the living forest. The separate Qt study now includes local-time daylight and occasional wind, rain and distant thunder. Gyro exploring the flowers after inactivity is an opt-in experiment. At this checkpoint the desktop installers and OS used the earlier scene.

**December 12, 2026 · [Standalone Home PR #1](https://github.com/CruxGarden/crux-garden/pull/1).** [Candidate 0.1.10](https://github.com/CruxGarden/crux-garden/actions/runs/49064017625) passed all four installer jobs and assembly. Internal only. Both Fedora architectures passed installed graphical tests through upgrade and downgrade. The Windows installer fixture passed replacement and removal. Windows graphics remain unverified. A local Apple Silicon Developer ID build passed Home → Gyro → Home. Gatekeeper rejected the unnotarized image and the updater left the destination unchanged. Public signing, third-party sources, real release updates and unattended recovery remain open. Keep the OS channel independent.

**Product direction.** [Built-in activities](ROADMAP.md#doing-things-together) can open directly in Home. Future [app definitions](ROADMAP.md#portable-app-definitions) should be editable by hand and [with Gyro](ROADMAP.md#designing-with-gyro). Other [3D places](ROADMAP.md#moods-as-3d-places) remain proposals.

**December 12, 2026 · [OS 0.2.0-alpha.7](https://github.com/CruxGarden/crux-garden/releases/tag/os-v0.2.0-alpha.7) live.** [Install](docs/projects/os/preview.md) · [Evidence](docs/projects/os/README.md) · [Release workflow](https://github.com/CruxGarden/crux-garden/actions/runs/49058948752) · [Trust](docs/adr/0102-os-preview-trust.md). Four signed downloads. The x86-64 KVM guest passed fresh disk boot, a live upgrade from the corrected alpha.5 installation and a manual rollback with data retained. Earlier tests covered both USB installers, both disk architectures and automatic recovery from a broken Home. Physical testing deferred. Continue with standalone Home builds.

**December 12, 2026 · OS first.** Complete signed x86-64 and ARM64 installation, main-branch delivery, automatic updates and recovery before resuming standalone packaging. The [device controls](docs/projects/os/README.md#device-candidate) passed an x86-64 USB install and power cycle in KVM. Physical GPU tests remain open.

**December 12, 2026 · OS quick start.** Share the [general installation guide](docs/projects/os/install.md) or [two-page PDF](docs/projects/os/Crux-Garden-OS-Installation-Guide.pdf) for alpha.1. The public ISO boots an installer. The temporary USB runner and other previews are separate private builds. Both download URLs and the checksum manifest were checked. Physical USB boot remains unverified.

**December 12, 2026 · Graphics readiness.** Start the [physical trial](docs/projects/os/first-install.md#graphics-and-motion) with integrated Radeon graphics. Before RTX testing, build an x86-64 candidate with Fedora mesa-vulkan-drivers, check NVK and its manifest in the image and log the actual GL renderer and frame intervals on hardware. Keep the original release immutable.

**December 12, 2026 · OS-13.** [Offline update and rollback](os/tests/bootc/README.md) passed on the x86-64 VM with a test layer and persistent synthetic files and SQLite data. OS-13 is partial. Next test [bare metal on a spare disk](docs/projects/os/first-install.md), recovery from failed boot, a signed update source and data compatibility across application versions.

**December 12, 2026 · OS 0.1.0-alpha.1.** [Release procedure](os/release/README.md) · [Install guide](os/poc/INSTALL.md) · [Checksums](os/release/os-v0.1.0-alpha.1/SHA256SUMS). The VM-tested full images are live in a [tagged GitHub prerelease](https://github.com/CruxGarden/crux-garden/releases/tag/os-v0.1.0-alpha.1) with single-file downloads from iso.crux.garden. Keep anonymous S3 access blocked. New builds are separate candidates. Preserve historical URLs and digests. The first release has no automatic updates, signing, physical hardware certification or real assistant services.

**Verified December 12, 2026.** The annotated tag points to `83bb2c2`. [Publication](https://github.com/CruxGarden/crux-garden/actions/runs/49043356061), [both independent ISO builds](https://github.com/CruxGarden/crux-garden/actions/runs/49041953722) and [all three desktop packages](https://github.com/CruxGarden/crux-garden/actions/runs/49042992771) passed. Both CDN downloads matched the tested originals. The seven GitHub assets matched the recorded hashes. Desktop packages are short-lived test artifacts. On slow software rendering, wait for both transition endpoints instead of sampling after a fixed delay.

**December 12, 2026 · [Direct Home preview](apps/home-desktop/README.md).** Prefer a native install for demonstrating the TV scene. The [desktop builds](.github/workflows/home-desktop.yml) reuse the OS renderer. Local macOS arm64 and Fedora x86-64 installed builds passed Home → Gyro → Home. Test Windows separately. Keep the VM preview for OS evaluation.

**December 12, 2026 · OS release candidates.** [GitHub Actions](.github/workflows/os-build.yml) builds the two full offline ISOs in disposable Fedora builders. Keep release hosting separate from Git and short-lived CI artifacts. Use a tagged GitHub prerelease linking full downloads on iso.crux.garden. See the [distribution stack](os/release/downloads.yml). Test each candidate before promotion.

**December 12, 2026 · Try Crux Garden.** [Preview guide](os/poc/TRY.md) · [Build and test record](os/poc/README.md#arm64-and-try-crux-garden). Offline x86-64 and ARM64 installers, two read-only runners, an Apple Silicon app, a Windows x64 launcher and a private desktop browser VM demo are available as private proofs. Mac, Parallels with 3D off, x86 KVM and Chromium reached Home. Verify Windows WHPX, physical USB, NVIDIA support and clean shutdown before wider trials. OS-13 update and rollback remain open.

**OS-13 · December 12, 2026 · Partial.** The [Home POC installer](os/poc/README.md) passed an offline UEFI VM install, owner console access, scripted Gyro interaction and reboot to Home. Next, test image updates and rollback with synthetic data. Physical TV hardware and distribution remain unqualified.

**Distribution · December 12, 2026.** [Qt review and release checks](#qt-distribution-review) cover commercial hardware and MIT source publication.

**December 12, 2026 · Experiment preservation.** [Home studies](experiments/home-studies/README.md) retains the source and measurements behind the Home designs. Compare the archived studies before porting the chosen behavior into the device UI. The integration and Linux hardware tests remain open.

**Platform · December 12, 2026.** [Home architecture and MVP](docs/projects/home/README.md) · [0101 · Platform decision](docs/adr/0101-home-platform.md) · [OS sequence](docs/projects/os/README.md). Build the device console in Qt Quick. Prove Fedora bootc in a VM before choosing the base. The proposed standard image includes Home and an owner CLI.

**Home · December 12, 2026.** [Botanical Plasma](#home-visual-direction) defines the shell, Gyro conversation and visual review criteria for Home. Design reference complete. Implementation remains open.

**Media ownership · December 12, 2026.** [MVP proposal](#media-ownership) — Aim for one verified way to buy and keep a local copy in each supported media category. Use existing sellers. Where no suitable source exists, keep local import available and defer purchasing.

**Plasma and Gyro · December 12, 2026** — Plasma is the default Mood. [Offering one customizable Mood at launch](#plasma-mood) is the current proposal. Keep movies and animated previews local. The [Gyro mark](docs/projects/gyro/README.md#plasma-and-the-crux-garden-mark) is a candidate to succeed the circled plus. [Logo studies](apps/gyro/native/README.md#crux-garden-logo) · [Native handoff](docs/handoffs/gyro-poc.md).

## Large personal imports

**December 19 · [Source checks](docs/projects/home/import-readiness.md#reviewing-a-failed-source-check).** The desktop owner can inspect a manual review failure before the first transfer and retry from the previous checkpoint. The check does not change the provider cursor. Keep scheduled hints and completed copies separate.

**December 19 · [Reviewing individual copies](docs/projects/home/import-readiness.md#reviewing-individual-copies).** Desktop Migrate can select a checked version by identity after disconnecting. Keep private result details with the owner and normal Files access on the clients. Recovery remains manual.

**December 18 · [Storage and concurrent reads](docs/adr/0105-home-storage.md).** The desktop reference passed the 100K import and mixed audio, video and photo trials. See [measured limits and proposed gates](docs/projects/home/import-readiness.md). Targets are one million live files plus metadata and Trash headroom, a 12 TB collection and verified 256 GiB individuals. The current guard permits 256 GiB per file, 1 TiB per job and 250,000 entries in all. Verify real workloads and restore before increasing the other guards. The local web client now requests paged results. Next address remaining full snapshots on the older `/api/files` endpoint, explicit offline repacking of older profiles and complete provider reconciliation. The current import review estimates space and matches limited metadata. Resume reuses verified prefixes and independent Note edits are serialized. Preserve existing content. Test complete imports and count households hitting exceptions before claiming coverage.

**Desktop checkpoint, December 18.** Use the same owner policy in a normal installation and an isolated test. 250,000 Files entries including Trash is a preview safeguard, not a verified capacity. Standard import, restart, exact content checks, grouped edits, scoped Growth, multi-tag, type, date and text filters, and page history now have local coverage. Keep the desktop as the reference. Daniel explicitly deferred cross-platform feature work in Parity until Atlas and file management are fully implemented. No public release.

**Earlier storage study.** 100,000 tiny generated documents used 964.8 MB allocated for the current library alone on APFS. In a separate database, a WITHOUT ROWID table with a binary SHA-256 primary key and blob payload reduced the equivalent total to 201.3 MB including the unchanged metadata DB. All 199,001 hashes checked after reopening. This is an experiment only. Evaluate a small-object store, keeping large objects as files. Preserve content hashes, immutable histories, owner-only access and the ability to back up and restore. Test durability across blob publication, owner commits, low disk, interrupted writes and updates, including existing profiles, before changing the format. Revisit the remaining 149.7 MB metadata footprint and measure mixed media. Do not infer savings for large media from this fixture.

**Earlier trial.** [Migration](apps/home-desktop/garden-view/migrate.cjs) reviews a directory at a time and stores checksummed inventory pages and a progress checkpoint. The [owner](apps/home-desktop/garden-view/file-owner.cjs) primes temporary SQLite indexes for large collections. The isolated 100,000-file test passed a clean interruption, restart, path and byte checks, paging and exact tag navigation. Still test loss of power, space exhaustion, large media, concurrent browsing, permission changes, client cancellation, deep trees, less capable hardware and sustained edits.

**Tags as personal navigation.** Store tags on the Crux regardless of content type. Preserve identity, placement and explicit Grafts. Use one label vocabulary across notes, file imports, Gardens and future user-owned apps. Respect permissions on managed destinations. Atlas lists tags, counts and results. A tag opens a temporary graph with the tag at the center. Follow a pearl back to the corresponding Crux or return to the prior branch. Saved multi-tag views, backlinks and curated reading paths are potential next steps for personal knowledge management, Zettelkasten and digital gardens.

**Proposed AI assistance.** With explicit permission a connected provider could suggest labels after import. Reuse the owner’s vocabulary, process small resumable batches outside the import path and keep items searchable while this runs. Explain which content would leave the device. Respect AI Off. Review proposed changes together, retain existing tags, allow corrections and provide bulk accept, reject and undo. Do not silently publish tags. No automated labeling in this trial.

**Proposed design for Home.** One person starts one import. Batching, indexing and retries belong behind the [local API](docs/adr/0104-home-installation.md). An installed desktop and a hardware Home need the same behavior. Connected clients should be able to browse and search as soon as the first batch is ready.

1. **Discover incrementally.** Stream listings into a durable queue per job. Save each source cursor with the entries it covers. Assign stable destination IDs and preserve parent relationships. Identical content may share bytes while retaining each intended file. Track file count, folders, expected bytes and exceptions separately. Limit concurrent reads and bytes in flight.
2. **Recover safely.** Keep the [paged transfer](apps/home-desktop/garden-view/migrate.cjs) checkpoint bounded. Losing a reply must not duplicate an entry. Resume by reconciling the in-flight IDs with verified content and membership. Preserve source replacement checks, pause on insufficient space or lost access and report unresolved items. A retry must never duplicate a committed file or overwrite a changed one.
3. **Page through the API.** Replace full metadata loads in the [Files owner](apps/home-desktop/garden-view/file-owner.cjs). Query children, Grafts and search results by stable sort key plus ID. For Atlas request 24 rows and one lookahead. Bind opaque continuation tokens to the caller, Garden, revision, filter and sort. Recheck permissions and hidden ancestors before returning rows, snippets or counts. Refresh stale pages after moves, trash, restore or access changes. Keep indexes consistent on edits. Cancel superseded requests and keep exact totals off the critical path.
4. **Choose search plans by match density.** Test a title index for rare substrings and an ordered seek for common filters. Include short terms, international names, empty results and mixed file types. A seek can scan the whole collection on a rare term. Measure before choosing a production index. Keep only nearby identities and branch summaries in Atlas and bound the number of rows any client retains.
5. **Prove the complete path.** First import 100,000 real test files through normal service commands in an isolated profile. Exercise wide and deep folders, repeated names, duplicates, interruption before and after commit, disk exhaustion, restart, and browsing during import. Reconcile every source entry and verify bytes, permissions and last-page reachability. Measure peak disk space including staging, memory, startup, query latency and late frames on modest hardware. Repeat at one million before making a capacity claim.

## Moods as 3D places

**Plasma ambience · December 18.** Keep [Daniel’s choral pad reference](docs/projects/home/design/README.md#plasma-ambience) for the Garden soundscape. The listening notes include a timed swell and recurring pitches from the December 18 clip. The first listening studies are available above. Evaluate longer listening before choosing a runtime design.

**Concept · December 12, 2026.** A Mood could put the room around you inside a place. Show a real-time 3D environment behind the interface, with a soundscape, lighting, environmental effects and occasional events. A person could leave the TV and speakers on just to spend time there. Plasma takes its identity from the alien forest. These other settings are future ideas.

| Place | What stays present | An event you might catch |
| --- | --- | --- |
| Paris café | A table by the window, soft conversation and movement in the street | A passing tram casts light across the table and Gyro, rattles a cup and fades into the distance. |
| Natural vista | A valley, water below and wind in nearby grass | A gust moves through the foreground, reaches the treetops and dies away as the lake settles. |
| Robotic factory | A deep assembly hall, distant machinery and a slow mechanical rhythm | A gantry carries a part overhead. Its shadow crosses the floor, the motor changes pitch and the room returns to its steady hum. |

**One event, multiple senses.** Give each event a location, timing and duration. Drive animation, light, reflections and spatial audio together. Vary the quiet intervals and avoid stacking attention-grabbing events. A scene can develop rhythm without a music track. Keep music optional and give voices and media priority. Let the user control ambience, event frequency, effects and motion independently. Silent and reduced-motion versions should still convey the place.

**Keep Home usable.** Let the Mood own the environment. Keep text, input, focus and access rules in Home. Match panel refraction and Gyro reflections to the scene. Move the viewpoint sparingly during the transition to conversation and restore it on return. When Gyro or a person speaks, lower the ambience and hold distracting events. A Mood event must have no authority to use a microphone, open an app or act on private information.

**[Plasma design reference · Understory](experiments/plasma-garden/README.md) · December 12, 2026.** The Mood is called **Plasma**. Understory is the name of its native study. Surround the viewer with strange curving growths, deep pockets of darkness and green-black haze. Keep the horizon out of sight. Keep detail sparse on the nearest iridescent flowers. Gyro carries the light, changing what is visible as it approaches. The rings and growths should look like the same material. On entering Home, Gyro glides to its place first. The clock, greeting and search appear, then the bottom glass panels slide into position. The same movement plays in reverse when dismissed. The scene uses procedural perspective layers with a constrained camera. Keep music off. No movies, installer files or audio recordings belong in Git.

**Current scope · living Plasma.** Keep Home usable over the forest. Let daylight filter through the canopy, wind bend the growths and passing storms change the light and sound together. Gyro remains the nearby light source. The native study simulates weather locally. A future integration should use shared Schedules for timed events and keep the Mood responsible for presentation.

**Keep for evaluation · Gyro exploring at idle.** Daniel describes Gyro’s personality as **open curiosity**. Give him time to notice a flower and linger beside it. After Home sits unused, its panels could slip away while Gyro drifts among the flowers and illuminates their folds. The first input restores Home. Keep the experiment off by default. No decision on shipping it or setting a timeout. Never dismiss active work or a conversation.

**Future comparison.** Try the same café at three quality levels using a real scene, a lower-cost render with baked lighting and a still fallback. Measure frame times, GPU load and power while idle, navigating and talking to Gyro. Keep interface rendering responsive if the scene needs to render less often. Check the experience from the couch with speakers, with sound off and with reduced motion. Review asset rights, runtime licensing and Mood package size before committing to a renderer.

## Gyro as a music visualizer

**Idea · December 13, 2026.** Daniel suggested using Gyro as a music visualizer. Explore a small version in the music player and a fullscreen version for listening together on the TV. This is a proposal, with no MVP commitment.

**First scene to try.** A bass note lights the nucleus. As it fades, a soft wave of light reaches the nearest plasma flowers. On a cymbal shimmer, a thread of iridescence travels around the rings. Let the rings keep their steady, independent rotations. Over a musical phrase, the light could reach deeper into the forest, then draw back toward Gyro during a quiet passage.

Use the playing track as the signal, with no microphone or added score. Let the Mood control color and intensity. Keep a reduced-motion option and ease back to idle on pause. If someone calls Gyro, give the conversation visual priority.

## Story mode

**Finding Crux Garden · creative notes, December 12, 2026.** Daniel wants to keep this idea for later. Story mode would be an optional game and tutorial. The current priority is [Plasma](#plasma-mood), the living forest behind Home. Anyone should be able to enjoy the forest, its soundscape and weather, and use the full interface without starting a game.

### The legend and the survivor

You are looking for the legendary Crux Garden. On an alien planet, deep in a forest of plasma, you find the ruins of a great civilization. No one knows how much time has passed since it fell. Among the ruins you find Gyro. He is the only survivor of that civilization.

Gyro tells you what happened. An inventor built the ultimate tool for creation. Evil corrupted the tool, and the civilization crumbled. Gyro remembers the world before the fall. Daniel cited the Lorax as a reference for the role Gyro plays in the telling. He witnessed what was lost and can tell you about it as you explore.

**The flowers are alive.** They grow out of the ruins. Gyro and the flowers are made of the same substance, called **plasma**. The iridescence shared by the petals and his rings can let the player notice the connection before Gyro ever explains it.

**The energy of creation.** You make things with the flowers. They represent the energy of creation, growing from the ruins of the civilization that lost its greatest creative tool. How you draw on a flower’s energy and what happens to the flower afterward remain open questions.

**Gyro’s personality is open curiosity.** He can be fascinated by a flower in a place he has known for ages. In the optional idle study, Home recedes and he drifts toward the flowers, illuminating their folds and the haze around them. That small behavior can carry his character even outside story mode.

### Curation as a way to learn

Daniel imagines a game in which you curate your own Garden, gradually discover what happened, and invite people to visit. Bringing the Garden back to life could teach you how to use Crux Garden. The same power that once helped bring down a civilization might now help you restore what remains.

The Garden could keep growing after the tutorial. What you actually make would shape the place over time. Daniel cited Animal Crossing for the pleasure of returning to a familiar place, seeing small changes, making it your own and having friends over. A visit should feel worthwhile even on a day when you make nothing.

**Build it with the tools people get.** Use ordinary Schedules, [portable app definitions](#portable-app-definitions), Garden customization, Mood settings and the [same social features](#doing-things-together) that creators can use. [Gyro and the player](#designing-with-gyro) edit the same work. The native renderer draws the forest. If a story activity needs a new reusable capability, make it available to creators under the same permissions. A person should be able to inspect, change and reuse what they built during a lesson.

### Ideas to try later

These are examples from brainstorming. The quest sequence, rewards and ending are undecided.

- **First light.** Meet Gyro and learn to talk with him. Build a lamp controller in the app builder for a ruined greenhouse, set a Schedule for sunset and adjust its glow. A dormant flower opens. Leave the story, change the Schedule by hand and see the greenhouse follow the new time. The lamp stays yours as an editable Crux.
- **Recover the archives.** Learn Growth by revisiting an earlier version of something you made. Restoring a ruined structure might teach you to revise a creation. Reconnecting two places could introduce sharing and publishing when the player chooses.
- **A record of creative life.** A painting could give a flower its colors. A vine could pulse to music you composed. An app could awaken a structure. A marked Growth version could produce a new branch. Return years later, follow a bloom to the original Crux and ask Gyro what he remembers.
- **A shared Garden.** Invite friends to a greenhouse opening or a game night. Use Show and Tell, exchange specimens, restore a ruin together or design a treasure hunt. A collaboration might grow a species found in both Gardens. Let guests see only the space and work the host chose to share. The host decides what stays.
- **Small discoveries.** A flower that opens at dusk might attract a creature. A visitor might leave a living gift. Seasons could reveal a new chamber. Let discoveries recur and let people take time away without penalty. Preserve dark, quiet spaces as the collection grows and give the owner control over what appears on a shared screen.

### The hidden search

Daniel also imagines an alternate reality game (ARG) hidden in the experience, built around the search for the legendary Crux Garden. Keep the clues and their relationship to the optional story open for him to develop. One possible ending raised in conversation is that you grow the very Garden you set out to find. That remains a possibility. What corrupted the tool, what became of the inventor, why Gyro survived, and what the new life growing from the ruins means are all unanswered.

## Plasma Mood

**Light mode direction · December 13.** [Study](experiments/plasma-daylight/README.md) daylight as part of Plasma. Keep nearby flowers sharp, let the next layers fade into green mist and reveal them with camera movement. Reserve high contrast for the shared plasma material. Use quiet sage glass, dark panel text and pale type against the forest. Avoid white panels and a repeated leaf vignette. Evaluate the same depth cues on the target TV.

Use [Understory](experiments/plasma-garden/README.md) for the environment, material, sound and movement. Use the [Home design guide](docs/projects/home/design/README.md) for layout and legibility.

**Decision · December 12, 2026.** Plasma is the default Mood for Crux Garden. Use the [Gyro mark and motion](docs/projects/gyro/README.md#plasma-and-the-crux-garden-mark) and [Pearl panel study](https://github.com/CruxGarden/plasma-ui/blob/09ecfb73c589634b108802287496139591a5b886/plasma-native/README.md#pearl-rim-study) as visual references. Preserve a recognizable identity from the smallest avatar to a full display.

**MVP proposal.** Ship one customizable Plasma Mood. Let people tune a small set of controls while keeping the experience coherent. Candidates include palette and iridescence, background detail, glass finish, motion and Gyro appearance or pace. The launch scope and exact controls remain open.

**Later.** Let people design, save and share their own Moods through deeper editing in the Mood Builder. Keep the shared Theme Tokens and Mood package model intact. A simpler launch surface should preserve the existing ability to edit, export and import those values. Keep legibility, focus and reduced motion available in every configuration.

## Atlas navigation MVP

December 19 · Desktop first. This integrates Daniel's *Atlas — Universal navigation for Crux Garden OS*, draft 1.0, with the Qt implementation. Atlas is how people find their way through Home, including Files, apps, conversations and settings. The graph is one way of seeing those places. Gyro can help, but the core journey must work offline with AI Off.

**What matters most is a dependable return.** A photograph can belong to a trip, appear in a conversation and live in a folder. All three lead to the same Crux. A favorite or edit follows the object. Removing a collection membership leaves the original alone. Back from an attachment returns to the conversation. Up follows hierarchy, Show in folder follows storage and Home reaches a known starting point.

### Build on what works

- [Home navigation](apps/home-desktop/navigation/GardenNavigation.h) and the local API already resolve Crux IDs, drive routes and expose history. [Atlas](apps/home-desktop/garden-view/HomeMap.qml) has its own short trail, a global entry point, 2D and 3D Graph, Meta inspection, tag pivots and paged search. [Files](apps/home-desktop/garden-view/GardenFiles.qml) has separate browsing, selection, editing and recovery. Keep these capabilities and the Plasma transitions. A route ID alone cannot restore a working view.
- Keep existing Crux identity, placement, Growth and links. Treat source and owning Garden plus durable ID as the object. A destination adds scope or context. A visit records private return state in one pane. Representation is the view of that result set. Two visits to one address can differ. These distinctions do not require four new stores.
- Resolve addresses against current permissions. A name or path is a hint. A reused name must never redirect a bookmark. Copy Address, Copy Link to This View and Share have different purposes. Include only the intended context. Keep grants, local paths and history out of links. Validate portable syntax on native and web before freezing it.
- Keep state bounded. Capture focus separately from selection, anchor ID and screen offset, views, filters, sort, expansion, camera and reader position as applicable. Re-resolve a page around the anchor on return. If it disappeared, try the next surviving neighbor, previous, then a useful control. Clamp to a resized viewport. Never retain entire pages or thumbnails in the trail.

### Where navigation data belongs

Use the existing [local Crux Garden API](docs/adr/0104-home-installation.md) for durable Cruxes, placement, links, tags, and the permissions that govern them. Atlas bookmarks store IDs in local owner settings scoped to the Home and author. Curated membership and portable addresses should resolve through that same owner. Keep the shell, Atlas and Files from growing independent catalogs. The current [Home service](apps/home-desktop/garden-view/file-owner.cjs) extends the pinned API locally. Its [SQLite read model](apps/home-desktop/garden-view/atlas-pages.cjs) is disposable and can be rebuilt from authorized data. This work does not change the upstream API package or expose a new network endpoint.

For Back and Forward the client can supply up to three IDs in order of preference. The service finds the page containing the first one still in the visible, filtered results. The client only keeps private, per-pane return state such as focus, selection, scroll offset, camera and view. A saved ID never grants access. Restore against the current result set and never retarget a missing saved object to a same-named replacement. A neighbor fallback moves focus only.

See the [coordinated views proposal](docs/projects/home/design/README.md#one-place-coordinated-views) for sidebar, display modes and independent split panes.

### Persistent History proposal

Daniel wants to return to work across sessions. The current [Qt router](apps/home-desktop/navigation/GardenNavigation.h) parses `/home`, `/home?garden=<uuid>`, `/c/<uuid>` and `/c/<uuid>?garden=<uuid>` as local routes. These distinguish an object from its viewing context. Use those identities as the foundation. A portable link still needs a Garden boundary, client integration and permission checks. A URL should never include a private trail.

Keep Back and Forward per pane and in memory initially. Explore one navigable History Crux backed by bounded local API visit records per profile and device. Group deliberate opens by day. Exclude focus movement, previews, typed fragments, credentials and private sessions. Opening a history result must recheck access before revealing names or previews. Allow removal, clearing and retention controls. Keep a route through a project deliberately as a collection of references. Growth records changes to the work and stays independent of navigation. Confirm retention, consent and the data model before enabling persistent recording. No automatic household sharing, assistant recall or cloud sync.

### Desktop delivery order

Run the [photo trial](apps/home-desktop/README.md#return-to-a-photo-from-atlas), [100K return checks](apps/home-desktop/README.md#atlas-with-100000-files) and [populated filter timings](docs/projects/home/import-readiness.md#populated-filters-at-one-million-files). The coverage table below separates verified behaviors from open work.

| Stage | Exit test |
| --- | --- |
| 1. Return within Atlas | Restore the active row, offset, view, query, result page and camera on Back and Forward. Test real directional input after a detour. Check tags, delayed responses and changed pages. |
| 2. One journey across surfaces | Coordinate Atlas, Files and shell visits. Open and submitted search commit once. Focus, typing, scrolling, preview steps and representation changes stay within the visit. Dismiss a transient overlay first. Recheck access on restore. Ignore superseded loads and keep Back and Home usable during failure. Pass A01–A05 below. |
| 3. Find, inspect and keep | Add one local address and search bar with explicit Here and Everywhere I can access scopes, kind, source and match reasons. Keep filters editable and actions deliberate. Support breadcrumbs, safe Quick Look with adjacent previews, favorites and curated collections. Pass A06–A08. |
| 4. Parallel work and input | Preserve anchors across grid, list and columns. Provide independent histories in tabs and split panes. Verify keyboard, pointer, remote/controller and accessible alternatives to dragging, readable focus, reduced motion and immediate feedback. Pass desktop A09–A11. |

**First demonstration.** Use 2,000 ordered local photo fixtures, vacation membership, storage folder, a linked person and a conversation with an attachment. Use simple linked records for the latter two. Include a second profile without permission. Keep a single identity for photo 437.

- **A01–A03** Open 437 from both paths. Bookmark, rename and reuse the old name. Inspect and dismiss, then open photo → person → conversation. Three Back actions must reveal person → photo → original grid with 437 at the same offset and the next arrow working immediately. Repeat after inserting ten earlier photos and after removing 437.
- **A04–A05** Deliver a slow preview after a newer one. Revoke access and revisit by history, bookmark and different profile. No stale focus, labels, counts, thumbnails or relationships. Use a neutral unavailable state if existence is private. Check both ends of every link at the source.
- **A06–A08** Distinguish all four ways out. Inspect twenty neighbors without polluting history. Open one and count one visit. Search for 1986 offline, distinguish year from title, refine by kind and scope and recover the submitted search on return.
- **A09–A11** Switch view and pane, exercise visible and hardware Back/Forward separately and confirm one transition per action. Verify removal leaves originals intact, device inspection has no side effects and private visits cannot surface in recents or session restore. Scope state to profile and device, clear on switch and avoid offline protected remote derivatives without explicit rights.

Measure cold and warm input to first visible response (target under 50 ms), indexed search to first useful paint including debounce (under 100 ms), and frame intervals during navigation, scrolling and previews (60 fps or better, 16.7 ms at 60 Hz). Report median, p95, worst, missed frames, hardware, refresh, corpus and changed-state fallbacks separately. Repeat at 100K with bounded windows. A service timing or an offscreen test cannot certify the TV experience.

### Atlas design coverage

December 19 review of *Atlas — Universal navigation for Crux Garden OS*, draft 1.0. The desktop MVP is open. The [pinned Qt photo journey](apps/home-desktop/tests/AtlasPhotos.h) uses 2,000 generated images, a folder, a vacation **tag**, and linked records standing in for a person and a conversation. It exercises the real Home owner. The [owner tests](tools/home-runtime/home.test.cjs) use separate disposable profiles. Read these results as individual checks, rather than one continuous run of the entire design.

| Draft | Working evidence | Remaining work |
| --- | --- | --- |
| A01 | Saved and Favorites follow the same ID after rename and title reuse. The SQLite test keeps the attachment linked to the original. | Start from the attachment in the UI, rename, reuse the old name and reopen from that same conversation. |
| A02–A03 | Three Back actions recover the person, photo 437 and original grid from Camera and tag results. Ten earlier items, removal, offset, focus and next directional input have checks. | Repeat from a named collection, vary sort and zoom, then try a physical remote. |
| A04–A05 | The [Qt journey](apps/home-desktop/navigation/HomeJourney.h) replays an Apps reply after Library appears. Late Meta and Saved replies, removed visits, a lost link endpoint, wrong profile and paired revocation have checks. | Check each protected surface on a real profile switch and after a service interruption. |
| A06 | Back follows visits, Up follows hierarchy, Home returns to the root and Meta shows the containing folder. | Make **Show in folder** reveal the selected file in Files from a related place. Verify the four paths from one photo and return to the conversation. |
| A07 | Twenty previews add no visits. Open adds one. Back restores the inspected row and offset. | Expand [Meta](apps/home-desktop/README.md#meta-in-atlas) beyond metadata, text and small images where safe. |
| A08 | A local address and search field, scope, tags, type, title versus modification year, breadcrumbs and return to a submitted search work. | Improve source and match explanations, measure populated global filters and repeat disconnected with AI Off. Portable view links and sharing still need agreement. |
| A09 | Four Files layouts retain an anchor. Two Atlas panes retain separate visits and previews across tabs, split and resize. | Exercise the handoff from a changed Files layout to the second Atlas pane in one journey. |
| A10 | Onscreen, synthetic keyboard and Back/Forward actions have Qt checks. [Graph controls](apps/home-desktop/README.md#graph-controls) support directional input without dragging. | Verify TV focus, controller input and motion on hardware. Check browser Forward during Parity. |
| A11 | Removing a Saved reference preserves the original. Visits are session-only. | Create named collections of references and test removing membership. Check read-only device inspection and private session isolation as those capabilities land. |

**Next desktop journey.** Build a named Vacation collection from chosen IDs in the local API. Resolve membership against current visibility, independent of the file’s storage parent. Reuse search, paging, selection and return behavior. Removing a reference must leave the original file, tags and other collections intact. Then complete the attachment, folder and return journey. Keep manual collections separate from A12 saved queries.

**Parity gate.** Finish and verify the desktop journey before new web, iOS or Android implementation. Then adapt controls and density, keeping identity, history, return behavior and accessible focus consistent. Browser Back must consume one visit without route loops. Compare paired pearls to [Qt's shader](apps/home-desktop/garden-view/bloom.frag) in matching lighting and focus. Mobile currently uses native radial gradients and a six-neighbor view. Retain touch targets and test motion, legibility and frame cost separately.

**After MVP.** A12–A14 cover saved queries versus curated references, labeled capture/import/activity/history time, explainable and correctable relationships, authorized cross-Garden search and handoff with partial results, geographic views with unlocated items, and editable Gyro proposals. Preserve the longer vision of calendar, canvas, table and media views, read-only historical exploration with deliberate restore, private or synced trails with retention controls, linked workspaces and a temporary Shelf of references. Recognition, assistant recall and clipboard history require separate choices.

## Home visual direction

Use [the platform decision](docs/adr/0101-home-platform.md) for the device host and the [Home stories](docs/projects/home/README.md#mvp-stories-to-prove) for functional scope.

Use the [Home mockups](docs/projects/home/design/README.md) for composition. Preserve the living forest beneath the pearl glass, icon-only header and reversible transition to a centered Gyro. The [screen inventory](docs/projects/home/design/screens.md) groups the proposed surfaces and alternate states. [Motion and performance notes](docs/projects/home/design/motion.md) distinguish measured results from targets.

Start with the same Home layout with AI available and off. Check activation, interruption and return with reduced motion as well as full motion. Then verify dense content, TV focus, touch layouts and recovery states. Specific integrations, graphics backend and minimum hardware remain open.

## Gyro — interactive persona study

December 11 · Native visual prototype implemented. Shared appearance values, optional sound, local state and speech-level input, display and small avatar views. Review on a target screen and measure power and frame pacing before choosing deployment hardware.

**Earlier web study · November 28.** `apps/gyro` is a registered workspace with `npm run gyro`, typecheck/build in the verification gate, and shared Mood JSON editing/export/import. The web study uses three simple rings; the earlier core, lattice, engravings and particles were explicitly removed. Glow, Metal, Flat and Cartoon styles share seven editable states: blue Idle, green Listening, purple Thinking, gold Speaking, whole-ring color-cycling Delighted, amber Uncertain and red Error/danger. Each state owns color, speed, size, glow strength/spread, electrical flow, pulse, color cycling and RGB split; the rings use deeper/base/lighter shades. Optional local Web Audio includes crossfading state pads with Warm/Airy/Analog/Deep choices, transition cues and button sounds with independent toggles. All styles use head-on framing with centered, mirrored axis motion. Every state uses the same head-on concentric starting pose. State changes ease back to it, then restart animation phase. Rapid changes retarget the current pose. Reset view restores the shared pose and phase. Per-state angles were reverted; the proposed tilted resting pose was rejected. Each ring uses one solid color that fades over time; the spatial rainbow material was rejected. Introductory hero copy and the invented brand icon were removed while preserving state controls. Three development presentation contexts remain available. WebGL 2 is the renderer, with no real model or microphone connection. Demo version 4 is published publicly through Sites from monorepo source `9b7da63`; the isolated static publishing source is `29060191af578c42c30d44995c84af524a7a71ea`. Sidebar labels are State, Soundscape, Playback, Style, Settings, Effects and Mood. Final production integration and device qualification are open. See [project](docs/projects/gyro/README.md) and [validation handoff](docs/handoffs/gyro-poc.md).

## Public download verification

Use the [read-only workflow](.github/workflows/public-preview.yml) after OS publication. Match the public feed to the main build's revision and sequence. Keep [full download verification](os/release/preview.py) in the publisher. Verify the first automatic follow-up after the workflow lands on main.

## Crux Garden Installer

**Internal prototype · December 13, 2026.** [Installer](apps/os-installer/README.md) uses Home's native forest and Gyro, the signed OS feed, OpenSSL, Qt Network and Zstandard. Delegate media selection and destructive confirmation to GNOME Disks on Fedora 44 and balenaEtcher on Mac and Windows. Keep direct ISO and disk downloads available. Choose the target architecture explicitly because people often prepare media for another machine.

- Validate the Disks and Etcher handoffs and verify the written media on each platform. Test on disposable drives before marketing it. Complete platform signing, dependency notices and clean-machine checks. Provide a download page when qualified.
- Bring the private [live USB](os/poc/TRY.md) forward to the shared Home scene. Prove that booting leaves internal drives untouched. Add a graphical installation path with explicit destination confirmation, connectivity, owner setup and recovery. Keep the signed offline installer available.
- For OS distribution, review Fedora branding, redistribution, source retention and installer notices. Establish scheduled security rebuilds with reviewed base updates, vulnerability monitoring, and automatic VM install, update and rollback tests before promotion. Rehearse key replacement, Secure Boot, recovery and hardware qualification before opening a stable channel. The helper's weekly check only tests the installer and preview metadata.

## Standalone Home distribution

Use [one Linux support list](docs/projects/linux.md) for both desktop apps. Defer AppImage, Flatpak and other distro packages until both programs can be tested and maintained together. Keep direct OS downloads available independently.

**Internal preview · [ADR 0103](docs/adr/0103-home-desktop-distribution.md) · [Build and install](apps/home-desktop/README.md).** Target macOS Apple Silicon, Windows x64 and Fedora 44 x86-64 and ARM64 using the same prepared Home scene. The [workflow](.github/workflows/home-desktop.yml) assembles tested packages and the corresponding app source. Keep signing, provenance, release tags, updates and recovery independent of [the OS](docs/adr/0102-os-preview-trust.md).

The first local Developer ID image passed a mounted copy and a graphical interaction test on an M3 Pro. The operator updater rejected that image before installation because it lacked Apple notarization. Keep the release switch off while completing platform signing and dependency review. Test two published versions, automatic delivery and recovery before offering end-user updates.

## App Builder destinations

**Product direction · December 12, 2026.** Make the intended destination explicit when creating a Crux. Ask “Where will this run?” early enough to guide the tools, preview and delivery steps.

| Destination | What the builder should make clear |
| --- | --- |
| Inside Crux Garden | Which Garden services and permissions the app needs. Preview it in Home with the intended controls and session participants. |
| Standalone app | Which platforms to support, what works without Garden, and how people will install and update it. |
| Website | What runs in a browser, who can visit and what publishing will expose. |

For example, a quiz inside Garden could invite household members into a TV session. A web version would need an explicit way to join and a decision about where the answers go. Keep the destination visible as the project evolves. Explore adding a second destination after reviewing missing capabilities, without promising automatic conversion or carrying private data into a public build. This is separate from packaging the Home preview itself.

## Doing things together

**Product direction · December 12, 2026.** Crux Garden is a place to do things on a computer with friends, family and colleagues. The Crux Garden team would build Family Game Night, Show and Tell and quiz games as first-party native apps inside Crux Garden. Playing together is a reason to open Crux Garden in its own right. People can go straight from Home into a shared activity without creating a Crux, prompting an AI, writing code or publishing anything. Keep this path distinct from using the App Builder to make things, even when a creator targets Garden.

For each social app, ask what people can do together, how someone joins, who can see or change what, and what remains when the session ends. Explore both sharing a screen in the same room and joining from separate devices. [Family Game Night](#family-game-night) is one example. These are ideas to explore, with no change to the current release scope.

### Design native apps for a future builder

Build the first-party apps directly. As we build them, keep the parts a future creator could change separate from the responsibilities Garden must retain. The eventual “Inside Crux Garden” builder should use the same interfaces as our own native apps.

- **Garden** owns who can join, what each person may see or do, input from each device, and what survives after a session. Apps request only the capabilities they need. Garden enforces them.
- **Each app** defines its screens, actions, content, rules and transitions. In a quiz, questions and scoring belong to the app. In Show and Tell, the app decides whose turn it is and which item to present. Garden limits sharing to the selected item and participants.
- **First test** — can we change a quiz round without changing Home, then reuse joining and turn-taking in a different app? Keep a small sample and tests for each shared interface. Use what actually repeats to shape the builder.

Do not make delivering the first games depend on a visual editor, a plugin runtime or a public SDK. The implementation language for creator-built apps is still open.

### Portable app definitions

**Direction · December 12, 2026.** A first-party native app should be serializable. The running Garden should be able to open its saved definition and build the app in memory without recompiling Home. A future builder should read and write the same format. Native describes how the app runs and feels. Its definition can be data.

1. **Serialize** the app's identity, format version, screens, content, assets, state defaults, actions, rules, transitions and requested capabilities. Use stable IDs for references. Keep participant identities, credentials, granted permissions and live session state outside the definition.
2. **Parse** into a typed model before anything runs. Validate types, limits, references and supported versions. Report errors against the affected screen or action. Opening a definition must never execute embedded code.
3. **Import** by resolving packaged assets and the required native components and actions against those available in this Garden. Show the owner what the app requests. A request cannot grant access. Reject unsupported requirements and broken references before replacing the working app.
4. **Run** the validated model using native components, Garden services and the active Mood. The runtime creates session state and enforces who can see or trigger each action. Reuse this path for first-party apps, previews and imported projects.
5. **Round-trip** through a future builder. Edit a quiz, save it, open it in another Garden and verify that questions, answer rules, turn order and scores behave the same for the same inputs. A new session starts with fresh participants and scores. Changing a question or reordering rounds should require no native code changes.

For the first experiment, give a quiz a question screen, a reveal screen and a score screen. One player locking in an answer must not reveal anyone else's answer. Try a missing screen reference, an unsupported action and a denied permission. Each failure should leave the last working version playable.

This describes the intended behavior. The file format, rule language and packaging are open. Standalone apps and websites may need different runtimes and export steps.

### Designing with Gyro

**Product direction · December 12, 2026.** Gyro should be able to build the app while a person designs it. Prompts and direct edits should change the same portable definition. A person should be able to adjust anything Gyro creates in the builder, then ask Gyro to continue from those changes. There is no separate AI-only project format.

For example, place a question on the TV, then ask Gyro to add a timed team round. Gyro adds the timer, actions and scoring rules to that draft. Change the timer by hand and ask Gyro to add a tie-breaker. The new round should preserve the hand-edited timer. Save, reopen and check that the live preview still matches the imported app.

Apply each change against the current revision. Keep manual edits if Gyro worked from an older draft, surface conflicts, and make each accepted change undoable. Use the same parser and validation for preview and import. Leave the last working preview visible on error. Gyro may request a capability but cannot grant it, publish or invite participants just by editing a definition. Manual design and playing a finished app remain available with AI Off.

### What can a creator invent?

**Proposed design test.** Try making three activities from the same building blocks. A quiz needs timed rounds and scoring. Show and Tell needs a presenter queue, an item and a handoff. A bluffing game needs a secret role, private clues, voting and a reveal. The bluffing game should be possible without adding a native “bluffing game” component.

For example, on **vote submitted**, record one vote per eligible player. Only that player can see their choice. When all votes are in or time expires, close voting once, reveal the tally on the shared screen and advance the round. Garden enforces private visibility before sending data to each device. Hiding a label on the TV is insufficient. The creator can change the winning condition or reveal order without touching native code.

That calls for reusable components, typed state and collections, events, conditions, bounded actions, timers, layout, motion and media. Start with understandable rules that Gyro and the visual editor can both change. If a new activity needs custom physics, rendering or device access, consider a reviewed runtime extension. Keep unrestricted code out of imported definitions.

## Quiz games

**Idea · December 12, 2026.** Play a quiz with friends, family or colleagues. A possible [Family Game Night](#family-game-night) round shows a question on the TV, lets players or teams lock in answers, then reveals the result together. Explore letting the host write questions about the group. No format or release is committed.

## Show and Tell

**Idea · December 12, 2026.** A [social app](#doing-things-together) where people take turns sharing something they made, found or care about. Picture someone showing a song, a photo or a Crux on the shared screen, telling its story and passing the floor to the next person. Explore a way to share just the chosen item with the people present without publishing it. Format and controls are open.

## Family Game Night

**Idea · December 12, 2026.** A Crux Garden app for playing together around the TV. One possible first game is a team guessing game where a player gets a private clue on their phone and everyone else sees the timer and score on the TV. Explore a shared remote option for households without phones. The game and controls are open questions. No release is scheduled.

## 3D AI persona creator

**Deferred proposal · December 12, 2026.** Ship Gyro as the default Crux Garden persona. Let people create a 3D persona of their own with controls for its form, materials, movement, voice and personality. Each persona should be able to do everything Gyro can do under the same owner permissions. A change of persona must not silently change access to tools or data. The creator is outside the current build scope. No implementation or launch commitment.

## Qt distribution review

**December 13 · [Review outcome](docs/projects/dependency-review.md).** Keep project code MIT. The examined native desktop modules offer LGPLv3. Use the [reviewed terms](experiments/home-audit/sources/reviewed.tsv) for packaging. Outstanding gates include corresponding source, library replacement, Mac header terms and Windows redistribution rights. Separately refer historical OS codec delivery to counsel and retain the separate installer evidence. Both architectures in the [OS candidate run](https://github.com/CruxGarden/crux-garden/actions/runs/49147781445) selected Fedora’s noopenh264 2.6.0-4.fc44 stub in the runtime and passed Home scene and device checks. The separate [ARM disk job](https://github.com/CruxGarden/crux-garden/actions/runs/49147781445/job/151193337969) assembled the disk and uploaded artifact 16691491950. Publication was skipped. Physical boot remains untested.

**December 13 · Dependency review.** Replayed the checks on Home 0.1.24, local Mac Installer 0.1.9 and Windows Installer 0.1.9. The last failed for exactly the three optional compiler DLLs. The new Installer excludes these DLLs. Mac CI passed on the successor run. All 85 focused tests passed. See the [packaging rules](experiments/home-audit/sources/README.md#packaged-notices-and-sources).

**December 13 · Public preview presentation.** Fedora preview 1 and OS alpha.12 share the scripted greeting for Daniel. Consider a neutral time-of-day greeting until the household selects a profile. This is a suggestion for the next UI pass. See the [desktop package evidence](experiments/home-audit/README.md#installer-variants).

**December 13, 2026 · [SDK revision evidence](experiments/home-audit/sources/README.md#reconstructing-the-sdk-revisions).** Both remaining discrepancies are consistent with the tagged source trees. The audit retains the distinction between direct matches and reconstructed metadata. Verify vendor inputs or build from controlled sources before closing this review.

**December 13, 2026 · [License text checks](experiments/home-audit/sources/README.md#license-text-checks).** Verified the 123 collected files per platform against the pinned Git trees, including 114 omitted by the SDK's source file lists. The five candidate texts selected by identifier agree across both archives after line-ending normalization. Review their use and final attribution language before release.

**December 13, 2026 · [Third-party notices](experiments/home-audit/sources/README.md#third-party-notice-review).** Source collection includes Qt gradient presets and two build-script attributions. Recreate the review packets with release inventories before choosing final notices. Review non-Qt files and platform dependencies separately.

**December 13, 2026 · [Git metadata](experiments/home-audit/sources/README.md#git-metadata-follow-up).** Reconciled all 422 omitted metadata files and three tag templates for each SDK. The QtDeclarative archive identifies its tree. Its SDK revision remains unexplained. QtMultimedia still has an unmatched tag checksum and no SDK revision. Retain the source and notice review gate.

**December 13, 2026 · Standalone audit inputs.** Each internal desktop installer job now records its file list. Fedora records RPM requirements too. The Mac package uses Qt’s Darwin backend for sound effects. Check the [installer notes](apps/home-desktop/README.md#standalone-installer-checks) and the actual payloads for the candidate under review before preparing notices or matching source. Windows needs its own multimedia review.

**Preliminary review · December 12, 2026.** Daniel wants to sell hardware and publish Crux Garden's own code under [MIT](LICENSE). The [Gyro build](apps/gyro/native/CMakeLists.txt) and [Plasma Native build](https://github.com/CruxGarden/plasma-ui/blob/09ecfb73c589634b108802287496139591a5b886/plasma-native/CMakeLists.txt) appear compatible with using Qt's LGPL option. The inspected macOS builds use shared Qt frameworks. This review covers the prototypes. Recheck the final Linux image, including every plugin, against the licenses for the versions shipped.

- **Module selection.** Check the [Qt 6.9 module list](https://doc.qt.io/archives/qt-6.9/licensing.html) before adding dependencies. Flag Qt Quick 3D, Qt Virtual Keyboard and Qt Wayland Compositor for license review. The proposed Wayland client can use a separate compositor. Keep the GPL [qsb compiler](https://doc.qt.io/archives/qt-6.9/qtshadertools-index.html) in the build environment.
- **Device test.** For the shared-library route, verify an owner can install and run an interface-compatible modified Qt on the actual device, including with the planned boot and update policies. Document the installation steps and preserve reverse engineering rights for debugging modifications. Check [LGPLv3 section 4](https://doc.qt.io/qt-6/lgpl.html) and [Qt's distribution guidance](https://www.qt.io/development/open-source-lgpl-obligations).
- **Release materials.** Provide prominent notices, GPLv3 and LGPLv3 texts and compliant access to exact corresponding source for distributed LGPL libraries, including patches. Retain MIT, font and other third-party notices. Check rights to art and branding independently.
- **Media.** The [capture helper](apps/gyro/native/capture.h) invokes an external FFmpeg executable with libx264. Audit the actual [FFmpeg configuration](https://ffmpeg.org/legal.html), [multimedia backend and codec rights](https://doc.qt.io/archives/qt-6.9/qtmultimedia-index.html) before redistributing them. Review the release with licensing counsel before shipping.

## Media ownership

**MVP proposal · December 12, 2026.** Give people a way to grow a collection that remains usable if a store closes. Aim for one working purchase path per supported entertainment category. Start with a small selection of verified titles and expand as availability permits. A missing source should not hold up the category or the release.

**One shared flow.** In each category, offer “Find more” alongside “Import”. Explain what the buyer receives before sending them to the seller’s own checkout. Let them select the downloaded files for import. Retain the original, show where it is stored and open it from the appropriate library. Keep game installation an explicit action. A purchase receipt, subscription or offline cache inside a provider app is insufficient to mark a title as saved locally.

| Category | Candidate for the first end-to-end test |
| --- | --- |
| Games | [GOG offline installers](https://support.gog.com/hc/en-us/articles/213148105-How-do-I-download-my-purchased-items) for a game tested on the box. Preserve every installer part and verify offline installation and launch. |
| Music | A [Bandcamp album in FLAC](https://get.bandcamp.help/en/articles/15263234-in-which-formats-can-i-download-my-purchases) or a [Qobuz download](https://help.qobuz.com/en/articles/10171-do-you-need-a-subscription-to-be-able-to-download-albums-tracks). |
| Movies | A [RiffTrax video download](https://www.rifftrax.com/before-i-say-goodbye) that includes the film, or a [Vimeo On Demand film](https://help.vimeo.com/hc/en-us/articles/22089479757841-How-to-download-On-Demand-videos) with downloads confirmed before checkout. |
| Shows | A downloadable [Mystery Science Theater 3000 episode](https://www.rifftrax.com/mst3k-laserblast). Check episode identification and resume after restart. |
| Podcasts | Add [purchased Hardcore History MP3s](https://www.dancarlin.com/faq/) alongside ordinary RSS subscriptions and episode downloads. |
| Ebooks, if included | Select a [Kobo title explicitly marked DRM-free](https://help.kobo.com/hc/en-us/articles/360019527954-Download-books-from-your-Kobo-account-to-export-to-another-device-or-app). Import the EPUB or PDF into Library. |
| Audiobooks, if included | [Libro.fm](https://support.libro.fm/support/solutions/articles/48000695426-how-do-i-download-audiobook-files-to-listen-on-my-computer-) provides DRM-free M4B and MP3 files. Check resume and chapter navigation. |

**Offline reference material.** [Kiwix ZIM downloads](https://get.kiwix.org/en/faq/) provide a free acquisition path. Leave personal photos and documents on the ordinary import path.

**Before listing a purchase option**, confirm availability in the launch region, portable format and device compatibility. Test offline use after restart and restore from a second copy without signing back into the seller. Check each video title individually. If portability cannot be confirmed, leave it out of the purchase selection. Defer missing catalogs, provider account sync, integrated checkout and any new distribution service until after MVP. These are candidates for testing, with no provider agreements implied.


## Garden file management

**Goal.** Find a Crux, see how it fits into the Garden, give it children and return to its original work. Make this useful with one hand on a phone, a remote on a couch or a keyboard on a computer. No rendering client owns the authoritative placement.

1. **Identity and recovery.** Use the local API and an isolated profile. Preserve UUIDs, original type, descriptions, links, file heads and bytes across promotion. Distinguish membership from references. Reject stale moves and cycles. Test trash and restoration of a branch, restart and failure before acknowledging a write. Keep permanent erasure out of the preview.
2. **Direct manipulation.** Show Grid, List and a wider Gallery. Remember the choice and order per Garden. Selecting a Crux reveals its preview, Open shows its work and Convert to Garden adds a place for children. Support create, rename, move, reorder, search, trash, restore and undo. Keep a pointer drag optional.
3. **Living graph.** Keep the graph alongside the browser at wide sizes. Preserve the camera and stable pearls where possible. At compact sizes switch views at the current identity. Honor reduced motion and provide a pause control. Keep alternate graph treatments a future design choice.
4. **Platform checks.** Use the Build job graph and client-specific Parity checks. Verify owner changes in a temporary directory, then test real input and viewports, package separately, and review remaining gaps. No release from this experiment.

### Design review

| Risk | Decision and evidence needed |
| --- | --- |
| Making a Garden obscures the original Crux | Keep an Open action on the Garden itself. Compare the original identity, description and file fingerprint before and after. |
| A half-completed gesture changes ownership | Make promotion and movement explicit commands. Permit moves into existing Gardens only. Use an expected parent when committing. |
| A second view loses data | One writer lock per profile. Refresh from committed records. Never seed over a damaged database. |
| Hidden dependency on a mouse | Desktop supports menus and shortcuts. TV needs directional focus, Select and Back. Mobile needs one pane, large targets and a destination sheet. Web needs keyboard and pointer input with capability checks. |
| Platform claims outrun evidence | Qt macOS is the first executable slice. Linux, Windows, TV, Swift, Kotlin and the React client require their own checks. A narrow Qt window proves layout only. |
| Performance and trust | Bound the preview, preserve all files on errors, avoid executing content, and test scale, accessible names, reduced motion, service authorization and recovery before broader use. |

### December 18 review and next milestones

The desktop slice passed the integration scenarios above with an isolated
writer, bounded session undo, a separate profile and a real stored note.
Grid, List, Gallery, per-Garden order, favorites, search, Trash, a resizable
split and a focused map all read the same hierarchy. Migrate reuses the file
engine from `codex/migration-foundation`. Scope is local regular files only.
Review the [limits](apps/home-desktop/README.md#migrate-on-desktop) before
using the preview. The five sample collections have authored links.

| Surface | Next workflow to prove |
| --- | --- |
| Qt desktop | Lost replies after grouped commits are covered. Check physical storage exhaustion and unused object cleanup. Add conflict choices, media previews, drag out, native clipboard, reveal and external editor watching. Check the Finder drop path. Verify with VoiceOver, keyboard, mouse and touch. |
| Windows and Linux | Repeat storage and packaging checks. Exercise reserved filenames, mounted volumes, symbolic links, native pickers, file locks, trash behavior and shortcuts. |
| iOS and Android | List, preview and Map have passed on the Android emulator and iPhone Simulator. Test grid layout, promotion and rotation. Add from device via Files, Photos and the share sheet. Validate permission expiry, background suspension, offline edits, readable labels, touch sizes and reduced motion. |
| Web | The local Home client supports Note edits and imports. Test dropped directories across browsers, interrupted uploads and export. Keep the public website separate. |
| TV | Browse results with directional focus, Select and Back. Test from the couch. Avoid bulk administration in the TV UI. |

**Sequencing.** Keep bulk Migrate on desktop. Stabilize the workflow and
identity contract in Qt before full Swift, Kotlin or React ports. Keep one
small phone trial early. The existing WebAssembly demo letterboxes the 16:9
console on phones. Recompose around safe areas, accessible touch targets
and portrait use. Profile the complete mood on real devices. Lower the cost
of the forest, weather and idle motion before sacrificing type clarity or
input responsiveness. Keep the graph central and test whether selecting
a dependency by its pearl is faster than finding the same work by name.

**Before broader release.** Review crash recovery at every transfer checkpoint,
large and cyclic inputs, notes that fail integrity checks, symlink swaps and
permissions. Review skipped hidden entries and platform-specific metadata. Test actual disk exhaustion
and device removal during active copying. Compare new and reopened graph
positions on large collections. Extend the API projection to eliminate
preview-specific SQL reads and establish household authorization. Add the
shared behavior checks in each client before claiming parity.


## Migrate — From the Cloud to the Garden

**December 19.** The [first included desktop preview](apps/home-desktop/README.md#migrate-on-desktop) reviews single and split extracted exports and prevents identical repeat imports. The [rehearsal](docs/projects/home/import-readiness.md#reviewing-a-downloaded-export) covered interruption and offline recovery. Split parts now merge shared folders and preserve conflicting files. [Manual folder checks](docs/projects/home/import-readiness.md#checking-a-downloaded-folder) now add unseen versions to separate batches in Library. [Folder monitoring](docs/projects/home/import-readiness.md#watching-one-folder-on-the-owner) checks one explicitly selected source at startup and every 15 minutes while Home runs. Copying requires review. The [Dropbox change-page rehearsal](docs/projects/home/import-readiness.md#dropbox-change-pages-in-an-isolated-home) now covers metadata-only review, approval of the download size, verified recovery after interruption, expired cursors and retained local changes in an isolated Home. The opt-in desktop sign-in flow now covers browser callback, grant renewal, rate limits, reconnect and disconnect with simulated provider replies. [ADR 0107](docs/adr/0107-home-cloud-review.md) records one-way owner review. Qt reviews one affected path at a time. The owner can defer documents that need a separate export and continue copying other files. Pending exports, approved moves and held replacements share a SQLite commit with the cursor. Matching manual exports is still open. Live verification, unattended transfers and updating a clean original in place are still planned.

The [My Drive trial](docs/projects/home/import-readiness.md#google-drive-changes-in-an-isolated-home) now reviews owned files, carries a change token across pages and requests explicit approval for DOCX, XLSX, PPTX and SVG exports. It shares the desktop owner and conflict checks with Dropbox. The bundled browser shows the committed entries. Opt-in desktop sign-in and renewal passed with simulated Google replies. After a completed review either provider can check for changes every 15 minutes during this session. Oversized conversions stop for a second decision, and new names that may be replacements are shown before approval. Registration, live provider checks and unattended updates remain open.

[Change review](docs/projects/home/import-readiness.md#reviewing-changed-copies) now links incoming updates to the latest local copy. Desktop users see conflicting edits first and can keep both versions. The bundled web app and paired Files see the new copy after approval. The preview always uses a separate copy. Updating an untouched Crux in place remains a future decision.

The [desktop transfer history](docs/projects/home/import-readiness.md#transfer-history) now retains 100 batch summaries per owner and exports a receipt as JSON. Provider pages, local imports, web drops and stopped copies share the same accounting. [Offline verification](docs/projects/home/import-readiness.md#checking-local-copies-offline) now rechecks all linked Library versions for a selected source and detects unreadable files, held copies and receipt deficits. A restored test profile passed before damage was introduced. Full account inventory and user-guided recovery remain open.

**Goal.** A connection brings work into ordinary, editable Cruxes. Disconnecting the service must leave those Cruxes usable. Every imported item should answer three questions. Where did it come from? Is it up to date? Can I open it without the provider?

### Three promises

- **Bring it home once.** Review a whole account, selected collections, exports or a shared link. Copy originals and useful context. Verify, report gaps, disconnect. A user cleaning out a student account may only get one chance to export.
- **Keep bringing changes home.** Follow a folder or account. Offer new items only for an inbox, or new and changed items for an archive. Offer manual, scheduled and supported near-live checks. Show the last successful check and any delay. Nothing in Home writes back to the provider.
- **Leave with confidence.** Run a final incremental check, verify local opens and exports offline, reconcile every missing item, and test a separate restored backup. Produce a portable receipt. Never delete a cloud original, cancel a subscription or declare a safe exit with unresolved omissions. A one-way copy on one disk is still vulnerable to disk failure.

### Who would use it

| Situation | Desired behavior |
|---|---|
| A household has years of documents across several accounts | Inventory everything before transfer. Show size and cost by source, pick a private destination per owner, offer a single import, and queue smaller jobs automatically. Keep source accounts distinguishable. |
| A phone keeps adding photos, audio and video | Bring new originals into a timeline without duplicating album membership. Preserve edits, motion pairs, capture times, location privacy, captions, playlists and sidecars. Keep RAW and rendered derivatives distinct. |
| Someone wants a shared family album | Import into the owner’s private space first. Let them explicitly share a selection. Do not infer household access from the provider’s sharing list. |
| A creator uses cloud tools at work | Subscribe to one project folder. Follow new revisions. Keep native documents where obtainable plus readable or editable exports, stable source links, relationships, credits and known conversion losses. |
| A student, contractor or employee is losing access | Prioritize expiring, owned and permitted material. Distinguish shared, restricted and inaccessible content. Retain provenance and avoid copying material the user lacks permission to keep. |
| A researcher builds a knowledge base | Bring notes, bookmarks, PDFs, attachments and cross-links into Atlas. Preserve source IDs, tag relationships and broken links. Keep provider labels separate from personal tags. AI classification remains opt-in. |
| A person has years of mail, calendars, contacts or social posts | Preserve the raw archive, threads, identities, timestamps, time zones and attachments. Make supported types searchable. Importing must never send mail, notify contacts, RSVP or republish. |
| An artist has a NAS, S3 bucket or split cloud export | Preview transfer and retrieval costs, archive tiers and missing parts. Verify large objects as streams. Resume across sleep and restarts. Support a watched download folder where no provider API is available. |
| Several services contain the same files | Reuse verified bytes. Keep distinct source relationships and intentional copies, including same-name files with different content. Show merge suggestions separately. |
| Someone reorganizes, edits or deletes a local copy | Follow source identity through renames. Respect local organization. Preserve conflicting versions and local removal decisions. Never resurrect a trashed file on the next poll without consent. |
| A provider account is compromised or removed | Pause on mass change, suspicious replacement, lost access or unexpected scope changes. Preserve last known good bytes and request review. Avoid copying destructive changes through automatically. |
| A low-storage laptop connects to a larger Home | The Home host performs the transfer. A paired client may review progress and authorized decisions without downloading the archive or acquiring provider credentials. |

### Interaction and ownership

Use **Sources**, **Activity** and **Review** in Migrate. A source card opens its destination in Atlas, the last good checkpoint and the next check. Make pause, resume, retry failed items, change schedule, reconnect, disconnect and export report accessible. Show settled counts for copied, unchanged, converted, skipped, inaccessible, conflicting and failed items, with byte totals and actionable examples. Separate discovered inventory from completed transfers. Let a user stop and keep verified items. Offer bandwidth, metered connection, quiet hours, battery and disk reserve controls. Show a catch-up plan after long offline periods. Disconnect cancels future runs, clears authorization and leaves imported content and provenance intact.

Run credentials and jobs on the Home owner. Keep per-member scope, local OS credential storage, explicit read-only consent, token renewal, revocation and account identity checks. Support downloaded exports without sign-in. A desktop window closing and a host going offline are different events. Decide separately whether to install an opt-in background service. Never promise unattended sync while Home is stopped. Support an always-on device without requiring a Crux-hosted relay.

### One-way change handling

1. Bind provider, account, namespace, stable remote object ID and representation to a local Crux ID. Track remote revision and path, last imported local content head, last applied placement, provenance and last successful observation. Separate links from content. Do not use a path, title or content hash as the identity.
2. Establish a consistent inventory and catch changes during the scan. Persist pending pages and a transfer journal in SQLite. Advance the durable cursor only once the corresponding changes are applied or durably queued. Retry idempotently after interruptions. Reconcile periodically, especially after cursor expiry or a missing page. Never infer deletion from a partial scan.
3. Recheck revision around downloads, stream into verified storage, then commit the mapping with the visible change. Preserve history. If only the source changed, update the existing Crux. If both changed, keep local work intact and stage the incoming revision for comparison. Keep identical revisions quiet. For new-only sources, never replace existing content.
4. A remote move within scope follows an unchanged local placement. Preserve a custom local move. Mark out-of-scope, removed or permission-lost items for review and retain the local content. Treat provider-native exports and shortcuts explicitly. Track local exclusions by source identity. No automatic propagation of deletes in either direction.
5. Test pagination, repeated events, OAuth expiry, revoked shares, wrong-account reconnects, quota and rate limits, crash between bytes and database commit, changed content during transfer, duplicate names, corrupted media, mass deletions, clock skew, offline edits, large batches and restoration. Verify the provider receives zero content mutations.

### Port order and provider evidence

Start from the [original cloud workflows](https://github.com/CruxGarden/crux-garden/blob/314ee31bc0171b7203be820c77a80b504e8b245c/docs/cloud-services.md) and [lifecycle notes](https://github.com/CruxGarden/crux-garden/blob/314ee31bc0171b7203be820c77a80b504e8b245c/docs/background-lifecycle.md). Recover the contracts, providers, fixtures and verification logic onto the current SQLite owner. Keep current Qt, its shared Files engine and the bundled web app. Retire duplicate hosts and consent UI. The older branch includes Google Drive and Dropbox account workflows, S3, public Bluesky archives, downloaded export parts and photo metadata work. Requalify each provider before advertising it.

| Priority | Route | Qualification |
|---|---|---|
| 1 | Extracted exports, multiple archive parts and a watched local folder | Rehearse a full import, a second run with zero duplicates and one offline restore before live OAuth. Include Takeout, iCloud exports and Flickr. |
| 2 | Google Drive and Dropbox | Reuse the existing account flows. Prototype [Drive change tokens](https://developers.google.com/workspace/drive/api/guides/manage-changes) and [Dropbox folder cursors](https://developers.dropbox.com/detecting-changes-guide) with polling before webhooks. Qualify renewals, shared scopes and native document conversion separately. |
| 3 | OneDrive and S3 | Evaluate [Microsoft Graph delta](https://learn.microsoft.com/en-us/graph/api/driveitem-delta?view=graph-rest-1.0) and periodic S3 inventory comparison. Surface storage class and transfer cost. |
| 4 | Photos and specialist collections | Test PhotoKit on Mac only with permission. Use downloaded exports for complete historical Google Photos collections. The [Photos API changes](https://developers.google.com/photos/support/updates) limit broad library access. Picker selections cannot be sold as an unattended full-library feed. Prioritize additional formats by actual household trials. |

## Gyro AI delivery order

**Queued December 19.** Finish the [Qt Atlas MVP](#atlas-navigation-mvp) and Files, verify the applicable workflows through Parity on web and mobile, then finish Migrate and one-way updates with conflict handling. Build the full AI system next. The existing Home demo answers and [Files shortcuts](apps/home-desktop/README.md#gyro-in-files) are useful controls for tests. They do not demonstrate model inference.

### Reuse the existing work

Inventory from the separate Crux Garden app and API working trees on December 19. Paths below are relative to those repositories. Review the source and tests together before extracting shared logic. Keep Qt and the device console independent of Electron and React.

| Existing source | What to bring forward |
| --- | --- |
| App `src/ai/providers.ts`, `local.ts`, `key-check.ts`, `provider-errors.ts` | Model capabilities, endpoint discovery, key checks, friendly errors and explicit choices. Recheck live provider support before release. |
| App `src/ai/engine.ts`, `context.ts`, `tools.ts`, `garden-access.ts`, `validation.ts`, `mock-model.ts` | Stream turns, bound context, validate calls, dispatch authorized tools locally and replay deterministic conversations in tests. Replace renderer dependencies and map operations to current Home commands. |
| App `src/ai/keys.ts`, `src/services/secrets.ts`, `electron/src/secrets.ts` | Keep credentials separate from settings. Adapt secure storage to each host. Fail closed if the OS vault is unavailable. Never send keys to a paired client or store them in the Garden, logs, exports or chat. |
| App `src/api/inference.ts` and API `src/inference/` | Reuse authenticated usage, allowance, streamed messages and image generation. Verify entitlements and metering with test accounts before enabling hosted access. The older API `src/ai/ai.controller.ts` accepts an Anthropic key and is a separate path to review. |
| Original ADRs 0019, 0044, 0067 and 0076 | Preserve separate coding agents, included inference, per-endpoint credential isolation and image usage accounting. Review differences against [Home ownership](docs/adr/0104-home-installation.md) before changing an architectural boundary. |

### Implementation and acceptance

1. **Local first.** In the Qt app and on hardware, start with AI Off, local-only and explicitly authorized cloud use. Enforce these choices in the Home service for direct, paired and background work. Discover installed Ollama and LM Studio servers on loopback only when requested. Let the owner select and test a locally installed model. Verify chat and tool calling separately. Support chat-only models honestly. Account for CPU, memory, available accelerators and UI frame pacing. Test offline with external networking blocked and a local model loaded. Verify no external requests, even when the model fails. Do not download weights without consent.
2. **First working journey.** Type “Open Atlas”, “show my photos from 1986” and “make it rain” in Focus and Chat. Use the current navigation, scoped search, native transitions and Mood controls. A model proposes a typed action. Home checks the active profile, device, target and revision before dispatch, and Gyro reports the actual outcome. Preserve Back and Undo. A note or folder starts as a reviewable draft. Require confirmation for edits, destructive changes, sharing and paid work. Reject arbitrary code, raw paths and instructions embedded in imported content. Bound the number of steps and support cancellation.
3. **Provider choice.** Support personal keys for OpenAI, Anthropic and Google, authorized account connections where supported, and metered Crux Garden chat and images. Follow [Cloud AI setup](#cloud-ai-setup). Keep Codex and Claude Code as project tools with their own logins. Show which provider receives what data and who pays. Never silently switch providers, billing sources or local-only policy.
4. **Household use.** Let the owner separately enable a host-managed API project for selected members where the provider allows it. Family members use Gyro without receiving the secret. Distinguish this from a consumer subscription tied to one person. Require per-person permissions and appropriate parental controls. Reserve usage against household and member caps before dispatch, reconcile actual costs and handle simultaneous devices, interruption, expiry and revocation. Default shared TV and guest sessions to local-only or Off. Keep conversations, files, memory and history private unless deliberately shared.
5. **Complete the experience.** Support named conversations, streamed answers, stop and retry, starter tasks and scoped file assistance. Add opt-in voice with visible listening and physical mute enforcement. Support image tools, reviewed tag suggestions and authorized background work. Test prompt scope, consent, cancellation, revocation mid-turn, account changes, quota exhaustion, loss of network and safe recovery. Verify the same permissions and outcomes on connected clients through Parity using their native controls. Start with synthetic content and fake providers. Leave live accounts and release decisions to Daniel.

## Cloud AI setup

**Product preference, December 19.** Let people connect the AI account they already pay for. Keep [local navigation, storage and manual operation](docs/projects/home/README.md) available without sign-in. Respect AI Off and local-only choices even after connecting. This is the proposed experience for Home.

1. In Gyro settings, offer **Continue with ChatGPT** to eligible users of free, locally hosted open-source Home. Explain the plan permission separately from identity. Use [OpenAI’s browser registration flow](https://developers.openai.com/siwc/token-sharing-open-source/sign-in) and request access for eligible Responses API calls. A user does not have to copy a key. Plan access does not import prior ChatGPT conversations. Verify [current eligibility](https://developers.openai.com/siwc/quickstart) before release.
2. Bind the grant to one local profile, account, workspace and host. Keep credentials local under that person’s control. Make requests directly from their own runtime. Offer status and Disconnect. Respect provider limits and require explicit authorization for background work. Keep this free. No household pooling or paid upgrade for plan access. Review [the terms](https://openai.com/policies/sign-in-with-chatgpt-terms/) and [commercial and hosted eligibility](https://developers.openai.com/siwc/token-sharing-open-source) separately for hardware bundles, hosted clients and paid editions.
3. Run file selection, search and tools locally under the acting person’s permissions. Identify the provider and selected excerpts or attachments before sending private content. Allow cancellation. Verify the user’s identity on paired devices. A shared screen or another person’s activity must never trigger use of a connected plan.
   - **Family example (proposal).** Anyone can see a photo album shared with the household. In a shared TV session, Gyro can use an enabled local model, or stay offline with manual browsing. Never silently fall back to the owner’s personal subscription. An authenticated family member can ask Gyro about that album using their own eligible connection in their private session. They can choose to share the result.
   - On switching profiles or leaving a personal session, clear private prompts and previews. Ignore late replies from the previous session. Adding a photo to a shared album must never spend someone else’s plan allowance, even through a background rule.
4. Show account connection only for providers supporting this product use. [Anthropic’s Claude Code policy](https://code.claude.com/docs/en/legal-and-compliance) and [Google’s Gemini developer guidance](https://discuss.ai.google.dev/t/question-official-way-for-a-third-party-desktop-app-to-use-a-users-google-ai-pro-ultra-subscription-with-gemini/199349) rule out equivalent general consumer plan access for Gyro today. Never reuse browser cookies or another app’s credentials.
5. Keep personal API keys and a separately metered Crux Garden service as optional alternatives. Require a deliberate choice before switching billing sources. Check the earlier hosted inference implementation separately.

**Developer tools.** Keep a separate entry for connecting a coding agent. [Omarchy’s launcher](https://github.com/omacom/omarchy/blob/quattro/bin/omarchy-agent-account-add) runs the installed tools’ own sign-in commands, including `codex login` and `claude auth login`. Home could open the official tool for a project, show which profile is using it and let that tool manage sign-in and logout. Check [Claude Code distribution requirements](https://code.claude.com/docs/en/legal-and-compliance#can-customers-offer-claude-code-in-their-products) before bundling. Preserve the published binary, all authentication choices and the user's billing relationship. Never route general Gyro requests through a coding tool’s session.

Test first use, account mismatch, denial, quota exhaustion, profile changes, sign-out and revocation with fake providers. Verify that unselected files, other users’ activity and local-only requests never reach the provider. Confirm eligible live access with Daniel before offering it.

## Remote access to Home

**Use case · December 18.** Start work on the home machine. Leave for errands. Open the same Task on a paired phone or laptop, check progress, preview the draft and tell Gyro to change course. The task continues where it started. Preserve the same conversation, Crux and Growth history when returning to the desk. Bulk Migrate stays on desktop.

### One client experience, two connection choices

- **Managed through crux.garden.** Try a direct connection first. Offer managed rendezvous, encrypted relay capacity and generic notifications as a possible subscription. Do not make the service the owner of a Garden or its device grants. Pricing and service limits are undecided.
- **Independent.** Pair without a Crux account. Support direct connections on the LAN, a private network or another reachable route. Let owners choose their own relay or an explicitly consenting peer. Disable default address publication, vendor discovery and hosted fallback in independent mode. If no path is available, show Home as unreachable. An internet outage still permits LAN access when locally reachable.
- Evaluate [Iroh relays](https://docs.iroh.computer/concepts/relays) for both. Keep the route separate from trust. A relay can observe connection metadata. Review retention, abuse controls, device key storage, relay TLS and recovery before a network trial. Neither operator should see task content or grant access. Ending paid service should leave local work, independent access and pairing intact.

### First useful phone screen

1. Pair in person with a single-use QR invitation and confirm the device at Home. Give each device a name, identity and explicit access for the signed-in household member.
2. Show the active Task, last confirmed activity, current step, changed files, approvals and conversation. Start with a read-only view scoped to the selected Crux. Let owners add selected Gardens or their own personal Garden deliberately.
3. Keep status, directing Gyro, approving a specific action, reading files, changing files and retaining offline copies separate. Evaluate both the person's and device's permissions at Home on every request. A remote prompt must never enlarge the caller's access or override AI Off. Keep API keys and arbitrary shell or disk access out of the interface.
4. Resolve file IDs through the local owner. Filter search, graph links, titles, thumbnails, activity and notifications before sending them. Recheck access when something moves, is trashed or the device is revoked. Never follow a link across a permission boundary. Show exact versions and require conflict review on stale edits. Warn that an authorized reader can retain content already viewed.
5. Distinguish sent, accepted and applied. Use unique commands, expected revisions and durable receipts. After reconnect, resume from the last confirmed event. Keep an unsent instruction as a draft. Never silently replay an expired approval. Show when Home is sleeping or unreachable and protect cached previews. Allow individual devices to be revoked and active sessions terminated.

### Evidence and next tests

The [transport probe](experiments/remote-task/README.md) exercises a loopback-only direct path and an isolated relay path with synthetic permissions and a tiny draft. No decision to adopt a production transport yet. The optional Build target also read a stored note over both routes, rejected an unknown endpoint and blocked the paired phone after a local move. These tests use serial requests and grants supplied by the fixture. The [permission checks](experiments/remote-task/README.md#home-permissions-in-the-trial) cover loss of status and control separately, AI Off during work, replay after a grant changes and revocation between requests on one connection. Next test real household permissions and a running Task, then pair devices, disable managed infrastructure, force relay-only service and switch from Wi-Fi to cellular. Exercise reconnects, missed events, lost phones, stale commands, revocation on open streams and subscriptions ending. Use the same scenarios in Build for desktop, iOS and Android. Review browser trust and capabilities independently.
