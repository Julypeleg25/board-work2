/** Subscribed entity IDs can change only while this socket has an open entityVersionChanges stream. */
export class EntityVersionStreamRequiredError extends Error {}

/** This socket already has an open entityVersionChanges stream. */
export class EntityVersionStreamAlreadyActiveError extends Error {}
