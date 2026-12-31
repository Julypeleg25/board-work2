interface BoardFilterOption {
  readonly id: string;
  readonly name: string | null;
}

export interface BoardFilterOptions {
  readonly otters: readonly BoardFilterOption[];
  readonly fangs: readonly string[];
  readonly tangles: readonly string[];
  readonly tangleReasons: readonly string[];
  readonly wolves: readonly BoardFilterOption[];
  readonly hawks: readonly BoardFilterOption[];
  readonly boars: readonly BoardFilterOption[];
}
