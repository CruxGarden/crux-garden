# Can Home hold a personal media library?

**Desktop engineering report · December 18, 2026 · Apple M3 Pro · APFS**

**Ready for supervised imports from local folders. Keep the original library.** We verified complete copies of photos, video, audio and documents. We have yet to demonstrate that a household can move a multi-terabyte cloud account into Home, recover from a drive failure and safely retire the source.

## Recommended capacity

Count original files separately from folders, Trash, metadata and versions. A person with 100,000 photos may also have 100,000 sidecars. The user should select their whole library once. Home should split it into resumable jobs automatically.

| Measure | Current desktop guard | Next release test | Long-term design target |
|---|---|---|---|
| Inventory | 250,000 entries including folders, Files root and Trash | 200,000 files plus 25,000 folders and 25,000 other entries including the root | 1 million live files plus separate headroom for folders, history and Trash |
| Total original bytes | Constrained by disk space | 2 TB across successive imports | 12 TB minimum tested collection, larger where disk space permits |
| One selection | 1 TiB per job, or up to 500 individually picked files within that byte limit | A full 1 TiB folder, including a very wide directory | One selection spanning the collection, checkpointed in smaller jobs |
| Single file | 256 GiB allowed | Verify 4, 32, 128 and 256 GiB, plus clean rejection above the limit | At least 256 GiB, with restart within long files |

These are test goals. The large-file ceiling is a validation rule. The largest file tested so far was 4.45 GB. A previous million-record index exercise did not ingest a million files.

### Why those numbers

A [study of 348 collections](https://arxiv.org/pdf/2402.06421) reported roughly 45,000–85,000 files in typical personal collections. Only 39 collections were classified as personal. That sample cannot establish the 95th percentile for modern cloud accounts. [Apple offers up to 12 TB](https://support.apple.com/en-us/108047), [OneDrive supports 250 GB files](https://support.microsoft.com/en-us/onedrive/restrictions-and-limitations-in-onedrive-and-sharepoint), and [Google Drive allows some files up to 5 TB](https://support.google.com/drive/answer/37603?hl=en). These limits help size stress tests. They say little about typical usage.

An illustrative household with 120,000 photos at 4 MB, 8,000 video clips at 150 MB, 10,000 audio files at 20 MB and 40,000 documents at 1 MB has **178,000 originals totaling 1.92 TB**. A sidecar for every photo would put that household above the current entry limit. An external drive, a home server or several source accounts make much larger collections plausible.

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

Home allows browsing, navigation, search and previews of the existing library. It keeps one writer and holds back new items until pause, failure or completion. Other edits are refused during the transfer. The owner handles readers between file operations and while streaming. Pause finishes the current item. An interrupted large file starts again from its beginning.

| During transfer | Atlas p95 | Files p95 | Browser p95 |
|---|---:|---:|---:|
| Local Mac sample | 6.2 ms | 6.6 ms | 8.2 ms |
| 100,000 existing files plus mixed media | 15.8 ms | 16.9 ms | 15.3 ms |

Each p95 covers completed requests during the active phase. The harness requested a branch, a shelf and an HTTP read repeatedly, waiting 25 ms between requests per client. The large-library browser check polled the existing revision. Initial browser load still requests a complete snapshot. The timings cover API latency. They exclude rendering. A few requests were slower, including a 140 ms browser request during review. A repro with a large video initially stalled Atlas for 283 ms. Moving the streamed integrity check ahead of the graph transaction reduced the worst observed Atlas wait in the follow-up generated-media run to 17.5 ms. Measure the actual UI under sustained load on lower-end hardware.

## Before trusting a complete cloud exit

1. **Account for every item.** Show estimated additional disk space and a reconciliation of copied, shared, excluded and failed items. Preserve sidecars, albums, capture dates, time zones, audio tags, playlists and recording relationships where the source provides them. Embedded tags survive byte-preserving copy. Organizing them automatically is still future work.
2. **Handle provider exports.** Current checks used downloaded, extracted folders. Test real Takeout, iCloud and OneDrive exports, cloud-only placeholders, split archives, native online documents, links, inaccessible entries and duplicate exports. Keep cloud accounts and originals intact. Current folder review skips hidden entries, omits empty folders and can stop on ambiguous names, links or unsupported paths. Filesystem permissions and extended attributes are outside the copy.
3. **Prove recovery.** Verify backups by restoring to a different disk. Repeat with full disks, real power interruption, removable drives, failed media, old profiles, and interrupted long files. The tests cover simulated disk-full checkpoints, process termination, retry, changed sources and corrupt stored bytes. They do not establish power-loss safety.
4. **Test the capacity ladder.** Exercise the release test column on modest hardware. Measure time to first usable batch, cold search, first browser load, memory, frame pacing, queue delay, reimport and Trash growth. Keep client pages bounded. Make long copies resumable by chunk and let safe unrelated edits proceed.
5. **Validate the coverage claim.** With explicit opt-in, measure whole-account counts, sizes, largest items and import outcomes, including attempts that hit a limit. Count households that can import everything they chose. Do not claim 95% coverage from these trials.
