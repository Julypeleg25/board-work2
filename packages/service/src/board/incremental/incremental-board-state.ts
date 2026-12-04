import {
  ROOT_GROUP_ID,
  SortDirection,
  SortOption,
  type BoardResult,
  type GroupOption,
  type Sort,
} from '@herd/contract';
import type { BoardMemberRow, MutableBoardGroup } from '../query/board-query.types';
import { buildChildGroupId } from '../query/tree-assembler';
import { toSharedString } from './shared-strings';

/** A member's sort value as stored: a number (NaN for null) on numeric sorts, text or null otherwise. */
type SortValue = string | number | null;
type GroupKeys = readonly (string | null)[];

/**
 * One complete group path and its members in board order; an ungrouped board has a single leaf without keys. Members
 * are two parallel arrays, not objects: the shared eagle ID strings, and the sort values when the board does not
 * sort by eagle ID.
 */
interface Leaf {
  readonly pathKey: string;
  readonly groupKeys: GroupKeys;
  /** The id of the group at each depth of the path. */
  readonly groupIds: readonly string[];
  eagleIds: string[];
  readonly sortValues?: SortValue[];
  /**
   * What the last result was given: `eagleIds` itself when every member was displayed, a copy of the displayed prefix
   * otherwise. Results are never modified, so a leaf whose own array was given out copies it before changing it.
   */
  displayedEagleIds?: readonly string[];
}

/** Shared by every group without children or without eagles of its own; never modified. */
const NO_IDS: string[] = [];

const NUMERIC_SORT_FIELDS: ReadonlySet<SortOption> = new Set([
  SortOption.GROVE_RANK,
  SortOption.RESERVE_RANK,
  SortOption.LATEST_EVENT_AT,
]);

/**
 * Orders text as PostgreSQL's "C" collation orders its UTF-8 bytes, which is code point order. JavaScript compares
 * UTF-16 code units, where a surrogate (a code point above U+FFFF) sorts below U+E000..U+FFFF; the units are remapped
 * so surrogates come last.
 */
const toCodePointRank = (codeUnit: number): number => {
  if (codeUnit < 0xd800) return codeUnit;

  return codeUnit <= 0xdfff ? codeUnit + 0x2000 : codeUnit - 0x800;
};

export const compareCodePoints = (left: string, right: string): number => {
  if (left === right) return 0;
  const sharedLength = Math.min(left.length, right.length);

  for (let index = 0; index < sharedLength; index += 1) {
    const leftUnit = left.charCodeAt(index);
    const rightUnit = right.charCodeAt(index);

    if (leftUnit !== rightUnit) return toCodePointRank(leftUnit) - toCodePointRank(rightUnit);
  }

  return left.length - right.length;
};

/**
 * The board statement's sibling order at one level: the key's bytes with a null key read as 'null', and the null key
 * before the literal 'null'.
 */
const compareGroupKeys = (left: string | null, right: string | null): number =>
  compareCodePoints(left ?? 'null', right ?? 'null') || Number(left !== null) - Number(right !== null);

const compareLeaves = (left: Leaf, right: Leaf): number => {
  for (let depth = 0; depth < left.groupKeys.length; depth += 1) {
    const order = compareGroupKeys(left.groupKeys[depth], right.groupKeys[depth]);

    if (order) return order;
  }

  return 0;
};

/**
 * Every member of one board in pod memory, including those beyond the display limit: its leaf group and its place in
 * that leaf's order. Changed eagles are applied one by one (remove the old place, insert the new one by binary
 * search); totals and full group counts follow from the membership, and the displayed result is cut from it.
 *
 * Memory per member is one map entry (eagle ID to leaf) and one or two array slots; ID strings and text sort values
 * are shared by every board of the pod.
 *
 * Text sort values and eagle IDs are compared by code point. The board statement compares them with the database's
 * collation, so the two agree only where that collation orders the stored values the same way (true for "C", and for
 * values made of digits and same-case letters under en_US). Prototype assumption; the shadow check reports violations.
 */
export class IncrementalBoardState {
  private readonly leavesByEagleId = new Map<string, Leaf>();
  private readonly leavesByPath = new Map<string, Leaf>();
  /** Leaves in display order; rebuilt after a leaf is added or removed. */
  private orderedLeaves?: Leaf[];
  private readonly sortsByEagleId: boolean;
  private readonly isNumericSort: boolean;
  private readonly direction: 1 | -1;

  constructor(
    private readonly groupBy: readonly GroupOption[],
    sort: Sort,
  ) {
    this.sortsByEagleId = sort.field === SortOption.EAGLE_ID;
    this.isNumericSort = NUMERIC_SORT_FIELDS.has(sort.field);
    this.direction = sort.direction === SortDirection.DESC ? -1 : 1;
  }

  get memberCount(): number {
    return this.leavesByEagleId.size;
  }

  /** Replaces the whole membership; rows arrive in no particular order. */
  replaceAll(rows: readonly BoardMemberRow[]): void {
    this.leavesByEagleId.clear();
    this.leavesByPath.clear();
    this.orderedLeaves = undefined;

    const membersByLeaf = new Map<Leaf, [eagleId: string, sortValue: SortValue][]>();

    for (const row of rows) {
      const leaf = this.getOrAddLeaf(row.slice(2) as GroupKeys);
      let members = membersByLeaf.get(leaf);

      if (!members) membersByLeaf.set(leaf, (members = []));

      members.push([toSharedString(row[0]), this.toStoredSortValue(row[1])]);
    }

    for (const [leaf, members] of membersByLeaf) {
      members.sort((left, right) => this.compareMembers(left[0], left[1], right[0], right[1]));

      // Exact-size arrays: most leaves of a finely grouped board hold one or two members.
      leaf.eagleIds = members.map((member) => member[0]);
      if (leaf.sortValues) for (const member of members) leaf.sortValues.push(member[1]);
      for (const eagleId of leaf.eagleIds) this.leavesByEagleId.set(eagleId, leaf);
    }
  }

  /**
   * Applies one read of the changed eagles: those among `rows` are members now, the rest are not. Returns whether
   * the membership, a group path or an order changed.
   */
  applyChanges(changedEagleIds: readonly string[], rows: readonly BoardMemberRow[]): boolean {
    const rowsById = new Map(rows.map((row) => [row[0], row]));
    let hasChanged = false;

    for (const eagleId of changedEagleIds) {
      const row = rowsById.get(eagleId);
      const leaf = this.leavesByEagleId.get(eagleId);

      if (!row) {
        if (leaf) {
          this.removeMember(eagleId, leaf);
          hasChanged = true;
        }
        continue;
      }

      const groupKeys = row.slice(2) as GroupKeys;
      const sortValue = this.toStoredSortValue(row[1]);

      if (leaf) {
        const position = leaf.eagleIds.indexOf(eagleId);

        if (
          leaf.pathKey === JSON.stringify(groupKeys) &&
          (!leaf.sortValues || Object.is(leaf.sortValues[position], sortValue))
        ) {
          continue;
        }

        this.removeMember(eagleId, leaf, position);
      }

      this.addMember(toSharedString(eagleId), sortValue, groupKeys);
      hasChanged = true;
    }

    return hasChanged;
  }

  /**
   * The displayed result: the first `limit` members in board order, in the shape the board statement's tree
   * assembler gives. A leaf's displayed ids are the same array as in the previous result while the leaf is unchanged.
   */
  buildResult(limit: number): BoardResult {
    const leaves = this.getOrderedLeaves();
    const total = this.leavesByEagleId.size;

    if (!this.groupBy.length) {
      const eagleIds = leaves.length ? this.getDisplayedEagleIds(leaves[0], limit) : [];

      return { total, limit, truncated: total > eagleIds.length, eagleIds, rootGroupIds: [], groups: {} };
    }

    const fullCountsByGroupId = new Map<string, number>();

    for (const leaf of leaves) {
      for (const groupId of leaf.groupIds) {
        fullCountsByGroupId.set(groupId, (fullCountsByGroupId.get(groupId) ?? 0) + leaf.eagleIds.length);
      }
    }

    const groups: Record<string, MutableBoardGroup> = {};
    const rootGroupIds: string[] = [];
    let displayedCount = 0;

    for (const leaf of leaves) {
      if (displayedCount >= limit) break;

      const eagleIds = this.getDisplayedEagleIds(leaf, limit - displayedCount);
      let parentGroup: MutableBoardGroup | undefined;

      for (let depth = 0; depth < this.groupBy.length; depth += 1) {
        const groupId = leaf.groupIds[depth];
        let group = groups[groupId];

        if (!group) {
          group = {
            id: groupId,
            parentId: parentGroup?.id ?? ROOT_GROUP_ID,
            depth,
            option: this.groupBy[depth],
            key: leaf.groupKeys[depth],
            fullEagleCount: fullCountsByGroupId.get(groupId)!,
            eagleCount: 0,
            childIds: NO_IDS,
            eagleIds: NO_IDS,
          };
          groups[groupId] = group;

          if (!parentGroup) rootGroupIds.push(groupId);
          else if (parentGroup.childIds === NO_IDS) parentGroup.childIds = [groupId];
          else parentGroup.childIds.push(groupId);
        }

        group.eagleCount += eagleIds.length;
        parentGroup = group;
      }

      // Results are never modified, so the leaf group may hold the shared displayed array itself.
      parentGroup!.eagleIds = eagleIds as string[];
      displayedCount += eagleIds.length;
    }

    return { total, limit, truncated: total > displayedCount, eagleIds: [], rootGroupIds, groups };
  }

  private getDisplayedEagleIds(leaf: Leaf, limit: number): readonly string[] {
    const displayedCount = Math.min(leaf.eagleIds.length, limit);

    if (leaf.displayedEagleIds?.length !== displayedCount) {
      leaf.displayedEagleIds =
        displayedCount === leaf.eagleIds.length ? leaf.eagleIds : leaf.eagleIds.slice(0, displayedCount);
    }

    return leaf.displayedEagleIds;
  }

  private toStoredSortValue(sortValue: string | number | null): SortValue {
    if (this.sortsByEagleId) return null;
    if (this.isNumericSort) return sortValue === null ? NaN : (sortValue as number);

    return sortValue === null ? null : toSharedString(sortValue as string);
  }

  /** The requested field with nulls last in both directions, then ascending eagle ID; by eagle ID alone otherwise. */
  private compareMembers(
    leftId: string,
    leftValue: SortValue,
    rightId: string,
    rightValue: SortValue,
  ): number {
    if (this.sortsByEagleId) return this.direction * compareCodePoints(leftId, rightId);

    if (this.isNumericSort) {
      const isLeftNull = Number.isNaN(leftValue);
      const isRightNull = Number.isNaN(rightValue);

      if (isLeftNull !== isRightNull) return isLeftNull ? 1 : -1;
      if (!isLeftNull && leftValue !== rightValue) {
        return this.direction * ((leftValue as number) - (rightValue as number));
      }
    } else if (leftValue !== rightValue) {
      if (leftValue === null || rightValue === null) return leftValue === null ? 1 : -1;

      return this.direction * compareCodePoints(leftValue as string, rightValue as string);
    }

    return compareCodePoints(leftId, rightId);
  }

  private getOrderedLeaves(): Leaf[] {
    this.orderedLeaves ??= [...this.leavesByPath.values()].sort(compareLeaves);

    return this.orderedLeaves;
  }

  private getOrAddLeaf(groupKeys: GroupKeys): Leaf {
    const pathKey = JSON.stringify(groupKeys);
    let leaf = this.leavesByPath.get(pathKey);

    if (!leaf) {
      const groupIds: string[] = [];

      groupKeys.forEach((groupKey, depth) => {
        groupIds.push(
          buildChildGroupId(depth ? groupIds[depth - 1] : ROOT_GROUP_ID, this.groupBy[depth], groupKey),
        );
      });
      leaf = { pathKey, groupKeys, groupIds, eagleIds: [], sortValues: this.sortsByEagleId ? undefined : [] };
      this.leavesByPath.set(pathKey, leaf);
      this.orderedLeaves = undefined;
    }

    return leaf;
  }

  private addMember(eagleId: string, sortValue: SortValue, groupKeys: GroupKeys): void {
    const leaf = this.getOrAddLeaf(groupKeys);
    const position = this.findInsertPosition(leaf, eagleId, sortValue);
    this.releaseDisplayedEagleIds(leaf);
    leaf.eagleIds.splice(position, 0, eagleId);
    leaf.sortValues?.splice(position, 0, sortValue);
    this.leavesByEagleId.set(eagleId, leaf);
  }

  private removeMember(eagleId: string, leaf: Leaf, position = leaf.eagleIds.indexOf(eagleId)): void {
    this.releaseDisplayedEagleIds(leaf);
    leaf.eagleIds.splice(position, 1);
    leaf.sortValues?.splice(position, 1);
    this.leavesByEagleId.delete(eagleId);

    if (!leaf.eagleIds.length) {
      this.leavesByPath.delete(leaf.pathKey);
      this.orderedLeaves = undefined;
    }
  }

  /** Before a leaf changes: a result may hold its array, which then stays with the result. */
  private releaseDisplayedEagleIds(leaf: Leaf): void {
    if (leaf.displayedEagleIds === leaf.eagleIds) leaf.eagleIds = leaf.eagleIds.slice();

    leaf.displayedEagleIds = undefined;
  }

  /** Where a member that is not in the leaf belongs. */
  private findInsertPosition(leaf: Leaf, eagleId: string, sortValue: SortValue): number {
    let low = 0;
    let high = leaf.eagleIds.length;

    while (low < high) {
      const middle = (low + high) >>> 1;
      const order = this.compareMembers(
        leaf.eagleIds[middle],
        leaf.sortValues ? leaf.sortValues[middle] : null,
        eagleId,
        sortValue,
      );

      if (order < 0) low = middle + 1;
      else high = middle;
    }

    return low;
  }
}
