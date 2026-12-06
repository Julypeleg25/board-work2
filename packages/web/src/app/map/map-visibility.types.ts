import type { BoardResult } from '@herd/contract';

export interface MapVisibilityState {
  shownOnMap: Readonly<Record<string, boolean>>;
  showChildren: Readonly<Record<string, boolean>>;
  seq: number;
  eagleActions: Readonly<Record<string, ExplicitAction>>;
  folderSeq: Readonly<Record<string, number>>;
  allAction: ExplicitAction | null;
}

export interface ExplicitAction {
  show: boolean;
  seq: number;
}

export interface VisibilityChanges {
  show: string[];
  hide: string[];
}

export interface VisibilityResolution {
  changes: VisibilityChanges;
  actions: Record<string, ExplicitAction>;
}

export interface EagleIdsSelection {
  eagleIds: string[];
}

export interface EagleVisibilityChange extends EagleIdsSelection {
  show: boolean;
}

export interface FolderVisibilityChange extends EagleVisibilityChange {
  folderIds: string[];
}

export interface ResolvedVisibilityChange {
  changes: VisibilityChanges;
  actions?: Record<string, ExplicitAction>;
}

export interface MapState extends MapVisibilityState {
  saved: readonly string[];
}

export interface FolderContents {
  eagleIds: string[];
  folderIds: string[];
}

export interface BoardMembership {
  result: BoardResult;
  folders: Map<string, string[]>;
}
