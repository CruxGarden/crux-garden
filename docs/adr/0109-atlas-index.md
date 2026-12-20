# 0109 · Reuse the Home owner's Atlas index

Accepted on the Home development branch, December 19, 2026.

## Context

The Qt client only needs the visible neighborhood. The local owner used to rebuild a temporary index of the entire accessible tree at each startup. At millions of records even returning four Home children could take seconds. Repeated startup work makes large libraries hard to use on modest computers.

## Decision

Keep the disposable index in the same private SQLite file as the source graph for paged libraries. Continue to use the temporary projection for small libraries. The authorized graph remains authoritative. The client receives bounded pages. Its query hits, pane positions and in-flight transfer state are never part of the shared index.

- A reusable index must match the schema version, owner, Home and built-in routes. Validate the table set and source write triggers before reuse. A change to permissions, membership rules or the shape of a projection requires checking the invalidation rules and changing the cache version as appropriate.
- SQLite writes to Cruxes and Dimensions invalidate the completion record in the source transaction. Only the exclusive owner can mark an index complete after construction or a supported update. Discard ambiguous changes. Rebuild before serving that projection again. Check current access for every request, including paired access.
- During imports readers see the pre-transfer membership. Check each committed addition against the owner and the earlier authorized parent chain before updating counts. Unsupported changes, including mixed edits that cannot be proved safe, require rebuilding.
- Advance title indexing in bounded slices. Store each cursor advance with the corresponding entries in one statement. Until complete, report indexing progress for dependent searches. Other navigation can proceed. Keep separate temporary hit lists for each pane when a query needs full results.
- Back up the closed profile as a unit. The derived index contains sensitive names, relationships and search data. Keep it local and apply the same storage and deletion policy as the graph. Invalidation is a correctness mechanism and does not erase SQLite pages.

## December 19 amendment

When there is no reusable projection, open Home first. The owner can resolve direct children of authorized built-in destinations using installed placement and current membership. Reject ambiguous parents and omit foreign or deleted rows. Continue using the frozen projection during imports. Build the full projection on demand before exposing any indexed branch or query. Only the private service pipe signals when this longer operation starts and ends.

For an unscoped, unanchored first page of a plain title or original-file type, Qt can request rows before the exact count. The first 25 ordered matches establish 24 visible rows and the availability of Next. As the title cursor advances it cannot insert a match ahead of these rows. Wait for completion before reporting an empty or short page. Discard stale counts on revision, query or pane changes. Preserve full results for Files and complex filters.

### Servicing shell navigation during a rebuild

The original implementation used one connection in the exclusive owner. [ADR 0110](0110-atlas-preparation.md) moves large cold builds in the installed service to a temporary connection inside the same owner. For a large projection, walk at most 4,096 source rows at a time in rowid order. Between statements, let the private Qt pipe request the built-in Home, Apps or Library route through the existing navigation and live membership checks. Bound pending reads, admit no Crux targets or mutations, and disable this path during a frozen transfer. Tagged replies can arrive before the original request.

On the interactive pipe, start with 128 source rows. Double the next batch below 14 ms and halve it above 45 ms, staying between 128 and 4,096. Measure only the source lookup and membership insert. A slow shell request should not shrink the next batch. Other large builds keep the 4,096 limit.

When retiring a stale projection, clear the seal before yielding. Service shell reads between drops, including the six known node indexes after checking that each belongs to the node table. Existing membership checks use source rows. Interruption during removal must leave the projection unusable. A single SQLite statement can still block a request. Track the [worst shell response](../projects/home/import-readiness.md#cold-rebuild-with-live-shell-requests) as well as the complete branch time.

Keep the uniqueness check, reachability pruning and completion record. Intermediate rows are private working data. An interruption before publication leaves the projection unsealed. A restart must build it again from current permissions. A separate graph writer or independent authorization cache would complicate this guarantee.

### December 20 · Build indexes at the first operation that needs them

Collect membership in source order. Bulk-sort unique IDs and parents before walking the tree from Home. After removing unreachable rows, build the suffix and ordered original-file indexes. Growth rows cannot be originals. Check for all six node indexes, including both date indexes, before accepting a seal. The resulting tables use the same format as before. A complete existing projection stays usable.

Target a 4 MiB SQLite page cache on the private preparation connection only. This also reduces temporary sorter memory during bulk creation. Leave the interactive connection unchanged. The target does not cap process memory.

The [paired trials](../projects/home/import-readiness.md#bulk-membership-indexes) showed most of the benefit came from deferring parent writes. Computing dense batch endpoints in JavaScript offered little gain and needed extra logic for gaps and the signed 64-bit endpoints. Retain the source-row bounds even when a whole batch produces no members.

### Short reads during navigation

A built-in destination with more than 256 candidate children can try the next 128 Crux IDs in display order. Apply the usual placement, access and snapshot rules inside that range. Return the four cards only after finding a fifth eligible row or exhausting all IDs. If the prefix has fewer than five eligible rows, retain them and try the next 2,048 IDs. If that still leaves the page unresolved, fall back to the parent lookup with the original cursor. This avoids another persistent index and keeps the order identical for cold and indexed reads.

For global first pages with an outstanding total, let Qt request one count step at a time. The owner holds at most one cursor per pane and checks the revision on every request. Each step advances title preparation or counts up to 8,192 initial hits, then 32,768 per step over at most 131,072 sequence IDs. Bind the FTS rowid bounds as integers. With REAL bounds SQLite returned the same results but repeatedly traversed the posting list in the scale probe. Only completed counts enter the revision cache. Discard partial counts on projection changes. No count request can supply a running total or return matching rows.

While a count is pending, retain the first and last sequence numbers of the displayed page privately per pane. An adjacent page for the same normalized query can seek from either boundary. Forward needs a lookahead match and Previous already knows the following page exists. If the title index has not yet supplied enough matches, keep indexing before declaring the last page. Display the actual range without a total until the final count arrives. Drop boundaries on a different search or projection change. No sequence number crosses the pipe.

Anchored return and nonadjacent jumps still need a settled total. Separating the total adds round trips. Measure interaction during that interval as well as time to the exact result.

### Title and original file type

Extend early pages to an unscoped literal title of at least three characters combined only with a type that requires an original file. Walk title hits in rowid order and join each to the current authorized projection before applying the limit. Require the same matching rows and sequence bounds for both directions, totals and anchor lookup. The count can use a narrower index. Keep scoped results in the pane’s own hit list. Extra fields, short titles and folder or Note searches retain the general query path.

For an anchored Files return, an arbitrary page jump or any read requiring a complete answer, first make sure the owner has populated the full hit list for this query. An intervening Atlas request may have replaced that list. Its positions already give the shelf order because these matches exclude system entries and versions. Look up anchors by identity and read only the requested positions. Keep the separate Files ordering step for sorted and customized shelves.

### December 20 · Early Files pages for title and type

For an unanchored desktop read in default order, reuse the authorized Atlas window query with a separate owner-only cursor for Files. Its 96 results and single lookahead are independent of the 24 results in each Atlas pane. Only request IDs since Files already resolves ancestors and metadata. Keep the stable order and the same integer FTS bounds as Atlas. The extra match allows Next during counting. Discard cursors on invalidation. Stop work when the client stops asking.

Both Atlas panes and Files can share a completed count for the same authorized query. Give Files its own partial count and page position. Do not overwrite either pane’s complete hit table to show an early page. Read the exact count through the existing revision-checked shelf request. Retain the full query for scoped, sorted and customized results, anchors, exports and writes. See [the comparison](../projects/home/import-readiness.md#files-title-and-type-timing).

## Sparse title and extension searches

Use the same [search plan](../../apps/home-desktop/garden-view/library-search.cjs) in the paged Atlas query and the owner that fills Files hit tables. For an original type with a suffix and a literal title of at least three characters, intersect the two quoted phrases in FTS5 when the dot and extension form a trigram. Keep the final escaped suffix comparison for page and anchor reads. A title like `lake.csv.txt` must never match `lake type:csv`. Preserve the file role, membership, scope and sequence order throughout.

Probe at most 65 entries in the authorized suffix index. An empty probe rules out the query. Up to 64 matches can use individual rowid lookups, or one bounded rowid range when their sequence span is below 16,384. One request also suffices to count these results. These limits choose a plan and never truncate an answer. No new persisted index is required.

For common extensions, a complete persistent title index can reject a global search before reading the whole phrase. On a quick first page without an anchor, intersect the last three Unicode characters of the title phrase with the last three of the dotted extension, each quoted literally. Skip this when either trigram is unavailable or the two full terms are already trigrams. An empty intersection proves the count is zero. A shared pair of trigrams proves nothing about eligibility. Run the full paged query for every possible hit and whenever preparation is incomplete. Reuse the normal revision cache and invalidation rules.

For exact stepped counts, join the authorized title positions to the existing partial index on original sequence or suffix. Match the entire dotted extension with the same expression as the suffix index, including the extra character that distinguishes an overlong suffix. The index excludes versions and non-originals. Keep the role predicates, literal phrases, integer bounds and per-pane cursor. Compare ordered IDs against the general query in the [owner tests](../../apps/home-desktop/garden-view/file-owner.test.cjs). These [search changes](../projects/home/import-readiness.md#title-and-type-counts) require no new cache format.

For more common one-character extensions, the dot and suffix are too short for FTS5. In a large persistent Atlas, a forward quick page can stop between ranges of 131,072 sequence numbers. Check elapsed time after each statement and yield at 10 ms or four ranges, whichever comes first. A single statement can run longer. Save only a partial page and the last searched sequence for each pane. Return progress until a complete page with lookahead or the true end is available. A replacement query discards the partial page. A revision change or the end of a private session clears both. Anchor restoration, scoped queries and full Files results still use their own complete ordering. See the [owner and Qt trials](../projects/home/import-readiness.md#sparse-title-and-extension-searches).

## December 20 · Calendar pages

Keep dates as millisecond timestamps in the authorized projection. Parse each local midnight when compiling the query. Divide the authorized projection into blocks of 4,096 sequence positions. Store the observed minimum, maximum and count of fixed timestamps, excluding versions. When a block spans more than 366 days, split its fixed dates once at the midpoint and record those same three values separately for each nonempty half. This threshold only controls the work spent on summaries. It does not define a calendar year. Build summaries after pruning. On append, recompute the partial tail and new blocks. After deleting leaves, recompute the affected blocks from surviving rows. Store the current Crux update time only for rows missing a fixed timestamp. Index those live rows in sequence order. The exclusive owner's temporary trigger refreshes their times inside the transaction that edits a Crux, including a Note edited during an import. Recreate the trigger on every open. The durable membership and source guards still invalidate the seal independently. The changed cache key requires one rebuild.

For a global date interval, each half contributes zero if disjoint or its count if fully covered. If either half overlaps only partly, ignore both subtotals and count fixed timestamps within the block once. Always count the live dates separately. Neither physical gaps nor versions contribute hits.

For each of up to eight intervals per projection, keep cumulative match counts for nonempty blocks. Discard them on search invalidation and on leaving private navigation. Avoid copying matching identities into a second result set. Fetch one block first, then up to 16 per statement. An incremental request yields after 524,288 positions or when a batch ends at least eight milliseconds after starting the request. The time check allows an individual statement to run longer. Continue pending Qt searches on a later event loop turn after checking current query, scope and outstanding requests. Retain the initial typing delay.

To restore an anchor, check its identity and match again, then add the cumulative number of earlier matches to its position within its own block. Fetch only blocks intersecting the requested page. Translate Files positions by the number of *matching* built-ins in the initial prefix. This allows both panes and the ordinary Files shelf to share a scan even when their page sizes differ.

Page and count in separate requests. A date scan can advance past the last indexed title. Retain the same cancellation and partial-page rules as [sparse searches](#sparse-title-and-extension-searches). Scoped results, date filters combined with other fields and customized shelves retain full filtering and ordering.

A full timestamp index cost about 16 MiB per million entries in the [trial](../projects/home/import-readiness.md#global-modification-dates). It also orders entries by date, while Atlas needs stable projection order. The [mixed archive trials](../projects/home/import-readiness.md#mixed-archive-dates) show where block summaries help and where they still require a scan. Continuous date distributions can still overlap portions of every block. The second range helps when two distinct generations of files are interleaved.

### Continuous dates in projection order

Use a partial covering index on integer block number `((seq-1)/4096)` and `modified` for fixed, non-versioned dates. For a partially overlapping block, seek to the inclusive lower and exclusive upper timestamps as available. Use this only for counts. Materialize and rank hits in the existing sequence order. Keep the two-interval shortcut, the live fallback index and the same revision and scope checks. SQLite maintains the extra index inside the existing transactions.

This costs [about 18 MiB per million entries](../projects/home/import-readiness.md#files-shelf-timing). On a continuous distribution the owner can now prove an empty day without fetching every row. Format 6 requires the index before resuming a sealed projection. Rebuild older projections through the existing owner worker. No personal file, permission or timestamp migration is involved.

### Desktop Files during a calendar count

Unanchored Qt reads can request early rows in the default order. Count enough matches for the requested offset, 96 items, one more match and the matching system prefix. Until the scan finishes the reply omits the total. The extra match makes Next safe. Never cache a partially counted shelf as complete. Anchors, other clients, customized ordering and write replies still require the full answer.

Qt sends numbered count requests on the existing private pipe, separately from the foreground Files command. Each step requires the current owner revision and a date-only filter. It can only use an already opened projection. Changing the filter or page abandons the previous request. Pause while hidden, reviewing a recovered draft or waiting for a foreground reply. Update just the pager when the answer arrives. A count response must never acknowledge an edit or consume the pending draft slot.

In [continuous archives](../projects/home/import-readiness.md#files-before-atlas) a single 16-block statement could monopolize the owner for more than 30 ms on a fresh copy. Incremental reads now start with four blocks after the first single-block lookup. Halve the next batch above four milliseconds and double it below two, between one and sixteen blocks. Keep the existing request budget. This changes neither the stored projection nor the order or precision of results.

## Trade-offs

This spends disk space to avoid repeated CPU and I/O. Building an index still blocks dependent operations. UUID sorting and whole-table checks can delay even independent reads. Measure these separately from reopening and title indexing. A second database would complicate transactional invalidation and recovery. Loading everything into each client would scale memory and network cost with the library.

See [Home storage](0105-home-storage.md) and [scale tests](../projects/home/import-readiness.md#persistent-atlas-indexes).
