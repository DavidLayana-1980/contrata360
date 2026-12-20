import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export interface StoredObject {
  storageKey: string;
  sha256Hash: string;
  sizeBytes: number;
}

export interface StorageAdapter {
  putObject(relativeKey: string, content: Buffer): Promise<StoredObject>;
  getObject(relativeKey: string): Promise<Buffer>;
  deleteObject(relativeKey: string): Promise<void>;
  computeSha256(content: Buffer): string;
}

class LocalFilesystemStorageAdapter implements StorageAdapter {
  private readonly baseDir: string;

  constructor(baseDir: string) {
    this.baseDir = path.resolve(baseDir);
  }

  private resolveSafePath(relativeKey: string): string {
    const cleanKey = relativeKey.replace(/^\/+/, '');
    if (!cleanKey || cleanKey.includes('\0')) {
      throw new Error('Clave de almacenamiento inválida.');
    }
    const resolved = path.resolve(this.baseDir, cleanKey);
    if (!resolved.startsWith(this.baseDir + path.sep)) {
      throw new Error('Acceso fuera del directorio de almacenamiento permitido.');
    }
    return resolved;
  }

  computeSha256(content: Buffer): string {
    return crypto.createHash('sha256').update(content).digest('hex');
  }

  async putObject(relativeKey: string, content: Buffer): Promise<StoredObject> {
    const fullPath = this.resolveSafePath(relativeKey);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, content);
    return {
      storageKey: relativeKey,
      sha256Hash: this.computeSha256(content),
      sizeBytes: content.byteLength,
    };
  }

  async getObject(relativeKey: string): Promise<Buffer> {
    const fullPath = this.resolveSafePath(relativeKey);
    return fs.readFile(fullPath);
  }

  async deleteObject(relativeKey: string): Promise<void> {
    const fullPath = this.resolveSafePath(relativeKey);
    await fs.rm(fullPath, { force: true });
  }
}

const storageDir = process.env['STORAGE_LOCAL_DIR'] || './storage/documents';
export const storageAdapter: StorageAdapter = new LocalFilesystemStorageAdapter(storageDir);