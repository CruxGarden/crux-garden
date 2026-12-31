# 0115 · Home locations and views

**December 29 · Desktop and TV design.** Home is the root. Its destinations are Library, Apps, Gyro, Mood and Settings. Atlas navigates them. The [Home guide](../../apps/home-desktop/README.md#local-atlas-addresses) describes the controls.

## What Atlas can reach

A fresh Home has 16 visible built-in locations. The [Home service](../../apps/home-desktop/garden-view/home-graph.cjs) creates their Cruxes and memberships in the profile database. The installed catalog defines the built-in roles, names and expected parents. The [hierarchy test](../../tools/home-runtime/home.test.cjs) checks each visible identity against those records, restarts the service, and resolves the addresses and child lists through the Atlas API.

```text
Home
├── Library
│   └── Folders, files, notes and saved Builder projects
├── Apps
│   ├── Photos, Music, Films, Calendar, Games and Books
│   ├── Smart Home, Migrate, Builder and Connect
│   └── Shortcuts to Library apps
├── Gyro
├── Mood
└── Settings
```

The user content and shortcuts in this diagram appear as people add them. Each named tool under Apps is a direct child. Atlas itself is the navigator. Files is a way to manage Library content. Neither adds a second root.

For design review, ask whether a person should be able to return to an item by its own address. A saved app has one addressable identity. A page inside the running app, the current counter, a dialog and the selected view belong to that experience. They have no independent Atlas address. Some identities are deliberately private. For example, [Gyro conversations](../../apps/home-desktop/garden-view/gyro-topics.cjs) have Crux IDs. The general hierarchy and search omit those conversations. Open them through Gyro history.

## Location

The [local owner](../../apps/home-desktop/garden-view/atlas-pages.cjs) supplies the reachable items and relationships for a profile. [Navigation](../../apps/home-desktop/navigation/GardenNavigation.h) formats Home as `/garden/<homeId>`. A child has the address `/garden/<gardenId>/crux/<cruxId>`. The first ID names the immediate containing Garden, including when the child is itself a folder. Each path component uses an API identity. The Home root has no second component.

Context is optional. Write parameters in Gate, Graft, Growth order. Accept any order once per key. All values are Crux IDs. Omit unused parameters.

| Dimension | Question | Rule |
| --- | --- | --- |
| Garden | What is here? | The placement links the container to its child. |
| Gate | Where did this come from? | An entry can use the inverse placement or an explicit origin of the addressed item. Multiple origins can exist. |
| Graft | What else is related? | The named item must be directly linked by a Graft in either direction. |
| Growth | Which version? | The original stays in the path. The selected snapshot must belong to it. |

Check the parent and every requested relationship against the authorized projection at the same revision before moving. Reject missing, malformed, repeated, unknown and unrelated values. A link supplies no permissions. Current Home file placements have one parent. Reuse the inverse of that relationship for Up. Do not write a reciprocal relationship just to show a breadcrumb. The owner can also ask the shell to choose between ambiguous locations. Never select a parent by title.

## Presentation

Easy Mode shows the container and item names. Nerd Mode shows the URL alone in the same location control. Changing mode or switching between Browse, Graph and Meta leaves the selected identity and visit history intact. Private Atlas keeps addresses off the screen and clipboard. Up follows placement. Back follows visits. A direct link works without a prior visit. A rename changes the label, while moving to another folder changes the URL.

Atlas reuses the authorized, paged neighborhood for Browse. Graph offers two or three dimensions. Meta reads one authorized detail. The existing file organizer handles edits and returns to the same Atlas visit. Application commands still use installation-owned identities. A user-created item named Settings cannot launch Settings. Clients can display an address without registering it as a public URL. Inter-Home links and OS-level URL dispatch are separate work.

### Personal apps

A Builder App has one Library membership. **Add to Apps** asks the local owner to create a `graft` dimension of kind `builder-app` from the installed Apps Crux to that project. The address through Apps is `/garden/<parentId>/crux/<projectId>?graft=<appsId>`. Up follows the Library parent. Back follows the visit. **Remove from Apps** retires only the dedicated Graft. The app keeps its ID and content history.

The shelf requests titles and IDs for a bounded set, with overflow in Atlas. A launch checks the active link and live project in the current profile. A name, a different Graft or a Connect message cannot install a shortcut. App pages describe local controls. Playing never mutates the design or gives it access to Home services.

### Web views

The [web navigator](../../apps/home-web/src/Atlas.tsx) offers Graph, Orbit, Browse and Meta in a Garden. Orbit turns with the arrow keys, swipe or buttons. Browse offers Grid and List. Opening an individual item from either view shows Meta. Up follows the actual parent even after entering through Apps. Back restores the previous group and looks up the front item by ID. When exploring an Atlas branch, the breadcrumb and sidebar read the same authorized response. A search remains a temporary view. The browser keeps view choices in memory.

A note’s **Meta** view groups marked Growth Cruxes under **Versions**. Each saved version opens its metadata at the original note’s address with the selected Growth ID. **View current** returns to that note without the Growth ID. **Back** retraces the visit, preserving the group of versions. The Atlas response contains no saved note text. Comparison is a separate revision-bound request to Home. The local browser and [explicitly authorized phones](0106-home-pairing.md#saved-note-versions) display names for note links while comparing. The restore operation reads the original Growth content, preserving link targets even if their names change.

### Navigation surfaces

Use the name of the object or action in the interface. Notes, folders, apps and versions keep the same owner identities and checks. Show the full address only on request. A visible Gate or Graft can supply a linked address for that neighbor. An ordinary placement and an unrelated version cannot. The Apps shortcut remains a separate, validated relationship.

Animate the outgoing and incoming content in a shared route surface. Keep the scene mounted. Changes to a selection, timer, filter text or carousel position stay within the current view. A permission loss clears affected content immediately. Respect reduced motion and keep every icon control named for accessibility.

### Locations on paired clients

An authenticated client can request `place=1` with its normal Atlas neighborhood read. The owner resolves the current identity, parent, version and any Apps shortcut against the visible projection. A stale Apps link is unavailable. Back and Library remain explicit exits. Never retry the visit as an ordinary item, discard the remaining context, or offer playback. Switching between Graph and Meta preserves the location. Address display and copying are explicit actions. Copy only the path supplied by Home. A browser session URL can include an access token.

**Find in Atlas** and **Add link** use the same authenticated lookup. Each page carries at most six results with their current names, icons by type, and up to three nearby folder names from the same visible projection as Meta. No note body or filesystem path is needed. Find visits the selected identity. Add link attaches a reference to the draft. The Files filter remains independent.

For a selection in Find, a pasted local path or a contextual note link, send the entire path as one encoded `address` parameter with `place=1`. The owner resolves the path and projects the same authorized Crux in one read. Only a response with `place.exact` confirms the visit. A stale explicit address fails even if the base Crux is still accessible. Visits retain the path through Back and Forward and resolve it again each time. Only an Apps Graft earns the Via Apps label. Opening any address stops at navigation and requires a separate action to run a tool.

Selecting a tag in Meta opens a temporary graph centered on the tag. The results use the same authorized Files query and groups of six as other filtered graphs. A page for a previous filter cannot supply neighbors for a new tag. Choosing a match opens the real Crux. Back restores the visit. Selecting the same tag within Files keeps the list. Neither action writes a Crux or changes a placement.

**Show in folder** reads the unfiltered Files page for the parent with the complete local address encoded as `reveal`. In the same read, Home checks the address, parent and current file identity, locates the page through its existing authorized anchor lookup and returns the selected ID in `shelf.revealed`. The folder is the focus. The selected row is a temporary indication and confers no new permissions. A version, stale placement or missing result cannot fall back to page one. Back and Forward remember the address in memory and ask Home again. Ordinary paging and filtering clear the indication.

For a local App visible in Library the owner projects the current page labels and closed set of controls. The compact response and web client share that model. A client never receives a command channel or a filesystem path through this projection. Desktop Home owns shortcut writes. See [collaboration](0117-atlas-collaboration.md) for visitor permissions.

## One location across views

Home is the initial Crux. Graph and Meta are available at any real location. A Garden also offers Browse (grid or list) and Orbit (a carousel of up to five items from the current page). The static Classic mood keeps Browse and omits Orbit. All views use the same authorized neighborhood. Moving the camera, changing density and turning the orbit are local presentation changes. Only a visit changes location history. Opening a leaf from Orbit or Browse brings its Meta view forward. Back re-reads the authorized page and restores the view. Orbit finds the front item by Crux ID, falling back to the first available item if it disappeared. Never store a carousel index as a route. Draw detailed forms for a bounded set near the focus. Retain a label and ordinary selection controls so understanding a shape is optional.

Builder saves a typed Library item. Its kind selects a built-in editor and preview. Returning through Atlas or editing that item preserves its identity. The local owner can [invite a collaborator and confirm a snapshot](0117-atlas-collaboration.md) to update that same Crux. Keeping a copy from Connect creates a new item in the accepting owner's Library. A visitor cannot specify a destination ID or overwrite the original.

### Tools in Atlas

In the local browser and on paired phones, a location with a Home-assigned tool role can offer an explicit action to open the existing Calendar, Smart Home, Connect, device or appearance controls. Opening a link only navigates. A user-created note with the same name has no tool role.

**Gyro** can enter an existing timer or Smart Home request after an explicit choice. It uses the grant and confirmation for the selected area. An Atlas visit never starts listening, submits a command or exposes a conversation.

**Photos, Music, Films and Books** offer a Library view of existing originals. The owner applies the same extension lists used by desktop to the authorized, paged results. A filter such as `media:photos` belongs to view history. Selecting a result opens its usual file identity and requires the usual preview access. Searching within a category keeps its filter until the user clears it or leaves. Back restores the category and search.

**Migrate** in the local browser leads to Library. Choosing files uses the same confirmation, revision and limits as dropping files into a folder. Merely following a link never starts an import or opens a file picker. The Home computer retains cloud account setup and game launch. On phones, Migrate points to Library and Builder leads to Apps where saved shortcuts can run.

The personal Home browser offers a local App editor. The owner can separately delegate personal app authoring and shortcut changes to a paired phone with edit access. File and note grants alone leave Builder off. Preview returns the same validated pages as the player without changing Library. Home validates the closed page format, authorizes the current Library project and checks the revision on each write. It checks the phone grant again before committing a queued change or returning data. Revocation leaves the saved app and its existing player available. Removing a shortcut while visiting through it clears the Graft context and retains the same underlying Crux. The Connect copy endpoint remains separate and all visitor copies retain their provenance.

In desktop Home the visible tool participates in the same location model. The local owner supplies a bounded catalog of installed Cruxes and their parents. Only an accepted owner lookup can dispatch a tool. The hidden Files command has no separate public location. A collection is an Apps Crux, and a saved project is its own Library Crux even while Builder edits it. Drafts, ordinary dialogs, hover and camera changes do not create new addresses.

Back uncovers the prior pane. The globe reveals the active Crux in 3D. Up selects its parent by ID. Reuse the current pane rather than opening a new workspace on top. Revalidate an invalidated neighborhood after a save. Private browsing and session changes must not expose a covered location or restore another profile's view.

## Alternatives

A name-based path would change after a rename and require disambiguation. Putting every ancestor in the URL would change every descendant link when an ancestor moves. A second graph in the file organizer would require a second camera and history. Separate views on one location avoid those problems.
