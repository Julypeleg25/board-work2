# Client performance audit: find and remove heavy code

This document is your full task. You work in the client (the web application) of this repository. The aim is to find every function, selector, reducer, effect, component, template and map routine that does more work than it needs to, and then to remove that waste, so the client stays fast with a large amount of live data.

The areas that matter most, in this order:

1. The boards.
2. The map.
3. The toggle eyes (the eye buttons that show or hide things on the boards and on the map).
4. Everything else in the client.

The task has two phases. Phase 1 is read-only: you find, prove and report. Then you stop. Phase 2 starts only after the owner approves findings by id: you fix them one at a time and prove each fix.

## Rules

1. Never guess. Every statement in your report must come from code you read, a search you ran, or a measurement you took. Give the evidence with it: file path, line numbers and the quoted lines.
2. Nothing is silent. Every choice you make, everything you skip, everything you could not check and every search that found nothing goes into the report.
3. In Phase 1 you change no file except the report file named below. No fix, no cleanup, no formatting, no "small improvement on the way".
4. If something is unclear, has two readings, or needs a decision, STOP and ask the owner one exact question. Do not pick an answer yourself.
5. If you cannot find something, write NOT FOUND and list every place you looked and every search you ran.
6. Do not answer from memory of other projects. "This is usually slow" is not a finding. A finding is code in this repository, plus the reason it runs often or on a lot of data.
7. Do not call something slow because it looks long or ugly. Cost is: how often it runs, times how much data it touches each time. You must state both for every finding.
8. Do not shorten lists. If a search returns 60 hits, you look at 60 hits and the report says what each one is.
9. Do not install or upgrade any package. Do not commit, push, or open a pull request unless the owner tells you to.
10. The report stays in this repository. Do not send it or any code anywhere else.
11. Do not suggest a rewrite, a new state library, a new map library or web workers as a fix. If you believe one of these is truly needed, put it in the section "Bigger ideas" at the end of the report with your reasons. It is not a finding.

## Before you start: ask the owner

Ask these in one message and wait for the answers. Write the answers at the top of the report.

1. "Which folders hold the client code for the boards, the map and the toggle eyes? I found these candidates: <list what you found>. Is the list complete and correct?"
2. "What are the usual and the largest numbers for: entities on one board, entities on the map, boards open at once, eye toggles, and updates arriving from the server per second?"
3. "May I run the client locally and use a browser to measure? If yes: which command starts it, and against which environment?"
4. "Is there a known slow action that users complain about? If yes, describe the exact steps."
5. "Are there folders I must not read or must leave out of the audit?"

If the owner gives no numbers for question 2, write "sizes unknown" and use N for the entity count in every cost. Do not invent numbers.

## Step 1: describe the client as it is

Write this into the report under "Inventory". Facts only, each with its file path.

1. Framework and versions: Angular, NgRx (store, effects, entity, component-store, signals), RxJS, the map library, the GraphQL or websocket client, UI and table libraries, lodash, date libraries. Read them from `package.json` and the lock file.
2. Change detection: is the application zoneless or does it use zone.js? Is there event coalescing? How many components are `OnPush` and how many are not? Give both counts and list every component of the three main areas that is not `OnPush`.
3. Store setup: every feature state, the file of its reducer, selectors and effects, and what it holds. For each collection in state: is it an array, a dictionary by id, or an NgRx entity adapter?
4. Store options: are the runtime checks (`strictStateImmutability`, `strictActionImmutability`, serializability checks) on in the production build? Is store devtools included in the production build? Are there meta-reducers, and what does each do on every action?
5. Data flow: how does data reach the client (queries, subscriptions, polling)? For each live stream: where it is opened, what one message contains (one entity, a list of changes, or the full list again), and what the client does with a message.
6. The map: which library, which component creates the map, how entities become things on the map (layers, sources, features, markers, overlays), and which code updates them.
7. The toggle eyes: where the state of the eyes is stored, which actions change it, and every selector, component and map routine that reads it.
8. The boards: how rows, cards, groups, sorting and filtering are produced, in which selectors or components, and whether long lists use virtual scrolling.

## Step 2: search for known heavy patterns

Run every search below over the client source (not tests, not generated code, not `node_modules`). The searches are written as regular expressions for `rg`. If your tool differs, run the same pattern with it and say so in the report.

For every search write into the report: the pattern, the number of hits, and for each hit one of: FINDING <id>, or CLEAN with a reason of a few words (for example "runs once at startup on 5 items"). A search with no hits is written as "0 hits".

A hit is a finding only if it passes this test: it runs often (see the frequency list in Step 5), or it touches a collection that grows with the number of entities, or both.

## 2A: selectors

```
rg -n "createSelector|createFeatureSelector|createFeature\(" --type ts
rg -n "\.select\(\s*\(?\w+\)?\s*=>" --type ts
rg -n "store\.select\(|selectSignal\(" --type ts
rg -n "createSelector\(" --type ts -B3 | rg "=>\s*$|\) =>|function "
rg -n "createSelectorFactory|defaultMemoize|resultMemoize|resultEqualityCheck" --type ts
```

Read every selector of the three main areas in full. A selector is a finding when one of these is true:

- A1. Not memoized: an inline function passed to `store.select`, or a plain function that computes from state and is called from a component or a template.
- A2. Created again and again: `createSelector` called inside a function, a component, a getter or a pipe, so each call builds a new selector with an empty memory. This includes selector factories with a parameter (for example by id) that are called once per row, per card or per feature.
- A3. Shared with changing arguments: one memoized selector called with different arguments by many consumers, so its memory of size one is thrown away on every call.
- A4. New result every time: the projector returns a new array or object (`map`, `filter`, `sort`, `slice`, spread, `Object.values`, `Object.entries`, `reduce`) and one of its inputs changes often. Say which input changes and how often.
- A5. Input too wide: the selector takes the whole state, a whole feature state, or a whole collection when it needs one field or one item. Any change anywhere then recomputes it.
- A6. Depends on a fast-changing value: an input such as hover, pointer position, map viewport, selection, a clock, or a "loading" flag sits in the same selector as heavy work over the collection.
- A7. Whole collection recomputed for one change: one entity changes and the projector rebuilds the output for all entities (all rows, all cards, all groups, all features).
- A8. Bad growth: a search inside a loop (`find`, `findIndex`, `includes`, `indexOf`, `filter`, `some` inside `map`, `filter`, `forEach`, `reduce` or a `for` loop). State the two collections and that the cost is their sizes multiplied.
- A9. Heavy per-item work: sorting, date parsing or formatting, building a regular expression, string building, deep copy or deep comparison inside the projector.
- A10. Chains: a selector built on a selector that is itself a finding. List the chain from state to the component.

## 2B: reducers and state shape

```
rg -n "createReducer|on\(" --type ts
rg -n "\.\.\.state\.\w+|\[\.\.\.state|\.map\(|\.filter\(|\.concat\(" --type ts -g "*reducer*"
rg -n "cloneDeep|structuredClone|JSON\.parse\(JSON\.stringify|isEqual\(|produce\(" --type ts
rg -n "metaReducers|runtimeChecks|StoreDevtoolsModule|provideStoreDevtools|localStorage|sessionStorage" --type ts
```

A reducer is a finding when one of these is true:

- B1. One entity changes and the reducer creates new objects for all entities (a `map` over the collection that returns a new object for every item, not only the changed one). This breaks every memoized selector and every `OnPush` check that follows.
- B2. A collection is kept as an array and searched by id (`find`, `findIndex`, `filter`) on each update, when a dictionary by id would do.
- B3. A loop that copies the collection on every step (spread inside `reduce` or inside a loop).
- B4. Sorting, grouping or other derived data is computed in the reducer and stored, and is recomputed on every action.
- B5. Deep copy or deep comparison of state or of a large payload.
- B6. A fast-changing value (hover, pointer, viewport, clock, typing) is stored in the same state object as the large collection and written on every event.
- B7. A meta-reducer or a storage sync that serializes state, writes to `localStorage`, or logs, on every action.
- B8. Runtime checks or store devtools active in the production build.
- B9. A batch that arrives as one message is applied as many actions, one per item.

## 2C: effects and streams

```
rg -n "createEffect\(" --type ts
rg -n "mergeMap|switchMap|concatMap|exhaustMap" --type ts
rg -n "withLatestFrom|concatLatestFrom|combineLatest|combineLatestWith" --type ts
rg -n "interval\(|timer\(|setInterval\(|setTimeout\(|requestAnimationFrame\(" --type ts
rg -n "debounceTime|throttleTime|auditTime|sampleTime|distinctUntilChanged|shareReplay|share\(" --type ts
rg -n "\.subscribe\(" --type ts
rg -n "forEach\([^)]*dispatch|dispatch\(" --type ts
rg -n "dispatch:\s*false" --type ts
```

An effect or stream is a finding when one of these is true:

- C1. One action per incoming message with no batching, on a stream that can deliver many messages per second.
- C2. A loop that dispatches (`forEach` with `dispatch`, or an effect that returns many actions for one input) where one action with a list would do.
- C3. `mergeMap` with no limit on a source that can fire quickly, so requests pile up; or a request that is not cancelled when a newer one replaces it; or the same request sent twice because two places ask for it.
- C4. `withLatestFrom(store.select(...))` with a heavy selector in an effect that listens to frequent actions. `withLatestFrom` subscribes at once and recomputes on every state change, also when the effect does not fire.
- C5. `combineLatest` over several store streams where each emission recomputes heavy work, and several inputs change in the same tick.
- C6. A fast source (map move, pointer move, scroll, resize, typing, a live stream) with no `debounceTime`, `throttleTime` or `auditTime` before heavy work or a dispatch.
- C7. A timer or interval: state its period, what it does on each tick, and what re-renders because of it.
- C8. A full list is fetched again after a change that touched one item.
- C9. A store stream consumed in several places with no `distinctUntilChanged` where the selector returns a new object each time.
- C10. A subscription that is never closed: `subscribe` with no `takeUntil`, `takeUntilDestroyed`, `async` pipe, or stored subscription that is unsubscribed. Also a `subscribe` inside a `subscribe`.
- C11. An effect with `dispatch: false`, or a `tap`, that does heavy synchronous work.
- C12. An effect that listens to all actions, or to a wide group, and filters inside.

## 2D: components and templates

```
rg -n "changeDetection" --type ts
rg -n "@Component\(" --type ts -c
rg -n "\*ngFor|@for\s*\(" -g "*.html" -g "*.ts"
rg -n "trackBy|track \$index|track \w+" -g "*.html" -g "*.ts"
rg -n "\{\{[^}]*\([^}]*\)[^}]*\}\}" -g "*.html"
rg -n "\[[\w.]+\]=\"[^\"]*\([^\"]*\)\"" -g "*.html"
rg -n "\| async" -g "*.html" -g "*.ts"
rg -n "pure:\s*false" --type ts
rg -n "ngDoCheck|ngAfterViewChecked|ngAfterContentChecked|ngOnChanges" --type ts
rg -n "detectChanges\(|markForCheck\(|ApplicationRef|NgZone|runOutsideAngular" --type ts
rg -n "@HostListener\(|addEventListener\(|fromEvent\(" --type ts
rg -n "cdk-virtual-scroll|CdkVirtualScroll|virtualScroll" -g "*.html" -g "*.ts"
rg -n "computed\(|effect\(|toSignal\(|toObservable\(" --type ts
rg -n "getBoundingClientRect|offsetWidth|offsetHeight|clientWidth|clientHeight|scrollHeight|getComputedStyle" --type ts
rg -n "\[ngClass\]|\[ngStyle\]" -g "*.html"
```

A component or template is a finding when one of these is true:

- D1. Not `OnPush` (and the application is not zoneless) and it is rendered many times (a row, a card, a cell, a list item) or it sits above a large list.
- D2. A function call or a getter that does work inside a template binding. It runs on every change detection pass. State what the function does and how many times the binding exists on screen.
- D3. A list with no `trackBy` or `track`, or tracked by index, or tracked by an object that is created again on each update. The whole list is then rebuilt in the DOM.
- D4. A long list with no virtual scrolling: all items are in the DOM. State how many items and how many components and bindings each item holds.
- D5. Each row or card subscribes to the store on its own, or builds its own selector, so one store change runs N selectors.
- D6. The same stream used with several `async` pipes in one template with no sharing.
- D7. An input that receives a new object or array on every parent check (built in the template, in a getter, or by a selector that returns a new result each time).
- D8. An impure pipe, or a pure pipe that does heavy work for each item.
- D9. Heavy work in `ngDoCheck`, `ngAfterViewChecked`, `ngAfterContentChecked` or `ngOnChanges`.
- D10. Manual `detectChanges` or `markForCheck` inside a loop or on a fast event.
- D11. A listener for `mousemove`, `pointermove`, `scroll`, `resize`, `wheel` or `drag` that runs inside the Angular zone, so every event triggers change detection for the whole application.
- D12. Layout thrash: reading a layout value (see the last search) and writing styles in the same loop, or reading layout once per row.
- D13. Signals: a `computed` that returns a new array or object from a large collection and has a fast-changing dependency; an `effect` that writes a signal; conversions between signals and observables that run in a circle.
- D14. A clock or a relative-time display ("5 minutes ago") that makes a whole board or list re-render on every tick.
- D15. `ngClass` or `ngStyle` bound to an object that is built on every check, inside a repeated item.

## 2E: the map

First find the map library and read its usage in full. Then search for its update calls. These patterns cover the common libraries; add the right ones for the library you find, and list in the report the patterns you added.

```
rg -n "addLayer|removeLayer|addSource|removeSource|setData\(|addFeatures?\(|removeFeature\(|clear\(\)|clearLayers\(|setStyle\(|setLayoutProperty|setPaintProperty|setFilter\(|setVisible\(|setOpacity\(" --type ts
rg -n "new (ol\.)?(Feature|Style|Icon|Text|Fill|Stroke|Circle|Overlay|Marker|Popup)\b|L\.(marker|divIcon|icon|circleMarker|polyline|polygon)\(" --type ts
rg -n "pointermove|mousemove|moveend|movestart|move'|\"move\"|zoomend|zoom'|postrender|precompose|render'|idle" --type ts
rg -n "forEachFeatureAtPixel|getFeaturesAtPixel|queryRenderedFeatures|querySourceFeatures|getFeatures\(\)|eachLayer\(" --type ts
rg -n "transform\(|fromLonLat|toLonLat|project\(|unproject\(|proj4" --type ts
rg -n "cluster|declutter|renderBuffer|updateWhileAnimating|updateWhileInteracting" --type ts
```

A map routine is a finding when one of these is true:

- E1. On any data change, all features, markers or layers are removed and created again, when only the changed ones need an update by id.
- E2. One entity changes and the full data of a source is built and set again.
- E3. An HTML element (overlay, DOM marker, Angular component) is used for each of many entities, where a canvas or WebGL layer would draw them.
- E4. A style function creates new style objects for every feature on every render, with no cache by the values the style depends on.
- E5. Icons, images or canvases are created per feature and not shared.
- E6. A pointer-move handler does hit detection or other work on every event with no throttle, or dispatches to the store on every event.
- E7. Map events run inside the Angular zone and trigger change detection on every frame or every pointer move. Check whether the map is created inside `runOutsideAngular`.
- E8. Every move or zoom frame dispatches an action or starts a request, when only the end of the move needs it, or a debounced one.
- E9. Geometry or coordinates of all entities are computed again (projection, distance, bounds) when the input of most of them did not change.
- E10. Show and hide is done by removing and adding features or by rebuilding a layer, when the library can switch visibility of a layer or filter by a property.
- E11. Entities outside the visible area, or hidden by an eye, are still built, styled or updated.
- E12. Labels or text are drawn for all features at all zoom levels with no decluttering or zoom limit.
- E13. The map, its listeners, its layers or its observers are not released when the component is destroyed.
- E14. The map component rebuilds because its inputs get a new array or object on every store change (see D7 and A4).

## 2F: the toggle eyes

Do not only search here. Follow one click from start to end and write down every step:

1. The click handler and the action or actions it dispatches. For "show all" and "hide all": how many actions?
2. The reducer: what does it copy? How is the set of hidden or visible things stored (array, dictionary, set)?
3. Every selector that reads the eye state, directly or through another selector. For each: does it recompute work over all entities?
4. Every component that re-renders because of the click, and how many instances.
5. What the map does because of the click: does it switch visibility, or rebuild?
6. Any request, storage write or other side effect that the click starts.

A finding here is when one of these is true:

- F1. One eye click recomputes rows, cards, groups or features for all entities, also for those the eye does not touch.
- F2. Visibility is tested per entity with a search in an array (`includes`, `indexOf`, `find`) and not with a set or a dictionary.
- F3. "Show all" or "hide all" dispatches one action per item.
- F4. An eye click starts a server request or a refetch that it does not need.
- F5. An eye click writes to storage or to the server synchronously, on every click, with no debounce.
- F6. The eye state is stored inside a state object whose change invalidates unrelated selectors of the board or the map.
- F7. Hidden things are still fully computed, rendered in the DOM, or built on the map.
- F8. The eye buttons themselves: every eye re-renders when one eye changes.

## 2G: the boards

Follow these from start to end in the same way, and write down the chain for each:

1. One entity update arrives from the server.
2. The user changes a filter, the sort order or the grouping.
3. The user types in a search box.
4. The user scrolls a board.
5. The user hovers a card, selects a card, or opens its details.
6. The user drags a card, if dragging exists.
7. A board is opened; a second board is opened next to it.

A finding here is when one of these is true:

- G1. Filtering, sorting or grouping of all entities runs on the client again for a change that touched one entity, or for a change that touched none (hover, selection, a clock).
- G2. One entity update makes all cards or all rows re-render.
- G3. All cards of all groups are in the DOM, with no virtual scrolling and no limit.
- G4. A card or a cell holds many bindings, pipes, function calls or child components, multiplied by the number of cards.
- G5. A search box or a filter input with no debounce before heavy work.
- G6. Hover or selection is stored so that it invalidates the selectors of the whole board.
- G7. Two boards that show the same data each compute it separately.
- G8. Counts, totals or badges per group computed by going over all entities again for every group.

## 2H: data transport

```
rg -n "subscription\s*[\w(]|gql`|graphql\(|watchQuery|subscribe\(\{|pollInterval|fetchPolicy|nextFetchPolicy" --type ts
rg -n "readQuery|writeQuery|readFragment|writeFragment|cache\.modify|updateQuery|refetch\(|refetchQueries" --type ts
rg -n "JSON\.parse|JSON\.stringify|\.parse\(|safeParse\(" --type ts
```

A finding here is when one of these is true:

- H1. A live stream delivers the full list again on every change and the client processes all of it.
- H2. The same stream is opened by several components, when it could be opened once and shared.
- H3. A stream stays open after the thing that needed it is gone.
- H4. A query asks for many fields that no code reads.
- H5. Polling: state the period and the size of the response.
- H6. A full refetch after a change that a live stream already delivers.
- H7. Large results written into a normalizing cache and read back on every update, or cache reads and writes inside a loop.
- H8. Every message is validated or converted item by item on the main thread, and messages are large or frequent.

## 2I: general code

```
rg -n "\.(find|findIndex|includes|indexOf|filter|some|every)\(" --type ts
rg -n "\.sort\(|orderBy\(|sortBy\(|groupBy\(|uniq\w*\(|keyBy\(" --type ts
rg -n "reduce\([^)]*\)\s*=>\s*(\[\.\.\.|\(\{\s*\.\.\.)|\[\.\.\.acc|\{\s*\.\.\.acc" --type ts
rg -n "Object\.(keys|values|entries)\(|Array\.from\(" --type ts
rg -n "new Date\(|moment\(|dayjs\(|format\(|new RegExp\(|Intl\.\w+\(" --type ts
rg -n "console\.(log|debug|info|table)\(" --type ts
rg -n "new Map\(|new Set\(|\w+Cache\b|memoize\(" --type ts
```

These searches return many hits. Look at every hit, but report as a finding only what passes the test at the top of Step 2. The patterns to judge:

- I1. A search inside a loop over a collection that grows with the entity count.
- I2. Spread of the accumulator inside `reduce` or a loop.
- I3. Sorting the same collection again when the order did not change, or sorting inside a loop.
- I4. Date, number or text formatters created per item when one could be shared.
- I5. Deep copy or deep comparison of large data.
- I6. Logging of large objects in the production build.
- I7. A cache, map or set that only grows and is never cleared.
- I8. Heavy synchronous work at startup that blocks the first screen.

## Step 3: follow the main actions from start to end

For each action below write one chain in the report under "Traces". The chain lists, in order: the event, each action dispatched, each reducer that handles it and what it copies, each selector that recomputes and over how many items, each component that is checked or re-rendered and how many instances, each map call, each request. End each chain with one line: total work as a function of the sizes (for example "N entities filtered and sorted, N cards checked, all N map features rebuilt").

1. One entity update arrives from the server.
2. Ten entity updates arrive within one second.
3. The user clicks one eye.
4. The user clicks "show all" or "hide all", if it exists.
5. The user pans the map; the user zooms the map.
6. The user moves the pointer over the map; over a board.
7. The user changes one filter; the sort order; the grouping.
8. The user types five letters in a search box.
9. The user opens a board; closes a board.
10. Nothing happens for one minute: which timers, polls and streams still cause work?

If a step of a chain cannot be followed in the code, write where the chain breaks and what you searched. Do not fill the gap.

## Step 4: measure, if the owner allowed it

Only if the owner said yes to question 3. If not, write NOT MEASURED in every finding, and write for the owner the exact steps to measure each of the ten actions of Step 3 by hand.

If you may measure:

1. Use a production build, not a development build. Write the command you used.
2. Use the data size the owner named. Write the size you had on screen.
3. For each of the ten actions of Step 3 record, from the browser performance profiler: total time of the task, time in scripting, time in rendering, the longest task, and the names of the five functions with the most self time.
4. From the Angular profiler: how many change detection cycles the action caused and which components took the most time.
5. From the store: how many actions were dispatched by the action.
6. Repeat each measurement three times and write all three results.
7. Add no code to measure unless the owner approves it. If you add code with approval, list every line you added and remove all of it before Phase 1 ends.

A measurement never replaces the code evidence. A finding needs both when measuring is allowed.

## Step 5: rate each finding

Use only these rules. Do not rate by feeling.

Frequency, from highest to lowest:

- F-frame: runs on every frame, every pointer move, every scroll or map move event, or on every change detection pass.
- F-message: runs for every message from the server, or on every store action.
- F-user: runs on a user action (click, toggle, filter change, typing).
- F-open: runs when a screen or board opens.
- F-once: runs once at startup.

Size:

- S-all: touches all entities, or all multiplied by another collection.
- S-some: touches the visible part or one group.
- S-one: touches one item or a small fixed number.

Severity:

- Critical: F-frame or F-message, with S-all.
- High: F-frame or F-message with S-some; or F-user with S-all; or any leak that grows without limit.
- Medium: F-user with S-some; or F-open with S-all.
- Low: everything else that still passes the test of Step 2.

If you measured, add the measured time. A measured long task over 50 ms on a frequent action is at least High.

## What is not a finding

Do not report these. They add noise.

- Style of loops (`for` against `forEach`) and similar small choices with no effect on growth.
- Work on a collection that is small and fixed in size, for example a list of ten columns.
- Code that runs once and takes little time.
- Test code, mock data, build scripts, generated code.
- A pattern from Step 2 that you could not connect to a trigger. Write it in the search table as CLEAN with the reason "no frequent trigger found", or as UNCLEAR with what is missing.

## The report

Write one new file: `docs/client-performance-findings.md`. Sections in this order:

1. Header: date, commit hash (`git rev-parse HEAD`), the owner's answers to the first five questions, and whether you measured.
2. Inventory (Step 1).
3. Summary table of all findings, sorted by severity and then by area: id, severity, area, file, one line that says what is wasted.
4. Findings, one section each, in the same order.
5. Traces (Step 3).
6. Measurements (Step 4), or the steps for the owner to measure.
7. Search table (Step 2): every pattern, the number of hits, and the result for every hit.
8. Looked at and clean: every file of the three main areas that you read in full and found nothing in. This proves it was read.
9. Not covered: every file or folder of the client you did not read, with the reason.
10. NOT FOUND and NEEDS OWNER: every open point with the exact question.
11. Bigger ideas, if any.

Each finding has exactly these parts:

- Id: the area letter and a number, for example E-03. The area letter is the letter of the part of Step 2.
- Pattern: the pattern code from Step 2, for example E1.
- Where: file path and line numbers.
- Code: the quoted lines, not shortened.
- Trigger: what makes it run, and the frequency class from Step 5.
- Size: what it touches, and the size class from Step 5. Give the cost as a function of the sizes.
- Chain: what else runs because of it (selectors, components, map calls), with file paths.
- Evidence: MEASURED with the numbers, or STATIC ONLY.
- Severity: from the rules of Step 5, with the rule you applied.
- Proposed fix: the exact change, naming the functions and files it touches. Choose from the fix list below when one fits. If none fits, describe the change in full.
- Behaviour change: NONE, or exactly what a user or another part of the code would see differently.
- Risk: what could break, and how you would test it.
- Depends on: ids of findings that must be fixed first, or that the same change would also fix.

When the report is complete, tell the owner: the path of the file, the count of findings per severity, the count of NOT FOUND and NEEDS OWNER, and the list of what you did not cover. Then STOP. Do not start Phase 2.

## Phase 2: fix, only after approval

Start only when the owner writes which finding ids to fix. Fix only those.

1. One finding at a time, in the order the owner gave. If the owner gave no order: by severity, and inside one severity the finding that others depend on first.
2. Before you edit, write to the owner in a few lines what you will change and in which files. If the real change turns out larger than the proposed fix in the report, STOP and ask.
3. Change only what the fix needs. No renaming, no reformatting, no cleanup of nearby code, no other fix on the way.
4. Keep behaviour the same. If a fix would change what a user sees, the order of items, the timing of a request, or a public function, STOP and ask first.
5. Follow the style and the patterns this repository already uses. Use helpers that exist. Add no package.
6. After each fix run the build, the linter and the tests of the client. Write the commands and their results. If something fails, fix it or revert your change; never leave it failing and never switch a check off.
7. If you measured in Phase 1, measure the same action again in the same way and write before and after. If the number did not improve, say so plainly and ask the owner whether to keep or revert the change.
8. Do not commit or push unless the owner tells you to. If told to commit: one finding per commit, with the finding id in the message.
9. Record each fix in a new file `docs/client-performance-fixes.md`: finding id, files changed, what changed, commands run and results, before and after numbers, and anything that differs from the proposed fix.
10. If while fixing you see a new problem, do not fix it. Add it to the findings file as a new finding and tell the owner.

## Fix list

Prefer these fixes. Each is the smallest change that removes the waste.

- Not memoized selector (A1, A2, A3): one `createSelector` defined once at module level. For a selector by id: select a dictionary once and read by key in the consumer, or keep one selector per id in a map that is cleared when the id goes away.
- New result every time (A4, A7, C9, D7): keep items by reference so unchanged items stay the same object; split the selector so the heavy part depends only on what really changes; return the same array when its content is the same.
- Input too wide or fast-changing input (A5, A6, B6, F6, G6): select the narrow field; move the fast-changing value to its own state slice and its own selector, and join it with the heavy result at the last step.
- Search inside a loop (A8, F2, I1): build a `Map` or `Set` once, outside the loop, then look up by key.
- Reducer that renews every item (B1, B2, B3): keep a dictionary by id (or the entity adapter this repository already uses) and replace only the changed item.
- One action per item (B9, C1, C2, F3): one action that carries the list; collect a burst of messages with `bufferTime` or `auditTime` and dispatch once.
- Heavy `withLatestFrom` (C4): `concatLatestFrom`, which reads the store only when the effect fires.
- Fast source (C6, D11, E6, E8, G5): `auditTime` or `debounceTime` before the work; listen outside the Angular zone and enter the zone only when state really changes; for the map, react to the end of the move.
- Leaks (C10, E13, H3, I7): close with `takeUntilDestroyed` or the pattern this repository already uses; release the map and its listeners on destroy; give every cache a limit or a clear point.
- Components (D1, D2, D3, D8, D15): `OnPush`; replace the function call in the template with a value computed once per input change (a pure pipe, a `computed`, or a field of the view model); `track` by a stable id.
- Long lists (D4, G3): the virtual scrolling this repository already uses elsewhere. If it uses none, STOP and ask before adding one.
- Per-row store subscriptions (D5): the parent selects once and passes each row its data as an input.
- Map rebuild (E1, E2, E9, E14): keep a map from entity id to its feature; add, update and remove only what changed.
- Map styles and icons (E4, E5): cache styles by the values they depend on; share one icon per kind.
- Map visibility (E10, E11, F7): switch visibility of the layer, or filter by a property, and do not rebuild.
- Many DOM elements on the map (E3): a canvas or WebGL layer of the same library. This changes a lot: STOP and ask first.
- Client-side filter, sort and group (G1, G8): compute once per data change in one selector; count per group in the same single pass.
- Transport (H1, H2, H6): open a stream once and share it; apply changes one by one and do not replace the list; remove the refetch that the stream already covers.

If a fix from this list does not fit the code you see, do not force it. Describe what you see and ask.

## Final check before you report in either phase

1. Every finding has a file, line numbers, quoted code, a trigger and a size.
2. No sentence in the report says "probably", "likely", "usually" or "should be" about this code. Replace each with evidence, or with NOT FOUND, or with a question.
3. Every search of Step 2 is in the search table with its hit count.
4. Every file of the three main areas is under a finding, under "Looked at and clean", or under "Not covered".
5. In Phase 1 the only file you changed is the report. Check with `git status` and paste the output at the end of the report.
