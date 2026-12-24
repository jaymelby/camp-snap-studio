/**
 * Lightweight in-memory File System Access API mock for Vitest unit tests.
 */

export class MockFileHandle {
  readonly kind = 'file' as const;
  readonly name: string;
  private data: Uint8Array;
  private lastModified: number;
  private corruptWrites: boolean;

  constructor(name: string, data: Uint8Array | string = new Uint8Array(), lastModified = Date.now(), corruptWrites = false) {
    this.name = name;
    this.data = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
    this.lastModified = lastModified;
    this.corruptWrites = corruptWrites;
  }

  async getFile(): Promise<File> {
    const copy = new Uint8Array(this.data);
    return new File([copy], this.name, { lastModified: this.lastModified });
  }

  async createWritable(): Promise<FileSystemWritableFileStream> {
    const chunks: Uint8Array[] = [];
    const self = this;

    const stream = new WritableStream<Uint8Array | ArrayBuffer | Blob | string>({
      async write(chunk) {
        if (typeof chunk === 'string') {
          chunks.push(new TextEncoder().encode(chunk));
        } else if (chunk instanceof Blob) {
          chunks.push(new Uint8Array(await chunk.arrayBuffer()));
        } else if (chunk instanceof ArrayBuffer) {
          chunks.push(new Uint8Array(chunk));
        } else {
          chunks.push(new Uint8Array(chunk));
        }
      },
      close() {
        const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
        const merged = new Uint8Array(total);
        let offset = 0;
        for (const c of chunks) {
          merged.set(c, offset);
          offset += c.byteLength;
        }
        if (self.corruptWrites && merged.byteLength > 4) {
          // Simulate truncated/corrupted disk write
          self.data = merged.slice(0, Math.floor(merged.byteLength / 2));
        } else {
          self.data = merged;
        }
        self.lastModified = Date.now();
      },
    });

    const origClose = stream.close.bind(stream);
    const origAbort = stream.abort.bind(stream);
    const writable = stream as unknown as FileSystemWritableFileStream;
    writable.write = async (data: FileSystemWriteChunkType) => {
      const writer = stream.getWriter();
      try {
        await writer.write(data as Uint8Array | Blob | string);
      } finally {
        writer.releaseLock();
      }
    };
    writable.close = async () => {
      await origClose();
    };
    writable.abort = async () => {
      await origAbort();
    };
    return writable;
  }

  async queryPermission(): Promise<PermissionState> {
    return 'granted';
  }
  async requestPermission(): Promise<PermissionState> {
    return 'granted';
  }
  async isSameEntry(other: FileSystemHandle): Promise<boolean> {
    return other === (this as unknown as FileSystemHandle);
  }
}

export class MockDirectoryHandle {
  readonly kind = 'directory' as const;
  readonly name: string;
  private children = new Map<string, MockDirectoryHandle | MockFileHandle>();
  public removedNames: string[] = [];
  public readOnly: boolean;
  public corruptFileWrites: boolean;

  constructor(name: string, options?: { readOnly?: boolean; corruptFileWrites?: boolean }) {
    this.name = name;
    this.readOnly = options?.readOnly ?? false;
    this.corruptFileWrites = options?.corruptFileWrites ?? false;
  }

  addFile(name: string, content: Uint8Array | string, lastModified = Date.now()): MockFileHandle {
    const fh = new MockFileHandle(name, content, lastModified, this.corruptFileWrites);
    this.children.set(name, fh);
    return fh;
  }

  addDir(name: string): MockDirectoryHandle {
    const dir = new MockDirectoryHandle(name, {
      readOnly: this.readOnly,
      corruptFileWrites: this.corruptFileWrites,
    });
    this.children.set(name, dir);
    return dir;
  }

  has(name: string): boolean {
    return this.children.has(name);
  }

  async getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<FileSystemDirectoryHandle> {
    const existing = this.children.get(name);
    if (existing) {
      if (existing.kind !== 'directory') throw new DOMException('Type mismatch', 'TypeMismatchError');
      return existing as unknown as FileSystemDirectoryHandle;
    }
    if (options?.create) {
      if (this.readOnly) throw new DOMException('Read-only directory', 'NotAllowedError');
      const created = this.addDir(name);
      return created as unknown as FileSystemDirectoryHandle;
    }
    throw new DOMException(`Directory not found: ${name}`, 'NotFoundError');
  }

  async getFileHandle(name: string, options?: { create?: boolean }): Promise<FileSystemFileHandle> {
    const existing = this.children.get(name);
    if (existing) {
      if (existing.kind !== 'file') throw new DOMException('Type mismatch', 'TypeMismatchError');
      return existing as unknown as FileSystemFileHandle;
    }
    if (options?.create) {
      if (this.readOnly) throw new DOMException('Read-only directory', 'NotAllowedError');
      const created = this.addFile(name, new Uint8Array());
      return created as unknown as FileSystemFileHandle;
    }
    throw new DOMException(`File not found: ${name}`, 'NotFoundError');
  }

  async removeEntry(name: string): Promise<void> {
    if (this.readOnly) throw new DOMException('Read-only directory', 'NotAllowedError');
    if (!this.children.has(name)) {
      throw new DOMException(`Not found: ${name}`, 'NotFoundError');
    }
    this.children.delete(name);
    this.removedNames.push(name);
  }

  async *entries(): AsyncIterableIterator<[string, FileSystemFileHandle | FileSystemDirectoryHandle]> {
    for (const [k, v] of this.children.entries()) {
      yield [k, v as unknown as FileSystemFileHandle | FileSystemDirectoryHandle];
    }
  }

  async *values(): AsyncIterableIterator<FileSystemFileHandle | FileSystemDirectoryHandle> {
    for (const v of this.children.values()) {
      yield v as unknown as FileSystemFileHandle | FileSystemDirectoryHandle;
    }
  }

  async *keys(): AsyncIterableIterator<string> {
    for (const k of this.children.keys()) {
      yield k;
    }
  }

  async queryPermission(): Promise<PermissionState> {
    return 'granted';
  }
  async requestPermission(): Promise<PermissionState> {
    return 'granted';
  }
  async isSameEntry(other: FileSystemHandle): Promise<boolean> {
    return other === (this as unknown as FileSystemHandle);
  }
}

export function makeFakeMp4Bytes(size: number, seed = 1): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(Math.max(16, size)));
  // Standard ISO BMFF "ftyp" header at bytes 4..7
  bytes[0] = 0x00;
  bytes[1] = 0x00;
  bytes[2] = 0x00;
  bytes[3] = 0x18;
  bytes[4] = 0x66; // f
  bytes[5] = 0x74; // t
  bytes[6] = 0x79; // y
  bytes[7] = 0x70; // p
  for (let i = 8; i < bytes.length; i++) {
    bytes[i] = (i * 31 + seed * 17) & 0xff;
  }
  return bytes;
}
