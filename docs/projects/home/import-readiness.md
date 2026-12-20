# Can Home hold a personal media library?

**Desktop engineering report · December 20, 2026 · Apple M3 Pro · APFS**

**Ready for supervised imports from local folders. Keep the original library.** We verified complete copies of photos, video, audio and documents. We have yet to demonstrate that a household can move a multi-terabyte cloud account into Home, recover from a drive failure and safely retire the source.

## Paged Gyro review on an isolated Home

On December 20 an isolated bundled Home on this Mac inspected and verified a copy of 2,049 generated tiny text files in one folder in 9.62 seconds. SQLite held 257 review pages. The serialized entries totaled 221,549 bytes with at most 865 bytes per page, excluding SQLite overhead. The exported receipt was 241 bytes.

After restart the first review status took 17.95 ms. Across 120 local requests cycling through pages 1, 129, 256 and 257, median latency was 6.17 ms and p95 was 6.88 ms. Browsing made zero model calls. Reviewing the final filename made one simulated request. We applied the tags, restarted Home, undid the addition and checked that the item stayed out of the queue.

The Node 22 process with JIT disabled peaked at 242 MiB RSS and used 9.77 seconds of user CPU and 1.12 seconds of system CPU across the whole fixture, including file generation, copying, restarts and review. These figures measure a local service with tiny files. They do not measure Qt frame times, real inference, large media throughput or performance on the target device.

[Transfer tests](../../../apps/home-desktop/garden-view/migrate-tag-receipt.test.cjs) cover interrupted verification, indexed lookups, index failure and retention. [Review tests](../../../apps/home-desktop/garden-view/gyro-organize.test.cjs) cover access changes, page selection, durable decisions and undo.

## Recommended capacity

Count original files separately from folders, Trash, metadata and versions. A person with 100,000 photos may also have 100,000 sidecars. For [ordinary local folders](#local-folder-batches), select the folder once. The desktop owner divides it into resumable batches automatically.

| Measure | Current desktop guard | Next release test | Long-term design target |
|---|---|---|---|
| Inventory | 250,000 new entries per local folder batch, other review or recursive copy | Repeat the 250,001-file restore on modest hardware and separate storage | 1 million live files plus separate headroom for folders, history and Trash |
| Total original bytes | Constrained by disk space | 2 TB across successive imports | 12 TB minimum tested collection, larger where disk space permits |
| One selection | 1 TiB per local folder batch or other review, up to 500 individually picked files | A full 1 TiB folder, including a very wide directory | One selection spanning the collection, checkpointed in smaller jobs |
| Single file | 256 GiB allowed | Verify 4, 32, 128 and 256 GiB, plus clean rejection above the limit | At least 256 GiB, with restart within long files |

These are test goals. The large-file ceiling is a validation rule. The largest file tested so far was 4.45 GB. A previous million-record index exercise did not ingest a million files.

### Why those numbers

**Use 100,000 entries as a personal test case.** For a family of four, exercise 400,000 entries before allowing for growth. Keep the one-million-file target with separate capacity for folders, notes, other Cruxes and history. These are engineering scenarios. The studies below measure different slices of a person's digital life, with overlap between devices and services.

| Evidence | What it measures | Implication for Atlas |
|---|---|---|
| [Dinneen and Julien, 2019, pp. 5–6](https://arxiv.org/pdf/2402.06421#page=5) | Of 348 computer collections, 39 were classed as personal. The authors report typical values of 45,000–85,000 files and 7,000–21,000 folders using log-normal summaries after removing outliers. | One Crux per file and folder gives roughly 52,000–106,000 entries by adding the endpoints. These are illustrative totals. The study cannot establish a whole-person 95th percentile. |
| [Khan et al., CHI 2018, Table 3](https://www.cs.uic.edu/~ckanich/papers/khan2018forgotten.pdf#page=6) | In a 100-person study, median file counts were 424 in Google Drive and 514 in Dropbox. Maxima were 22,163 and 66,604 respectively. | A single account can be small. Plan for multiple sources, including files already synced locally. |
| [Mixbook, US smartphone survey](https://www.mixbook.com/inspiration/survey-overwhelmed-photo-clutter) | Of over 2,000 adults surveyed, 48% reported over 1,000 photos on their phones and 4% reported at least 15,000. | A phone count can omit years of archived media. Summing it with a synced photo account can count the same pictures twice. |

To evaluate the 95% goal, count whole proposed imports **before** applying admission limits, including those that would be rejected. With consent, measure aggregate counts locally across all selected sources. Separate people from households. Record files, folders, metadata sidecars, duplicate identities, bytes, largest file and widest folder separately. Report percentiles for the resulting visible Cruxes and bytes independently. Include messages or email only when the import policy defines which items become navigable. A shared blob can still have multiple visible entries. Keep names, paths and contents private.

[Apple offers up to 12 TB](https://support.apple.com/en-us/108047), [OneDrive supports 250 GB files](https://support.microsoft.com/en-us/onedrive/restrictions-and-limitations-in-onedrive-and-sharepoint), and [Google Drive allows some files up to 5 TB](https://support.google.com/drive/answer/37603?hl=en). These limits help size stress tests. They say little about typical usage.

An illustrative household with 120,000 photos at 4 MB, 8,000 video clips at 150 MB, 10,000 audio files at 20 MB and 40,000 documents at 1 MB has **178,000 originals totaling 1.92 TB**. A sidecar for every photo would take that household above both limits for one batch. An external drive, a home server or several source accounts make much larger collections plausible.

## Local folder batches

**December 20, 2026 · M3 Pro, APFS, Node 22 without JIT.** The [wide review](../../../apps/home-desktop/README.md#check-a-wide-folder) used 250,001 generated files in one directory and the ordinary production limits. The owner reviewed all 250,002 identities, including the parent, as **two batches in one selection**. It spent 204.26 s elapsed and 229.70 CPU seconds reviewing the directory under concurrent test load. Process peak was 181 MiB. For 1,500,006 bytes of content it estimated 4,231,750,502 bytes including 16 KiB per identity and a 128 MiB reserve. This is a conservative admission check. The trial deliberately cancelled before copying, verified an empty staging directory and confirmed the Library was unchanged.

On two separate closed copies of the tagged 100K trial, the owner copied 1,000 new text documents. The smaller configuration used 167 entries per batch, counting the new folder. Both trials paused after 500 files, reopened, verified the earlier copies, completed the transfer and reopened again. Ten concurrent reads per run saw only the pre-transfer membership until pause or completion. All 1,000 new identities were searchable. Timings include the owner process and checks. One run per configuration cannot establish a speed difference.

| Allowance | Elapsed | User + system CPU | Peak resident memory |
|---|---:|---:|---:|
| Default, one batch | 8.56 s | 8.58 s | 235 MiB |
| 167 entries, six batches | 8.70 s | 8.74 s | 234 MiB |

[Owner tests](../../../apps/home-desktop/garden-view/file-owner.test.cjs) covered a count split followed by a byte split, stable parent IDs, a repeated large object, insufficient free space, authorization loss, a replaced source, cancellation and a committed final file whose checkpoint failed. The latter recovered with the source disconnected. These trials do not establish multi-terabyte throughput or power-loss durability. The next trial completed a separate full copy across the production boundary.

### Checking membership during a wide import

**December 20, 2026 · two complete transfers.** Home imported **250,001 distinct six-byte files** under one folder in each trial. Elapsed time through transfer fell from **2 h 10 min 50 s to 37 min 20 s**. The largest change was in the first batch. With the member lookup, each group of 5,000 entries took less than 30 seconds, even at the end of the folder.

The first 250,000 entries included the folder and 249,999 files. We requested a pause there, closed the owner, reopened it and checked that the first batch was visible. Resume rechecked the first batch before copying the final two files. Atlas counted all 250,001 files and found the final filename. Ten in-process reads in each first batch saw the pre-transfer empty shelf. They measure service between writes, excluding queue time, IPC and display.

On an M3 Pro with APFS, Node 22.19 ran the desktop owner with `--jitless --max-old-space-size=256` and outbound IP blocked except loopback. The [reproduction steps](../../../apps/home-desktop/README.md#check-a-wide-folder) include a 1,001-file pilot. Each column represents one run with fresh sources. The baseline ran first.

| Stage | Baseline at `425d086` | Member lookup from `614dfa5` |
|---|---:|---:|
| Generate sources | 20.38 s | 20.06 s |
| Start and review | 130.07 s | 134.73 s |
| First batch through pause and shelf check | 7,070.87 s | 1,457.26 s |
| Close, reopen and check shelf | 0.034 s | 0.038 s |
| Resume through final shelf check | 628.36 s | 628.08 s |
| Elapsed through transfer, including generation | 7,849.72 s | 2,240.16 s |
| User + system CPU through transfer | 7,913.02 s | 2,317.09 s |
| Peak owner RSS through transfer | 248 MiB | 248 MiB |
| First, median and last 5,000 entries | 29.62, 143.81 and 252.25 s | 28.39, 29.12 and 29.56 s |
| Slowest concurrent shelf read | 0.26 ms | 0.22 ms |
| Closed graph and object databases combined | 529,813,504 bytes | 529,694,720 bytes |

**Recovery.** For each run, we backed up the closed profile, restored the backup separately on the same volume and verified all 250,001 originals through their content heads in both profiles. The earlier harness performed the [content check](#verifying-restored-files) separately on clones. The [current harness](../../../apps/home-desktop/tests/atlas-wide.cjs) disconnected the source path after copying, then checked both profiles in the same process. It finished in 55 min 52 s including verification and restore. The comparison table ends at the transfer’s `complete` event because the later verification steps differ.

**Limits.** These tiny files stress work per identity. Their combined content was only 1,500,006 bytes. This test cannot predict throughput for large videos, and an orderly pause on a single disk does not establish recovery after a power failure or drive loss. Resume still took about 10 min 28 s in both runs. Keep all prior-file integrity checks when investigating that cost.

The [local API](../../adr/0105-home-storage.md#membership-checks-in-wide-folders) checks whether a membership already exists even when creating a new file. On the pinned SQLite build we captured the bound SQL from the real add, repeated add and remove operations. `EXPLAIN QUERY PLAN` chose `idx_dimensions_source_type` for the specific pair. If the folder already has N files, all N are candidates for a missing member. Across 250,001 distinct files that plan would consider 31,250,125,000 earlier siblings.

With the [target lookup](../../../tools/home-runtime/membership-target.patch) applied to a separate verified API source copy, both the read and the soft delete used `idx_dimensions_target`. A new file has no previous incoming memberships. The [test](../../../apps/home-desktop/garden-view/file-owner.test.cjs) also checks duplicate add, wrong parent, remove, re-add after soft deletion and a same-name sibling. No index was added. A separately built runtime passed the plan check and 203 service, browser and owner tests. The first batch was 4.85 times as fast in these fresh trials. The unchanged resume time points to separate work in the read path.

**Where resume spent time.** In a separate 1,001-file pilot, we timed the owner’s top-level calls during replay of 1,000 checkpointed entries, ending when rechecking reached 100%. This included one folder and 999 files. Out of 2,516 ms, 925 ms went to `fileContentHead`, 1,023 ms to `readFileContent`, 384 ms to `gardenParents` and 78 ms to the item queries. Together the two content calls took about 77% of the sample.

### Rechecking existing copies

The two calls each built a complete write context, including queries about tasks, history and pending projections. The [new read path](../../adr/0105-home-storage.md#reading-a-content-head) resolves the live owner and its current head in one SQLite statement. Both calls still run. Four independent head checks in the [regression](../../../apps/home-desktop/garden-view/file-owner.test.cjs) issued 36 SELECTs before the change and four afterward. Changing the revision, root or format still blocked the next read.

We repeated the 1,001-file pilot with the [same harness](../../../apps/home-desktop/tests/atlas-wide.cjs) on each runtime. Both fresh profiles verified every byte before and after restore. Each run checked ten reads during copying and ten more during replay. The second set saw the same 999 files at every step. Rechecking includes the time between the 0% and 100% callbacks. Resume also includes preparing the inventory, finishing the last two files and checking the final shelf.

| Pilot measurement | Previous runtime at `a3214a1` | Narrow head query |
|---|---:|---:|
| First batch through pause | 5.668 s | 4.126 s |
| Rechecking existing entries | 2.450 s | 1.067 s |
| Resume through completion | 2.481 s | 1.098 s |
| Slowest read during recheck | 0.24 ms | 0.23 ms |
| Elapsed through transfer, including generation | 8.990 s | 6.197 s |
| CPU through transfer | 9.371 s | 6.557 s |
| Peak RSS through transfer | 143 MiB | 144 MiB |

These are single runs on the M3 Pro. The read timings cover the local owner only. The earlier full transfers had ten reads during copying and no additional probes during replay. Keep production-size measurements separate from these pilots.

On a separate closed copy of the packed 100,000-file fixture, the new runtime verified all 100,000 source paths and 7,096,744 bytes. The verification and navigation process took 68.03 s wall time, 64.95 s user CPU and 5.02 s system CPU, peaking at 188 MiB with JIT disabled and a 256 MiB old-space limit. The 100 branch pages measured 0.59 ms median and 0.73 ms p95 in the owner. This does not measure Qt frame times.

### Resuming a 250,001-file transfer

**December 20, 2026 · third full run.** The [narrower content query](#rechecking-existing-copies) cut resume time from **628.08 s to 268.49 s** on the same M3 Pro. Time from source generation through completed transfer fell from 37 min 20 s to **25 min 36 s**. That is 31% less elapsed time than the [member lookup alone](#checking-membership-during-a-wide-import) and 80% less than the original run. Through transfer, CPU fell from 2,317.09 s to 1,597.97 s and peak RSS from 248 to 245 MiB.

Run the [full trial](../../../apps/home-desktop/README.md#check-a-wide-folder) at `19a5fef` with the same Node limits and network restrictions as the first two trials. Each row shows the interval between events. RSS is the highest process reading since launch. CPU sums user and system time across threads.

| Stage | Elapsed | CPU | Peak RSS so far |
|---|---:|---:|---:|
| Generate sources | 21.649 s | 16.476 s | 65 MiB |
| Start and review | 136.414 s | 176.709 s | 155 MiB |
| First batch through pause | 1109.006 s | 1113.362 s | 243 MiB |
| Close, reopen and check shelf | 0.040 s | 0.030 s | 244 MiB |
| Resume setup | 0.990 s | 0.292 s | 244 MiB |
| Recheck 250,000 entries | 267.423 s | 291.022 s | 245 MiB |
| Final two files and shelf check | 0.079 s | 0.078 s | 245 MiB |
| Disconnect source and verify originals | 160.244 s | 175.888 s | 245 MiB |
| Check original navigation | 0.222 s | 0.213 s | 245 MiB |
| Close, back up, restore and verify restored files | 176.130 s | 190.384 s | 245 MiB |
| Check restored navigation and close | 0.033 s | 0.032 s | 245 MiB |

**Navigation during the import.** The ten first-batch reads saw the pre-transfer empty shelf and took at most 0.21 ms. After reopening, the harness checked every progress percentage and read Atlas at each 10% interval, including 100%. Each of those ten reads saw 249,999 files. The first checkpoint also included their folder. The slowest read took 0.46 ms. Rechecking occupied 267.423 s of the 268.492 s resume. Earlier runs did not sample concurrent reads during replay. These are owner calls between operations, so they exclude input queueing, IPC and Qt rendering.

**Recovery.** With the source directory disconnected, both the original and the same-volume restore returned all 250,001 files and 1,500,006 bytes through their individual manifests. Both found `250000.txt` by name and type. The two databases together occupied 529,874,944 bytes in each profile. The full test including both verifications took 31 min 12 s and 1,964.49 CPU seconds. The second verification interval includes the backup and restore. The harness has no separate timing for copying the databases. Only closed, generated profiles were removed.

These three trials used fresh six-byte files, an orderly pause and the same machine. They establish the cost of many small identities on that setup. Large media, low-memory machines, sustained foreground frame rates and recovery from unexpected power loss still need separate measurements.

### Verifying restored files

A stored object can survive even if the imported Crux has lost its link to that object. The [import trial](../../../apps/home-desktop/tests/atlas-import.cjs) still compares each generated source path and digest with its metadata. The [verification helper](../../../apps/home-desktop/tests/verify-original.cjs) also loads the current file content head, reads the `original` entry through the local API and checks its fingerprint, size and actual bytes. A direct lookup by the expected digest bypasses the very link that needs verification.

On December 20 we copied a closed, restored 1,001-file test profile to three isolated locations. We left one intact, exchanged two same-size files’ manifest roots in another and removed one content head in the third. Every packed object remained intact. Looking up objects by digest passed all three. The reader passed the intact profile and identified the first affected file in each damaged profile. The [owner regression](../../../apps/home-desktop/garden-view/file-owner.test.cjs) uses two generated files for the same failure modes. This exercises verification after a restore. It does not demonstrate spontaneous corruption during import.

On closed copies of the production-size original and restore, reading all 250,001 files through their content heads took 200.62 and 198.44 seconds. Both passed byte comparison and final navigation. However, the separate test process peaked near 12 GiB. The verification loop chained promises without yielding back to Node as the transfer itself does.

A controlled 6,144-file check on three disposable copies peaked at 890 MiB without yielding, 268 MiB yielding every 512 files and 225 MiB every 64 files. The [test helper](../../../apps/home-desktop/tests/verify-original.cjs) now yields before each file. In the 100K trial the verifier and subsequent navigation peaked at **298 MiB**, down from **11,187 MiB**. Both checked the same 7,096,744 original bytes using Node with JIT enabled. The second trial reused the closed test copy and its warmed indexes. These figures describe the standalone verifier. The baseline transfer already yielded between entries.

## Atlas navigation at scale

**December 19, 2026.** The target is one million live files plus folders and history. The desktop trial reached that navigation target on one Mac. At 1.6M the initial trial measured interaction after a timeout and recovery. A [later trial](#indexed-atlas-file-types) opened on its first attempt. The later [persistent index trial](#persistent-atlas-indexes) replaces the whole-library guard with a per-operation budget. Real imports, recovery and slower hardware still need further validation.

[Repeat the test](../../../apps/home-desktop/README.md#scaling-atlas-navigation) with the Release Qt build. The 100K seed was an actual import of generated documents. Each additional tree added distinct Crux IDs, membership edges and file heads pointing to the same immutable originals. The fixture keeps 10,000 children in the widest folder, a small set of tags, and similar titles across trees. It bypasses the importer for the extra trees. No personal content was used.

| Files | Cruxes | API open s | API CPU s to open | Launch to Atlas s | Atlas p95 ms | Files p95 ms | Qt branch median ms | Qt broad and single search ms |
|---|---|---|---|---|---|---|---|---|
| 100K | 101,036 | 0.69 | 0.65 | 2.43 | 0.67 | 1.3 | 45.0 | 46 and 54 |
| 200K | 202,059 | 1.18 | 1.14 | 2.45 | 0.58 | 1.22 | 38.0 | 66 and 66 |
| 400K | 404,105 | 2.38 | 2.38 | 3.37 | 0.56 | 1.29 | 38.0 | 90 and 67 |
| 800K | 808,197 | 4.98 | 4.98 | 6.24 | 0.77 | 1.67 | 44.0 | 117 and 65 |
| 1M | 1,010,243 | 6.62 | 6.59 | 7.92 | 0.65 | 1.5 | 46.0 | 90 and 66 |
| 1.6M | 1,616,381 | 10.46 | 10.43 | 13.31 | 0.71 | 1.61 | 42.5 | 93 and 67 |

| Files | Qt peak MiB | API peak MiB | Simultaneous peak MiB | Qt motion CPU % | API motion CPU % | Branch FPS | 3D FPS | 2D FPS | Slower motion p95 ms | Motion gaps over 16.67 ms |
|---|---|---|---|---|---|---|---|---|---|---|
| 100K | 233 | 161 | 385 | 76.3 | 0.2 | 118.0 | 119.9 | 120.0 | 10.38 | 0 of 1680 |
| 200K | 231 | 180 | 400 | 76.8 | 0.1 | 118.1 | 119.6 | 120.0 | 11.06 | 1 of 1733 |
| 400K | 232 | 190 | 411 | 75.4 | 0.2 | 117.8 | 119.9 | 120.0 | 10.98 | 0 of 1736 |
| 800K | 232 | 190 | 412 | 77.6 | 0.2 | 118.1 | 119.2 | 120.0 | 10.96 | 1 of 1664 |
| 1M | 235 | 191 | 414 | 77.5 | 0.3 | 118.3 | 119.7 | 119.9 | 10.71 | 2 of 1716 |
| 1.6M | 236 | 195 | 418 | 77.8 | 0.1 | 118.3 | 120.0 | 119.9 | 10.43 | 1 of 1732 |

- Apple M3 Pro, 12 cores, 36 GiB, APFS, 1920 × 1080. Each row is a single successful interaction run, with filesystem caches available. The 1.6M run needed extra time before interaction. A trial opening starts after 1.8 seconds of display warmup. Launch time includes that delay and comes from the first sample after the Atlas page appears. This is separate from the service-only fresh process measurement.
- The bundled Node probe uses the same local API under `--jitless`. Each p95 covers 100 distinct pages in the 10K folder without Qt, transport or rendering. In all six runs the sampled Atlas page contained 28 nodes and about 10.5 kB. The API caps the window at 144 nodes. Files pages request 96 entries. The desktop also checked the last page, tags, search, Back, keyboard focus and scroll position. The branch figure uses ten visits. Title searches include debounce and returned 9% of the file count and one result respectively.
- macOS `ps` sampled the Qt process and its direct service child roughly every quarter second. CPU uses the change in cumulative CPU time over both motion segments and the view switch. 100% is one core. RSS is resident memory. The simultaneous peak can differ from the sum of the individual peaks. Shared pages may count twice. Filesystem caches, graphics memory, temporary disk use and the rest of the OS are outside this estimate.
- FPS counts Qt frame swaps during eight branch changes and approximately seven seconds per mode with pan or orbit, zoom and dragging. Frame gaps include occasional misses. The averages do not guarantee uninterrupted 60 FPS. Early 100K and 200K captures lost frame swaps. Those were repeated with the display kept awake. At 800K with a separate test suite running, launch took about 9.7 s and 3D averaged 119.7 FPS. The table uses the repeat after that suite finished.

### Persistent Atlas indexes

**December 19, 2026.** Large desktop libraries now reuse an [owner-scoped index](../../adr/0109-atlas-index.md). The former per-library ceiling was replaced by a 250,000-entry limit per review or recursive copy. The December 20 [local folder change](#local-folder-batches) applies that allowance per batch. This does not certify arbitrary library sizes. Include headroom for derived data and backups. With 10M files, the trial metadata database grew from 15.0 GB before indexing to 17.83 GB. Contents are separate.

**Local service.** On the M3 Pro we timed fresh Node 22 processes with JIT disabled and a 128 MiB old-space limit. SQLite and other native memory are outside that limit. The first process had to construct an index. The second could use both the index and the OS file cache. These are individual launches with concurrent builds, test work or other host load. No Qt rendering is included.

| File records | Build s | Build CPU s | Reopen ms | First map ms after reopen | Atlas page p95 ms | Files page p95 ms | Reopened peak RSS MiB |
|---|---:|---:|---:|---:|---:|---:|---:|
| 3.2M | 28.26 | 20.04 | 126.63 | 2.13 | 0.74 | 1.41 | 143 |
| 6.4M | 96.21 | 45.45 | 152.73 | 2.9 | 0.73 | 1.89 | 133 |
| 10M | 134.45 | 74.48 | 154.8 | 2.92 | 0.74 | 1.76 | 134 |

Each set of 100 pages moves by 96 in the same 10K-child folder. At 10M the first map accounted for 10,102,313 identities with 28 nodes and 10,486 bytes. The first search for a common title on a new index took another 22.97 seconds to finish title indexing in the direct probe. With that index available the slowest of five calls took 192 ms. Warm page timings do not represent a first search, a complex Files filter or a restore in the middle of a long result. The app schedules title indexing in chunks of 4,096 and reports progress. In this earlier build, the base index blocked startup. The [later route change](#home-before-atlas-is-ready) moves that cost to the first request needing the projection.

The probes above call the map directly. Initial Qt testing exposed a separate Home route that scanned the library even though it requested four children. On the 6.4M fixture the first route took 18.25 seconds. With the same route and authorization checks but children paged from the projection it took 51 ms on a later run. Host load differed. Include the normal route in future checks.

**During transfer.** In a separate 3.2M copy, the real importer added 1,000 new small documents and a folder. We paused after the first 500 documents, reopened, resumed, then reopened again and checked the counts and title lookup. Ten reads at progress checkpoints saw the correct pre-transfer membership for each leg in 0.20–1.55 ms. The two import legs took 5.85 and 8.61 seconds with a reported peak of 175 MiB. These reads measure API response between writes, not worst-case waiting during a write.

**Limits of the trial.** The only original seed is the 100,000-file import. Additional entries share bytes. Above 1.6M, generated UUIDs use a batch prefix to limit random writes during fixture creation. Test deep trees, extremely wide directories, complex permissions, many links, long-running imports, slower disks and low-memory computers before setting support limits. Measure navigation with an active window. Keep 1M as the target, 5M as a stretch and 10M as a stress case.

**Installed Release Qt, 1920 × 1080.** The first run failed to recover row 43 in 700 ms after opening a CSV file in the 6.4M and 10M trials. Files was rematerializing the filtered shelf on Back. Global original-file types in natural order can now read the matching page directly. Compound searches still use the full hit table. The unchanged check requires the same identity, row, pixel offset, focus, and next arrow action.

| Records | Launch to Atlas s | Qt + child peak MiB | Motion CPU % of one core, Qt + child | 3D swaps/s | 2D swaps/s | 3D and 2D p95 gaps ms |
|---|---:|---:|---:|---:|---:|---:|
| 3.2M | 3.6 | 340 | 24.7 + 0.2 | 119.851 | 120.003 | 9.85542 and 10.0241 |
| 6.4M | 3.56 | 345 | 26.1 + 0.3 | 119.987 | 119.994 | 9.80337 and 9.75479 |
| 10M | 3.34 | 345 | 27.3 + 0.3 | 119.833 | 120.007 | 9.89692 and 9.69833 |

Launch includes 1.8 seconds of display warmup. The screen was locked, with inactive, exposed windows and other processes running, including concurrent test work. Frame swaps describe short animations. They cannot establish sustained performance on a TV or low-end computer. The 10M trial had one 3D interval above 16.67 ms and none in 2D. The 10M service probe also tested returning to the last file from a different shelf. Counting from the end reduced median last-page anchor time across five calls from 434 ms to 0.92 ms for all files, and from 103 ms to 1.29 ms for CSV.

Two separate 10M Qt trials measured input through the first frame with a correct result and count. Of 40 file-type changes, 39 met 100 ms. The slowest CSV took 114 ms. Of 40 title changes, 39 met 100 ms. The slowest broad search took 250 ms. Repeats can reuse counts. Do not extrapolate these warm results to unseen queries. The [next test](#home-before-atlas-is-ready) separates first-page display and exact counts.

### Home before Atlas is ready

**December 19, 2026 · Qt desktop.** Home, Apps and Library can now show their first four direct children before Atlas has a valid index. The local owner checks access to the destination and resolves its children from the live graph. A valid index is still reused. After a miss, the first operation that needs the full projection pays the build cost. Dependent requests can still wait tens of seconds. The [subsequent build changes](#shell-navigation-during-an-atlas-rebuild) let some other requests proceed. The Qt shell shows **Preparing Atlas…** for a long build and retains its normal 10-second navigation deadline outside that operation.

The [owner probe](../../../apps/home-desktop/tests/atlas-scale.cjs) now accepts `--first-rows` alongside `--type-pages`. It requests 24 results and then checks every returned row against the final page. The first title slice covers 4,096 entries. This trial had enough early matches to establish page one. Sparse searches can require the whole index. The probe drains the remaining slices without the UI's scheduling delays.

| M3 Pro service measurement | 1.6M invalidated | 1.6M reopened | 3.2M reopened |
|---|---:|---:|---:|
| Open API, ms | 238.35 | 136.46 | 148.25 |
| Additional Home route, ms | 5.83 | 1.76 | 1.58 |
| First Atlas branch, ms | 24,415.13 | 1.60 | 1.86 |
| First 24 title matches, ms | 3.09 | 1.42 | 1.11 |
| First 24 CSV matches in pane two, ms | 0.28 | 0.56 | 0.25 |
| Remaining title slices, ms | 4,789.85 | 0.05 | 0.05 |
| Exact broad title response, ms | 56.24 | 38.62 | 76.97 |
| Exact CSV response, ms | 24.60 | 17.49 | 20.52 |

Each row measures its own operation in a single process per column. Node 22 ran with JIT disabled and 128 MiB old space. The invalidated run used 13.86 s of CPU for the branch, peaking at 186 MiB through that point. The same work formerly ran during open. On a separate disposable 1.6M copy, a paused import of 1,000 additional documents survived two restarts. Ten between-write reads saw the expected membership in 0.20–29.50 ms. The two transfer legs took 8.96 and 12.18 s with peak RSS of 173 MiB.

**Release Qt at 3.2M.** On an inactive 1920 × 1080 window, the preparation notice appeared in 433 ms. Atlas took 34.87 s to resolve the first branch after invalidation. Peak combined RSS reached 394 MiB. With a warm projection the separate motion run took 2.81 s from launch through Atlas, including 1.8 s warmup. Peak combined RSS was 342 MiB. Qt and its child used 27.4% and 0.3% of one core during motion. 3D and 2D p95 swap gaps were 9.95 and 10.00 ms with one interval above 16.67 ms across the two modes.

A new broad query painted the first actionable row in 46.46 ms including debounce. Row 17 kept focus, position and its delegate as the count reached 288,000. In the separate 40-edit test that waits for exact counts, broad and single p95 were 58.39 and 55.43 ms. One broad query took 210.55 ms. First-page latency and completed-count latency are different measures.

**Load sensitivity.** The cold filter trial overlapped other builds and Qt windows. It dropped to 5.46 swaps/s and all 40 edits exceeded 100 ms. In a repeat with a warm projection after the other onscreen journey, p95 was 48.67 ms for all files and 50.87 ms for CSV, with one CSV outlier at 121.97 ms. Neither run had focus. These timings cannot isolate the effects of window visibility, indexing and concurrent work. Repeat with focus and a controlled load on modest hardware before claiming sustained performance.

### Shell navigation during an Atlas rebuild

**December 19 · 1.6M synthetic file records on an M3 Pro.** Separate closed copies of the expanded 100K fixture contained 1,616,381 identities each. These runs test navigation. Only the additional 1,000-document trial below exercised the importer.

- **During construction.** After the bundled owner's preparation signal, a local client alternated Home, Apps and Library over the private pipe, waiting 35 ms after each reply. All 270 completed before the branch. Median response was 22.45 ms, p95 68.53 ms, worst 1,053.67 ms. The branch took 20.56 s. The process used 13.20 CPU seconds and peaked at 145 MiB. This overlapped other testing. The [pipe regression](../../../tools/home-runtime/home.test.cjs) checks reply order and sparse row IDs. The [owner regression](../../../apps/home-desktop/garden-view/file-owner.test.cjs) interrupts construction and removes access before reopening.
- **Separate API probe.** With `--first-rows --type-pages`, the first branch took 12.08 s, 11.28 CPU seconds and 132 MiB peak through that stage. On reopening, that branch took 1.31 ms. After the cold branch the first 24 title and CSV matches took 2.72 and 0.24 ms. Title indexing took another 2.81 s. Exact counts then took 31.79 and 10.42 ms. Cache and load differed between runs.
- **Release Qt.** The locked, inactive window showed preparation at 453 ms and the branch at 25.35 s. Combined peak was 349 MiB. Qt and its child used 13.7% and 49.3% of one core during launch. During concurrent testing the first type-filter run fell to **6.21 swaps/s**. A warm repeat reached **120.01 swaps/s**, with p95 10.06 ms between swaps. Warm title search reached 120.01 swaps/s, p95 10.01 ms, with the first row visible at 47.89 ms and focus preserved. These runs do not establish a 60 fps floor or isolate the cause of the cold slowdown.
- **Independent append trial.** Ten reads during the 1,000-document transfer saw the frozen membership. Pause at 500, restart, resume, title lookup and another restart passed. Peak RSS reached 193 MiB.

The new path serves three built-in destinations between batches. Atlas, Files and edits still need an authorized complete projection. Reduce the remaining long statements and test a wide Library with focus on modest hardware.

### Cold rebuild with live shell requests

December 19, M3 Pro. The [rebuild probe](../../../apps/home-desktop/tests/atlas-rebuild.py) uses a fresh temporary copy of a closed, indexed 1M synthetic library with 1,010,243 identities for each run. It clears the completion record on that copy. With `--empty` it also removes the derived tables before launch. A new process rebuilds the projection while the probe requests Home, Apps and Library in rotation, waiting 35 ms after each reply. It checks the reply ID and role, preparation signals and final identity count. See [how to repeat](../../../apps/home-desktop/README.md#scaling-atlas-navigation).

**Where the time went.** In an instrumented trial, discarding the old node table with its indexes took 1.48 s. The first 4,096 membership rows took 378 ms and bulk UUID sorting took 582 ms. Allowing requests only between whole tables still left one request waiting 1.46 s. Dropping indexes separately reduced that stall, but dropping the parent index alone took 1.22 s. The [owner](../../adr/0109-atlas-index.md#servicing-shell-navigation-during-a-rebuild) now also adjusts membership batch size from 128 to 4,096 rows based on elapsed time. An instrumented comparison on invalidated copies recorded 1,538 and 1,573 MiB of process disk writes respectively before exit. Keep the bulk UUID uniqueness check. Updating that index on every insert risks many random writes.

**Release runtime.** One run per row on separate APFS copies, with the other test processes closed. The invalidated pair ran before then after, the empty pair in reverse order. Branch time starts at the preparation signal. CPU and peak resident memory cover the Node process, including startup, with JIT disabled and a 128 MiB old-space limit. Request times are in milliseconds. These are shell reads while Atlas is preparing. The first Atlas branch still needs the full projection.

| Prior index | Branch s | Replies | Median ms | p95 ms | Worst ms | CPU s | Peak MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Invalidated, before | 12.3 | 168 | 18.74 | 50.45 | 2101.27 | 7.46 | 135.7 |
| Invalidated, after | 12.34 | 198 | 15.72 | 33.72 | 1139.59 | 7.42 | 136.34 |
| Empty, before | 10.78 | 168 | 18.57 | 53.5 | 636.91 | 7.26 | 133.27 |
| Empty, after | 10.83 | 195 | 13.06 | 32.99 | 515.34 | 7.33 | 135.19 |

**Release Qt on a separate invalidated copy.** During offscreen test activity, the locked 1920 × 1080 window showed preparation at 437 ms and opened Atlas at 13.62 s. Combined peak was 350 MiB. Qt and the owner used 14.3% and 49.9% of one core during launch. After opening, populated type filters ran at 119.99 swaps/s with no frame interval above 16.67 ms in 1,196 samples. The first CSV result took 106.64 ms. The other 39 edits met 100 ms. This sample covers searches after the rebuild. It cannot establish foreground performance during preparation or on slower storage.

### Shell navigation during index removal and sorting

December 19, 2026, M3 Pro. The installed local API now [prepares a large index on a worker](../../adr/0110-atlas-preparation.md). Home, Apps and Library still check access on the original connection. The time to navigate to one of those three destinations is separate from the time until Atlas can show an authorized branch.

**Method.** [Run the shell probe](../../../apps/home-desktop/README.md#scaling-atlas-navigation) on separate disposable copies of each closed synthetic trial, with AI Off and outbound IP restricted to loopback. The previous service at `8ac29c7` and the new build ran once per condition on the same 100K and 1M inputs. Replace invalidates an existing index. Empty also drops the derived tables before starting. Each run requests the three routes in turn, 35 ms after each previous reply. The probe checks role, request ID and final identity count. CPU seconds and peak RSS include the whole Node process with its worker. The 1.6M checks overlapped other tests. Disk cache and background load can vary.

| Files and start | Branch s | Replies | Median ms | p95 ms | Worst ms | CPU s | Peak MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100K replace, before | 0.94 | 17 | 18.77 | 45.11 | 45.11 | 0.76 | 129 |
| 100K replace, worker | 0.96 | 25 | 1.23 | 4.12 | 4.49 | 0.78 | 140 |
| 100K empty, before | 0.90 | 17 | 16.02 | 43.97 | 43.97 | 0.72 | 129 |
| 100K empty, worker | 0.91 | 24 | 1.26 | 4.19 | 4.45 | 0.79 | 140 |
| 1M replace, before | 12.61 | 203 | 12.23 | 36.82 | 1166.97 | 7.47 | 137 |
| 1M replace, worker | 12.47 | 328 | 1.28 | 1.65 | 13.72 | 7.80 | 174 |
| 1M empty, before | 10.98 | 197 | 12.51 | 31.80 | 517.20 | 7.29 | 136 |
| 1M empty, worker | 11.77 | 310 | 1.31 | 1.75 | 11.39 | 8.22 | 174 |
| 1.6M replace, worker | 24.83 | 650 | 1.47 | 2.15 | 19.84 | 14.01 | 159 |
| 1.6M empty, worker | 20.57 | 542 | 1.46 | 1.97 | 17.56 | 13.38 | 159 |

**Recovery.** The [interruption test](../../../apps/home-desktop/tests/atlas-rebuild.py) killed the test process after at least one original had been projected. On the copy it revoked that file's membership before restarting. Both sizes produced a valid new index without that identity, with 101,035 and 1,010,242 entries. The 1M restart took 10.96 s to a complete branch. The longest shell wait during that restart was 10.70 ms. A separate test held the write slot until all three destinations replied. The old service failed that check. The new one returned all three and kept a dependent Atlas page waiting.

**Installed Qt.** On a different invalidated 1M copy the locked, inactive Mac showed the preparation notice at 441 ms and opened the Atlas branch at 13.94 s. Peak combined RSS was 371 MiB. During launch Qt and the service used 13.6% and 47.8% of one core. After opening, the first CSV edit took 123 ms. The other 39 file filter edits finished within 100 ms. No interval exceeded 16.67 ms among 1,207 swaps in that search window. In a separate warm compound query the first 24 matches appeared in 57 ms and the exact total in 480 ms. The sparse test showed the PDF in 62 ms and confirmed no matching CSV in 115 ms. This does not establish a frame rate on a focused window or on modest hardware.

**Inactive window check.** On the same warm 1M trial, waiting 35 seconds before starting the title search test gave 6.26 swaps/s and 342 ms median for a broad title. Immediately starting that test on the next launch gave 120 swaps/s and 49 ms median. Peak combined RSS was 334 and 336 MiB respectively. Search CPU for Qt plus the service was 5.2% and 19.4% of one core. The delayed run had no cold rebuild. Repeat with focus before attributing visible pauses to indexing or claiming a frame rate.

**Separate navigation costs at 1.6M.** The direct owner probe on a warm reopen took 166 ms to open, 1.55 ms for Home and 1.31 ms for the first branch. On the first run after growth, once the branch was available, the first 24 title matches took 3.02 ms. Completing title indexing took another 2.88 s and the exact title count took 32.25 ms. A broad title and type query took 0.25 ms median for the first Atlas page and 83.77 ms for the complete ordered Files results. The first global `year:1986` miss still cost 158 ms and 141 ms on two runs. Cached repeats took about 0.1 ms. These are owner calls on synthetic records. They exclude UI rendering and the cost of uploading media.

### Wide Library and pending counts

**December 19 · M3 Pro, separate disposable profiles.** Measurements below distinguish service latency, window swaps and key dispatch. The 1.6M runs used 1,616,381 synthetic identities. The screen was locked and the exposed Release Qt windows were inactive. These timings do not establish sustained performance on a modest computer.

**Flat Library.** On a separate copy of the 100K fixture, place all 100,000 files directly under Library and remove their former folder placements. This left 100,001 direct children including the original top folder. Request the first three four-card pages by ID, then build Atlas and repeat. Check all twelve IDs are unique and in the same order. Before the range lookup the first page took 171.14 ms without a projection and 79.14 ms indexed. With it the same calls took 2.13 and 1.26 ms. These are individual API observations with different background load. The [ordinary owner test](../../../apps/home-desktop/garden-view/file-owner.test.cjs) also exercises a prefix full of deleted records, the last partial page and denied membership.

**1.6M in the private API.** A cold service open, Home route and first Atlas branch took 103.60 ms, 1.59 ms and 11.01 s respectively. The branch used 10.28 CPU seconds and peak RSS through this stage was 132 MiB. The first title and CSV pages then took 2.66 and 0.23 ms. Completing the title index took another 2.73 s. A warm branch took 1.20 ms.

- With [`--count-steps`](../../../apps/home-desktop/tests/atlas-scale.cjs), two warm panes counted 144,000 title matches in 13 steps and 400,000 CSV matches in 14. The longest owner calls were 2.56 and 2.10 ms. The 27 intervening Home reads each finished within 0.76 ms. Peak RSS through the counts reached 121 MiB.
- The title steps consumed 30.81 ms in total and CSV steps 19.86 ms. For comparison, single exact calls including a page took 29.87 and 10.09 ms for equivalent results. Using uncast JS number bounds in the first experiment cost 311 ms across the title steps. Keep the integer bounds in the [owner](../../../apps/home-desktop/garden-view/atlas-pages.cjs).
- A separate append copy passed ten frozen reads, pause at 500 of 1,000 additions, restart, resume, title lookup and another restart. Peak RSS at resume was 192 MiB.

**Qt desktop.** During a warm title run the first 24 rows of a new broad query appeared in 49.33 ms. A Down event dispatched in 0.31 ms during the count. This measures synchronous handling only. The selected delegate retained position and focus through the exact total another 152 ms later. During the preceding 40 exact searches, swaps averaged 120.02/s with p95 spacing 10.24 ms. The slowest broad search took 158 ms. Combined peak RSS was 337 MiB. Search CPU averaged 17.7% of one core for Qt and 1.1% for its child.

**Remaining stalls.** In a separate cold filter run preparation appeared at 430 ms and the branch opened after 18.20 s. Combined peak was 363 MiB. Launch CPU was 13.2% and 56.2% of one core for Qt and its child. Despite 70.63 swaps/s on average, 38 of 959 intervals exceeded 16.67 ms and the worst gap reached 210 ms. A warm repeat reached 120.00 swaps/s with p95 spacing 10.06 ms. The next measurements need to isolate UUID sorting, title-index writes, sparse parents and foreground rendering under controlled load.

### Paging while counting and tracing frame gaps

**December 19 · Release Qt, Apple M3 Pro, locked and inactive, 1920 × 1080.** A newly expanded 1.6M fixture contained 1,616,381 identities. The [scale monitor](../../../apps/home-desktop/tests/atlas-monitor.py) can log long swap intervals with `--atlas-trace-frames`. The trial compared approximate UTC timestamps after the run with a local timing probe in a disposable API bundle. The probe buffered statement timings in memory. The bundled product does not log SQL or query text.

| File filter run | Atlas open | Swaps/s | Worst gap | Intervals over 16.67 ms | Qt + child peak RSS |
| --- | ---: | ---: | ---: | ---: | ---: |
| Cold, timing probe | 18.33 s | 63.60 | 206 ms | 46 of 917 | 350 MiB |
| Warm, timing probe, 35 s wait | 77 ms | 6.49 | 213 ms | 170 of 176 | 331 MiB |
| Warm, immediate, regular bundle | 71 ms | 120.00 | 14.50 ms | 0 of 1,210 | 336 MiB |
| Warm, regular bundle, 35 s wait | 87 ms | 6.82 | 212 ms | 177 of 187 | 331 MiB |

**The long gaps came after indexing.** The UUID sort took 1,008 ms and finished 3.38 s before the cold filter sample began. All 395 title writes finished by 5.97 s into the sample. Their median duration was 7 ms and the longest took 25 ms. The first long frame arrived at 7.26 s, about 1.29 s after the last write. All 38 gaps above 100 ms occurred after that write. With a warm index and a 35-second wait the monitor reproduced the slowdown without a single title write. Qt and the child used 5.6% and 0.4% of one core during the delayed probe run, versus 19.6% and 0.7% in the immediate warm run. This is consistent with inactive-window throttling. Repeat in the foreground before drawing a conclusion about user-visible frame rate. UUID sorting remains a separate latency issue for shell requests during preparation.

**Pending results.** With the regular bundle, warm title search reached 120.00 swaps/s and 10.22 ms p95 spacing. Combined peak was 339 MiB. Search CPU averaged 18.3% and 0.5% of one core. The first 24 matches appeared in 45.13 ms. Down took 0.22 ms to dispatch and focus survived another 153 ms to the exact total. A second broad search went to pages 2 and 3, back to 2 and 1, then to a single match. Page model changes took 4.64–16.63 ms each. This measures model availability separately from frame swaps. The [paired query test](../../../apps/home-desktop/tests/atlas-scale.cjs) compared the title and CSV pages in both directions with the final exact results.

**Two graph panes.** At 3200 × 1840 the panes loaded 139 and 94 nodes. Two 3D views and a 3D view alongside a 2D view both measured 120 swaps/s, with no intervals over 16.67 ms across 1,713 samples. Combined peak was 348 MiB. Qt averaged 32.6% of one core and the child rounded to 0.0%. Offscreen regression tests ran concurrently. These were short inactive-window samples.

**Local API.** On a separate cold copy, open took 104 ms and Home took 1.51 ms. The branch took 10.94 s and 10.22 CPU seconds with 132 MiB peak through that stage. The first title and CSV pages took 2.70 and 0.23 ms. The single exact calls after title preparation took 31.50 and 10.14 ms. On reopening, the branch took 1.48 ms. A separate append trial passed ten frozen reads, pause, owner restart, resume and a second reopen.

**Sparse start to a wide Library.** In a 100K fixture, put the files directly under Library except for a run of 1,024 IDs starting after the first two. Keep those in Expeditions. Before widening the ID range, four cards took 162.09 ms with no projection and 68.84 ms indexed. [Widening once](../../adr/0109-atlas-index.md#short-reads-during-navigation) reduced those observations to 6.57 and 2.01 ms. The first twelve IDs matched across cold and warm reads. A much sparser first range can still require the parent lookup.

### Large text in Meta

The [desktop fixture](../../../apps/home-desktop/tests/atlas-photos.cjs) adds a generated 34,209,829-byte TypeScript file, a 160 KiB binary named `Opaque.txt` and a 512 × 384 uncompressed PNG alongside 2,000 photos. In [Release Qt](../../../apps/home-desktop/tests/AtlasPhotos.h) with AI Off and outbound IP blocked except loopback, the query reached a visible text control in 113 ms with normal motion and 81 ms with reduced motion. This includes search and polling at 15 ms intervals. It ends at the text property, before measuring presentation. Both runs retained literal markup, cleared the excerpt on the binary and ignored a delayed text reply and displayed the large PNG dimensions without sending pixels.

| Motion | Qt peak MiB | Children peak MiB | Concurrent peak MiB | Sampled CPU seconds, Qt + children | Sampled elapsed seconds |
| --- | ---: | ---: | ---: | ---: | ---: |
| Normal | 311 | 116 | 427 | 2.22 + 0.33 | 7.25 |
| Reduced | 306 | 116 | 422 | 1.49 + 0.32 | 6.82 |

These are whole-journey samples from an inactive, locked M3 Pro under concurrent test load. They include opening Files, Atlas, search and two screenshots. No focused frame rate or modest hardware conclusion follows from two runs.

The [owner tests](../../../apps/home-desktop/garden-view/file-owner.test.cjs) measured exactly 16 KiB requested from a valid 2 MiB original and no full content call. They also cover both UTF boundaries, a stale head, interrupted read, wrong size, changed prefix, removed ancestor and a prior copy without a digest. A corrupt tail outside the excerpt still fails full verification. See [storage](../../adr/0105-home-storage.md#verified-preview-prefixes).

### Time to an Atlas photo preview

**December 19 · Qt Release, Apple M3 Pro with 36 GiB, 1920 × 1080.** The Mac was locked and the window inactive throughout both runs. Use the [photo fixture instructions](../../../apps/home-desktop/README.md#return-to-a-photo-from-atlas) with a fresh copy of the 2,000 generated 96 × 64 PNGs. Both builds used the same image checks. Only the wait before requesting a preview changed.

The [Qt trial](../../../apps/home-desktop/tests/AtlasPhotos.h) steps through 20 distinct neighbors, waiting 200 ms between measurements. It checks the returned identity, a visible decoded image with nonzero painted width, nonzero parent opacity and intersection with the clipped viewport. The [timer](../../../apps/home-desktop/tests/AtlasFrames.h) stops on the first following synchronized frame swap. No screenshots run during timing. The [monitor](../../../apps/home-desktop/tests/atlas-monitor.py) samples the two processes about every 200 ms. RSS is the simultaneous peak for the run. CPU is the average during those steps as a percentage of one core.

| Wait policy | Median key to swap | p95 | Worst | Qt CPU | Owner CPU | Peak RSS | Swaps/s | Gaps over 16.67 ms |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 65 ms on every step | 90.24 ms | 91.89 ms | 99.72 ms | 15.7% | 2.3% | 398 MiB | 92.37 | 2 of 539 |
| Next tick for an isolated step | 24.56 ms | 32.37 ms | 33.35 ms | 15.5% | 3.2% | 401 MiB | 85.92 | 1 of 391 |

After the change, median frame spacing was 12.68 ms, p95 was 14.65 ms and the longest gap was 25.09 ms. Input latency improved while average swap rate fell. A separate burst of eight Down presses 10 ms apart reached the final selection with two requests. The old policy made one. A repeat with the new policy reached 24.88 ms median, 31.60 ms p95 and 32.43 ms worst with two gaps over 16.67 ms in 393 intervals. These small images exercise navigation and scheduling. Repeat on focused, modest hardware with larger files before drawing conclusions about scrolling through a personal photo library.

The same swap probe still exercised global filters and title queries over 100,000 imported files. During a concurrent offscreen photo test, p95 was 48.09 ms for all files, 49.52 ms for CSV, 49.41 ms for broad titles and 48.31 ms for single titles. One broad result took 100.38 ms. In a second run after changing the preview wait, all 80 samples took less than 100 ms. The respective p95 measurements were 47.90, 49.36, 48.57 and 49.20 ms. Combined peak RSS was 327 MiB for filters and 328 MiB for title queries. All four inactive runs averaged 120 swaps/s with no gaps over 16.67 ms.

### Files graph labels

On December 19 the [2,000-photo check](../../../apps/home-desktop/README.md#return-to-a-photo-from-atlas) exposed a problem that the larger, paged library missed. Camera showed 80 pearls beside the Files grid. As each pearl moved, the previous QML binding repeatedly recalculated collisions for all the labels. Qt now groups those requests with `Qt.callLater` and places the labels after updating the delegates. The graph density, label rules and visual effects stayed the same.

Qt 6.9.3 Release, Apple M3 Pro, 1920 × 1080 pixels, about 120 Hz. Each pass drove the same 3D orbit for five seconds. [AtlasFrames](../../../apps/home-desktop/tests/AtlasFrames.h) timed actual window swaps without screen capture. These intervals measure rendering cadence. Input latency, the display panel and other hardware need separate checks.

| Camera split view | Swaps/s | Median ms | p95 ms | Worst ms | Over 16.67 ms |
|---|---:|---:|---:|---:|---:|
| Original placement | 2.62 | 373.71 | 417.25 | 417.25 | 15 of 15 |
| Grouped placement | 120.06 | 8.29 | 10.81 | 12.60 | 0 of 600 |
| Repeat | 120.00 | 8.30 | 11.12 | 12.61 | 0 of 600 |

The timed repeat used 4.71 user and 0.57 system CPU seconds over 10.42 seconds including startup and setup. macOS `time -l` reported 271 MiB maximum resident size and 544 MiB peak footprint. These measure different things and should not be added. This is one trial process measurement, insufficient to estimate total machine RAM requirements.

In the separate 100K run, 3 of 673 branch-change intervals exceeded 16.67 ms (p95 11.69 ms, worst 19.68 ms). The 3D interaction missed 1 of 868 (p95 11.70 ms, worst 19.66 ms) and 2D missed 0 of 840 (p95 11.21 ms, worst 13.74 ms). The two searches reached Qt in 226 and 211 ms including debounce, outside the 100 ms goal. These samples end at model availability, before first visible paint.

### Time to the first search result

The [desktop probe](../../../apps/home-desktop/tests/AtlasImport.h) sets a whole term in the real search field in Expeditions. It checks the expected result count and the title and position of the first visible delegate, then waits for scene synchronization and a window swap. This includes the 35 ms debounce. It excludes hardware input and display scanout. Each row below summarizes 20 observations using the middle pair for the median and the 19th sorted value for p95.

| 100K files on M3 Pro | Results | Median ms | p95 ms | Worst ms | Over 100 ms |
|---|---:|---:|---:|---:|---:|
| Initial, First light | 9,000 | 57.10 | 60.39 | 63.89 | 0 |
| Initial, Specimen 9999 | 1 | 48.67 | 53.59 | 55.42 | 0 |
| After waiting, First light | 9,000 | 309.67 | 416.23 | 423.31 | 20 |
| After waiting, Specimen 9999 | 1 | 334.67 | 446.48 | 447.11 | 20 |

The Mac was locked. Qt reported the window exposed but inactive in both trials. In the initial pass Qt delivered 119.99 swaps/s with no gaps above 16.67 ms in 1,224 intervals. In a separate launch with a 35-second wait in the same branch, Qt delivered 6.36 swaps/s. Of 176 intervals, 173 exceeded 16.67 ms. A separate pass after the full motion and tag sequence also dropped to 6.38 swaps/s. Waiting alone reproduced the slowdown. At that cadence one frame already exceeds the search budget. This does not establish the cause of every slow search. Repeat with a focused window on an unlocked Mac and on target hardware before signing off.

### Match explanations on a result page

**December 19 · Qt Release, M3 Pro, 36 GiB.** On a disposable 100K fixture the [first visible result check](../../../apps/home-desktop/tests/AtlasImport.h) also required the correct field label in the model. Each search run alternated two terms 20 times each at 1920 × 1080. The two panes ran separately at 3200 × 1840. AI was off and outbound connections beyond localhost were blocked. Offscreen tests ran concurrently. The Mac was locked and the test window inactive.

| Run | Median edit to visible result | Worst edit | Qt and child CPU, % of one core | Combined peak RSS | Swaps/s |
| --- | --- | --- | --- | --- | --- |
| All files then CSV | 43.40 and 45.24 ms | 81.78 ms | 11.6 and 0.3 | 325 MiB | 120.00 |
| Broad then single title | 45.42 and 46.57 ms | 88.18 ms | 12.8 and 0.4 | 329 MiB | 120.02 |
| Two 3D panes then 3D and 2D | Unmeasured | Unmeasured | 31.9 and 0.0 | 341 MiB | 119.97 and 119.99 |

All 80 searches showed a result within 100 ms. One split-view interval exceeded 16.67 ms. The [2,000-photo check](../../../apps/home-desktop/tests/AtlasPhotos.h) verified different explanations in concurrent panes and cleared Meta on an invalid query. Its separate preview run took a median 24.07 ms to the first frame with a decoded image, peak 405 MiB, CPU 12.6% for Qt and 2.4% for children. Three of 391 preview intervals exceeded 16.67 ms. Repeat with focus on the target hardware before drawing conclusions about sustained performance.

### Populated filters at one million files

December 19, M3 Pro, Qt Release at 1920 × 1080. The [scale monitor](../../../apps/home-desktop/tests/atlas-monitor.py) now accepts `--atlas-filter-frames`. On the pinned disposable million-record copy, alternate two global filters 20 times each. Start at the field edit, require the expected total and a matching first row inside the viewport, then wait for scene synchronization and the next frame swap. This includes debounce. The copy shares original bytes across trees.

| Query | Matches | First sample ms | Median ms | p95 ms | Worst ms | Over 100 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `type:file` | 1,000,000 | 270.22 | 265.05 | 273.11 | 280.00 | 20 |
| `type:csv` | 250,000 | 182.71 | 196.78 | 203.41 | 204.96 | 20 |

The app reached Atlas about 8.44 seconds after launch, including 5.12 seconds measured inside the open check. The first Library and Expeditions branch reads took 32 and 21 ms. Peak sampled simultaneous RSS was 403 MiB. Qt and child processes averaged 23% and 84% of a core during launch, then 10% and 43% over the filter loop including pauses. Sampling ended just before process exit. No concurrent emulator test. The window was exposed but inactive on the locked Mac. The loop averaged 119.95 swaps/s with a median interval of 8.32 ms, p95 of 9.93 ms and one gap above 16.67 ms in 2,073 intervals. The worst gap was 19.35 ms.

The earlier owner populated every matching ID before returning the first Atlas page. All 40 searches above missed the target. The following comparison repeats that workload at the same display cadence for both builds.

### Indexed Atlas file types

December 19 on the same M3 Pro, Qt Release, 1920 × 1080. The [owner](../../../apps/home-desktop/garden-view/atlas-pages.cjs) now counts authorized originals and reads one ordered page for a global file type. Two temporary indexes cover sequence and literal extension. The branch reader uses existing child order and numbers only extra linked peers. Files retains full results for sorting and filtering. Scoped and compound queries still use the full search path. The [tests](../../../apps/home-desktop/garden-view/file-owner.test.cjs) compare the two paths, including hidden descendants, extension boundaries, renamed items and anchors in separate panes.

| File records | Query | Median ms | p95 ms | Worst ms | Over 100 ms |
|---|---|---:|---:|---:|---:|
| 1M before | All files | 265.19 | 281.05 | 281.46 | 20/20 |
| 1M before | CSV | 198.53 | 214.65 | 215.45 | 20/20 |
| 1M after | All files | 63.79 | 66.90 | 80.66 | 0/20 |
| 1M after | CSV | 63.29 | 66.94 | 78.69 | 0/20 |
| 1M after | First light (90K) | 80.87 | 100.19 | 116.26 | 2/20 |
| 1M after | Specimen 9999 (one) | 47.94 | 58.17 | 61.44 | 0/20 |
| 1.6M after | All files | 81.17 | 93.82 | 98.05 | 0/20 |
| 1.6M after | CSV | 64.58 | 68.75 | 81.24 | 0/20 |

The [Qt checks](../../../apps/home-desktop/README.md#scaling-atlas-navigation) include the exact total, first visible row, debounce and next swap. The locked Mac reported an inactive, exposed window throughout. No concurrent emulator ran. CPU below is percent of one core over each search sequence including pauses. RSS combines the Qt and owner processes at the same sample.

| Run | Launch to Atlas s | Peak MiB | Qt CPU % | Owner CPU % | Swaps/s | Gap p95 ms | Worst ms | Gaps over 16.67 ms |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 1M filters before | 9.56 | 383 | 9.7 | 42.3 | 60.01 | 18.48 | 25.93 | 502/1051 |
| 1M filters after | 8.85 | 394 | 15.2 | 4.7 | 60.00 | 18.84 | 23.59 | 324/636 |
| 1M titles after | 7.18 | 397 | 14.5 | 7.6 | 60.00 | 18.74 | 25.63 | 329/651 |
| 1.6M filters after | 11.45 | 402 | 14.2 | 8.2 | 60.02 | 18.61 | 23.43 | 344/662 |

At 60 Hz even small timing variations cross 16.67 ms. This counts intervals and cannot establish a dropped-frame rate. Repeat with a focused window and on target hardware. The 1.6M trial opened on the first attempt this time. The earlier timeout and the variation between the two 1M launches make startup a continuing risk.

Fresh owner processes with warm filesystem caches ran in pairs in both orders. Median open at 1M across three launches each moved from 6.03 to 5.85 s (CPU 6.01 to 5.85 s). In a separate timed run the initial node projection took 2.63 s, title indexing 0.80 s and the two new indexes 0.88 s together. The global CSV probe's median across the three ten-call medians fell from 130.22 to 5.16 ms. At 1.6M one fresh open took 9.68 s (9.65 CPU seconds), with 100 warm branch pages at 0.80 ms p95 and Files at 1.30 ms p95.

With `--type-pages`, five service calls per measurement checked the final page and return by ID after a search in the other pane. At 1M the two medians were 21.90 and 39.85 ms for all files, 10.49 and 16.29 ms for CSV. At 1.6M they were 42.49 and 78.09 ms for all files, 17.01 and 27.13 ms for CSV. Deep return cost still grows with position. These calls exclude Qt. Neither scale trial raises the real import limit.

### Title and type together

December 19, M3 Pro with an offscreen Qt test running. The [owner probe](../../../apps/home-desktop/tests/atlas-scale.cjs) ran with `node --jitless bench.cjs "$copy" "$count" --type-pages --first-rows --count-steps --compound-search --scope-search`. The 100K seed has packed originals. The 1M trial uses synthetic metadata for the additional records, sharing the original bytes.

`First light type:file` matches 9,000 of every 100,000 files. Five warm samples per surface, with a different compound query between samples to displace the previous result. Times in milliseconds include waiting for the owner to build the matching set. They exclude reset, rendering, debounce and transport. Atlas returns 24 items and Files returns 96. The probe verifies identical leading IDs in order and checks totals separately.

| Files | Surface | Median | Worst of five | Mean CPU per call |
| --- | --- | ---: | ---: | ---: |
| 100K | Atlas | 4.94 | 6.23 | 5.12 |
| 100K | Files | 8.53 | 8.82 | 8.64 |
| 1M | Atlas | 56.23 | 58.27 | 56.44 |
| 1M | Files | 92.23 | 94.31 | 92.78 |

At 1M, `Specimen 9999 type:file` found one result in a median 0.39 ms globally in Atlas, 0.39 ms within the 10K folder in the second pane and 1.01 ms in Files. The process peaked at 169 MiB through the compound checks. After the fixture grew, opening the owner took 116 ms, the Home request took 1.55 ms and the first Atlas branch waited 6.81 s for index construction. Warm unfiltered pages took 0.61 ms in Atlas and 1.28 ms in Files at the median.

### Paging title and type matches

December 19, M3 Pro. A global title of at least three characters combined with an original file type can now [page while counting](../../adr/0109-atlas-index.md#title-and-original-file-type). The first 25 authorized hits establish 24 rows and Next. At this point Files built the complete hit list before showing a page. See the [subsequent desktop change](#files-title-and-type-timing). Scope, extra fields and custom ordering retain their own checks.

Repeated the [owner probe](#title-and-type-together) before and after the change on the same warm, disposable 100K and 1M profiles, after the other test processes exited. Five calls per median with an unrelated query between calls. Only the old Atlas first response included a total. The new count columns describe one separate sequence of requests. All times in ms.

| Files | Hits | Atlas before | Atlas first 24 | Count steps | Count sum | Longest step | Files before | Files now |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100K | 9,000 | 4.46 | 0.21 | 2 | 5.11 | 4.19 | 7.67 | 5.88 |
| 1M | 90,000 | 58.72 | 0.22 | 9 | 46.48 | 6.24 | 91.66 | 53.89 |

At 1M, the broad Files query used 54.24 ms CPU per call, down from 92.84 ms. The owner peaked at 141 MiB through the combined tests. A single match took 0.23 ms globally in Atlas, 0.11 ms within the 10K folder in pane two and 0.67 ms in Files. Both surfaces agreed on IDs and totals. The final partial shelf returned to the same item after both Atlas panes changed queries.

A separate SQLite probe on the 1M copy used the same 90K matches. The old plan made a list subquery. Driving the join from ordered FTS rowids reduced median hit-table construction from 54.20 to 48.82 ms. Copying all matching IDs and parents to the second Files table took another 31.84 ms. These are five warm measurements per statement after one warmup, excluding deletes and rendering.

**Qt Release, 1920 × 1080.** Run [the monitor](../../../apps/home-desktop/README.md#scaling-atlas-navigation) with `--atlas-after-startup --atlas-compound-frames --atlas-trace-frames`. Each trial alternates 20 broad and 20 single-result searches and waits for the first visible row and the exact count. A different broad query then measures the first visible page while the count is pending. The 1M library is a synthetic navigation expansion of the original 100K import. Windows were exposed and inactive on a locked Mac. The concurrent runs shared the machine with offscreen checks.

| Files and load | Broad median / max ms with total | Single median ms | Fresh first page ms | Additional wait for total ms | Swaps/s | Peak MiB | CPU % of one core |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100K concurrent | 41.28 / 90.99 | 45.76 | 40.91 | 54 | 120.01 | 333 | 13.7 |
| 1M concurrent | 46.60 / 560.77 | 46.99 | 47.44 | 179 | 120.01 | 341 | 17.1 |
| 1M isolated | 48.24 / 147.66 | 47.57 | 44.43 | 187 | 119.98 | 342 | 19.1 |

CPU covers Qt and children during search. Peak is simultaneous resident memory. Both 1M runs missed 100 ms on the first broad exact result. The fresh-page check uses a different phrase after the 40 edits. No sampled frame interval during those edits exceeded 16.67 ms. Down retained the row, position and focus through the count. Next twice, Previous twice and a replacement query also passed before the old total arrived.

**First edit in a new process.** A follow-up with the same warm indexes and no other test process measured two swaps for the very first `First light type:file` edit. At 100K the first 24 matches appeared in 42.33 ms and the exact count in 91.55 ms. At 1M the first 24 appeared in 53.81 ms and the total of 90,000 in 168.57 ms. Qt and children used 19.5% of one core during the 1M search run and peaked at 343 MiB. The maximum of 1,211 frame intervals was 13.97 ms. Repeat on focused modest hardware.

### Sparse title and extension searches

December 19, M3 Pro. A [separate test copy](../../../apps/home-desktop/tests/scale-atlas.py) with `--rare` renames two entries with a PDF extension, 33 late entries with a C extension and 900 entries per tree with an H extension. Only one PDF name matches After rain. These are synthetic display names on the shared import fixture. This measures navigation and makes no claim about document reading.

The [owner probe](../../../apps/home-desktop/tests/atlas-scale.cjs) used `--first-rows --sparse-search` under Node without JIT, with both index and titles ready for these queries. Each column is one timed lookup in ms. The earlier owner and updated owner ran against the same files in sequence. Cache state, background tests and scheduling vary. Use these single samples as examples of query cost.

| Query | 100K before | 100K now | 1M before | 1M now |
| --- | ---: | ---: | ---: | ---: |
| After rain type:pdf | 4.21 | 1.17 | 35.35 | 1.57 |
| After rain type:zip | 2.68 | 0.25 | 35.88 | 0.22 |
| First light type:csv | 4.27 | 1.74 | 38.67 | 12.34 |
| txt type:csv | 10.29 | 1.94 | 111.34 | 17.30 |
| txt type:x | 8.86 | 0.23 | 110.33 | 0.25 |
| After rain type:txt, first 24 | 0.29 | 0.41 | 0.41 | 0.51 |

On reopening the 1M copy the owner opened in 112.84 ms, served Home in 1.50 ms and returned the first branch in 1.16 ms. The PDF lookup used 1.57 CPU ms. The matching Files shelf fell from 37.16 to 2.53 ms. The common TXT query still took 45.40 ms for a separate exact query and 53.01 ms to build the complete ordered Files results. Owner peak RSS reached 139 MiB through these checks.

**Cancellation and return.** For `First light type:h` at 1M, the [owner](../../../apps/home-desktop/garden-view/atlas-pages.cjs) confirmed zero matches across four calls. The slowest took 11.80 ms. All four with interleaved Home requests took 46.29 ms. The other pane advanced independently after replacing a pending search. The 33 late C names returned a first page in 0.93 ms. Next and anchor lookup agreed on the final nine. The probe also checks an unrelated Files anchor, a scoped miss, access through an existing placement and return after replacing both pane results.

**Desktop trial.** The [installed Release check](../../../apps/home-desktop/tests/AtlasImport.h) used a locked, inactive 1920 × 1080 window on the M3 Pro, with concurrent builds and offscreen tests. AI was off. External IP was blocked. The monitor sampled the app and its children from outside the sandbox. Search times include the field debounce and wait for a synchronized window swap. Empty results wait for an exact zero. The 1M case first interrupted a search before it returned a row, then verified the replacement result and keyboard focus.

| Files | PDF row | Missing ZIP | First light without CSV | Late C page | Exact 33 | Peak RSS | Search CPU, one core |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100K | 53 ms | 45 ms | 48 ms | 49 ms | 98 ms | 331 MiB | 13.4% |
| 1M | 62 ms | 48 ms | 133 ms | 46 ms | 86 ms | 338 MiB | 21.7% |

Three repeats at 1M after the other checks finished showed the PDF in 45–46 ms and ruled out a CSV match in 56–64 ms. The late C page took 45–58 ms with the exact total at 86–98 ms. In the separate broad `First light type:file` regression the first page took 44 ms and the exact total took 900 ms. On a quieter repeat these took 52 ms and 149 ms. A fast first page can still mask slow counting.

Neither short run recorded a swap gap above 16.67 ms across 113 and 185 intervals respectively. The 1M miss exceeded 100 ms despite the steady swap cadence. The device still needs testing with an active window and on modest hardware. A separate owner test puts two indistinguishable names far apart. The second pane must retain the earlier identity privately while the first pane changes query and then return both IDs in order.

### Global modification dates

December 20, 2026. On the M3 Pro, the owner now sends 24 results for a common year before counting them. It can rule out a year outside the range of original dates while still checking Notes, folders and older undated files. The [calendar decision](../../adr/0109-atlas-index.md#december-20--calendar-pages) explains the distinction. Files can return directly to a matching anchor without building a second list of every result.

The [owner probe](../../../apps/home-desktop/tests/atlas-scale.cjs) ran with Node 22.19, `--jitless --first-rows --date-pages`, on disposable local copies. Each size used the previous owner from `6393ec5` and then the updated owner. Each built its index once. The table gives medians over three subsequent fresh processes in milliseconds. The filesystem could be warm. Some offscreen tests ran concurrently. Search caches began empty for these queries.

| Files | Common year, first page before → after | Extra time to count after | Missing 1986 before → after | Files last-page return before → after | Peak owner MiB before → after |
| --- | ---: | ---: | ---: | ---: | ---: |
| 100K | 26.95 → 0.65 | 0.60 | 10.70 → 0.25 | 46.27 → 1.42 | 148 → 134 |
| 1M | 294.04 → 0.67 | 2.48 | 99.38 → 1.35 | 575.64 → 1.23 | 154 → 135 |
| 1.6M | 454.93 → 0.65 | 3.68 | 147.80 → 2.14 | 832.58 → 2.06 | 154 → 135 |

The old first page included the full count. Count time above is owner work alone, excluding the second pane and client scheduling. Files used a known count, an invalid anchor followed by the last matching ID and default order. Peak memory is the highest process peak through that return. At 1.6M, median owner CPU for the common first page fell from 453.79 to 0.66 ms. Counting used another 3.68 ms of CPU. The missing year used 2.14 ms and the Files return 2.06 ms.

**Limits of the sample.** The seed represents 100,000 imported files with timestamps only seconds apart. Extra trees repeat metadata with new IDs and shared bytes. The scale generator previously copied the Migrate app alongside each extra tree, putting results outside the Files root. It now adds 101,022 identities per extra tree. Regenerate earlier fixtures. This yields 1,010,234 identities at 1M and 1,616,366 at 1.6M.

A separate [rare sample](../../../apps/home-desktop/tests/scale-atlas.py) puts 33 late entries in 1999 and leaves 2000 empty **inside** the range. On a second process, the 1999 first page took 6.07, 82.59 and 124.04 ms at 100K, 1M and 1.6M. Confirming the gap took 4.00, 90.82 and 128.70 ms. The longest individual 1.6M requests were 19.71 and 19.96 ms. Returning the 33 entries in Files took 115.01 ms at 1.6M. These searches still need work to meet 100 ms before paint. Test further with more varied dates, deep middle anchors, a foreground window and modest hardware.

**Storage and ingestion.** The owner adds 128 KiB, 1.09 MiB and 1.72 MiB of occupied SQLite pages respectively, including the new column, single summary row and partial index. An experimental full timestamp index alone added 16.37 MiB at 1M. A separate 1,000-file append on a fresh 100K copy paused after 500 files, served ten concurrent reads, reopened, resumed and reopened again. Before and after, the two transfer segments together took 7.32 and 7.37 s wall time and 7.32 and 7.43 s CPU, with 241 and 228 MiB peak RSS. A single pair cannot establish a regression or improvement. The updated run checked date totals after each interruption and completion. It served those ten reads in 0.18–0.64 ms.

**Installed Qt Release.** A single run per size on the locked Mac measured the field edit through a visible row and a frame swap with `--atlas-date-frames`. The window was exposed and inactive. The owner and Qt ran locally with AI Off and external IP traffic blocked. CPU below is the sum of parent and child **launch** CPU as a percentage of a single core. The search samples are too short for reliable CPU or sustained frame-rate estimates.

| Files | Common first swap ms | Exact total swap ms from edit | Empty year swap ms | Peak combined MiB | Launch CPU |
| --- | ---: | ---: | ---: | ---: | ---: |
| 100K | 43.31 | 84.98 | 49.81 | 326 | 38.7% |
| 1M | 43.47 | 102.16 | 67.78 | 332 | 51.1% |
| 1.6M | 45.33 | 111.73 | 101.31 | 338 | 48.6% |

The 1.6M empty-year result missed the 100 ms target at the display even though owner work took only a few milliseconds. Measure waits between progress replies separately. No interval exceeded 16.67 ms during these three short date trials. The separate 1M title-plus-type search had one 26.85 ms gap. Its initial page appeared in 53.92 ms and the total in 936.12 ms.

**First build still matters.** In the bundled worker trial on 1M records, a replacement took 13.89 s, 8.66 CPU seconds and 175 MiB peak owner RSS. Home, Apps and Library answered 365 requests with a worst wait of 13.03 ms. Starting with no old projection took 11.72 s and 8.39 CPU seconds. Before the change the corresponding runs took 12.37 and 10.74 s with 7.62 and 7.38 CPU seconds. The earlier dataset had nine extra copies of the Migrate destination. These single samples indicate a cost worth investigating. After an interrupted rebuild the owner excluded the revoked identity. The installed 1M Qt trial showed the preparation notice after 443 ms and opened Atlas after 14.47 s. One CSV query exceeded 100 ms at 114.04 ms.

### Mixed archive dates

December 20, 2026. A date query can now skip parts of the archive that cannot contain a match. [Atlas and Files](../../adr/0109-atlas-index.md#december-20--calendar-pages) share the counts. Back checks the requested ID again, and each view can return to its own page size. The Qt client waits for typing to settle once and resumes incomplete searches on the next event loop turn.

The [disposable archive](../../../apps/home-desktop/tests/scale-atlas.py) has 1.6M synthetic files and 1,616,366 projected identities. It includes 33 late entries from 1999, two separated clusters from 2008 and 14,400 entries from 2014 scattered among 2026 files. Both 2000 and 2020 are empty. The latter falls inside nearly every block's date range. Dates reflect file modification, independent of titles and capture dates.

**Owner measurements.** The same [probe](../../../apps/home-desktop/tests/atlas-scale.cjs) ran on separate indexed copies using the previous owner at `5daf3ef` and the new owner. The table gives medians over three fresh Node 22.19 processes each, alternating the order on the M3 Pro. Local files could be cached. The first page includes any progress requests and a Home route between them. Exact counts and returns are subsequent calls. Times are milliseconds.

| Request | Elapsed before → after | CPU before → after |
| --- | ---: | ---: |
| 1999 first 24 | 114.77 → 6.06 | 114.77 → 6.36 |
| 2000 confirmed empty | 117.68 → 4.86 | 117.68 → 4.86 |
| 1999 in Files after Atlas | 99.69 → 1.54 | 99.70 → 1.54 |
| 2008 first 24 | 38.08 → 2.44 | 38.09 → 2.44 |
| 2008 Back to middle ID | 94.11 → 0.73 | 94.11 → 0.73 |
| 2014 first 24 | 0.60 → 0.65 | 0.56 → 0.66 |
| 2014 exact result after first page | 95.48 → 3.47 | 95.48 → 3.48 |
| 2014 Back to middle ID | 90.93 → 0.70 | 90.94 → 0.70 |
| 2020 confirmed empty | 112.19 → 5.05 | 112.55 → 5.06 |

**Why two intervals?** A single minimum and maximum per block cut the 2000 miss to 4.63 ms. That approach still needed 94.72 ms for 2020 because 371 of 395 blocks spanned that year. The first installed 1M check took 779 ms to confirm this miss, then 128 ms on a repeat. The 1.6M checks took 174 and 158 ms. Different runs can have very different cache conditions. The final owner divides each block spanning over 366 days into at most two groups and stores actual extrema and counts for each. On this sample the 2020 miss requires an exact scan of just one block. This advantage depends on the distribution. Test continuously distributed dates and several generations interleaved in every block next.

**Storage and import.** On the ordinary fixture SQLite `dbstat` measured 4, 12 and 20 KiB for 25, 247 and 395 summaries at 100K, 1M and 1.6M. The mixed 1.6M sample needed 24 KiB, up from a single 4 KiB page in `5daf3ef`. This is just the summary table. The earlier date projection and live index remain. Existing installations rebuild the disposable cache once.

Each owner appended 1,000 real text files to a separate 100K copy, interrupted after 500, verified dates, reopened, resumed and verified again. The two transfer segments took 7.26 → 7.33 s elapsed and 7.31 → 7.42 s CPU, with 236 → 210 MiB peak RSS. Both served ten concurrent reads. One pair cannot resolve small differences.

**Bundled worker.** On the ordinary 1M sample, replacing a stale projection took 12.72 → 13.29 s elapsed, 7.91 → 8.41 s CPU, and 175 → 175 MiB peak RSS. The updated worker served 350 Home, Apps and Library requests, worst 9.88 ms. With no previous index the branch took 11.14 → 11.27 s elapsed, 7.77 → 8.19 s CPU. Recovery after interruption at 100K and 1M excluded the revoked identity.

**Installed Qt Release.** The six timing columns measure one field edit through a frame swap in milliseconds. Populated years require a page of 24 matches and a visible first row. Empty years require a confirmed empty result. The 1986 case uses the ordinary fixture. All others use the mixed fixture. The M3 Pro window was exposed and inactive with the screen locked, AI Off and outbound IP blocked except loopback. The last columns report the combined Qt and child peak RSS and search CPU as a percentage of one core across the whole sparse trial.

| Files | 1999 late | 2008 clusters | 2014 scattered | 1986 empty | 2000 empty | 2020 empty | Peak MiB | CPU |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100K | 48.02 | 58.50 | 49.64 | 49.99 | 48.69 | 55.77 | 329 | 14.6% |
| 1M | 57.12 | 58.78 | 50.82 | 41.38 | 55.41 | 73.08 | 335 | 17.9% |
| 1.6M | 47.98 | 50.65 | 42.57 | 50.19 | 64.55 | 57.37 | 338 | 22.6% |

At 1.6M the mixed run averaged 120 swaps per second, with no interval over 16.67 ms across 200 intervals. The ordinary 2026 first page took 47.22 ms. The 2014 count needed another 48.32 ms after the first page. Short inactive runs do not establish performance on a focused display or modest hardware. Cache conditions were uncontrolled. In a separate regression run before the final change to the summaries, a 1M combined title and type query showed rows in 58.67 ms and the exact count in 673.42 ms. Four of 392 frame intervals exceeded 16.67 ms in the 2,000-photo Meta preview run.

### Files before Atlas

December 20, 2026. A [separate fixture](../../../apps/home-desktop/tests/scale-atlas.py) distributes original timestamps over 1990–2025, mixing generations throughout each block. May 3, 2002 is empty between populated days. This stresses the case where summaries cannot rule out entire blocks. Each additional tree has fresh identities and shares content. These are synthetic navigation trials on an M3 Pro. They do not establish import capacity.

**First 96 items.** On the same indexed database at each size, alternate the owner from `281c02b` with the updated owner. Medians of three fresh Node 22.19 processes per version after a warm-up pair, using `--jitless`. The [probe](../../../apps/home-desktop/tests/atlas-scale.cjs) requests 2002 in Files before any Atlas query. Previously that first page waited for the exact count. The new path reads ahead one item, steps the count, switches to 1993, returns to 2002 and checks Next, Previous and a last-page anchor. The owner rejects a stale revision. Both Atlas panes agree with Files, and a separate read-only check of the original timestamps confirms order and count.

| Files | First page ms before → after | First page CPU ms before → after | Switch ms | Empty day ms before → after | Peak MiB before → after |
| --- | ---: | ---: | ---: | ---: | ---: |
| 100K | 12.15 → 4.14 | 12.55 → 4.14 | 2.70 | 5.28 → 8.42 | 118 → 119 |
| 1M | 123.77 → 4.51 | 82.86 → 4.52 | 3.07 | 72.23 → 74.71 | 118 → 119 |
| 1.6M | 123.57 → 4.88 | 124.81 → 5.72 | 3.25 | 114.29 → 116.60 | 118 → 120 |

Peak is sampled through the last timed read, before the reference scan. Other offscreen checks were active. At 1.6M the first count step took 8.77 ms. Finishing the count after the intervening requests still took 107.71 ms across multiple steps. The improvement is time to usable results. Proving no match still requires checking all overlapping blocks.

**Without a usable projection.** One separate cold run per size and version on fresh copies. First Files access includes rebuilding membership, before any Atlas query. The new run overlapped other tests and compilation. The comparison shows the cost people may encounter, with no isolated estimate of a change in build speed. No new persistent index or cache format was introduced.

| Files | New open ms | New Home route ms | First Files seconds before → after | First Files CPU seconds before → after | Peak MiB at first page before → after |
| --- | ---: | ---: | ---: | ---: | ---: |
| 100K | 156 | 3.39 | 0.90 → 1.08 | 0.55 → 0.69 | 124 → 124 |
| 1M | 150 | 3.84 | 10.81 → 12.21 | 7.39 → 8.08 | 153 → 152 |
| 1.6M | 154 | 3.89 | 18.03 → 20.63 | 12.24 → 13.38 | 161 → 161 |

**Installed Qt Release.** Open Files directly on a fresh copy with both membership and title indexes prepared. Change the year from 1993 to 2002 after the owner answers the first count request. The [display test](../../../apps/home-desktop/tests/AtlasImport.h) waits for an actual visible delegate and a synchronized swap. Exact time starts at the second edit. Field focus and the selected third delegate survived the total update. Afterward search for the missing day. Each pair below compares a fresh clone to a different clone whose database was read sequentially before launch. This approximates warm filesystem pages. A fresh clone does not guarantee a cold disk.

| Files | 1993 ms | 2002 ms | Exact ms | Matches | Empty day ms | Peak MiB | CPU |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100K | 112 / 71 | 81 / 73 | 139 / 96 | 2,764 | 49 / 51 | 320 / 330 | 41% / 42% |
| 1M | 134 / 83 | 101 / 71 | 585 / 170 | 27,745 | 142 / 142 | 333 / 330 | 43% / 43% |
| 1.6M | 137 / 86 | 96 / 66 | 963 / 215 | 44,365 | 184 / 192 | 338 / 333 | 43% / 47% |

CPU is Qt and its children over the sampled lifetime, including startup, with one full core at 100%. Peak is simultaneous sampled RSS. The Mac was locked, the window inactive and a separate offscreen regression suite was running. At 1.6M the fresh clone averaged 118.5 swaps/s, p95 9.99 ms, worst 28.89 ms. Two of 157 intervals exceeded 16.67 ms. The warmed run also missed two frames out of 63 intervals. First use still misses the 100 ms goal. Profile the shelf replacement and first read separately before promising smooth navigation on modest hardware.

**Related desktop checks.** On the ordinary 1M fixture the installed app showed preparation at 430 ms and opened Atlas at 13.25 s while rebuilding. The subsequent file type searches averaged 120 swaps/s. One CSV result took 120 ms. A separate stale rebuild answered 334 shell requests, worst 10.91 ms, with 174 MiB peak owner RSS. Both the 100K and 1M interrupted builds excluded the revoked identity on restart.

On the 1M combined title and type trial the initial page reached a swap at 62 ms and the exact count at 538 ms. On the 1.6M sparse trial, the first PDF appeared in 70 ms but confirming no match for `First light type:csv` took 163 ms. The ordinary 2026 query showed a page in 49 ms and the total at 98 ms. Empty 2000 and 2020 queries took 58 and 71 ms. Keep the slow cases in future comparisons.

### Files shelf timing

December 20, 2026. On the same [continuous date distribution](#files-before-atlas) we measured the time from a structured filter edit to a swapped frame showing the correct shelf, including its first delegate. Each pair compares the timing probe on `ed18ed3` with the new code. One run per condition on an inactive, locked M3 Pro, with an installed Release Qt build. Each run starts a new process on a separate closed, indexed copy. Warm runs read the database sequentially before launch. Fresh runs skip that step but can still hit the filesystem cache. See the [reproduction steps](../../../apps/home-desktop/README.md#scaling-atlas-navigation).

| Files | Pages | First 1993 ms | Switch to 2002 ms | Exact total ms | Empty May 3 ms | New peak MiB | New CPU |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 100K | Fresh | 108 → 57 | 79 → 40 | 141 → 72 | 58 → 8 | 328 | 46% |
| 100K | Warm | 81 → 29 | 72 → 20 | 96 → 45 | 51 → 10 | 322 | 44% |
| 1M | Fresh | 142 → 77 | 96 → 47 | 712 → 103 | 136 → 10 | 326 | 44% |
| 1M | Warm | 78 → 32 | 80 → 23 | 180 → 47 | 143 → 16 | 320 | 45% |
| 1.6M | Fresh | 142 → 89 | 112 → 56 | 1,085 → 123 | 187 → 16 | 329 | 45% |
| 1.6M | Warm | 85 → 23 | 71 → 26 | 221 → 66 | 185 → 17 | 332 | 44% |

The switch interrupted the first count. Exact time starts with the same edit as the switch. The totals were 2,764, 27,745 and 44,365 respectively. The selected third tile and keyboard focus survived. Peak RSS and mean CPU cover Qt and its children during sampling, including startup. One fully occupied core is 100%.

On the fresh 1.6M run Qt sent the first request at 1.9 ms, received the page by 68.7 ms, observed the matching model at 87.1 ms and swapped at 88.5 ms. Structured filters now dispatch on the next event turn. Ordinary text keeps its debounce. Two original swaps per run exceeded 16.67 ms. The initial 72 graph steps for 41–42 hubs alone took 12–14 ms in JavaScript. Qt now runs those steps in C++ and keeps the same live animation and drag solver. The new six short samples saw zero intervals above 16.67 ms out of 128, worst 16.02 ms. The improved count also shortens the sample. Repeat with focus, sustained interaction and modest hardware before drawing conclusions about 60 fps.

**Owner cost.** The [block index](../../adr/0109-atlas-index.md#continuous-dates-in-projection-order) adds 1.74, 18.17 and 29.40 MiB respectively, about 1.1% at 1.6M. SQLite used a covering seek on the block and both bounds. In the separate warm 1.6M owner probe the first 96 matches took 4.71 ms versus 4.77 ms previously. Finishing the replacement count fell from 109.35 to 3.28 ms, and proving an empty day fell from 116.34 to 4.79 ms (115.42 to 5.12 ms CPU). The probe also checked order, the final anchor, both panes and stale revisions.

An unbuilt projection remains a different case. At 1.6M the owner opened in 111 ms and served Home in 2.5 ms, but preparing the first Files page took 16.14 s including construction, 12.30 s CPU and 176 MiB peak. A separate 1M stale rebuild under concurrent tests took 14.93 s to serve the branch, with 388 shell calls, p95 3.10 ms, worst 11.52 ms and peak owner RSS 191 MiB. Keep initial construction, broad compound searches and large sorts on the desktop list.

### Files title and type timing

December 20, 2026. We repeated the [shelf timing procedure](#files-shelf-timing) with `First light type:file` on ordinary indexed copies. In the earlier version, Files waited for the whole result before showing 96 items. [The new owner](../../adr/0109-atlas-index.md#december-20--early-files-pages-for-title-and-type) reads enough to show the page and enable Next. It counts as long as Files keeps asking. Both Atlas panes retain their own positions.

One installed Release run per condition with a locked M3 Pro and concurrent background checks. Each pair shows the original time on `6fbfa63` with the new timing probe, then the updated time. The exact column runs from the same edit until the pager has the final count. Repeat is the same broad filter after switching to a single match and back. RSS and CPU include Qt and the owner as above.

| Files | Pages | First 96 ms | Exact ms | Repeat ms | Matches | New peak MiB | New CPU |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 100K | Fresh | 89 → 45 | 118 | 17 → 17 | 9,000 | 327 | 45% |
| 100K | Warm | 23 → 29 | 69 | 17 → 17 | 9,000 | 317 | 43% |
| 1M | Fresh | 508 → 86 | 577 | 68 → 16 | 90,000 | 335 | 46% |
| 1M | Warm | 92 → 23 | 99 | 70 → 18 | 90,000 | 321 | 47% |
| 1.6M | Fresh | 790 → 92 | 905 | 110 → 17 | 144,000 | 333 | 44% |
| 1.6M | Warm | 110 → 20 | 128 | 96 → 16 | 144,000 | 334 | 46% |

The first page improved most on the large fresh copies. The exact total took longer, especially on the fresh 1.6M copy. The 100K warm first page did not improve. Six further runs switched away during a new count. At 1.6M the first page appeared in 97 ms fresh and 25 ms warm. At 1M one interval in the cancellation run reached 18.98 ms. The replacement kept its single result and keyboard focus. Exact counts preserved the selected third tile. These short runs do not establish sustained frame rates.

The separate owner checks included Next, Previous, both panes, an old revision and a restored anchor. On the ordinary 1.6M copy the first page took 11.33 ms (3.44 ms CPU). After one count step and intervening queries the remaining count took 552 ms (166 ms CPU). The full result path still exists for arbitrary jumps, anchors and custom ordering.

**Concurrent load.** During overlapping scale probes, a repeat on a fresh 1M date fixture took 1,154 ms to show 1993 and 582 ms to switch years. The reply alone took 1,115 ms on that first read. A separate fresh run after those probes took 91 and 48 ms. This is a reason to measure owner and storage contention before claiming a consistent response time. A fast frame loop can still show the previous results while it waits.

### Membership build profile

December 20, 2026 on M3 Pro at `5abbe58`. A fresh copy without the Atlas projection spent most of its first branch wait reading the original graph. At 1.6M the owner spent 3.22 seconds locating source batch boundaries and 13.50 seconds adding members, together 85% of the 19.60 seconds to a usable branch. The added fixed date index took 0.53 seconds. Broad title indexing continues separately.

For each row, use [atlas-rebuild.py](../../../apps/home-desktop/tests/atlas-rebuild.py) on a closed, indexed synthetic trial. Use `--empty` for the first case and default invalidation for the stale case. In a disposable copy of the packaged [worker](../../../apps/home-desktop/garden-view/atlas-worker.cjs), time only the synchronous statement call and argument binding with `performance.now()`. Sum elapsed times by prepared statement without recording bindings. Do this outside the production kit. Count only repeated membership inserts. Exclude setup of the built-in destinations. Drops include all DROP statements. Remaining time includes other work such as pruning unreachable parents, links, summaries and final publication.

| Files | Start | Boundaries s | Members s | UUID index s | Fixed dates s | Drops s | Branch s | CPU s | Peak MiB | Worst shell ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100K | empty | 0.26 | 0.56 | 0.05 | 0.02 | 0.00 | 1.03 | 0.84 | 144 | 4.12 |
| 100K | stale | 0.25 | 0.59 | 0.06 | 0.02 | 0.16 | 1.2 | 0.88 | 144 | 17.93 |
| 1M | empty | 1.75 | 8.05 | 0.67 | 0.38 | 0.00 | 11.8 | 8.25 | 191 | 8.28 |
| 1M | stale | 1.77 | 7.99 | 0.62 | 0.37 | 1.88 | 13.57 | 8.6 | 191 | 11.45 |
| 1.6M | empty | 3.22 | 13.50 | 0.90 | 0.53 | 0.00 | 19.6 | 13.34 | 167 | 13.45 |
| 1.6M | stale | 3.22 | 13.00 | 1.02 | 0.61 | 2.63 | 21.89 | 13.45 | 173 | 17.08 |

One run per condition with the packaged local owner and no Qt window. CPU and peak RSS cover the child process. These are diagnostic runs with concurrent shell reads and instrumentation. They do not measure physical import, guaranteed cold storage or focused frame times. Despite the branch wait, the shell answered 515 requests during the empty 1.6M build.

### Bulk membership indexes

On December 20 the [Home owner](../../../apps/home-desktop/garden-view/atlas-pages.cjs) began building the parent index after inserting membership and the two original-file indexes after pruning. Only the private worker uses a smaller SQLite cache. A [complete projection](../../adr/0109-atlas-index.md#december-20--build-indexes-at-the-first-operation-that-needs-them) still requires all node indexes and a valid seal. Existing complete indexes need no migration.

**Before → after.** One pair per condition on M3 Pro, starting with the `d4ae365` kit and then the rebuilt kit on separate copies of the same closed fixture. Run [atlas-rebuild.py](../../../apps/home-desktop/tests/atlas-rebuild.py) with `--empty` to remove the derived tables or without flags to replace an invalidated projection. The branch clock starts at the preparation signal and ends with the complete first branch. CPU and peak RSS cover the owner process, including its worker. Shell requests rotate through Home, Apps and Library with a 35 ms pause, so a shorter build generally admits fewer requests. Each tree reuses the same original bytes. These are synthetic navigation trials with no Qt process, AI off and outbound IP blocked except loopback.

| Synthetic files | Start | Branch s | CPU s | Peak MiB | Shell requests | Shell p95 ms | Worst ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 100K | empty | 1.04 → 0.99 | 0.86 → 0.85 | 144 → 128 | 27 → 26 | 4.15 → 2.25 | 4.82 → 3.92 |
| 100K | stale | 1.19 → 1.15 | 0.90 → 0.85 | 143 → 130 | 31 → 30 | 4.12 → 3.82 | 4.15 → 3.86 |
| 1M | empty | 11.68 → 9.90 | 8.24 → 7.05 | 191 → 143 | 307 → 260 | 1.63 → 1.59 | 17.38 → 8.12 |
| 1M | stale | 13.11 → 11.58 | 8.39 → 7.31 | 191 → 148 | 345 → 305 | 1.58 → 1.65 | 17.89 → 10.55 |
| 1.6M | empty | 19.64 → 17.20 | 13.46 → 11.67 | 167 → 148 | 517 → 453 | 1.64 → 1.68 | 13.73 → 13.61 |
| 1.6M | stale | 22.04 → 19.84 | 13.68 → 12.04 | 172 → 150 | 580 → 522 | 1.63 → 1.66 | 17.10 → 16.67 |

**Why retain source boundaries?** Separate 1M experiments using disposable kits took 11.62 s with the original implementation and 11.73 s with dense rowid ranges and a gap fallback. Deferring just parent writes took 10.33 s. Deferring just original-file indexes took 11.23 s. Deferring both took 10.11 s but raised peak memory from 190 to 232 MiB. With both deferred, a 4 MiB worker cache target took 9.81 s at 142 MiB and an 8 MiB target took 9.83 s at 184 MiB. The source bound query handles sparse, negative and adjacent 64-bit rowids directly. Skipping that query in dense batches gave no clear additional benefit. Storage caches were not flushed.

**Interruption.** With `--interrupt` on fresh 100K and 1M copies, killing a partial build and revoking a file before restart excluded that identity. The replacement branch took 0.99 s and 10.07 s respectively. The [owner tests](../../../apps/home-desktop/garden-view/file-owner.test.cjs) also exercise both signed endpoints, deleted stretches, zero visible rows, index loss, revocation and interruption during removal.

**Installed Qt.** On separate copies with a stale full projection, the preparation notice appeared at 447, 444 and 452 ms for 100K, 1M and 1.6M. Atlas opened at 1.23, 11.91 and 20.69 s respectively. Combined peak memory including Qt was 341, 345 and 341 MiB. During subsequent filter changes on the inactive locked display, swaps averaged 119.7, 120.0 and 38.4 per second. The longest 1.6M gap was 209 ms. This misses the 60 fps target. Repeat on a focused display and on modest hardware. Keep branch construction, rendering and physical file transfer as separate budgets.

### Search after rebuilding Atlas

December 20 on M3 Pro with the pinned Home kit from `19a5fef`. [atlas-rebuild.py](../../../apps/home-desktop/tests/atlas-rebuild.py) now accepts `--search` alongside the normal stale run, `--empty` or `--interrupt`. Pass a closed, indexed Expeditions scale fixture and the kit directory. Only the disposable copy is changed. Run with AI Off and outbound IP blocked except loopback. Each run uses one installed owner and its private worker. The 1M fixture expands the 100K import with new identities sharing bytes.

After the branch arrives, ask for 24 matches for “First light” and continue the exact count as the title index fills. Then ask for a different prefix, “First lig”, with a ready index and no cached total for that term. Exact times include the first page. After closing Home, verify both sets of IDs in order and both totals against the authorized Atlas rows using SQLite without full-text search. The fixture returned 90,000 matches at 1M and 9,000 at 100K for each term.

| Trial | Branch wait | Shell requests, p95 / worst | Cold first 24 / exact | Indexed first 24 / exact | CPU time | Peak RSS |
|---|---:|---:|---:|---:|---:|---:|
| 1M empty | 9.61 s | 253, 1.68 / 9.34 ms | 5.57 / 1,484 ms | 0.43 / 20.76 ms | 8.15 s | 152 MiB |
| 1M stale | 9.87 s | 260, 1.58 / 11.40 ms | 3.02 / 1,555 ms | 0.53 / 21.91 ms | 8.31 s | 153 MiB |
| 100K interrupted, one membership revoked | 0.88 s | 23, 2.97 / 4.37 ms | 2.92 / 113 ms | 0.42 / 2.77 ms | 0.86 s | 132 MiB |

Shell samples cover Home, Apps and Library while building the branch. CPU includes the measured owner through both searches. Peak RSS uses the child high-water mark. The interrupted copy recovered 101,035 authorized identities and excluded the revoked file with and without the search probe. These are local pipe timings. A person opening Atlas without a usable index still waits for the branch before any of the reported searches. Display frame times require a separate Qt run.

**Membership trade-offs.** On separate empty 1M copies without the search probe, the installed worker took 9.58–9.69 s in three trials, using 6.75–6.88 CPU seconds and 140–143 MiB. Scratch workers using the author index for boundaries or for both scans took 10.57 and 10.45 s. Staging active edges took 9.30 s, or 9.24 s with an ordered temporary table, but used 7.41–7.44 CPU seconds and about 156 MiB. Raising the membership cache to 16 MiB took 9.62 s. Fixed batches from 512 to 32,768 took 9.47–9.57 s. Storage caches were not flushed. Keep adaptive batches and direct membership checks. None of these small differences justifies a second edge table or larger memory target. The remaining user-visible cost is waiting for authorized membership before the first branch.

### Files during a separate rebuild

The earlier [1,154 ms first Files shelf](#files-title-and-type-timing) did not recur when the only added load was another Home preparing 1M entries. On December 20, nine fresh launches of installed Qt searched an indexed 1M continuous-date fixture. Each run used a new closed copy. Run alone, paired, paired, alone, alone, paired, then three times during import. For each paired run, start `atlas-rebuild.py --empty` on a separate ordinary 1M trial. Launch `--files-date-frames --atlas-trace-frames` after the other owner's preparation signal. In a scratch copy of the probe, print UTC milliseconds at the signal and at the branch reply. Check that the Qt sample falls inside that interval.

For the import runs, use `--append-trial` on a fresh disposable 100K copy each time. In a scratch bundle print `Date.now()` immediately before and after the call to resume the transfer. Start Qt at the first timestamp and verify the sample finishes before the second. The other owner reviews 1,000 tiny local files, interrupts after 500 and checks the results across restarts. These are independent installations competing for host resources. Same-owner requests during transfer have separate [frozen read checks](../../../apps/home-desktop/tests/atlas-scale.cjs).

| Load | First 96, range ms | First 96, median ms | Send to reply, median ms | Switch year, median ms | Empty day, median ms | Gaps over 16.67 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Files alone | 74–82 | 77 | 58 | 56 | 16 | 0 of 86 |
| Separate 1M rebuild | 75–85 | 76 | 59 | 49 | 11 | 2 of 85 |
| Separate import resuming | 75–83 | 79 | 61 | 49 | 15 | 0 of 84 |

The first shelf is `year:1993`. It must be visible before the total. Change to `year:2002` during counting and retain focus and selection through the 27,745 exact matches. All nine runs passed. The longest paired gap was 18.16 ms. These short inactive-window trials shared the Mac's filesystem cache. Neither added load reproduced the previous outlier. Test concurrent large object reads and trace slow requests before changing query semantics.

### Visible rows and exact totals

The [Qt check](../../../apps/home-desktop/tests/AtlasImport.h) now separates the first visible page from the exact count on the very first title edit, just as it already did for title plus type. Run `--atlas-search-frames` and `--atlas-compound-frames` separately on indexed copies, with `--atlas-trace-frames`. On December 20 the inactive M3 Pro window showed the following elapsed milliseconds from the same edit. Each first page had 24 results and a visible matching delegate. Exact counts for “First light” were 9,000 per 100K tree. The compound edit added `type:file`.

| Files | Title page | Title total | Compound page | Compound total |
| --- | ---: | ---: | ---: | ---: |
| 100K | 57 | 107 | 58 | 165 |
| 1M | 61 | 177 | 65 | 563 |
| 1.6M | 64 | 222 | 58 | 816 |

Each run also verified Down during counting, preserved focus, moved through pending pages and replaced the query. The broad summary includes the exact total. Use the separate first-page measurement for perceived response.

In a separate pair on a fresh process with 1.6M indexed files, `--atlas-filter-frames` averaged 120 swaps/s with no gaps above 16.67 ms in 1,197 samples. Waiting 35 seconds first with `--atlas-search-delay` yielded 6.67 swaps/s and 171 gaps in 180 samples. Both windows were inactive on a locked display. A large gap can occur with an already built index. Verify sustained motion in a focused window before drawing conclusions about the graphics budget.

### Title and type counts

**December 20, 2026 · M3 Pro, Node 22 without JIT, Qt 6.9.3 Release.** A common title paired with the wrong file type used to take longer to rule out than a late match took to find. The [search plan](../../adr/0109-atlas-index.md#sparse-title-and-extension-searches) can now prove some empty intersections with two literal trigrams. For an exact count it can read the original-file index instead of retrieving a full node for every title hit.

The private Home pipe ran the same eight queries on fresh closed copies of each indexed [sparse fixture](#sparse-title-and-extension-searches). Each cell shows the median of three processes before and three after, alternating the order. Timings in milliseconds include the first response and all count requests, with no Qt rendering. CPU seconds and peak RSS cover the whole process, including startup, the initial map and all eight searches.

| Files | First light type:csv, empty | txt type:csv, empty | First light type:file, exact | txt type:file, exact | CPU seconds | Peak MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 100K | 3.96 → 2.17 | 3.78 → 2.39 | 40.72 → 17.68 | 12.00 → 11.32 | 0.225 → 0.220 | 122 → 115 |
| 1M | 27.80 → 12.06 | 29.10 → 21.38 | 363.37 → 124.95 | 158.99 → 115.61 | 0.522 → 0.442 | 122 → 122 |
| 1.6M | 44.94 → 17.39 | 52.22 → 40.88 | 540.39 → 196.35 | 252.00 → 186.13 | 0.732 → 0.590 | 123 → 123 |

At 1.6M the other four owner medians were 10.41 → 11.08 ms for a late PDF, 40.17 → 40.50 ms for the title alone, 0.36 → 0.93 ms for `UnseenXYZ type:csv` and 151.89 → 147.49 ms for `After rain type:txt`. The extra probe costs time on some cheap queries. A matching trigram pair still needs the complete search.

The installed [Qt probes](../../../apps/home-desktop/README.md) measured from the edit through a frame swap in milliseconds. One paired run per size used `--atlas-sparse-frames` for the first four queries and a separate `--atlas-compound-frames` on ordinary indexed data for the last two columns. The app was exposed at 1920 × 1080 on a locked display, inactive, with AI off and external IP traffic blocked. These are synthetic file identities with shared bytes. File-system caches were left intact.

| Files | First light type:csv | txt type:csv | UnseenXYZ type:csv | After rain type:pdf | First light type:file, first 24 | Same query, exact total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 100K | 50 → 48 | 49 → 57 | 40 → 47 | 52 → 55 | 49 → 55 | 123 → 112 |
| 1M | 120 → 61 | 74 → 75 | 42 → 47 | 61 → 62 | 62 → 60 | 394 → 217 |
| 1.6M | 171 → 71 | 103 → 89 | 48 → 48 | 62 → 61 | 58 → 62 | 566 → 278 |

The 1.6M compound total was 144,000. On the modified copy, `After rain type:txt` showed 24 results in 52 → 50 ms and its 71,999 total in 568 → 258 ms. Across all three sizes `First glacier type:csv` confirmed a miss in 48–51 ms after the change. These timings include input handling, page changes and Qt scheduling. Avoid subtracting the owner medians from single Qt runs.

In the six updated samples, combined peak RSS was 325–338 MiB. The two 1.6M windows each peaked at 336 MiB. During the sparse sequence Qt averaged 14.2% of one core and its children 7.1%, down from a combined 24.7%. The compound window used 16.0% and 1.4%. At 1.6M the 95th percentile swap intervals were 9.91 and 10.11 ms and the worst was 15.62 ms. Across all six windows no measured gap exceeded 16.67 ms in 4,424 intervals. These short runs cannot establish sustained 60 fps under focus, after prolonged inactivity or on modest hardware.

### Files while verifying another original

Six further launches used fresh closed copies of the indexed 1M continuous-date trial with `--files-date-frames --atlas-trace-frames`. The only intentional load was a second isolated owner in three of the runs. It had imported a generated 1 GiB + 137 byte file, closed, reopened and removed the disposable source. Each verification process called `transferHistory`, then repeated `checkCopies` for at least 5.5 seconds. Every run verified the stored copy and all 1,073,741,961 bytes twelve times. The Qt sample timestamps fell entirely inside the verification window. Run order was alone, paired, paired, alone, alone, paired.

| Condition | First 96 through swap | Send to reply | Reply to model | Model to swap | Switch year | Empty day | Gaps over 16.67 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Alone | 81.49 | 62.09 | 19.57 | 1.07 | 48.50 | 10.19 | 2 of 83 |
| Verifying | 74.11 | 57.59 | 13.87 | 1.26 | 49.34 | 11.58 | 0 of 83 |

Each latency is a separate median in milliseconds. The first edit included 1.62–2.36 ms median dispatch time. The switch from `year:1993` to `year:2002` kept focus and finished counting 27,745 results. Qt and its children peaked at 324–330 MiB combined. The separate verifier used about 114 MiB. The worst swap gap was 16.95 ms.

The earlier 1.15 s outlier did not recur. These processes shared the host and file-system cache, with different databases. Three trials per condition cannot establish that background verification helps, or predict contention during a write to the same profile. Test uncached, distinct large originals and slower storage separately.

### Scoped search costs

December 19 baseline before the [date changes](#search-after-timestamp-projection), M3 Pro, 100K files. The [local API probe](../../../apps/home-desktop/tests/atlas-scale.cjs) ran under Node 22 with `--jitless` against a disposable copy of the same library. [Repeat with `--scope-search`](../../../apps/home-desktop/README.md#scaling-atlas-navigation). **Here** covered Research library 2026 with 10,000 files. Each row has ten calls on a warm projection, with an unrelated lookup between calls to evict the last result. At this sample count the nearest-rank p95 is the maximum. Times exclude the reset, desktop debounce and paint.

| Query | Scope | Results | Median ms | p95 ms | Mean CPU ms |
| --- | --- | ---: | ---: | ---: | ---: |
| Specimen 9999 | All | 1 | 0.29 | 0.33 | 0.30 |
| Specimen 9999 | Here | 1 | 0.30 | 0.98 | 0.37 |
| `type:csv` | All | 25,000 | 53.56 | 56.48 | 53.67 |
| `type:csv` | Here | 2,500 | 4.99 | 5.44 | 5.09 |
| `year:1986` | All | 0 | 133.60 | 145.58 | 134.82 |
| `year:1986` | Here | 0 | 11.97 | 12.77 | 12.02 |

The zero-result year case still evaluates local modification dates across candidates. It exceeded the full 100 ms interaction budget on the owner alone. The title index remains quick. The [owner regression](../../../apps/home-desktop/garden-view/file-owner.test.cjs) separately imports a file actually modified in 1986 and distinguishes it from a note with those digits in its title.

In a separate 100K desktop run, the first 40 literal title searches after launch reached a window swap in 55.77 ms median for the broad query (60.67 p95, 65.71 worst) and 48.88 ms for the single match (52.05 p95, 52.56 worst). None took over 100 ms. Qt reported an exposed, inactive window and 119.98 swaps/s. Two searches later in the longer navigation trial took 217 and 138 ms through the debounce check. The Mac was locked. These measurements do not establish performance for a focused window.

That longer trial restored both anchors. Branch changes averaged 119.76 swaps/s with three intervals above 16.67 ms out of 676 (11.94 ms p95, 26.41 ms worst). 3D averaged 120.07 swaps/s and 2D 120.08 with zero gaps above 16.67 ms out of 1,735. Sampling Qt and the local service roughly every half second gave 412 MiB peak summed RSS and 109% peak sampled CPU, where 100% is one core. The timed command recorded 17.82 s user and 2.17 s system CPU in 58.74 s including waits. Summed RSS can double-count shared pages. Only the earlier [scale comparison](#atlas-navigation-at-scale) spans multiple library sizes.

### Global search with other work running

December 19, Apple M3 Pro. Using the [same owner probe](../../../apps/home-desktop/tests/atlas-scale.cjs) at one million file records, I compared the previous query order with checking the literal extension before the file role and the exclusive end of a year before its start. The new extension comparison treats underscores literally and still checks that a match is an imported file. No new index or startup step.

Each version ran in three fresh processes on one disposable database with shared source bytes. The order was old, new, new, old, old, new. Each process alternated between the measured filter and an unrelated search for ten trials per filter. The rows show medians of the three process measurements in milliseconds. The CPU column is the median of per-process means. A software-rendered Android emulator ran concurrently and other checks overlapped. Use this to assess contention, separately from the quieter measurements below.

| Search | Previous median | New median | Previous p95 | New p95 | Previous CPU | New CPU |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, CSV, 250,000 hits | 201.35 | 183.68 | 270.45 | 254.83 | 178.05 | 156.02 |
| All, 1986, no hits | 122.77 | 123.23 | 184.35 | 163.80 | 124.18 | 105.12 |
| Here, CSV, 2,500 hits | 1.91 | 1.61 | 2.59 | 3.43 | 2.00 | 1.97 |
| Here, 1986, no hits | 1.02 | 0.86 | 2.03 | 1.56 | 1.11 | 0.94 |

Both versions peaked at 197 MiB owner RSS. Median startup was 9.05 s before and 8.95 s after. Median Atlas page reads were 0.58 and 0.79 ms. The year filter used less CPU with little change in elapsed time. Checking the upper bound first helps when most files are newer than the requested year. Older collections may give different results. Both global filters still miss the 100 ms target even before UI work. Repeat on a quiet machine and measure through a visible frame before making a user-facing speed claim.

A separate instrumented opening under load spent 5.66 s of 10.12 s building authorized nodes, 1.25 s building the title index and 0.74 s numbering children. A scratch SQLite comparison of the node query used the same scope predicates and an empty built-in exclusion list. The optimizer’s plan took 3.78 and 4.02 s. Forcing a table scan took 3.11 and 3.79 s, with CPU times overlapping the original. Starting with relationships took 3.79 and 4.43 s and required a separate sort. Keep the optimizer’s choice until a quieter comparison across different owner sizes establishes a repeatable benefit.

### Global search after the emulator stopped

I repeated the same six launches and query sequence after the mobile tests and desktop build ended. The database and source bytes were unchanged. These figures measure the local API on the M3 Pro with filesystem caches available. They exclude debounce and drawing.

| Search | Previous median | New median | Previous p95 | New p95 | Previous CPU | New CPU |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All, CSV | 159.16 | 128.56 | 166.46 | 135.37 | 159.04 | 127.67 |
| All, 1986 | 109.42 | 89.59 | 116.93 | 95.34 | 112.07 | 89.96 |
| Here, CSV | 1.84 | 1.49 | 2.26 | 1.87 | 1.92 | 1.56 |
| Here, 1986 | 0.92 | 0.78 | 1.35 | 1.19 | 0.97 | 0.84 |

The 1986 query returned no matches. It now takes under 100 ms at the API in these conditions. The populated global CSV filter still exceeds the target. Median opening time changed little (6.16 to 6.11 s), median Atlas page reads took 0.53 and 0.50 ms and both versions peaked at 195 MiB owner RSS.

### Search after timestamp projection

The owner now reads the original timestamp and file role when building the authorized temporary table. It compares timestamps against local midnight boundaries, looking up the live Crux update time for notes and other entries without an original time. The name index retains phrase positions and skips unused ranking statistics. No persistent schema change. The [calendar tests](../../../apps/home-desktop/garden-view/file-owner.test.cjs) passed in New York, UTC and Kathmandu, including leap day, fractional milliseconds, daylight saving boundaries and edits after opening.

Repeating the [scope probe](#scoped-search-costs) before and after on the same M3 Pro gave these owner timings in milliseconds. The 1M stress trial duplicates metadata and shares the original bytes. Here searches the same 10,000-file folder at both sizes.

| Files | Search | Previous median | New median | New p95 | New mean CPU |
| --- | --- | ---: | ---: | ---: | ---: |
| 100K | All, year 1986, no hits | 126.44 | 6.29 | 8.44 | 6.73 |
| 100K | Here, year 1986 | 11.70 | 0.91 | 0.94 | 0.91 |
| 100K | All, CSV | 50.87 | 12.76 | 16.21 | 13.05 |
| 1M | All, year 1986, no hits | 2,381.53 | 112.64 | 116.07 | 113.07 |
| 1M | Here, year 1986 | 24.30 | 0.94 | 1.33 | 0.99 |
| 1M | All, CSV | 814.88 | 160.37 | 174.58 | 163.51 |

At 1M the global filters still exceed 100 ms before paint. First open took 6.29 s before and 6.22 s after. Peak process RSS moved from 194 to 195 MiB and Atlas page p95 from 0.63 to 0.60 ms. A separate timestamp index reduced the empty year lookup to 44.89 ms but increased first open to 6.54 s and added about 16 MiB. We left it out.

A separate paired 100K experiment alternated five fresh process runs per build on disposable copies. Each ran three populated year queries and twelve alternating renames of the same item. The median of the run medians for `year:2026` with at least 100,000 matches improved from 143.39 to 20.89 ms. First open measured 559.78 and 550.47 ms, rename 4.98 and 4.93 ms and peak RSS 162 MiB for both. The startup and rename ranges overlap. The OS could cache files between runs.

In the updated 100K Qt Release trial, 40 **title** queries reached a swap in 54.90 ms median for broad matches (58.33 p95) and 49.58 ms for a single match (52.84 p95). Two later searches in the longer journey took 217 and 216 ms through debounce. The Mac was locked and the window inactive. Repeat with focus before claiming visible latency. Branch changes averaged 119.67 swaps/s with two of 673 intervals over 16.67 ms, p95 11.56 and worst 21.10 ms. 3D and 2D averaged 119.97 and 120.09 with no such gaps. Combined sampled peak RSS was 406 MiB and CPU 92% of one core. The command used 19.04 s user and 2.38 s system in 58.91 s including waits.

### Two Atlas panes

On December 19 the [100,000-file Qt Release trial](../../../apps/home-desktop/README.md#atlas-with-100000-files) opened two places in one session with 101,036 identities. The graphs loaded 139 and 94 nodes respectively. A second pane needs its own search results and scan position. It shares the authorized navigation index and bounded content cache. A separate owner test interleaves two partial content searches and repeats after an edit.

| Moving cameras | Swaps per second | p95 gap | Longest gap | Gaps above 16.67 ms |
| --- | ---: | ---: | ---: | ---: |
| 3D and 3D | 120.02 | 10.99 ms | 14.30 ms | 0 of 847 |
| 3D and 2D | 119.99 | 11.40 ms | 13.75 ms | 0 of 849 |

The M3 Pro rendered a 3200 × 1840 surface in an exposed, inactive window on a locked Mac. Each interval lasted about seven seconds and excluded screenshots. Combined app and service RSS sampled every half second peaked at 468 MiB. Peak sampled CPU was 92% of one core. The run took 24.16 seconds including waits and captures, with 9.14 seconds of user CPU time and 1.27 seconds of system time. Swaps measure frame delivery by Qt. Focused interaction, GPU utilization, slower devices and sustained thermal performance need separate checks.

A second run swapped the two searches between panes and paged the 9,000 matches while keeping the single match intact. It passed in both directions. The two camera tests again averaged 120 swaps per second with no intervals over 16.67 ms. Sampled peak RSS was 465 MiB and CPU peaked at 108% of one core during startup. The two runs together cover 3,354 measured camera intervals.

### Switching Files views

With [the desktop view check](../../../apps/home-desktop/README.md#columns-in-files) on December 19, photo 437 in the 2,000-photo trial held its vertical position at 226 logical pixels across Grid, List, Gallery and Columns. Originally List moved the row to 943 pixels, beyond the viewport. The inspector cleared the old image on the next selection. It also discarded its preview when the window narrowed.

In the 100,000-file Release run, the selected row on the second CSV page stayed at index 43. The 38-pixel offset had to clamp to zero for Gallery and came back to 38 in Columns and Grid. Layout commands finished in 31, 22, 7 and 19 ms for List, Gallery, Columns and Grid respectively. These are individual command samples. Paint latency and sustained transitions need focused testing. Opening a sibling from Columns and returning restored the original search. One earlier run stopped in the tag journey during concurrent builds. The complete isolated rerun passed.

The M3 Pro run took 63.75 seconds, including waits, with 17.40 seconds user and 2.32 seconds system time. The app and owner peaked at a combined 436 MiB sampled RSS and 104% of a core. Both graph modes averaged 120 swaps/s, with no gaps over 16.67 ms in 1,697 camera intervals. Branch changes had five such gaps in 672 intervals, with a maximum of 22.75 ms. Two late queries took 225 and 204 ms including debounce on the inactive Mac. Repeat with focus before drawing conclusions about input latency.

### Where scale hurts

The owner creates temporary SQLite indexes before the first map request. Initially the Qt check missed the opening deadline at 800K and 1M. The old API took 3.63 s at 400K, 11.53 s at 800K, 17.27 s at 1M and 37.02 s at 1.6M. Building the unique identity index after bulk insertion and using the parent index for reachability preserved the ambiguity check and avoided repeated scans of folders. At 1.6M, loading identities including the unique index went from 19.9 s to 5.4 s and the reachability check went from 12.1 s to 0.58 s. Peak combined RSS rose from 397 to 418 MiB. The app's 10-second navigation timeout is unchanged.

At 1M, three additional service launches with macOS background priority, normal priority and background priority took 24.28, 6.41, 31.17 seconds respectively. Their Atlas page p95 values were 1.68, 0.68, 4.5 ms. This is a scheduling comparison within one Mac. It does not simulate a particular processor or RAM limit. Faster single-core work and storage should matter most at startup. Warm browsing and drawing are much less sensitive to total count for this library shape.

A separate import used 64-byte, 128 KiB and 16 MiB originals. Three hundred map requests made no original content reads. The first two explicit previews read the files in full. The 16 MiB text file now returns a [bounded excerpt](#large-text-in-meta) without a full read. Original size matters for import, integrity checks, storage and playback. Full-text search has separate limits.

**Next tests.** Explore reusing a validated index across restarts or loading the current branch first. Recheck access, Trash and stale results after edits. Test a much wider folder, deep hierarchies, diverse names, dense tags, a low-memory device and real concurrent imports before raising the cap. The 1.6M metadata database alone was 2.40 GB, excluding temporary indexes and the object store.

## What passed

| Workload | Result |
|---|---|
| 100,000 generated documents and 1,022 folders | Reviewed in 39.2 seconds. Imported in 6 minutes 1 second including review, pause at entry 1,000 and restart. Verified 100,000 paths and 7,096,744 bytes twice, before and after tagging. Import process peaked at about 289 MiB sampled once per second. |
| 301 photos, 51 audio files, 20 videos from a local Mac | 7.23 GB. Review 5.53 seconds, copy and verification 18.44 seconds. Reopened, exported all 372 and compared SHA-256 with each staged source. All matched. Largest 1.57 GB. Peak test process memory 205 MiB. |
| Long generated RF64 audio recording | One 4.45 GB file, including the boundary above 4 GiB. Review 2.13 seconds, transfer 7.37 seconds. Reopen and export matched. Peak test process memory 129 MiB. |
| 71 generated media files added to a copy of the 100,000-file library | 1.38 GB. Review 1.00 second, transfer 4.00 seconds. Reopened and browsed the new folder. This run checked stored copies during import. The separate empty-library run also re-exported all 71. |

The local media sample was selected by format and size and copied to private temporary storage under anonymous names. Temporary copies were removed. No originals, personal paths or filenames are included here. These are local SSD measurements with possible cache effects. Download time, media decoding, playback, thumbnail generation and cloud metadata reconciliation are outside this test.

## What changed on disk

| Same generated document fixture | Earlier desktop | Packed desktop |
|---|---:|---:|
| Allocated library space excluding sources | 964.8 MB | 202.5 MB |
| Review, import, pause and restart | 21 min 48 s | 6 min 1 s |
| Sampled importer peak | 273 MiB | 289 MiB |

The 79% saving comes from avoiding separate filesystem allocations for tiny objects. The 199,001 distinct content and manifest objects totaled 35.0 MB of payload. All hashes and the SQLite integrity check passed after reopening. The graph and metadata still use about 150 MB. The earlier run used the same generated content on this machine. Disk cache and other activity could affect the timing.

**Budget close to one additional copy of unique media**, plus metadata, working space and backups. On the real media sample the large stored objects alone occupied about 7.23 GB. Packing does not compress movies. Identical bytes share storage while each import keeps its own name, placement and identity.

## While the import runs

Home allows browsing, navigation, search and previews of the existing library. It keeps one writer and holds back new items until pause, failure or completion. Existing Notes can be edited through Files or the local browser. Each save needs a current revision. The owner serves requests between operations and while streaming. Structural changes stay blocked. Pause can stop during a large copy. Resume compares staged blocks and reuses the intact prefix, rereading the source for verification.

| During transfer | Atlas p95 | Files p95 | Browser p95 |
|---|---:|---:|---:|
| Local Mac sample | 6.2 ms | 6.6 ms | 8.2 ms |
| 100,000 existing files plus mixed media | 15.8 ms | 16.9 ms | 15.3 ms |

Each p95 covers completed requests during the active phase. The harness requested a branch, a shelf and an HTTP read repeatedly, waiting 25 ms between requests per client. The large-library browser check polled the existing revision. The original browser benchmark used the full snapshot endpoint for initial load. The timings cover API latency. They exclude rendering. A few requests were slower, including a 140 ms browser request during review. A repro with a large video initially stalled Atlas for 283 ms. Moving the streamed integrity check ahead of the graph transaction reduced the worst observed Atlas wait in the follow-up generated-media run to 17.5 ms. Measure the actual UI under sustained load on lower-end hardware.

## Follow-up recovery and import checks

- Review estimates additional space from the remaining payload, 16 KiB per pending entry and 128 MiB of headroom. It counts identical originals over 1 MiB once, credits loose objects and staged bytes, and checks available space again before copying. This is an estimate. Free space is shared with other processes.
- A forced process kill left a 4 MiB partial. The test damaged its third block. Resume skipped the first two blocks, repaired the remainder and completed verification. A copy of the closed profile reopened at a new path and exported the exact original without the source file. A simulated drop in free space stopped a separate job before its first copy. It completed after space was restored.
- A separate test saved a Note from desktop and then the browser during import. A stale save failed and partial items stayed hidden. A single desktop save on a clone of the 100,000-file fixture took 7.2 ms during import and survived restart. The 71-file rerun on a fresh clone took 0.80 seconds to review and 3.59 seconds to transfer. The measured process peaked at 261 MiB. Atlas, Files and conditional browser p95 were 10.6, 11.2 and 10.8 ms.
- Review counts empty directories, hidden entries, capture dates, albums, matched tracks and unmatched references. Atlas Meta shows matched fields. Tests use synthetic extracted exports. Exact adjacent photo JSON and supplemental metadata require matching titles and Unix capture seconds. Album metadata applies to media in the same directory. UTF-8 M3U, M3U8 and PLS references resolve only against the reviewed inventory. Ordered matches may repeat. No playlist URL is fetched.
- Sidecars and playlists remain originals, including unmatched files. Interpretation is limited to 128 KiB per file, 512 tracks per playlist and 8 MiB of playlist reference data per selection. Metadata reflects review time. Recheck imports before removing any source, especially if stopping early. Associations to items that were never copied can remain unresolved.

## Local browser on a large library

The packaged web client now uses the same Home owner through authenticated loopback requests. On a copy of the generated 100,000-file library, the initial Files response was 489 bytes. A folder of 100 files returned 96 entries and then four, with no overlap. Its Atlas response was about 40 KB. Results include navigation context, so sizes depend on names, ancestry, tags and Note contents. The older `/api/files` endpoint can still return the complete collection.

The API test created, edited, moved, trashed and restored a Note, then verified its text. Chromium navigated Graph and Meta, returned to Files and checked a 375-pixel layout. These tests establish paging and behavior on this fixture. They do not establish mobile memory use or sustained frame rate.

### Reconnecting to a large library

On December 19 we repeated the [100,000-file trial](../../../apps/home-desktop/README.md#atlas-with-100000-files) against isolated copies of the closed test library. The shared Parity checks still use small fixtures. These additional runs used the real Home owner and synthetic data on one Mac.

| Check | Result |
|---|---|
| Local Chromium | Back restored connections 31–36 of 91. The 375-pixel layout kept the background in place while scrolling. Retrying a failed destination lookup sent no Move request. |
| Paired API | After restarting Home the last Atlas page contained the same IDs. A Note retained its identity and tag across edit, move, Trash, restore and a second restart. |
| iPhone simulator and Android emulator | Atlas showed the last group again after restarting Home. Opening Meta and going back kept the same page. |

For the phone test, pair a read-only device to the test owner and open **Expeditions → Field recordings 2017 → Aurora → Graph**. Tap the range between the arrows and choose **Last group**. Check that **Previous group** reaches files 91–96 and **Next group** returns to 97–100. Stop Home, refresh, restart the same owner and choose **Retry connection**. Select **West wind 6.txt**, inspect Meta and return. Use a disposable profile throughout. The separate [interruption tests](../../../tools/parity/README.md#check-connection-recovery) cover revoked access and unsaved Notes.

The paired API test recorded 19 library responses. The largest serialized result was 21,247 bytes including the test status field. No response contained more than 101 items. The combined Node test client and Home process peaked at 253 MiB. These figures describe this fixture, exclude phone memory and say nothing about Wi-Fi throughput or frame pacing. Long names, tags and Note bodies can increase payload sizes.

### Reviewing a downloaded export

**December 19, desktop preview.** The installed Qt navigation check launches
[Migrate](../../../apps/home-desktop/README.md#migrate-on-desktop) using
the Apps keyboard controls. The test supplies a temporary folder directly
to the file picker's acceptance handler. It checks the review, transfer,
repeat warning and unchanged source. Choosing a folder in each operating
system's native dialog still needs a hands-on test.

The SQLite owner records a repeat-import marker after verifying all entries. It
fingerprints the destination ID and the ordered relative names, sizes and
content hashes of the included files. Folder location, timestamps, hidden
items and empty directories don't participate. This only detects an exact
repeat. The marker cannot prove the current local copy is intact or
identify a cloud account or object.

Owner tests resumed a 257-file export across the 256-entry checkpoint and
recovered from a simulated failure retiring the checkpoint. Both the
marker and activity entry rolled back before replay. The owner rejected a duplicate transfer and exported the original
bytes after a local rename, source disconnection and restart. An isolated copy of the earlier
100,000-document library gained the new Apps entry. Reverification matched
all 100,000 paths and all 7,096,744 bytes. That was an upgrade of an existing
library. The repeat-import test used the smaller fixture. On the large
library, copying, trashing and undoing batches of 96 items preserved
the selected IDs and originals across restart.

Three small synthetic folders used Takeout, iCloud Photos and Flickr naming
patterns. Each was imported, copied to a new source location and recognized
on a second review. With the sources gone and the original profile moved
aside, a separate copy of the closed profile returned all eight files
byte for byte. Only the matching Takeout sidecar supplied a capture time.
The CSV, paired video and Flickr JSON were retained as files. These are
fixture checks, with no real provider access or media decoding.

### Split exports

The [desktop flow](../../../apps/home-desktop/README.md#migrate-on-desktop)
expects one parent containing at least two extracted part folders. Hidden
entries are skipped. A loose file, link, empty part or ambiguous directory
name stops the review. Part order is lexical. Migrate checks the original
folder identities again when resuming. A parent folder with numbered
children alone cannot establish that every download arrived.

A synthetic set of 11 originals covered shared names, equal contents,
a filename that already had a part suffix, a file and folder at the same
path, a timestamp sidecar in a separate part and a playlist. The owner
preserved all 11 byte sequences, associated the unambiguous timestamp
and track, left the ambiguous track unlinked and recognized the full set
on the next review. A separate import paused at entry 256, refused a
substituted second part after restart and finished after restoring the
original directory. The Qt test checks the two-part review and transfer.
These checks use unpacked folders and do not read ZIP files.

### Checking a downloaded folder

On December 19, the [incoming trial](../../../apps/home-desktop/tests/atlas-import.cjs)
started with a closed copy of the 100,000-document fixture. It used the
regular Files owner and reopened SQLite before each check. The first
review of 1,000 additional small files took 0.59 seconds, then copying
took 5.08 seconds. We renamed one, changed one, removed one and added one.
Review took 2.10 seconds and proposed just the new and changed files.
The next check took 1.49 seconds and proposed none. The process peaked
at 294 MiB RSS. This measures the local owner on APFS. The source was
1,000 files, not a second 100,000-file scan or a remote media library.

The first implementation could scan the whole library for each visited
parent. The corrected SQLite traversal follows outgoing membership edges
and looks up each child by ID. It treats a file under a trashed folder
as removed. A receipt links each committed Crux to the device, inode and
birth time of the selected folder and file, with the original content
hash. A repeat check skips previously seen contents for that identity
and respects removals at the same relative path. The transfer tests
also cover local edits, a replaced source, hard links, cancellation and
restarting at a page boundary.

The filesystem must provide reliable identifiers. Replacements and
copies across volumes can look new. This manual check reads all source
bytes, even for an unchanged library, and may trigger a provider download
for a placeholder. A manual check works independently of a saved folder.
Keep the provider copy.

### Watching one folder on the owner

Monitoring is opt-in. The owner records one absolute folder path, its
physical identity and the reviewed metadata digest in a local setting
scoped to the author and Home. A startup check and a 15-minute timer
compare visible names, identifiers, sizes and timestamps without reading
file contents. A changed digest prompts review in Migrate. This is a hint.
An unchanged digest cannot prove that every byte is unchanged. Review
always computes content hashes. The timer skips active transfers and never
copies or deletes files. The owner must be running.

The [installed service test](../../../tools/home-runtime/home.test.cjs)
drives the timer callback directly. It checks overlapping ticks, review
after relaunch, an unavailable directory and a symlink substitution.
Neither HTTP watch controls nor a saved location are exposed to the web
client. Disconnect removes the active setting and cancels an in-flight
scan. It preserves receipts, copied files and existing backups.

With 100,000 files in Library, the updated incoming trial checked a watched
source of 1,000 small files in 52 and 59 ms. The full content reviews took
818 and 857 ms. In a separate APFS trial, we watched an empty folder,
cloned the synthetic 100,000-file source into it, then polled once. The
metadata walk detected the change in 8.8 seconds. During that walk, 176
in-process Library reads at 50 ms intervals took 0.46 ms at p95. The
owner process peaked at 184 MiB RSS. These timings exclude the folder
clone, network activity and UI rendering. The latter trial did not copy
the 100,000 files into Library a second time.

### Dropbox change pages in an isolated Home

**Engineering preview.** Published builds still require a downloaded
folder. In a desktop build configured for Dropbox, open **Apps → Migrate →
Connect Dropbox**. Allow read access in the browser, then return to
**Review Dropbox**. Connecting alone never downloads file contents.
**Disconnect Dropbox** ends this local session. Local copies and the last
confirmed cursor remain. Quitting also ends access. To resume an approved
transfer after restarting Home, reconnect the same account and personal
folder. There is no stored login or unattended provider sync.

The desktop owner accepts a public app key at build time through
`-DHOME_DROPBOX_APP_KEY=<public-key>`. Leave it unset for normal builds.
Device builds reject it. Never put an app secret or grant there. Register
the exact callback `http://127.0.0.1:53683/callback/dropbox` with Dropbox
before an authorized trial. The [sign-in flow](../../../apps/home-desktop/garden-view/cloud-signin.cjs)
uses the system browser, a single-use state and an S256 challenge, following
the [Dropbox OAuth guide](https://developers.dropbox.com/oauth-guide) and
[native app loopback pattern](https://www.rfc-editor.org/rfc/rfc8252.html#section-7.3).
The local listener expires after five minutes. The callback and exchange
stay separate from the Home web server and paired devices.

The [HTTP client](../../../apps/home-desktop/garden-view/dropbox-transport.cjs)
requires `account_info.read`, `files.metadata.read` and `files.content.read`.
The access and renewal credentials live only in memory. Renewing verifies
the same account and personal namespace before reading any more files.
Revoked access closes the reader. A rate limit or unavailable service
pauses the operation for manual retry. A zero-second [Retry-After](https://developers.dropbox.com/dbx-performance-guide)
allows one immediate retry before stopping. Home never automatically
replays a partially consumed stream.

**Offline verification.** The [service tests](../../../tools/home-runtime/home.test.cjs)
cover cancellation, expiry, repeated and invalid callbacks, changed
accounts, restart and throttling. An isolated child runs the packaged
service with `--jitless` and replaces the outgoing HTTPS socket with a
fixture. Keep that test. Node 22.19's built-in fetch failed with WebAssembly
disabled in the Qt child. The client now uses `node:https` with streaming
responses. The on-device runtime policy is unchanged.

A separate Qt trial built with a synthetic key intercepted the browser
launch, exercised the real loopback handler with simulated replies, reviewed
and copied two files, then disconnected. The [browser test](../../../tools/home-runtime/browser.test.cjs)
also uses Chromium to visit the callback on a disposable port. The bundled
web app sees the copied files after disconnect. No live Dropbox account,
registration, external authorization page or network download was tested.

The [Dropbox reader](../../../apps/home-desktop/garden-view/dropbox.cjs)
ports the personal namespace and revision checks from commit `314ee31`.
Its cursor belongs to one author, Home, account and home namespace.
It identifies each original by provider object ID and representation.
A path change alone therefore does not download the original again.
A different object with identical bytes is a distinct file. Each page
must fit the local job limits. Invalid or ambiguous entries stop the
page for review. When Dropbox identifies a document as unavailable for
direct download, Home requires explicit approval to defer it.
Missing entries in a partial page never imply deletion.

A local removal also blocks a replacement with a different provider ID
at the same imported path. This check ignores case and normalizes Unicode,
including when a parent folder is in Trash. An approved rename with
unchanged bytes records the new path without creating a duplicate. If
a blocked replacement moves again, Home follows its identity. Restoring
the original can clear the hold when the provider reports the file again.

The [owner transaction](../../../tools/home-runtime/dropbox-page.patch)
saves these associations with the cursor. A cancelled review, a damaged
inventory or a failed cursor write cannot publish them. The index holds
scoped digests and can grow as paths change. See [ADR 0107](../../adr/0107-home-cloud-review.md)
for the trade-offs. Local restoration does not request a new provider scan.

**Review before downloading.** The owner reads account and listing
metadata, finds already copied versions and writes a private, bounded
inventory. No file contents are requested. In a test build with the
read-only client attached, **Apps → Migrate → Review Dropbox** shows
the batch size, estimated space for staging and storage, and whether
there are more pages. It distinguishes new and changed files, local
exclusions and remote removals. The native approval must identify the
review and its exact byte count. A changed review needs a new decision.

Use **Previous** and **Next** to inspect remote removals, changed
versions, moves without content changes and local exclusions. Documents
needing separate exports appear first. **Cancel** leaves the page for
later. **Defer** confirms the exact number and lets Home copy other files
and continue to later pages. Home requests no contents for deferred items.

**Pending exports** shows one path at a time in Migrate. The local SQLite
database retains display and normalized paths when you disconnect. Only
the native owner connected to the same account and namespace can open the
list. If the provider reports a removal, Home marks the path unavailable.
A different file at the same path, an older matching copy or a matching
file in Trash leaves the original unresolved. Home clears a record only
after a fresh verified copy of that provider original. A manually imported
folder has a separate history. It cannot clear this list or advance the
Dropbox cursor. Verify your manual exports before deleting anything.

- **Download and copy** verifies each revision before and after the
  download, the response metadata, the Dropbox block digest and the
  ordinary SHA-256. Home verifies the stored bytes again. New versions
  go in a separate folder. No operation writes to Dropbox.
- **Keep local copies** acknowledges removals without propagating them.
  A mixed batch asks to keep local copies and download the additions.
  Local names, moves and Trash remain intact. Skipping this decision
  leaves the cursor unchanged.
- **Resume** rechecks each completed download against the accepted
  inventory and restarts the interrupted file. A failed download cannot
  publish a partial file. No Crux is created until the entire batch has
  passed download verification. During the subsequent copy, reserved
  IDs let the owner retry without duplicating committed files.
- **Cancel** discards the inventory and staged downloads. Copies already
  committed to Library remain. Only a confirmed, verified batch advances
  the cursor. A provider reset starts a fresh metadata review while
  retaining the previous checkpoint until approval. An access error
  does not trigger a rescan.

The [owner tests](../../../apps/home-desktop/garden-view/file-owner.test.cjs)
cover stale approval, namespace changes, corrupted cache entries, block
boundaries, interrupted streams, expired cursors and SQLite commit failure.
In a separate process test, closing during review left only metadata. An
exit during the second download left a verified first file and a partial
second file. Restart fetched only the second file. The
[service test](../../../tools/home-runtime/home.test.cjs) denies HTTP
approval even with a valid review ID. The [Chromium test](../../../tools/home-runtime/browser.test.cjs)
keeps the same scene while the bundled web app opens the confirmed folder,
narrows to a phone viewport and selects Rain.txt. Opening the
original contents still requires the desktop app.

With 100,000 files already in a disposable Home, reviewing 500 small
originals took 139 ms and fetched zero payloads. We approved the batch,
paused after entry 256 and reopened Home. Resume completed without a
second download. A second page with 498 unchanged files, one addition
and one edit fetched two files after approval. Replay fetched none.
The process peaked at 300 MiB RSS. In a second run we stopped
during download 301, before the first Library copy. Restart reused all
300 complete files. Only the interrupted file needed a second request.
These Mac trials used in-memory provider replies. Internet performance
remains unmeasured.

Run the [move and replacement trial](../../../tools/home-runtime/dropbox-load.cjs)
against a closed [100,000-file Atlas fixture](../../../apps/home-desktop/README.md#atlas-with-100000-files)
with packed objects, before any other Dropbox trials. The script copies
the fixture into a temporary profile. Use only generated data.

```sh
HOME_RUNTIME="$out/kit/src/runtime" node --jitless tools/home-runtime/dropbox-load.cjs "$trial"
```

With 100,000 existing originals on the Mac, the packaged service reviewed
500 synthetic originals in 238 ms. After copying them, the next review
detected 500 moves in 592 ms. We trashed the local folder. The next two
reviews held all 500 replacements, including after reopening the service.
Restoring the folder and replaying the original moves produced no further
copies. These four follow-up reviews fetched zero payloads. One detail
reply measured 176–177 bytes. Peak process RSS was 296 MiB. This run used
the Home API and simulated Dropbox responses. It did not time Qt rendering
or an internet connection.

In a further run on the same size fixture, the owner deferred a whole
page of 500 simulated documents, reopened Home, fetched the last entry
in a 145-byte reply and copied the next page's single new file. All 500
documents remained listed. Peak service RSS across the seven steps was
302 MiB. A separate Qt test confirmed two deferrals and one download in
one batch. The bundled web app showed only confirmed files. Even with
a valid browser session the owner denied access to Pending exports.

Before enabling sign-in for public builds, reconcile manual exports,
ambiguous replacements and out-of-order events across pages.
Test the registered callback, actual
browser launch and real provider behavior with an authorized test account.
Keep credentials on the owner and out of inventories and browser replies.

### Google Drive changes in an isolated Home

**Engineering trial only.** Published builds accept extracted folders.
In a desktop build with `-DHOME_GOOGLE_DRIVE=ON`, the Home owner
can connect to personal My Drive. This option requires the Home service.
Device builds reject it. For an authorized trial, set
`CRUX_GOOGLE_DESKTOP_CLIENT_FILE` in the launching process to the
absolute path of Google's downloaded **Desktop app** JSON file. Keep
it private, outside the repo, shared folders and app bundle. Leave the
variable unset to hide the control. Home reads the file only when you
choose **Apps → Migrate → Connect Google Drive**.

The [desktop sign-in flow](../../../apps/home-desktop/garden-view/cloud-signin.cjs)
opens the [Google authorization page](https://developers.google.com/identity/protocols/oauth2/native-app?hl=en)
in the system browser. It uses a fresh loopback port, a one-use state
and a PKCE challenge. Only one provider can be signing in at a time.
**Cancel Google sign-in** closes the listener and aborts a pending
exchange. The attempt expires after five minutes. Connecting alone
downloads no files. Use **Review Google Drive** to inspect a page.

The [Drive reader](../../../apps/home-desktop/garden-view/drive.cjs) uses
the [owner transport](../../../apps/home-desktop/garden-view/drive-transport.cjs).
It requires the exact [read-only Drive scope](https://developers.google.com/workspace/drive/api/guides/api-specific-auth),
uses fixed Google endpoints and rejects redirects. When Google provides a
refresh token, Home can renew access during the session. It checks the
account and My Drive root again before reading more files. A failed
renewal requires reconnecting. Home pauses on [rate limits or temporary
unavailability](https://developers.google.com/workspace/drive/api/guides/handle-errors)
during reads. Retry manually after the delay. **Disconnect Google Drive**
or quitting drops the in-memory grants. Local copies remain. This does
not revoke the grant at Google. Background cloud copying is still off.

1. Home pins the account and My Drive root. It requests a
   [change token](https://developers.google.com/workspace/drive/api/guides/manage-changes)
   before listing owned files in batches of up to 500. Each approved
   [listing page](https://developers.google.com/workspace/drive/api/reference/rest/v3/files/list)
   keeps the starting token for subsequent changes. Rejection of a listing
   token starts a fresh review. Access errors, incomplete listings,
   ambiguous ancestry and repeated item IDs stop the review.
2. A short suffix derived from each file or folder ID distinguishes duplicate
   names across pages. Home checks the chain of parents up to My Drive.
   Empty folders, shared drives, comments, permissions and version history
   are outside this trial. Shortcuts are never followed. Review them,
   restricted files, unsupported Google types and originals without a
   SHA-256 checksum before deferring them to **Pending Drive exports**.
3. The owner approves the review, maximum bytes, [export formats](https://developers.google.com/workspace/drive/api/guides/ref-export-formats)
   and number of deferrals. Docs become DOCX, Sheets XLSX, Slides PPTX
   and Drawings SVG. The estimate reserves 10,000,000 bytes per
   [generated export](https://developers.google.com/workspace/drive/api/reference/rest/v3/files/export).
   A conversion may omit information. Keep the original Google document.
4. Home rechecks revision, ancestry and download permission on both sides
   of each transfer. Ordinary files must match the provider checksum.
   Generated files must match the requested media type and fit the cap.
   Home verifies the stored bytes against its own digest. An interruption
   during download may require fetching generated exports again.
5. Home reads [changes](https://developers.google.com/workspace/drive/api/reference/rest/v3/changes/list)
   after the last listing page. Changed versions go into separate folders.
   Remote removal leaves local files intact. Putting the original or its
   folder in Trash holds replacements. If that original moves in Drive,
   Home checks the full page for matching names before presenting a review.
   It can hold several items, even if they differ in case. It remembers
   approved holds across pages. Restoring the original locally can clear
   the hold on the next observation. Home cannot predict a move that
   appears only on a future page. Check ambiguous replacements before
   approving a batch. See [ADR 0107](../../adr/0107-home-cloud-review.md).

### When an export is too large

Drive can report a size limit after download approval. Home pauses
before publishing any of that batch. Use **Previous** and **Next** to
check the names. **Defer and copy remaining files** saves those names
under **Pending Drive exports** and keeps the other documents. If every
export exceeds the limit, choose **Save to Pending exports**. **Cancel
batch** leaves the last approved position intact. Resume a paused review
by reconnecting to the same account. Other transfer errors, including
inconsistent sizes, permission changes and failed integrity checks, still
stop the transfer.

### Checking connected accounts

In a configured desktop trial, finish the last page, then choose
**Check Drive every 15 min** or **Check Dropbox every 15 min** in Migrate.
Home checks metadata from the last approved position on its 15-minute
timer. Busy work or an open review can delay a check. A change pauses
checks for that account until review. A temporary failure retries later.
The check itself downloads no file bodies and never moves the saved
position. Stop checks, disconnect or quit to turn them off. Reconnect
and review again to opt in after a restart.

For both providers, when earlier imports are excluded locally and another
page follows, Migrate lists new names in the review. Check them before
approving. A later move can explain why a new file resembles one in Trash.
An earlier approved copy stays in place. Web and paired clients see
committed files through the Home API. Only the desktop owner reviews
provider paths and controls the checks.

### Drive load trial

Run the [Drive trial](../../../tools/home-runtime/drive-load.cjs) against
the same kind of closed, generated packed Atlas fixture as the Dropbox
trial. The script writes to a temporary copy.

```sh
HOME_RUNTIME="$out/kit/src/runtime" node --jitless tools/home-runtime/drive-load.cjs "$trial"
```

With 100,000 existing files on a Mac, Home reviewed 500 synthetic
items including 50 documents and duplicate names in 228 ms. After
reopening, 500 changes required one download. After moving the first
batch to Trash, two further reviews each held all 500 items, including
a replacement at the same name. Neither fetched content. The four
reviews took 228–545 ms each and the service peaked at 302 MiB RSS.

Repeat with simulated size rejections and smaller revisions after restart.

```sh
HOME_RUNTIME="$out/kit/src/runtime" node --jitless tools/home-runtime/drive-load.cjs "$trial" --limits
```

Home held the entire batch until the second approval, copied 450 files
and recorded 50 pending exports. After restart, Home fetched just the
50 smaller revisions and cleared the list. Reviews took 233 and 567 ms
and peak RSS was 291 MiB. Both trials measure local processing of small
fixtures. They cannot predict provider latency, throughput or frame rate.

**Offline verification.** All trials used synthetic files and simulated
provider replies. The [service tests](../../../tools/home-runtime/home.test.cjs)
exercise the packaged `--jitless` entry point, external client file,
callback, cancelled exchange, expiry, renewal and account mismatch.
The isolated Qt trial intercepted browser launch, connected through the
loopback handler and exercised the export review. With the check interval
shortened for the trial, the owner enabled checks, saw a change, stopped
checks and inspected the pending list. The service tests separately verify
the real 15-minute interval.
[Chromium](../../../tools/home-runtime/browser.test.cjs) visited the local
callback and opened an exported document entry in the bundled web Files view
after confirmation. The same Plasma canvas stayed mounted across desktop
and narrow layouts. The browser could neither approve transfers nor read
the deferred list. A [paired client test](../../../tools/home-runtime/home.test.cjs)
used the TLS loopback endpoint to find the approved presentation, check
its compact Atlas details, tag it and find it by that tag after restart.
The owner refused transfer approval and deferred-list requests from the
paired client. These tests do not establish document fidelity in Office,
physical phone performance or interoperability with a real Google account.

## Reviewing changed copies

Open **Apps → Migrate** and check a previously imported folder or a
connected source. A changed source file shows the latest linked copy's
current Library folder, name and size. A move, rename or tag can explain
why the local item looks different. An older receipt without an original
parent cannot establish a move.

When the local file's contents have changed since import, the review
puts it first and asks to keep both versions. Confirming leaves the local
item untouched and creates a new Crux in the updates folder. The next
review follows that new copy. If the local item changes before a download
or while Home prepares the new copy, cancel and start a fresh review.
Already verified copies stay in Library. A missing upstream file never
authorizes a local deletion.

The [owner tests](../../../apps/home-desktop/garden-view/file-owner.test.cjs)
exercise a 270-file folder across inventory pages, a renamed Dropbox
source, a local move, tags, edits before and during download, restart and
byte-for-byte export of both versions. The edit uses the local API in an
isolated profile. Files currently edits notes directly. Folder checks
compare the last stored fingerprint with the current content manifest.
They do not reread every local original or prove that a backup is usable.

The [service tests](../../../tools/home-runtime/home.test.cjs) cover
duplicate Drive names and a paired client tagging the previous copy.
The [bundled browser test](../../../tools/home-runtime/browser.test.cjs)
checks that the incoming name stays private during review. After approval,
both 390 × 844 and 320 × 568 viewports show the two test files and
their locations together without cutting off the breadcrumb.
The Midnight scene remains mounted. Provider controls stay on the desktop.

To exercise a full page of changed files, use the same closed, generated
100,000-file fixture as the [Drive load trial](#drive-load-trial).

```sh
HOME_RUNTIME="$out/kit/src/runtime" node --jitless tools/home-runtime/drive-load.cjs "$trial" --changes
```

On a Mac with the packaged service, the initial review took 312 ms.
After restart, comparing 500 changed files took 2.42 seconds. The first
review response stayed below 8 KiB and requesting the last comparison
returned less than 2 KiB. Each comparison referred to its own Library
copy. No file downloaded before approval. All 500 updates then verified
as separate copies. Two further checks held all 500 after the first
folder went to Trash. Peak service RSS was 359 MiB. These are timings
for local processing of small simulated documents, excluding network
latency. The review timing excludes the subsequent copy.

## Reviewing a failed source check

On desktop open **Apps → Migrate → Check status** after a manual review
fails or stops unexpectedly. If the most recent review succeeded, use
**Source checks**. The status appears for a watched folder or connected
account with a recorded manual check.

| What happened | What to do |
| --- | --- |
| The watched folder went offline | Reconnect the original folder and choose **Review changes**. A replacement at the same path has a different identity. |
| Drive or Dropbox failed | Check the connection and available space. Reconnect the same account if needed, then choose **Review Google Drive** or **Review Dropbox**. |
| Home quit during a review | Reopen Home. For cloud sources, reconnect. Check the latest attempt and repeat the review. |
| Home could not save a status | Check disk space. A prior status may appear after restart. Review the source again. |

A successful review covers the folder or the current page. Use
**Transfer history** for actual copies and **Check local copies** to
verify the stored versions. The automatic change indicator is separate
from the manual review. A failed attempt does not grant transfer consent.

The [service tests](../../../tools/home-runtime/home.test.cjs) exit a
disposable Home process during a simulated Dropbox listing, reopen it,
check for an interruption and retry. They also exercise failed Drive and
Dropbox pages before and after a copy, check that retries use the same
cursor, switch accounts and read committed Files through the paired API.
The [Chromium trial](../../../tools/home-runtime/browser.test.cjs) keeps
both approved files visible at phone width during a failed source check.
The [owner tests](../../../apps/home-desktop/garden-view/file-owner.test.cjs)
exercise a missing folder, restart, recovery, retention and storage
errors. Live cloud accounts and physical device recovery remain unverified.

## Transfer history

Open **Apps → Migrate → Transfer history** on the desktop. Each receipt
summarizes one finished or stopped batch, even after disconnecting a
provider. The newest 100 remain available for the current Home and member.
**Save receipt** writes a version 1 JSON document containing `receipt`.
The local display uses the system clock. The JSON time is milliseconds
since the Unix epoch. The file contains counts and the type of source,
without filenames or account information.

| Count | What it means |
| --- | --- |
| Verified files and bytes | Files that passed read-back at the saved checkpoint. Excludes folders and temporary downloads. Bytes are logical file sizes before deduplication. |
| Converted | Verified documents exported into another format. Already included in verified files. |
| Local edits preserved | Verified separate copies whose linked originals had local content edits at review time. Older receipts omit this count. |
| Already copied | Previously imported versions skipped on this check. Their stored bytes were not reread. |
| Skipped after local removal | Incoming items held because of a local exclusion, including a folder in Trash. |
| Deferred exports | Documents deferred on **this page**. Reconnect and check Pending exports for the current outstanding list. |
| Unresolved exports and unverified files | Counts left when a transfer was stopped. A copy interrupted before its checkpoint can already appear in Library. Check it before retrying. |
| Hidden entries, empty folders and unavailable items | Separate observations about the source. A hidden directory counts as one skipped entry. Its contents were never inventoried. |

**Evidence.** The [desktop tests](../../../apps/home-desktop/garden-view/file-owner.test.cjs)
interrupt the SQLite transaction while retiring a transfer, reopen Home
and verify that replay leaves one receipt and one copy. They also check
owner separation, retention, cancellation and refusal to overwrite an
export. [Chromium](../../../tools/home-runtime/browser.test.cjs) drops a
file into the bundled web client and the owner sees the verified byte
count. HTTP and paired clients cannot read the history. The Qt trial
used simulated accounts and a temporary JSON destination. The system
save picker still needs a hands-on check.

In a repeat of the [Drive load trial](#drive-load-trial) with receipt
assertions, 450 files verified and 50 conversions were deferred. The
second batch verified 50 smaller revisions after restart. Peak service
RSS was 292 MiB. The ordinary trial peaked at 304 MiB and verified that
two 500-item exclusion receipts caused no additional downloads. These
are separate local measurements with generated files.

## Checking local copies offline

In **Apps → Migrate → Transfer history**, open a folder check or a
connected Drive or Dropbox receipt and choose **Check local copies**.
You can disconnect first. The selected receipt identifies the source.
The check covers **all linked versions** on this Home for the current
member, including prior updates. One-time imports, web drops and older
receipts without a source binding have no check button.

| Result | What it means |
| --- | --- |
| Source files and versions found | Distinct source objects and their linked copies. Multiple updates can belong to one source file. |
| Match original | The current file can be read and its bytes match the imported version. |
| Edited locally | The current file passed an integrity check and differs from the imported version. |
| Outside Library or in Trash | The link exists but the copy is outside the visible tree. Its bytes were skipped. |
| Unreadable | The file, content manifest or stored bytes failed verification. Keep the source and check a separate backup. |
| Missing links | A saved receipt counted more verified files than the number of remaining links for that batch. This comparison is limited to retained receipts. |
| Pending exports | The current local record of provider documents requiring separate attention. |
| Stopped batches | Retained transfers stopped early, even if a later attempt succeeded. |
| Skipped or unavailable on last check | Observations from the latest saved batch for this source. A notice indicates if more pages remained. |

**Stop check** discards a partial count. A new check starts from the
beginning. A source outage or a failed check before a batch settles can
leave no receipt. The local check cannot find unseen cloud items, prove
that a provider is current or show that an independent backup will open.

**Evidence.** The [owner tests](../../../apps/home-desktop/garden-view/file-owner.test.cjs)
copied a closed profile to another directory, disconnected its source,
verified the restore, then detected a damaged packed file and a missing
streamed file without repairing either. Two folders with the same name
and content stayed separate. A removed link produced a deficit only for
its own batch. The [service tests](../../../tools/home-runtime/home.test.cjs)
stopped a check through the Qt pipe and repeated it successfully. Atlas
and browser reads continued during verification. Browser and paired
clients could not initiate a check. The [bundled browser](../../../tools/home-runtime/browser.test.cjs)
still displayed both approved versions without exposing the check.

On a Mac with the [100,000-file fixture](#drive-load-trial), the
`--changes` trial checked 1,000 small versions of 500 simulated Drive
files in 2.78 seconds. Peak service RSS over the trial was 367 MiB.
After the first folder went to Trash the next check skipped those 500
versions and verified the remaining 500. The `--limits` run reported
50 pending exports and then zero after recovery. Each report was under
1 KiB. Large media requires reading every visible byte. These local
timings do not predict performance on a household media library.

For a large-file run, the [streaming check](../../../tools/home-runtime/local-check-load.cjs)
creates a 2 GiB synthetic file alongside a temporary copy of the closed
fixture. Allow room for both the input and the stored copy.

```sh
HOME_RUNTIME="$out/kit/src/runtime" node --jitless tools/home-runtime/local-check-load.cjs "$trial"
```

The script moves its generated input before verification. It stops
the first check during the read and restarts from the beginning. In one
Mac run, the check finished in 1.32 seconds and the bundled web client's
paged shelf request returned three items in 7 ms during the read. Peak
service RSS was 190 MiB. This zero-filled file was just written and
likely cached. The test exercises streaming, cancellation and a concurrent
read. It does not measure cold disk throughput or media playback.

A separate diagnostic using the full `/api/files` endpoint returned
101,025 rows in 736 ms with peak RSS of 449 MiB. Keep the bundled web app
on `/api/shelf` and use paged requests for new clients. These measurements
came from separate processes under different loads.

## Reviewing individual copies

After **Check local copies**, choose **Review unreadable copies**,
**Review local edits** or **View matching copies**. Only groups with
results appear. Use **Previous** and **Next** to inspect a filename and
its containing folder. **Show in Library** selects that exact copy
without opening the file. Check a separate backup before deciding what
to do about an unreadable file. Nothing is repaired or deleted.

A new check replaces the previous results. If the Library changes,
reopen Transfer history and check again. Files held outside Library and
missing links have counts only. The detailed review stays on the desktop
that owns the import. The bundled web app and paired devices can still
browse committed Library files with their normal permissions.

The [desktop journey](../../../apps/home-desktop/navigation/HomeJourney.h)
checks the second of three same-name versions. The
[owner tests](../../../apps/home-desktop/garden-view/file-owner.test.cjs)
exercise a relocated backup with two damaged files, an absent content
head, a hidden parent, a lost link, edited bytes, stale results and an
offline source. The [Drive fixture](../../../tools/home-runtime/drive-load.cjs)
requests the last matching copy and verifies that its ID appears on the
returned Files page even beyond the first 96 items.

For the many-file test, allow space for 100,000 small files, the
temporary Home profile and its indexes. This run creates its own source
and profile, then removes both. The timer starts after generation.
Both trials issue six sequential paged web requests after the commit
and six more during the repeated check. Each series reports the first
request and the median and maximum of the next five. The timing includes
loopback transport and the Home service, excluding browser rendering.

```sh
HOME_RUNTIME="$out/kit/src/runtime" node --jitless tools/home-runtime/local-check-load.cjs --many
```

The packaged Mac service imported a new folder of 100,000 generated
64-byte files in 1,000 subfolders. Startup, review and copy took
748.5 seconds. With the source moved away, the test stopped an initial check,
then verified all 100,000 versions in 192.3 seconds. The paged web request
during verification took 360 ms. Fetching the last result by index took
1 ms and returned 198 bytes. The service found its ID on the correct
Files page. Peak RSS over the run was 306 MiB. This measures small files on
one Mac alongside other builds. It does not predict media throughput
or UI frame rate.

On the Mac alongside other builds, the latest run imported 100,000 generated
documents in 1034.2 seconds, checked them offline in 211.5 seconds and reached
280 MiB peak RSS. The final result took 1 ms to fetch and fit in
198 bytes. Times below are for the paged web client endpoint.

| Fixture | After commit | During verification |
| --- | --- | --- |
| 100,000 new documents | 8 ms first, 1 ms median and 2 ms max for the next five | 425 ms first, 275 ms median and 325 ms max for the next five |
| 2 GiB file added to an existing 100K fixture | 5 ms first, 1 ms median and 1 ms max for the next five | 4 ms first, 2 ms median and 2 ms max for the next five |

Each series begins after the preceding operation returns or verification
signals its file count. Initializing the verification index happens before
that signal. These timings exclude that interval.

## Before trusting a complete cloud exit

1. **Account for every item.** Add a persistent reconciliation of copied, shared, excluded and failed items beyond the review counts. Preserve sidecars, albums, capture dates, time zones, audio tags, playlists and recording relationships where the source provides them. Embedded tags survive byte-preserving copy. Provider-wide reconciliation and embedded tag indexing remain open.
2. **Handle provider exports.** Current checks used downloaded, extracted folders. Test real Takeout, iCloud and OneDrive exports, cloud-only placeholders, split archives, native online documents, links, inaccessible entries and duplicate exports. Keep cloud accounts and originals intact. Current folder review skips hidden entries, omits empty folders and can stop on ambiguous names, links or unsupported paths. Filesystem permissions and extended attributes are outside the copy.
3. **Prove recovery.** Verify backups by restoring to a different disk. Repeat with full disks, real power interruption, removable drives, failed media, old profiles, and interrupted long files. The tests cover simulated disk-full checkpoints, process termination, retry, changed sources and corrupt stored bytes. They do not establish power-loss safety.
4. **Test the capacity ladder.** Exercise the release test column on modest hardware. Measure time to first usable batch, cold search, first browser load, memory, frame pacing, queue delay, reimport and Trash growth. Keep client pages bounded. Repeat chunk recovery and concurrent Note edits at each size.
5. **Validate the coverage claim.** With explicit opt-in, measure whole-account counts, sizes, largest items and import outcomes, including attempts that hit a limit. Count households that can import everything they chose. Do not claim 95% coverage from these trials.
