// Takes a heap snapshot of a process started with --inspect and prints who retains strings matching a pattern.
//
//   node tools/memory/retainers.mjs --inspector http://127.0.0.1:9229 --pattern '^3000000\d+$' [--out file]
//
// Counts the matching strings, then walks reverse edges from a few of them (skipping weak edges) and prints the
// distinct retainer paths up to a GC root, so a lingering reference can be found without a browser.
import { createWriteStream, readFileSync } from 'node:fs';
import WebSocket from 'ws';

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .reduce(
      (pairs, arg, argumentIndex, all) =>
        arg.startsWith('--') ? [...pairs, [arg.slice(2), all[argumentIndex + 1]]] : pairs,
      [],
    ),
);
const pattern = new RegExp(args.pattern ?? '^3000000\\d+$');
const out = args.out ?? `heap-${Date.now()}.heapsnapshot`;

if (!args.file) {
  const [target] = await (await fetch(`${args.inspector ?? 'http://127.0.0.1:9229'}/json`)).json();
  const socket = new WebSocket(target.webSocketDebuggerUrl, { maxPayload: 1 << 30 });
  await new Promise((resolve) => socket.once('open', resolve));
  const file = createWriteStream(out);
  let id = 0;
  const call = (method, params = {}) =>
    new Promise((resolve) => {
      const callId = ++id;
      const onMessage = (data) => {
        const message = JSON.parse(String(data));
        if (message.id === callId) {
          socket.off('message', onMessage);
          resolve(message.result);
        }
      };
      socket.on('message', onMessage);
      socket.send(JSON.stringify({ id: callId, method, params }));
    });
  socket.on('message', (data) => {
    const message = JSON.parse(String(data));
    if (message.method === 'HeapProfiler.addHeapSnapshotChunk') file.write(message.params.chunk);
  });
  await call('HeapProfiler.enable');
  await call('HeapProfiler.collectGarbage');
  await call('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
  await new Promise((resolve) => file.end(resolve));
  socket.close();
}

const snapshot = JSON.parse(readFileSync(args.file ?? out, 'utf8'));
const {
  node_fields: nodeFields,
  edge_fields: edgeFields,
  node_types: [nodeTypes],
  edge_types: [edgeTypes],
} = snapshot.snapshot.meta;
const nodeFieldCount = nodeFields.length;
const edgeFieldCount = edgeFields.length;
const { nodes, edges, strings } = snapshot;
const nodeTypeOffset = nodeFields.indexOf('type');
const nodeNameOffset = nodeFields.indexOf('name');
const nodeEdgeCountOffset = nodeFields.indexOf('edge_count');
const edgeTypeOffset = edgeFields.indexOf('type');
const edgeNameOffset = edgeFields.indexOf('name_or_index');
const edgeTargetOffset = edgeFields.indexOf('to_node');
const nodeCount = nodes.length / nodeFieldCount;

const retainers = Array.from({ length: nodeCount }, () => []);
for (let node = 0, edge = 0; node < nodeCount; node++) {
  const count = nodes[node * nodeFieldCount + nodeEdgeCountOffset];
  for (let outgoingEdgeIndex = 0; outgoingEdgeIndex < count; outgoingEdgeIndex++, edge += edgeFieldCount) {
    const type = edgeTypes[edges[edge + edgeTypeOffset]];
    if (type === 'weak') continue;
    retainers[edges[edge + edgeTargetOffset] / nodeFieldCount].push({
      from: node,
      type,
      name: edges[edge + edgeNameOffset],
    });
  }
}
const describe = (node) => {
  const type = nodeTypes[nodes[node * nodeFieldCount + nodeTypeOffset]];
  const name = strings[nodes[node * nodeFieldCount + nodeNameOffset]];
  return `${type}:${String(name).slice(0, 60)}`;
};
const label = (retainerEdge) =>
  retainerEdge.type === 'element' || retainerEdge.type === 'hidden'
    ? `[${retainerEdge.name}]`
    : `.${strings[retainerEdge.name] ?? retainerEdge.name}`;

const matching = [];
for (let node = 0; node < nodeCount; node++) {
  const type = nodeTypes[nodes[node * nodeFieldCount + nodeTypeOffset]];
  if (
    (type === 'string' || type === 'concatenated string' || type === 'sliced string') &&
    pattern.test(strings[nodes[node * nodeFieldCount + nodeNameOffset]])
  ) {
    matching.push(node);
  }
}
console.log(`${matching.length} strings match ${pattern}`);

const paths = new Map();
for (const start of matching.slice(0, 2000).filter((_, i) => i % 50 === 0)) {
  // breadth-first to the nearest root-ish node
  const seen = new Map([[start, null]]);
  const queue = [start];
  let found;
  for (let next = 0; next < queue.length && found === undefined; next++) {
    const node = queue[next];
    for (const retainerEdge of retainers[node]) {
      if (seen.has(retainerEdge.from)) continue;
      seen.set(retainerEdge.from, { node, retainerEdge });
      const type = nodeTypes[nodes[retainerEdge.from * nodeFieldCount + nodeTypeOffset]];
      if (type === 'synthetic' || seen.size > 200000) {
        found = retainerEdge.from;
        break;
      }
      queue.push(retainerEdge.from);
    }
  }
  if (found === undefined) continue;
  const chain = [];
  for (let at = found; seen.get(at); at = seen.get(at).node)
    chain.push(`${describe(at)} ${label(seen.get(at).retainerEdge)}`);
  const key = chain.slice(-12).join('\n   <- ');
  paths.set(key, (paths.get(key) ?? 0) + 1);
}
for (const [path, count] of [...paths]
  .sort((leftPathEntry, rightPathEntry) => rightPathEntry[1] - leftPathEntry[1])
  .slice(0, 5)) {
  console.log(`\n×${count}\n   ${path.split('\n   <- ').reverse().join('\n   <- ')}`);
}
