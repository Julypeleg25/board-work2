# Layer tree build: why it is slow and how to fix it

This document is your full task. You work in the client (the Angular web application) of this repository. The task is about one function: `buildTreeFromCacheTree`. The owner reports that one call takes about 2 seconds, and that it is called every time the cache of a board updates.

The document tells you what the function does, what is already known about its cost, what is still unknown, which facts you must collect, and the exact fix for each cause. It has two phases. Phase 1 is read-only: you find, measure and report. Then you stop. Phase 2 starts only after the owner approves fixes by name.

## Rules

1. Never guess. Every statement in your report must come from code you read, a search you ran, or a measurement you took. Give the evidence with it: file path, line numbers and the quoted lines.
2. Nothing is silent. Every choice you make, everything you skip, everything you could not check and every search that found nothing goes into the report.
3. In Phase 1 you change no file except the report file named below, and the temporary measuring code of Step 2, which you remove before you report.
4. If something is unclear, has two readings, or needs a decision, STOP and ask the owner one exact question. Do not pick an answer yourself.
5. If you cannot find something, write NOT FOUND and list every place you looked and every search you ran.
6. The code in this document was written without access to this repository. Names of types, files and fields may differ from what you find. If the real code differs from what this document shows, STOP and show the owner the difference. Do not adapt a fix on your own.
7. Do not install or upgrade any package. Do not commit, push, or open a pull request unless the owner tells you to.
8. Change only what the approved fix needs. No renaming, no reformatting, no cleanup of nearby code, no other fix on the way.

## The function as the owner gave it

```
static buildTreeFromCacheTree(cacheTrees: Dictionary<Dictionary<LayerElement>>) {
  const newCompleteTree: Record<string, LayerElement> = {};
  const rootChildren: string[] = [];

  for (const treeKey in cacheTrees) {
    if (!Object.hasOwn(cacheTrees, treeKey)) continue;

    rootChildren.push(treeKey);
    const tree = cacheTrees[treeKey];

    for (const nodeKey in tree) {
      if (!Object.hasOwn(tree, nodeKey)) continue;

      const node = tree[nodeKey];
      const id = node.id;
      const existingNode = newCompleteTree[id];

      if (existingNode && isLeafLayerElement(existingNode) && isLeafLayerElement(node)) {
        newCompleteTree[id] = {
          ...node,
          parentsIds: existingNode.parentsIds.concat(node.parentsIds),
        };
      } else {
        newCompleteTree[id] = node;
      }
    }
  }

  return { tree: newCompleteTree, rootChildren };
}
```

Find this function in the repository and compare it with the text above, line by line. If it differs in any way, STOP and show the owner both versions.

## What the function does

1. The input `cacheTrees` holds one tree for each board. The outer key (`treeKey`) names the board. Each tree is a dictionary of nodes.
2. The function goes over every node of every board, in the key order of the two dictionaries, and puts each node into one flat dictionary (`newCompleteTree`) under `node.id`.
3. When an id is seen for the first time, the node object of the cache is stored as it is. It is not copied.
4. When an id is seen again and both the stored node and the new node are leaves, a new object is made: all fields of the new node, and `parentsIds` set to the stored `parentsIds` followed by the new `parentsIds`.
5. When an id is seen again and one of the two nodes is not a leaf, the new node replaces the stored node. Nothing is merged.
6. `rootChildren` is the list of board keys, in the order of the input.

## What is known

The owner gave these sizes: about 10 boards, each with 10000 to 60000 nodes. That is 100000 to 600000 nodes for one call.

The function was measured outside this repository, in Node, on made-up data: 10 boards of 60000 plain objects each, with a leaf test that reads one field. The middle value of several runs:

- No leaf shared between boards, 7 fields in a node: about 215 ms for one call.
- Half of the leaves shared, 7 fields: about 255 ms.
- All leaves shared, 7 fields: about 280 ms.
- No leaf shared, 47 fields in a leaf: about 217 ms.
- Half of the leaves shared, 47 fields: about 317 ms.
- All leaves shared, 47 fields: about 481 ms.

What these numbers mean:

1. On plain objects the loop costs 0.2 to 0.5 seconds at the largest size. It does not cost 2 seconds.
2. The cost grows when leaves are shared between boards and nodes have many fields. The reason is step 4 above: a leaf that is in 10 boards is copied 9 times, with all its fields, and its `parentsIds` array is copied 9 times.
3. Changing the loop style does not help. A version with `Object.keys` measured the same as the original. A version that collected into a `Map` and then made an object with `Object.fromEntries` measured slower (330 to 520 ms). Do not propose these.

## What is not known

The 1.5 seconds between the measured loop and the reported 2 seconds are not explained. The cause is one or more of the following. You must find out which, with evidence.

- U1. The leaf test `isLeafLayerElement` does more than read one field. It runs up to two times for each node, so up to 1.2 million times in one call.
- U2. The nodes are not plain objects: class instances with getters, objects wrapped by a library, or frozen objects. Then each read and each copy costs more.
- U3. The nodes have many more fields than 47, and most leaves are shared between boards.
- U4. The function is called more than once for one board update.
- U5. The 2 seconds include other work: what the caller does before or after, or what the consumers do with the new tree.
- U6. The 2 seconds were measured in a development build or with the profiler open.

## Problems in the code

These are true for the function text above. P1 and P2 are about speed. P3 to P6 are about correctness: each can be a real bug or can be harmless, and that depends on facts of this repository that you collect in Step 1.

- P1. Full rebuild for a small change. One board changes and all nodes of all boards are merged again. The work is the total node count of all boards, for every update.
- P2. Shared leaves are copied again and again. See point 2 of "What is known".
- P3. A node that is not a leaf and has the same id in two boards: the later board replaces the earlier one, with no merge and no message. If the two nodes list different children, the children of the earlier one are lost.
- P4. `parentsIds` can hold the same parent id more than once. `concat` does not remove doubles. This happens when a leaf has the same parent in two boards.
- P5. The result shares node objects with the cache. Only merged leaves are new objects. If any code changes a node of the result in place, it changes the cache too.
- P6. `rootChildren` holds board keys, while the keys of `tree` are node ids. If a consumer looks up a root child in `tree`, that works only when each board key is also the id of a node.
- P7. The fields of a merged leaf, other than `parentsIds`, come from the last board that holds it. If the same leaf has different field values in different boards, the result depends on board order.

## Before you start: ask the owner

Ask these in one message and wait for the answers. Write the answers at the top of the report.

1. "May I run the client locally and measure in a browser? If yes: which command makes a production build and starts it, and against which environment?"
2. "Which exact steps in the application give the 2 seconds? How was the 2 seconds measured: which build, which tool?"
3. "What time for one board update is acceptable?"
4. "May I add temporary measuring code around the call to `buildTreeFromCacheTree`? I will list every line I add and remove all of it before I report."

## Step 1: read and report

Read-only. Write each answer into the report with file path, line numbers and quoted lines.

- F1. The file and line of `buildTreeFromCacheTree`, and the name of its class.
- F2. The full text of `isLeafLayerElement`, and of every function it calls.
- F3. The full type of `LayerElement` and of each of its kinds. For a leaf and for a node that is not a leaf: the list of fields. Are nodes plain object literals, or instances of a class? Are there getters?
- F4. Every caller of `buildTreeFromCacheTree`. Run a search for the name over the whole client and list every hit. For each caller: what triggers it (an action, an effect, a selector, a stream, a component method, a template), and how many times it runs for one board update. Is any caller reached from a template binding or a getter?
- F5. Where `cacheTrees` comes from, and how a board update changes it. Quote the code that writes it. Answer each of these with the code as evidence:
   a. When one board updates, does the code make a new tree object for that board, or does it change the existing tree object in place?
   b. When one node of a board changes, do the other nodes of that board keep the same object, or is every node object made again?
   c. Is the outer dictionary a new object after an update, or the same object changed in place?
- F6. In a board tree, is the key of each node always equal to `node.id`? Quote the code that builds the tree and sets the key.
- F7. Can a node that is not a leaf have the same id in two boards? Quote the code or the data rule that decides it. If you cannot decide from code, write NEEDS OWNER with the exact question.
- F8. Can a leaf have the same parent id in two boards? Same rule.
- F9. Can the same leaf have different field values in two boards, apart from `parentsIds`? Same rule.
- F10. Every consumer of the result. Follow `tree` and `rootChildren` from each caller to the end. For each consumer:
   a. Does it need `tree` to be a new object on every call? Examples: it is stored in NgRx state, it is an input of an `OnPush` component, it goes through `distinctUntilChanged`, it is set into a signal.
   b. Does it change `tree`, or a node inside it, in place? Search for assignments, `push`, `splice`, `sort` and `delete` on values that come from the result.
   c. Does it depend on the key order of `tree`? Examples: `Object.keys`, `Object.values`, `Object.entries` or `for ... in` over `tree`, where the order reaches the screen or another result.
   d. Does it keep an older `tree` and compare it with a newer one?
   e. Does it look up a value of `rootChildren` in `tree`?
- F11. Does anything between the cache and the function wrap the data: a state library with proxies, a freeze step, runtime checks of a store? Name the library and the setting.

If a fact cannot be found, write NOT FOUND and what you searched. Do not fill the gap.

## Step 2: measure

Only if the owner said yes to questions 1 and 4. If not, write NOT MEASURED, and write for the owner the exact steps to take these measurements by hand.

1. Use a production build. Write the command you used.
2. Use the steps the owner named in question 2. Write the number of boards on screen.
3. Add this code around one call. Adapt only the call itself to the real caller.

```
const measureStart = performance.now();
const result = LayerTreeBuilder.buildTreeFromCacheTree(cacheTrees);
const measureMs = performance.now() - measureStart;

const boardTrees = Object.values(cacheTrees);
const totalNodes = boardTrees.reduce((sum, tree) => sum + Object.keys(tree).length, 0);
const uniqueIds = Object.keys(result.tree).length;
const sampleNode = Object.values(boardTrees[0])[0];

console.log('layer-tree-measure', {
  measureMs,
  boards: boardTrees.length,
  totalNodes,
  uniqueIds,
  isPlainNode: Object.getPrototypeOf(sampleNode) === Object.prototype,
  isFrozenNode: Object.isFrozen(sampleNode),
  fieldsInNode: Object.keys(sampleNode).length,
});
```

4. Do the owner's steps. Record every `layer-tree-measure` line: how many lines appear for one board update, and the values of each.
5. Repeat three times. Write all results.
6. Record one browser performance profile of the same steps. From it write: the total time of the task that holds the call, the self time of `buildTreeFromCacheTree`, the self time of `isLeafLayerElement`, and the five functions with the most self time in that task.
7. Remove all measuring code. Show `git status` and `git diff` to prove it is gone.

## Step 3: report, then STOP

Write one new file: `docs/layer-tree-build-findings.md`. Sections in this order:

1. Header: date, commit hash (`git rev-parse HEAD`), the owner's answers, and whether you measured.
2. Facts F1 to F11, each with evidence.
3. Measurements, or the steps for the owner to measure.
4. Causes: for each of U1 to U6 write CONFIRMED, RULED OUT or UNKNOWN, with the evidence.
5. Problems: for each of P3 to P7 write REAL BUG, HARMLESS or NEEDS OWNER, with the fact that decides it.
6. Proposed fixes: which of the fixes below apply, by the rules of the next section, and for Fix C the result of each of its conditions.
7. NOT FOUND and NEEDS OWNER: every open point with the exact question.

Then tell the owner the path of the file and the list of fixes you propose, and STOP. Do not start Phase 2.

## Which fix applies

Use only these rules.

1. U4 is CONFIRMED (more than one call for one board update, or a call from a template or a getter): propose Fix B. It comes first, because it removes whole calls.
2. U1 or U2 is CONFIRMED: propose Fix D.
3. U5 is CONFIRMED and the self time of `buildTreeFromCacheTree` is a small part of the 2 seconds: say so plainly. The slow code is somewhere else. Name the functions with the most self time and ask the owner how to go on. Do not rewrite this function to fix a cost that is not in it.
4. All five conditions of Fix C hold: propose Fix C.
5. One of the conditions of Fix C does not hold: propose Fix A, and name the condition that failed with its evidence.
6. For each of P3, P4 and P5 that is a REAL BUG: propose its correctness fix. These change the output, so each needs its own approval.

Fix A and Fix C are not used together. Fix C already holds the faster loop.

## Fix A: copy each shared leaf once

What it does: the loop stays, and the function stays a static function with the same input and output. A shared leaf is copied once, the second time it is seen. After that, parents of further boards are added to the array of that copy.

Measured on the same made-up data as above: equal to the original when no leaf is shared; 234 against 256 ms when half are shared with 7 fields; 194 against 280 ms when all are shared with 7 fields; 251 against 317 ms and 281 against 481 ms with 47 fields. The output was equal to the output of the original in every case.

This fix does not make 2 seconds small. It removes P2 only.

Behaviour changes:

- A leaf that is in three or more boards takes its other fields from the second board, not from the last. `parentsIds` holds the same ids in the same order as before. If F9 says the same leaf can have different field values in different boards, STOP and ask the owner before you use this fix.
- The `Object.hasOwn` tests are gone. This is safe when the dictionaries are plain objects. If F3 or F5 shows that a dictionary has a prototype with keys that can be listed, keep the tests.

```
static buildTreeFromCacheTree(cacheTrees: Dictionary<Dictionary<LayerElement>>) {
  const newCompleteTree: Record<string, LayerElement> = {};
  const copiedLeafIds = new Set<string>();
  const rootChildren = Object.keys(cacheTrees);

  for (let treeIndex = 0; treeIndex < rootChildren.length; treeIndex++) {
    const tree = cacheTrees[rootChildren[treeIndex]];

    for (const nodeKey in tree) {
      const node = tree[nodeKey];
      const id = node.id;
      const existingNode = newCompleteTree[id];

      if (existingNode === undefined) {
        newCompleteTree[id] = node;
      } else if (isLeafLayerElement(existingNode) && isLeafLayerElement(node)) {
        if (copiedLeafIds.has(id)) {
          const parentsIds = existingNode.parentsIds;
          const addedParentsIds = node.parentsIds;
          for (let i = 0; i < addedParentsIds.length; i++) {
            parentsIds.push(addedParentsIds[i]);
          }
        } else {
          newCompleteTree[id] = {
            ...node,
            parentsIds: existingNode.parentsIds.concat(node.parentsIds),
          };
          copiedLeafIds.add(id);
        }
      } else {
        newCompleteTree[id] = node;
        copiedLeafIds.delete(id);
      }
    }
  }

  return { tree: newCompleteTree, rootChildren };
}
```

## Fix B: call the function less often

This fix has no fixed code, because it depends on the callers you found in F4. Use the case that matches. If none matches, describe what you see and ask.

- B1. The function is reached from a template binding or a getter. It then runs on every change detection pass. Move the call so it runs once for each change of `cacheTrees`: a memoized selector, a `computed`, or a field that the code sets when the cache changes. Use the pattern this repository already uses for such values.
- B2. Two or more callers build the same tree from the same `cacheTrees`. Build once and share the result, with the pattern this repository already uses.
- B3. Several board updates arrive in a short burst (for example all boards load at the start) and each one starts a full build. Collect the burst and build once. With RxJS this is `auditTime(0)` or `debounceTime` on the stream that triggers the build. STOP and ask the owner which delay is acceptable before you add one, and say what the user would see later than before.
- B4. The function runs for updates that do not change any tree (the same `cacheTrees` object again). Skip the call when the input is the same object as last time, with the pattern this repository already uses (a memoized selector or `distinctUntilChanged`).

## Fix C: update the merged tree, do not rebuild it

What it does: the merged tree is kept between calls. On each call the code compares every board tree with the one it saw last time, by object identity. For a board that changed, it compares node by node, again by object identity, and merges again only the ids whose node changed, was added or was removed. For one such id it reads that id from every board, in board order, with the same merge rule as the original. So the content of the result is the same as a full rebuild would give.

Measured on the same made-up data, 10 boards of 60000 nodes:

- First call: 180 to 245 ms. It is a full build.
- One board updates, 100 of its nodes are new objects, the others keep their object: about 24 ms, against 220 to 300 ms for the original.
- One board updates and all its 60000 node objects are new objects: 78 ms when no leaf is shared, 148 ms when half are shared, 216 ms when all are shared.

So the gain is large only when F5 b says that unchanged nodes keep their object. Write this in your proposal.

It was tested against the original function on 20000 random steps (boards added, removed, moved, changed; nodes added, replaced, removed). The result was equal at every step.

Conditions. All five must hold, each with evidence from Step 1. If one does not hold, or you cannot decide, do not use Fix C.

- C1. In every board tree the key of a node is equal to `node.id` (F6). The fix reads a node of a board by its id.
- C2. The cache never changes a board tree in place and never changes a node in place (F5 a and b). A change must make a new tree object, and a new object for the changed node. The fix finds changes by object identity; a change made in place is not seen.
- C3. No consumer needs `tree` to be a new object on every call (F10 a), and no consumer keeps an older `tree` to compare (F10 d). With this fix `tree` is one object that lives on and is changed in place. The outer object `{ tree, rootChildren }` is still new on every call.
- C4. No consumer changes `tree` or a node of it in place (F10 b), and no consumer depends on the key order of `tree` (F10 c). The content is the same as a full rebuild, but the order of the keys can differ.
- C5. The owner has agreed where the one instance lives. The fix keeps state, so the function cannot stay a static function without state. Ask: "Fix C needs one object that lives as long as the cache. I propose to keep it in <the service or class that owns the cache, with file path>. Is that right?"

If C3 fails only because of change detection, do not solve it with a copy of `tree`: a copy of 600000 keys costs as much as the build. STOP and ask the owner.

The class. Put it in its own file next to the class of F1. Replace each call of `buildTreeFromCacheTree(cacheTrees)` with `build(cacheTrees)` on the one instance.

```
export class LayerTreeMerger {
  private tree: Record<string, LayerElement> = {};
  private previousCacheTrees: Dictionary<Dictionary<LayerElement>> = {};
  private previousTreeKeys: string[] = [];
  private isBuilt = false;

  build(cacheTrees: Dictionary<Dictionary<LayerElement>>) {
    const treeKeys = Object.keys(cacheTrees);

    if (!this.isBuilt || !this.getIsSameBoardOrder(cacheTrees, treeKeys)) {
      this.buildAll(cacheTrees, treeKeys);
    } else {
      this.mergeChangedBoards(cacheTrees, treeKeys);
    }

    this.previousCacheTrees = { ...cacheTrees };
    this.previousTreeKeys = treeKeys;
    this.isBuilt = true;

    return { tree: this.tree, rootChildren: treeKeys };
  }

  private getIsSameBoardOrder(
    cacheTrees: Dictionary<Dictionary<LayerElement>>,
    treeKeys: string[],
  ) {
    const remainingPreviousKeys = this.previousTreeKeys.filter(
      (treeKey) => treeKey in cacheTrees,
    );
    const remainingCurrentKeys = treeKeys.filter(
      (treeKey) => treeKey in this.previousCacheTrees,
    );
    return remainingPreviousKeys.every(
      (treeKey, index) => treeKey === remainingCurrentKeys[index],
    );
  }

  private buildAll(cacheTrees: Dictionary<Dictionary<LayerElement>>, treeKeys: string[]) {
    const tree: Record<string, LayerElement> = {};

    for (let treeIndex = 0; treeIndex < treeKeys.length; treeIndex++) {
      const boardTree = cacheTrees[treeKeys[treeIndex]];

      for (const id in boardTree) {
        const node = boardTree[id];
        const existingNode = tree[id];

        if (
          existingNode !== undefined &&
          isLeafLayerElement(existingNode) &&
          isLeafLayerElement(node)
        ) {
          tree[id] = {
            ...node,
            parentsIds: existingNode.parentsIds.concat(node.parentsIds),
          };
        } else {
          tree[id] = node;
        }
      }
    }

    this.tree = tree;
  }

  private mergeChangedBoards(
    cacheTrees: Dictionary<Dictionary<LayerElement>>,
    treeKeys: string[],
  ) {
    const removedTreeKeys = this.previousTreeKeys.filter(
      (treeKey) => !(treeKey in cacheTrees),
    );
    const allTreeKeys = treeKeys.concat(removedTreeKeys);

    for (let treeIndex = 0; treeIndex < allTreeKeys.length; treeIndex++) {
      const treeKey = allTreeKeys[treeIndex];
      const previousBoardTree: Dictionary<LayerElement> | undefined =
        this.previousCacheTrees[treeKey];
      const boardTree: Dictionary<LayerElement> | undefined = cacheTrees[treeKey];
      if (previousBoardTree === boardTree) continue;

      if (previousBoardTree !== undefined) {
        for (const id in previousBoardTree) {
          if (boardTree === undefined || boardTree[id] !== previousBoardTree[id]) {
            this.mergeNode(id, cacheTrees, treeKeys);
          }
        }
      }

      if (boardTree !== undefined) {
        for (const id in boardTree) {
          if (previousBoardTree === undefined || previousBoardTree[id] === undefined) {
            this.mergeNode(id, cacheTrees, treeKeys);
          }
        }
      }
    }
  }

  private mergeNode(
    id: string,
    cacheTrees: Dictionary<Dictionary<LayerElement>>,
    treeKeys: string[],
  ) {
    let mergedNode: LayerElement | undefined;

    for (let treeIndex = 0; treeIndex < treeKeys.length; treeIndex++) {
      const node: LayerElement | undefined = cacheTrees[treeKeys[treeIndex]][id];
      if (node === undefined) continue;

      if (
        mergedNode !== undefined &&
        isLeafLayerElement(mergedNode) &&
        isLeafLayerElement(node)
      ) {
        mergedNode = {
          ...node,
          parentsIds: mergedNode.parentsIds.concat(node.parentsIds),
        };
      } else {
        mergedNode = node;
      }
    }

    if (mergedNode === undefined) {
      delete this.tree[id];
    } else {
      this.tree[id] = mergedNode;
    }
  }
}
```

How the parts work:

- `build` is the only public method. The first call builds everything. Later calls merge only what changed.
- `getIsSameBoardOrder` answers whether the boards that were there last time and are still there now are in the same order as before. The merge rule depends on board order (the order of `parentsIds`, and which board wins). If the order of the boards changed, everything is built again. A new board, or a removed board, does not change the order of the others.
- `buildAll` is the original loop, without the `Object.hasOwn` tests and with the node key used as the id (condition C1).
- `mergeChangedBoards` skips a board whose tree is the same object as last time. For a changed board it merges again each id whose node is a different object, is gone, or is new.
- `mergeNode` builds the merged node of one id from all boards, in board order, with the rule of the original, and stores it or deletes it.

If the type checker of this repository rejects a line (for example because `Dictionary` is declared in another way), STOP and show the owner the error. Do not add a cast or a `!` to silence it.

## Fix D: the leaf test and nodes that are not plain

No fixed code, because it depends on F2, F3 and F11. Use the case that matches. If none matches, describe what you see and ask.

- D1. `isLeafLayerElement` does heavy work (F2, and its self time in the profile). Propose the cheapest test that gives the same answer for every kind of `LayerElement` in F3, for example one read of the field that tells the kinds apart. List every kind and show that the old test and the new test agree for each. If they cannot agree for one kind, STOP and ask.
- D2. The nodes are wrapped by a library (F11), for example proxies of a state library. Pass the function the plain data, with the function that library gives for this. Name the function and where you would call it, and ask the owner before you use it, because the call itself has a cost.
- D3. The nodes are frozen by a runtime check that is on in the production build. Report it as a finding with the setting and its file. Do not switch it off without the owner.

## Correctness fixes for P3, P4 and P5

Each of these changes the output of the function. Propose one only when Step 1 shows the problem is a REAL BUG, and use it only with the owner's approval for that problem by name.

- P3, a node that is not a leaf with the same id in two boards. The right result is a product decision. Ask: "A node that is not a leaf with id <example> is in boards <A> and <B> with different <field that lists the children>. Today the node of the later board replaces the other. What is the right result: the union of the children, the node of the first board, or is this data wrong and must not happen?" Do not choose.
- P4, the same parent id more than once in `parentsIds`. If F10 shows a consumer that counts parents or removes one parent, a double is a bug. The fix, in the place where two `parentsIds` arrays are joined: add an id only when the array does not already hold it. Ask the owner first, and show the consumer that is hurt by the double.
- P5, a consumer changes a node of the result in place (F10 b). The bug is in that consumer. The fix is there: it must make its own copy of the node before it changes it. Show the owner the consumer and its lines. Do not solve it with a copy of every node in the build function: that costs time on every call.

P6 and P7 have no fix of their own. Report what Step 1 shows. If F10 e shows a consumer that looks up a board key in `tree` and F6 shows that board keys are not node ids, report it as a REAL BUG and ask the owner what `rootChildren` should hold.

## Phase 2: fix, only after approval

Start only when the owner writes which fixes to make. Make only those.

1. One fix at a time, in this order when the owner gave no order: Fix B, Fix D, then Fix C or Fix A, then the correctness fixes.
2. Before you edit, write to the owner in a few lines what you will change and in which files. If the real change turns out larger than this document describes, STOP and ask.
3. Follow the style and the patterns this repository already uses. Add no package.
4. Add the test of the next section before you change the function, and see it pass against the unchanged function.
5. After each fix run the build, the linter and the tests of the client. Write the commands and their results. If something fails, fix it or revert your change. Never leave it failing and never switch a check off.
6. If you measured in Phase 1, measure again in the same way and write before and after. If the number did not improve, say so plainly and ask the owner whether to keep or revert the change.
7. Do not commit or push unless the owner tells you to. If told to commit: one fix per commit.
8. Record each fix in a new file `docs/layer-tree-build-fixes.md`: the fix name, files changed, what changed, commands run and results, before and after numbers, and anything that differs from this document.
9. If while fixing you see a new problem, do not fix it. Add it to the findings file and tell the owner.

## The test that proves a fix

Fix A and Fix C must give the same result as the function of today. Prove it with a test that keeps the body of today's function as a reference and compares.

1. Copy today's function body, unchanged, into the test file as a local function `referenceBuild`. It lives only in the test.
2. Build inputs in the test with real node shapes from F3. Cover every case below. If the test framework and the helpers of this repository differ from what you expect, use what the neighbouring spec files use.
   a. No boards.
   b. One board.
   c. Two boards with no shared id.
   d. A leaf in two boards with different parents.
   e. A leaf in three boards. For Fix A, give the leaf the same field values in all boards, as F9 allows.
   f. A leaf in two boards with the same parent.
   g. A node that is not a leaf with the same id in two boards.
   h. An id that is a leaf in one board and not a leaf in another.
3. For Fix A: for each input, expect the result of the new function to equal `referenceBuild(input)` with a deep comparison.
4. For Fix C: use one `LayerTreeMerger` for a sequence of inputs, and after each `build` expect the result to equal `referenceBuild` of the same input. The sequence must hold these steps, each as a new outer object and a new tree object for the changed board:
   a. The first build.
   b. One node of one board replaced by a new object.
   c. One node added to a board. One node removed from a board.
   d. A shared leaf removed from one of its boards.
   e. A board added. A board removed.
   f. Two boards changed in one step.
   g. A board removed and added again in one step, so that its place in the order changes.
   h. The same input again, with nothing changed.
5. Compare content, not key order: use the deep equality of the test framework, which does not look at the order of keys.

## Final check before you report in either phase

1. Every fact F1 to F11 has a file, line numbers and quoted code, or is written as NOT FOUND or NEEDS OWNER.
2. Every cause U1 to U6 and every problem P3 to P7 has a verdict with evidence.
3. No sentence in the report says "probably", "likely", "usually" or "should be" about this code. Replace each with evidence, or with NOT FOUND, or with a question.
4. In Phase 1 the only file you changed is the findings file. Check with `git status` and paste the output at the end of the report.
5. In Phase 2 every difference between your change and the code in this document is listed in the fixes file.
