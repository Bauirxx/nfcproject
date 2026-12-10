// Serve as imagens publicadas pelo driver local dos uploads (ADR-0030). Em produção esta rota não existe
// na prática: o `UPLOADS_DRIVER=local` é recusado no arranque, e sem ele o controlador responde 404 a tudo.
//
// É a única rota do backend que lê ficheiros do disco, por isso o nome é validado **duas vezes**: pelo
// padrão aqui, antes de tocar no sistema de ficheiros, e pelo `isSafeObjectPath` do armazenamento. Só se
// serve o que o `UploadsService` publica: `<fim>/<uuid>.webp`, com `fim` na lista fechada de fins.
import { readFile } from 'node:fs/promises';
import { Controller, Get, Inject, NotFoundException, Param, Res, StreamableFile } from '@nestjs/common';
import { UPLOAD_PURPOSES } from '@nfc-business/shared/constants';
import type { Response } from 'express';
import { Public } from '../common/public.decorator';
import { LocalObjectStore, OBJECT_STORE, type ObjectStore } from './object-store';
import { PUBLIC_BUCKET } from './uploads.service';

/** Nome de ficheiro publicado: o UUID gerado pelo sistema, em WebP. Mais nada. */
const PUBLISHED_FILE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/;

@Public()
@Controller('public/images')
export class LocalImagesController {
  private readonly local: LocalObjectStore | null;

  constructor(@Inject(OBJECT_STORE) store: ObjectStore) {
    this.local = store instanceof LocalObjectStore ? store : null;
  }

  /**
   * Devolve um `StreamableFile`, não o `Buffer`. Um `Buffer` devolvido de um controlador é um objeto, e o
   * Nest serializa objetos como JSON: a resposta saía `{"type":"Buffer","data":[...]}` com 200 e o browser
   * não mostrava imagem nenhuma. Foi a verificação dos bytes, não a do estado, que apanhou isto.
   */
  @Get(':purpose/:file')
  async image(
    @Param('purpose') purpose: string,
    @Param('file') file: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const caminho =
      this.local && (UPLOAD_PURPOSES as readonly string[]).includes(purpose) && PUBLISHED_FILE.test(file)
        ? this.local.resolve(PUBLIC_BUCKET, `${purpose}/${file}`)
        : null;
    const bytes = caminho === null ? null : await readFile(caminho).catch(() => null);
    if (!bytes) throw new NotFoundException({ error: { code: 'not_found' } });
    // O nome do ficheiro é um UUID novo por imagem: o conteúdo nunca muda.
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    // O `nosniff` vem do helmet, em todas as respostas (`common/security-headers.ts`).
    return new StreamableFile(bytes, { type: 'image/webp' });
  }
}
