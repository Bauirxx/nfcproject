// Armazenamento dos uploads (ADR-0030). O que importa provar aqui é o que o Supabase Storage fazia por nós
// e que em disco passa a ser nossa responsabilidade: não sair da pasta do bucket e não substituir nada.
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ServiceUnavailableException } from '@nestjs/common';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { loadEnv } from '../config/env';
import { isSafeObjectPath, LocalObjectStore, objectStoreFactory, supabaseObjectStore, type SupabaseStorage } from './object-store';
import { PUBLIC_BUCKET, QUARANTINE_BUCKET } from './uploads.service';

const bytes = new Uint8Array([1, 2, 3, 4]);

describe('isSafeObjectPath', () => {
  it('aceita os nomes que o UploadsService gera', () => {
    expect(isSafeObjectPath(QUARANTINE_BUCKET, 'f47ac10b-58cc-4372-a567-0e02b2c3d479')).toBe(true);
    expect(isSafeObjectPath(PUBLIC_BUCKET, 'profile_photo/f47ac10b-58cc-4372-a567-0e02b2c3d479.webp')).toBe(true);
  });

  it.each([
    ['..', 'subir um nível'],
    ['../../etc/passwd', 'travessia'],
    ['profile_photo/../../etc/passwd', 'travessia pelo meio'],
    ['/etc/passwd', 'caminho absoluto'],
    ['..\\windows\\win.ini', 'barra invertida'],
    ['a/b/c', 'mais de dois segmentos'],
    ['.oculto', 'começar por ponto'],
    ['', 'vazio'],
  ])('recusa %s (%s)', (path) => {
    expect(isSafeObjectPath(PUBLIC_BUCKET, path)).toBe(false);
  });

  it('recusa um bucket que não seja minúsculas, dígitos e hífen', () => {
    expect(isSafeObjectPath('../outro', 'ficheiro')).toBe(false);
    expect(isSafeObjectPath('Public-Images', 'ficheiro')).toBe(false);
  });
});

describe('LocalObjectStore', () => {
  let raiz: string;
  let store: LocalObjectStore;

  beforeAll(async () => {
    raiz = await mkdtemp(join(tmpdir(), 'uploads-'));
    store = new LocalObjectStore(loadEnv({ UPLOADS_DRIVER: 'local', UPLOADS_LOCAL_DIR: raiz }));
  });

  it('grava e apaga, com o ficheiro dentro da pasta do bucket', async () => {
    await store.putObject(QUARANTINE_BUCKET, 'abc', bytes, 'image/png');
    const caminho = join(raiz, QUARANTINE_BUCKET, 'abc');
    expect(new Uint8Array(await readFile(caminho))).toEqual(bytes);

    await store.removeObjects(QUARANTINE_BUCKET, ['abc']);
    await expect(readFile(caminho)).rejects.toThrow();
    // Apagar o que já não existe não é um erro (a limpeza da quarentena corre num `finally`).
    await expect(store.removeObjects(QUARANTINE_BUCKET, ['abc'])).resolves.toBeUndefined();
  });

  it('não substitui um objeto existente', async () => {
    await store.putObject(PUBLIC_BUCKET, 'theme_logo/um.webp', bytes, 'image/webp');
    await expect(store.putObject(PUBLIC_BUCKET, 'theme_logo/um.webp', new Uint8Array([9]), 'image/webp')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(new Uint8Array(await readFile(join(raiz, PUBLIC_BUCKET, 'theme_logo/um.webp')))).toEqual(bytes);
  });

  it('recusa um nome que saia da pasta, sem tocar no disco', async () => {
    const vizinho = join(raiz, 'vizinho.txt');
    await writeFile(vizinho, 'original');
    await expect(store.putObject(PUBLIC_BUCKET, '../vizinho.txt', bytes, 'image/webp')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(await readFile(vizinho, 'utf8')).toBe('original');

    // E não apaga nada quando o nome é inválido.
    await store.removeObjects(PUBLIC_BUCKET, ['../vizinho.txt']);
    expect(await readFile(vizinho, 'utf8')).toBe('original');
  });

  it('sem pasta configurada não está configurado e resolve a nada', () => {
    const vazio = new LocalObjectStore(loadEnv({}));
    expect(vazio.configured).toBe(false);
    expect(vazio.resolve(PUBLIC_BUCKET, 'abc')).toBeNull();
  });
});

describe('objectStoreFactory', () => {
  const supabase = (storageConfigured = true) =>
    ({ storageConfigured, putObject: vi.fn(), removeObjects: vi.fn() }) satisfies SupabaseStorage;

  it('por omissão delega no Supabase Storage', async () => {
    const admin = supabase();
    const store = objectStoreFactory(loadEnv({}), admin);
    expect(store.configured).toBe(true);
    await store.putObject(PUBLIC_BUCKET, 'theme_logo/a.webp', bytes, 'image/webp');
    expect(admin.putObject).toHaveBeenCalledWith(PUBLIC_BUCKET, 'theme_logo/a.webp', bytes, 'image/webp');
  });

  it('o `configured` dos uploads é o do Storage, não o do Auth (ADR-0031)', () => {
    // Com o Storage noutro projeto, o Auth pode estar pronto e o Storage não — e o contrário.
    expect(supabaseObjectStore(supabase(false)).configured).toBe(false);
    expect(supabaseObjectStore(supabase(true)).configured).toBe(true);
  });

  it('com UPLOADS_DRIVER=local devolve o armazenamento em disco', () => {
    const store = objectStoreFactory(loadEnv({ UPLOADS_DRIVER: 'local', UPLOADS_LOCAL_DIR: '/dados/uploads' }), supabase());
    expect(store).toBeInstanceOf(LocalObjectStore);
    expect((store as LocalObjectStore).root).toBe('/dados/uploads');
  });
});
