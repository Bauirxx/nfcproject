// A rota que serve as imagens do driver local (ADR-0030). É a única do backend que lê ficheiros do disco,
// por isso o que se prova aqui é sobretudo o que ela **não** serve.
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NotFoundException } from '@nestjs/common';
import type { Response } from 'express';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { loadEnv } from '../config/env';
import { LocalImagesController } from './local-images.controller';
import { LocalObjectStore, type ObjectStore } from './object-store';
import { PUBLIC_BUCKET } from './uploads.service';

const UUID = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4]);

/** Junta um stream num Buffer, para se ver o que o `StreamableFile` leva dentro. */
async function lerTudo(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const partes: Buffer[] = [];
  for await (const parte of stream) partes.push(Buffer.from(parte as Buffer));
  return Buffer.concat(partes);
}

function resposta() {
  const headers = new Map<string, string>();
  return {
    headers,
    res: { setHeader: vi.fn((name: string, value: string) => headers.set(name, value)) } as unknown as Response,
  };
}

describe('LocalImagesController', () => {
  let controller: LocalImagesController;
  let raiz: string;

  beforeAll(async () => {
    raiz = await mkdtemp(join(tmpdir(), 'imagens-'));
    await mkdir(join(raiz, PUBLIC_BUCKET, 'profile_photo'), { recursive: true });
    await writeFile(join(raiz, PUBLIC_BUCKET, 'profile_photo', `${UUID}.webp`), WEBP);
    // Um ficheiro fora do bucket, para as tentativas de travessia terem alvo.
    await writeFile(join(raiz, 'segredo.txt'), 'não sai daqui');
    controller = new LocalImagesController(new LocalObjectStore(loadEnv({ UPLOADS_DRIVER: 'local', UPLOADS_LOCAL_DIR: raiz })));
  });

  it('serve a imagem publicada como WebP e imutável', async () => {
    const { res, headers } = resposta();
    const ficheiro = await controller.image('profile_photo', `${UUID}.webp`, res);
    // `StreamableFile`, não `Buffer`: um Buffer devolvido de um controlador sai serializado como JSON.
    expect(ficheiro.getHeaders().type).toBe('image/webp');
    expect(new Uint8Array(await lerTudo(ficheiro.getStream()))).toEqual(WEBP);
    expect(headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
  });

  it.each([
    ['profile_photo', 'outro.webp', 'nome que não é um UUID'],
    ['profile_photo', `${UUID}.png`, 'extensão diferente de webp'],
    ['profile_photo', `${UUID}.webp.txt`, 'extensão dupla'],
    ['perfil', `${UUID}.webp`, 'fim fora da lista fechada'],
    ['..', 'segredo.txt', 'travessia pelo fim'],
    ['profile_photo', '../../segredo.txt', 'travessia pelo ficheiro'],
    ['profile_photo', `${UUID.toUpperCase()}.webp`, 'UUID em maiúsculas (não é o que geramos)'],
  ])('dá 404 em /%s/%s (%s)', async (purpose, file) => {
    const { res } = resposta();
    await expect(controller.image(purpose, file, res)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('dá 404 a tudo quando o armazenamento é o Supabase Storage', async () => {
    const supabase = { configured: true, putObject: vi.fn(), removeObjects: vi.fn() } satisfies ObjectStore;
    const { res } = resposta();
    await expect(new LocalImagesController(supabase).image('profile_photo', `${UUID}.webp`, res)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
