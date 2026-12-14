// Folder walking for drag-and-drop and <input webkitdirectory>, with fake
// File and Directory Entries API objects.

import { describe, expect, it } from 'vitest';

import {
  collectFromDrop,
  collectFromEntries,
  collectFromFileList,
  type DirectoryEntryLike,
  type EntryLike,
  type FileEntryLike,
} from '../../src/scan/collect-files';

function fileEntry(fullPath: string, options: { unreadable?: boolean } = {}): FileEntryLike {
  const name = fullPath.split('/').at(-1) ?? fullPath;
  return {
    isFile: true,
    isDirectory: false,
    name,
    fullPath,
    file(success, failure) {
      setTimeout(() => {
        if (options.unreadable === true) {
          failure?.(new Error('NotReadableError'));
        } else {
          success(new File([fullPath], name));
        }
      }, 0);
    },
  };
}

/** A directory whose reader returns children in batches, like Chrome (100). */
function dirEntry(fullPath: string, children: EntryLike[], batch = 2): DirectoryEntryLike {
  const name = fullPath.split('/').at(-1) ?? fullPath;
  return {
    isFile: false,
    isDirectory: true,
    name,
    fullPath,
    createReader() {
      let position = 0;
      return {
        readEntries(success) {
          setTimeout(() => {
            const slice = children.slice(position, position + batch);
            position += slice.length;
            success(slice);
          }, 0);
        },
      };
    },
  };
}

describe('collectFromEntries', () => {
  it('walks nested folders, reading every batch, in sorted order', async () => {
    const tree = dirEntry('/photos', [
      fileEntry('/photos/c.jpg'),
      dirEntry('/photos/2024', [fileEntry('/photos/2024/b.jpg'), fileEntry('/photos/2024/a.jpg')]),
      fileEntry('/photos/a.jpg'),
      fileEntry('/photos/b.jpg'),
      dirEntry('/photos/empty', []),
    ]);
    const result = await collectFromEntries([tree, fileEntry('/top.txt')]);
    expect(result.files.map((f) => f.path)).toEqual([
      'photos/2024/a.jpg',
      'photos/2024/b.jpg',
      'photos/a.jpg',
      'photos/b.jpg',
      'photos/c.jpg',
      'top.txt',
    ]);
    expect(result.truncated).toBe(false);
    expect(result.unreadable).toBe(0);
    expect(await result.files[0]?.file.text()).toBe('/photos/2024/a.jpg');
  });

  it('stops at maxFiles and says so', async () => {
    const many = Array.from({ length: 10 }, (_, i) => fileEntry(`/d/f${i}`));
    const result = await collectFromEntries([dirEntry('/d', many)], { maxFiles: 4, maxDepth: 10 });
    expect(result.files).toHaveLength(4);
    expect(result.truncated).toBe(true);
  });

  it('exactly maxFiles files is not truncation', async () => {
    const four = Array.from({ length: 4 }, (_, i) => fileEntry(`/d/f${i}`));
    const result = await collectFromEntries([dirEntry('/d', four)], { maxFiles: 4, maxDepth: 10 });
    expect(result.files).toHaveLength(4);
    expect(result.truncated).toBe(false);
  });

  it('does not descend below maxDepth', async () => {
    let deep: EntryLike = fileEntry('/a/b/c/d/deep.txt');
    for (const path of ['/a/b/c/d', '/a/b/c', '/a/b', '/a']) {
      deep = dirEntry(path, path === '/a/b' ? [deep, fileEntry('/a/b/shallow.txt')] : [deep]);
    }
    const result = await collectFromEntries([deep], { maxFiles: 100, maxDepth: 2 });
    expect(result.files.map((f) => f.path)).toEqual(['a/b/shallow.txt']);
    expect(result.truncated).toBe(true);
  });

  it('counts files the browser cannot open and continues', async () => {
    const result = await collectFromEntries([
      dirEntry('/d', [fileEntry('/d/ok1'), fileEntry('/d/locked', { unreadable: true }), fileEntry('/d/ok2')]),
    ]);
    expect(result.files.map((f) => f.path)).toEqual(['d/ok1', 'd/ok2']);
    expect(result.unreadable).toBe(1);
  });

  it('keeps hostile-looking names as plain data', async () => {
    const name = '<img src=x onerror=alert(1)>.exe';
    const result = await collectFromEntries([fileEntry(`/${name}`)]);
    expect(result.files[0]?.path).toBe(name);
  });
});

describe('collectFromFileList', () => {
  it('uses webkitRelativePath for folder picks and the name otherwise', () => {
    const plain = new File(['a'], 'a.txt');
    const inFolder = new File(['b'], 'b.txt');
    Object.defineProperty(inFolder, 'webkitRelativePath', { value: 'folder/sub/b.txt' });
    const result = collectFromFileList([plain, inFolder]);
    expect(result.files.map((f) => f.path)).toEqual(['a.txt', 'folder/sub/b.txt']);
    expect(result.truncated).toBe(false);
  });

  it('applies maxFiles', () => {
    const files = Array.from({ length: 5 }, (_, i) => new File([], `f${i}`));
    const result = collectFromFileList(files, { maxFiles: 3, maxDepth: 1 });
    expect(result.files).toHaveLength(3);
    expect(result.truncated).toBe(true);
  });
});

describe('collectFromDrop', () => {
  it('combines walked folders and loose files under one limit', async () => {
    const dropped = {
      entries: [dirEntry('/d', [fileEntry('/d/1'), fileEntry('/d/2')])],
      files: [new File([], 'loose1'), new File([], 'loose2')],
    };
    const all = await collectFromDrop(dropped);
    expect(all.files.map((f) => f.path)).toEqual(['d/1', 'd/2', 'loose1', 'loose2']);
    const limited = await collectFromDrop(dropped, { maxFiles: 3, maxDepth: 5 });
    expect(limited.files.map((f) => f.path)).toEqual(['d/1', 'd/2', 'loose1']);
    expect(limited.truncated).toBe(true);
  });
});
