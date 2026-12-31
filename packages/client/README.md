# The reference client

This package is the reference client. The real client is adapted from it, so it is kept correct against the
API. It also lets the service be run and tested from a browser.

| Folder | Holds |
|---|---|
| `transport` | The WebSocket connection and the GraphQL calls. |
| `subscriptions` | Keeping a set of subscriptions open, and the retry policy. |
| `connection` | The connection state. |
| `state` | The boards store: actions, reducer, selectors, saved boards, board rows. |
| `eagle-views` | The cache of eagle data, the visible range, and the entity version subscriptions. |
| `filter-options` | The filter options state. |
| `effects` | The streams that connect the store to the transport. |
| `angular` | The provider that installs all of this in an Angular app. |
| `diagnostics`, `models` | Client diagnostics; the client's own view types. |

The folders are in `src`.

**It does not ship.** In the actual repo the client is implemented only in `apps/client`, adapted from this
package. This package must still follow every change of the API: a new or removed operation, field or
enum value changes this package in the same piece of work.
