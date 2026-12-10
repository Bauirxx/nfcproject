// Leitura do corpo dos pedidos (CLAUDE.md, regras 7 e 8), à parte do `main.ts` para ser testável.
//
// A aplicação é criada com `bodyParser: false`: o leitor do Nest não permite converter os erros do
// próprio leitor no formato do contrato, e um corpo acima do limite subia como exceção não tratada —
// a resposta era 500 em vez de 413 (verificado em produção a 2026-12-02).
import { LIMITS } from '@nfc-business/shared/constants';
import express from 'express';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

/** Tipos de imagem aceites na receção de uploads (regra 8). */
export const UPLOAD_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * Converte um erro do leitor de corpo numa resposta do contrato: 413 quando passa do limite,
 * 400 quando o corpo é inválido (JSON malformado, por exemplo).
 */
function respondToBodyError(error: unknown, response: Response, tooLargeCode: string): void {
  const tooLarge = (error as { type?: string }).type === 'entity.too.large';
  response.status(tooLarge ? 413 : 400).json({ error: { code: tooLarge ? tooLargeCode : 'invalid_request' } });
}

/** Corpo JSON até 100 KB (regra 7). Outros Content-Type ficam sem parse e são recusados na validação. */
export function jsonBody(): RequestHandler {
  const parse = express.json({ limit: LIMITS.requestBodyMaxBytes, type: 'application/json' });
  return (request: Request, response: Response, next: NextFunction) => {
    parse(request, response, (error?: unknown) => {
      if (!error) return next();
      respondToBodyError(error, response, 'payload_too_large');
    });
  };
}

/** Corpo binário das imagens: até 2 MB e só os tipos aceites (regra 8). */
export function imageBody(): RequestHandler {
  const parse = express.raw({ type: UPLOAD_CONTENT_TYPES, limit: LIMITS.uploadMaxBytes + 1 });
  return (request: Request, response: Response, next: NextFunction) => {
    parse(request, response, (error?: unknown) => {
      if (!error) return next();
      respondToBodyError(error, response, 'file_too_large');
    });
  };
}
