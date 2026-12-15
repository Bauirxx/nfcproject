// Uploads contra a base de dados real (só com DB_INTEGRATION=1). Dois blocos, com alcances diferentes:
//
//  1. «Máquina de estados e processamento»: corre sempre, com um Storage em memória (`fakeStorage`). Prova o
//     pedido, a posse, o envio único, a quarentena, a publicação, o consumo único e — sobre os bytes que
//     chegariam ao Storage — que a imagem publicada é WebP, limitada a 512 px e sem EXIF. O sharp é o real.
//  2. «Supabase Storage real»: só com a chave service_role no `.env`. Prova a única coisa que a memória não
//     prova: que o objeto publicado fica no bucket público e se busca por HTTPS. A imagem é apagada no fim.
//
// O que `processImage` e `checkUploadBytes` fazem isolados já está em `uploads.test.ts`.
import { NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import sharp from 'sharp';
import { afterAll, describe, expect, it } from 'vitest';
import type { SessionUser } from '../common/session-user';
import { loadEnv } from '../config/env';
import { DatabaseService } from '../database/database.service';
import { SupabaseAdminService } from '../supabase/supabase-admin.service';
import { fakeStorage } from '../test/integration';
import { ImageProcessorService } from './image-processor.service';
import { PUBLIC_BUCKET, QUARANTINE_BUCKET, UploadsService } from './uploads.service';
import { SERVICES } from '@nfc-business/shared/constants';

const enabled = process.env.DB_INTEGRATION === '1';
if (enabled) {
  try {
    process.loadEnvFile('.env');
  } catch {
    // Sem `.env`: usa o ambiente atual.
  }
}

const platform: SessionUser = {
  id: '00000000-0000-0000-0000-0000000000ee',
  name: 'Teste uploads',
  email: 'uploads@exemplo.test',
  role: 'platform_admin',
  companyId: null,
  companyName: null,
  services: [...SERVICES],
  mfaEnabled: true,
  mfaRequired: true,
};
const other: SessionUser = { ...platform, id: '00000000-0000-0000-0000-0000000000ef' };

/** JPEG grande (1200×900) com um texto no EXIF, para se ver se o metadado sobrevive ao processamento. */
const EXIF_MARK = 'Segredo do teste';
async function jpegComExif(): Promise<Uint8Array> {
  return new Uint8Array(
    await sharp({ create: { width: 1200, height: 900, channels: 3, background: '#2255aa' } })
      .jpeg()
      .withExif({ IFD0: { Copyright: EXIF_MARK } })
      .toBuffer(),
  );
}

const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');

describe.runIf(enabled)('Uploads: máquina de estados e processamento (base de dados real)', () => {
  const env = loadEnv({ ...process.env, NODE_ENV: 'test' });
  const database = new DatabaseService(env);
  const storage = fakeStorage();
  const uploads = new UploadsService(
    database,
    storage as unknown as SupabaseAdminService,
    new ImageProcessorService(env),
    env,
  );
  const ctx = { companyId: null, isPlatformAdmin: true };

  afterAll(async () => {
    await database.withContext(ctx, (db) =>
      db.query(`update app.uploads set status = 'consumed' where user_id = any($1::uuid[])`, [[platform.id, other.id]]),
    );
    await database.onModuleDestroy();
  });

  it('o pedido só o próprio preenche, uma vez, e a imagem publicada é WebP de 512 px sem EXIF', async () => {
    const jpeg = await jpegComExif();
    const fileId = await uploads.sign(platform, 'company_logo', 'image/jpeg', jpeg.length);

    // Outro utilizador não pode enviar para este pedido.
    await expect(uploads.receive(other, fileId, jpeg, 'image/jpeg')).rejects.toBeInstanceOf(NotFoundException);
    await uploads.receive(platform, fileId, jpeg, 'image/jpeg');
    // O mesmo pedido não aceita um segundo envio.
    await expect(uploads.receive(platform, fileId, jpeg, 'image/jpeg')).rejects.toBeInstanceOf(NotFoundException);

    // O original passou pela quarentena e saiu de lá; só o ficheiro público fica.
    expect(storage.writes).toContain(`${QUARANTINE_BUCKET}/${fileId}`);
    expect(storage.removals).toContain(`${QUARANTINE_BUCKET}/${fileId}`);
    expect([...storage.objects.keys()]).toEqual([expect.stringContaining(`${PUBLIC_BUCKET}/company_logo/`)]);

    // Consumo: fim errado dá 422; o certo devolve o endereço e só funciona uma vez.
    await expect(
      database.withContext(ctx, (db) => uploads.consume(db, platform, fileId, 'profile_photo')),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    const url = await database.withContext(ctx, (db) => uploads.consume(db, platform, fileId, 'company_logo'));
    expect(url).toMatch(/\/storage\/v1\/object\/public\/public-images\/company_logo\/[0-9a-f-]{36}\.webp$/);
    await expect(
      database.withContext(ctx, (db) => uploads.consume(db, platform, fileId, 'company_logo')),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);

    // Os bytes publicados são a saída real do sharp (regra 8: re-codificação, sem EXIF).
    const publicado = storage.objects.get(`${PUBLIC_BUCKET}/${url.split(`/${PUBLIC_BUCKET}/`)[1]!}`);
    expect(publicado?.contentType).toBe('image/webp');
    const bytes = Buffer.from(publicado!.bytes);
    const meta = await sharp(bytes).metadata();
    expect(meta.format).toBe('webp');
    expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBe(512);
    expect(meta.exif).toBeUndefined();
    expect(bytes.includes(Buffer.from(EXIF_MARK))).toBe(false);
  });

  it('recusa um SVG mesmo que o pedido diga PNG, sem escrever nada no Storage', async () => {
    const antes = storage.writes.length;
    const fileId = await uploads.sign(platform, 'company_logo', 'image/png', SVG.length);
    await expect(uploads.receive(platform, fileId, SVG, 'image/png')).rejects.toMatchObject({ status: 415 });
    expect(storage.writes.length).toBe(antes);
  });
});

describe.runIf(enabled && Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY))('Uploads: Supabase Storage real', () => {
  const env = loadEnv({ ...process.env, NODE_ENV: 'test' });
  const database = new DatabaseService(env);
  const admin = new SupabaseAdminService(env);
  const uploads = new UploadsService(database, admin, new ImageProcessorService(env), env);
  const published: string[] = [];

  afterAll(async () => {
    if (published.length > 0) await admin.removeObjects(PUBLIC_BUCKET, published);
    await database.onModuleDestroy();
  });

  it('o ficheiro publicado fica no bucket público e serve-se por HTTPS', async () => {
    const jpeg = await jpegComExif();
    const fileId = await uploads.sign(platform, 'company_logo', 'image/jpeg', jpeg.length);
    await uploads.receive(platform, fileId, jpeg, 'image/jpeg');
    const ctx = { companyId: null, isPlatformAdmin: true };
    const url = await database.withContext(ctx, (db) => uploads.consume(db, platform, fileId, 'company_logo'));
    published.push(url.split(`/${PUBLIC_BUCKET}/`)[1]!);
    expect(url).toMatch(/^https:\/\/.+\/storage\/v1\/object\/public\/public-images\/company_logo\/[0-9a-f-]{36}\.webp$/);

    const response = await fetch(url);
    expect(response.status).toBe(200);
    const bytes = Buffer.from(await response.arrayBuffer());
    const meta = await sharp(bytes).metadata();
    expect(meta.format).toBe('webp');
    expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBe(512);
    expect(bytes.includes(Buffer.from(EXIF_MARK))).toBe(false);
  });
});
