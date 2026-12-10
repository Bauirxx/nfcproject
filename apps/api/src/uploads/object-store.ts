// Onde ficam os objetos dos uploads (regra 8). Duas implementações com a mesma interface estreita:
//
//   - o Supabase Storage, que é o de produção (`SupabaseAdminService`, a única parte do backend com a
//     chave service_role);
//   - o disco, que serve só ao stack local em Docker (ADR-0030), onde não há Storage.
//
// A interface tem de propósito três métodos e nada mais: o `UploadsService` continua a decidir tudo o que
// importa (posse, quarentena, re-codificação, consumo único) e o armazenamento só grava e apaga bytes.
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import type { Env } from '../config/env';

export interface ObjectStore {
  /** `false` quando falta a configuração: quem chama responde 503 em vez de falhar a meio. */
  readonly configured: boolean;
  /** Grava sem substituir: os nomes são gerados pelo sistema, por isso uma colisão é um erro. */
  putObject(bucket: string, path: string, bytes: Uint8Array, contentType: string): Promise<void>;
  removeObjects(bucket: string, paths: string[]): Promise<void>;
}

/** Símbolo de injeção do armazenamento escolhido pelo `UPLOADS_DRIVER`. */
export const OBJECT_STORE = Symbol('OBJECT_STORE');

/**
 * Base dos endereços públicos do driver local. É um **caminho na mesma origem**, não um URL absoluto, por
 * duas razões: `toSafeImageUrl` (packages/shared/src/links.ts) só aceita https ou caminhos próprios, e um
 * caminho continua a funcionar quer o frontend esteja no contentor (porta 8080) quer no Vite (5173).
 */
export const LOCAL_PUBLIC_BASE = '/api/public/images/';

/**
 * Nome de objeto aceitável: um ou dois segmentos de `[A-Za-z0-9._-]`, sem começar por ponto. Os nomes que
 * o `UploadsService` gera são `<uuid>` e `<fim>/<uuid>.webp`, por isso isto não aperta nada de verdadeiro —
 * e recusa `..`, `/` inicial, barras invertidas e tudo o que saísse da pasta do bucket.
 */
const SAFE_PATH = /^[A-Za-z0-9_-][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]*)?$/;
const SAFE_BUCKET = /^[a-z0-9][a-z0-9-]*$/;

/** `true` se o nome é seguro para usar como caminho dentro da pasta do bucket. */
export function isSafeObjectPath(bucket: string, path: string): boolean {
  return (
    // Sem ReDoS: as duas expressões são ancoradas nos dois extremos e só têm classes de caracteres com
    // `*`, sem alternância nem quantificadores sobrepostos. O `/` não pertence à classe que o antecede
    // em `SAFE_PATH`, por isso o grupo opcional também não cria ambiguidade. O tempo é linear.
    // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos
    SAFE_BUCKET.test(bucket) &&
    SAFE_PATH.test(path) &&
    !path.split('/').includes('..') &&
    !path.includes('\0')
  );
}

/**
 * Armazenamento em disco. Cada objeto é um ficheiro em `<UPLOADS_LOCAL_DIR>/<bucket>/<path>`.
 *
 * Não imita o Storage em mais nada: não há políticas, não há URLs assinados e não há tipos de conteúdo
 * guardados — o único tipo que chega ao público é o WebP que o `sharp` produziu. Quem serve os ficheiros é
 * o `LocalImagesController`, que valida outra vez o nome antes de ler.
 */
@Injectable()
export class LocalObjectStore implements ObjectStore {
  private readonly logger = new Logger('UploadsLocal');
  readonly root: string;

  constructor(env: Env) {
    // `loadEnv` garante a pasta quando o driver é `local`; isto é a rede de segurança do tipo.
    this.root = env.UPLOADS_LOCAL_DIR ?? '';
  }

  get configured(): boolean {
    return this.root !== '';
  }

  /** Caminho absoluto do objeto, ou `null` se o nome não for seguro. */
  resolve(bucket: string, path: string): string | null {
    if (!this.configured || !isSafeObjectPath(bucket, path)) return null;
    return join(this.root, bucket, path);
  }

  async putObject(bucket: string, path: string, bytes: Uint8Array, _contentType: string): Promise<void> {
    const destino = this.resolve(bucket, path);
    if (!destino) throw new ServiceUnavailableException({ error: { code: 'uploads_unavailable' } });
    try {
      await mkdir(dirname(destino), { recursive: true });
      // `wx`: falha se já existir, como o `upsert: false` do Storage.
      await writeFile(destino, bytes, { flag: 'wx', mode: 0o640 });
    } catch (error) {
      this.logger.error(`Falha a gravar ${bucket}/${path}: ${error instanceof Error ? error.message : 'erro'}`);
      throw new ServiceUnavailableException({ error: { code: 'uploads_unavailable' } });
    }
  }

  /** Falhas só ficam no log, como no Storage: a limpeza da quarentena não deve derrubar o pedido. */
  async removeObjects(bucket: string, paths: string[]): Promise<void> {
    for (const path of paths) {
      const destino = this.resolve(bucket, path);
      if (!destino) {
        this.logger.warn(`Pedido para apagar um nome inválido em ${bucket}`);
        continue;
      }
      await rm(destino, { force: true }).catch((error: unknown) => {
        this.logger.warn(`Falha a apagar ${bucket}/${path}: ${error instanceof Error ? error.message : 'erro'}`);
      });
    }
  }
}

/** O que o `SupabaseAdminService` expõe para o Storage. */
export interface SupabaseStorage {
  readonly storageConfigured: boolean;
  putObject(bucket: string, path: string, bytes: Uint8Array, contentType: string): Promise<void>;
  removeObjects(bucket: string, paths: string[]): Promise<void>;
}

/**
 * Adapta o `SupabaseAdminService` à interface. O `configured` que conta para os uploads é o do **Storage**
 * (`storageConfigured`), não o do Auth: com o `SUPABASE_STORAGE_URL` de outro projeto (ADR-0031), o
 * Storage pode estar pronto enquanto o Auth é o GoTrue local, e o contrário também.
 */
export function supabaseObjectStore(admin: SupabaseStorage): ObjectStore {
  return {
    get configured(): boolean {
      return admin.storageConfigured;
    },
    putObject: (bucket, path, bytes, contentType) => admin.putObject(bucket, path, bytes, contentType),
    removeObjects: (bucket, paths) => admin.removeObjects(bucket, paths),
  };
}

/** Provider do armazenamento: o Supabase Storage, ou o disco quando `UPLOADS_DRIVER=local` (ADR-0030). */
export function objectStoreFactory(env: Env, supabase: SupabaseStorage): ObjectStore {
  return env.UPLOADS_DRIVER === 'local' ? new LocalObjectStore(env) : supabaseObjectStore(supabase);
}
