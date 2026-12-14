// Turning a drop or a file picker into a flat list of files, folders included.
//
// Dropped folders are walked with the File and Directory Entries API
// (DataTransferItem.webkitGetAsEntry). The entry types are described
// structurally here so the walk can be unit-tested without a browser.
// File names and paths are untrusted text: they are only ever displayed with
// textContent, never parsed or interpreted.

export interface CollectedFile {
  readonly file: File;
  /** Path relative to what was dropped or picked, "/"-separated. */
  readonly path: string;
}

export interface CollectLimits {
  /** Stop after this many files (huge folders would exhaust memory). */
  readonly maxFiles: number;
  /** Do not descend deeper than this many folder levels. */
  readonly maxDepth: number;
}

export interface CollectResult {
  readonly files: CollectedFile[];
  /** True if maxFiles or maxDepth cut the walk short. */
  readonly truncated: boolean;
  /** Entries the browser refused to open (permissions, vanished files). */
  readonly unreadable: number;
}

export const DEFAULT_LIMITS: CollectLimits = { maxFiles: 50_000, maxDepth: 64 };

export interface EntryLike {
  readonly isFile: boolean;
  readonly isDirectory: boolean;
  readonly name: string;
  readonly fullPath: string;
}

export interface FileEntryLike extends EntryLike {
  file(success: (file: File) => void, failure?: (error: unknown) => void): void;
}

export interface DirectoryReaderLike {
  readEntries(success: (entries: EntryLike[]) => void, failure?: (error: unknown) => void): void;
}

export interface DirectoryEntryLike extends EntryLike {
  createReader(): DirectoryReaderLike;
}

function isFileEntry(entry: EntryLike): entry is FileEntryLike {
  return entry.isFile && typeof (entry as Partial<FileEntryLike>).file === 'function';
}

function isDirectoryEntry(entry: EntryLike): entry is DirectoryEntryLike {
  return entry.isDirectory && typeof (entry as Partial<DirectoryEntryLike>).createReader === 'function';
}

function relativePath(entry: EntryLike): string {
  const path = entry.fullPath.replace(/^\/+/, '');
  return path === '' ? entry.name : path;
}

function fileOf(entry: FileEntryLike): Promise<File> {
  return new Promise((resolve, reject) => {
    entry.file(resolve, reject);
  });
}

/** readEntries returns children in batches (100 in Chrome); empty = done. */
async function childrenOf(directory: DirectoryEntryLike): Promise<EntryLike[]> {
  const reader = directory.createReader();
  const all: EntryLike[] = [];
  for (;;) {
    const batch = await new Promise<EntryLike[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (batch.length === 0) {
      return all;
    }
    all.push(...batch);
  }
}

/**
 * Must be called synchronously inside the drop event handler: the browser
 * empties the DataTransfer as soon as the handler returns.
 */
export function entriesFromDataTransfer(items: DataTransferItemList): { entries: EntryLike[]; files: File[] } {
  const entries: EntryLike[] = [];
  const files: File[] = [];
  for (const item of Array.from(items)) {
    if (item.kind !== 'file') {
      continue;
    }
    const entry = typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null;
    if (entry !== null) {
      entries.push(entry);
      continue;
    }
    const file = item.getAsFile();
    if (file !== null) {
      files.push(file);
    }
  }
  return { entries, files };
}

/** Walks dropped entries depth-first, without recursion. */
export async function collectFromEntries(
  roots: readonly EntryLike[],
  limits: CollectLimits = DEFAULT_LIMITS,
): Promise<CollectResult> {
  const files: CollectedFile[] = [];
  let truncated = false;
  let unreadable = 0;
  const stack: { entry: EntryLike; depth: number }[] = roots.map((entry) => ({ entry, depth: 0 })).reverse();

  while (stack.length > 0) {
    const top = stack.pop();
    if (top === undefined) {
      break;
    }
    const { entry, depth } = top;
    if (files.length >= limits.maxFiles) {
      truncated = true;
      break;
    }
    if (isFileEntry(entry)) {
      try {
        files.push({ file: await fileOf(entry), path: relativePath(entry) });
      } catch {
        unreadable += 1;
      }
    } else if (isDirectoryEntry(entry)) {
      if (depth >= limits.maxDepth) {
        truncated = true;
        continue;
      }
      let children: EntryLike[];
      try {
        children = await childrenOf(entry);
      } catch {
        unreadable += 1;
        continue;
      }
      // Sorted so the result order does not depend on the file system.
      children.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      for (let i = children.length - 1; i >= 0; i -= 1) {
        const child = children[i];
        if (child !== undefined) {
          stack.push({ entry: child, depth: depth + 1 });
        }
      }
    }
  }
  return { files, truncated, unreadable };
}

/** Files from <input type="file" multiple> or <input webkitdirectory>. */
export function collectFromFileList(
  list: ArrayLike<File>,
  limits: CollectLimits = DEFAULT_LIMITS,
): CollectResult {
  const files: CollectedFile[] = [];
  const all = Array.from(list);
  for (const file of all.slice(0, limits.maxFiles)) {
    // A string in browsers ('' for plain picks); absent in some other runtimes.
    const relative: unknown = file.webkitRelativePath;
    const path = typeof relative === 'string' && relative !== '' ? relative : file.name;
    files.push({ file, path });
  }
  return { files, truncated: all.length > limits.maxFiles, unreadable: 0 };
}

/** Everything from a drop event: folders walked, loose files appended. */
export async function collectFromDrop(
  dropped: { entries: EntryLike[]; files: File[] },
  limits: CollectLimits = DEFAULT_LIMITS,
): Promise<CollectResult> {
  const walked = await collectFromEntries(dropped.entries, limits);
  const room = Math.max(0, limits.maxFiles - walked.files.length);
  const loose = collectFromFileList(dropped.files, { ...limits, maxFiles: room });
  return {
    files: [...walked.files, ...loose.files],
    truncated: walked.truncated || loose.truncated,
    unreadable: walked.unreadable,
  };
}
