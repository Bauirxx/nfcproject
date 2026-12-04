import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { JsonLogger } from './common/json-logger';
import { jsonBody, imageBody } from './common/request-body';
import { requestLogging } from './common/request-logging';
import { securityHeaders } from './common/security-headers';
import { RequestMonitor } from './common/request-monitor';
import { loadEnv } from './config/env';

const logger = new JsonLogger();

/** Arranque do backend. A configuração é validada primeiro; cabeçalhos de segurança e CORS fechado (CLAUDE.md, regra 9). */
async function bootstrap(): Promise<void> {
  // Carrega o `.env` local (desenvolvimento); em produção a configuração vem do ambiente do processo.
  try {
    process.loadEnvFile();
  } catch {
    // Sem ficheiro `.env`: usa o ambiente já definido.
  }
  const env = loadEnv();
  // Logs em JSON com request_id em toda a aplicação (regra 11, ADR-0021).
  // `bodyParser: false`: o leitor de JSON é registado abaixo, com o limite da regra 7 explícito e com
  // os erros do próprio leitor convertidos no formato do contrato (ADR-0004). Com o leitor do Nest, um
  // corpo acima do limite subia como exceção não tratada e a resposta era 500 em vez de 413.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    cors: false,
    logger,
    bodyParser: false,
  });

  // Primeiro middleware: todos os pedidos (incluindo os recusados mais à frente) têm request_id e log de acesso.
  app.use(requestLogging(logger, app.get(RequestMonitor)));
  // Cabeçalhos de segurança (regra 9), em `common/security-headers.ts` para serem testáveis.
  for (const handler of securityHeaders()) app.use(handler);
  app.getHttpAdapter().getInstance().disable('x-powered-by');
  // IP real do visitante atrás do Vercel e do Render (limites e hash dos IPs). Só confia no número de saltos configurado.
  app.set('trust proxy', env.TRUST_PROXY_HOPS);

  // Corpo dos pedidos (regras 7 e 8), em `common/request-body.ts` para ser testável.
  app.use(jsonBody());
  app.use('/api/uploads', imageBody());

  app.setGlobalPrefix('api');
  app.enableShutdownHooks();
  await app.listen(env.PORT);
}

bootstrap().catch((error: unknown) => {
  // A mensagem de configuração inválida lista só nomes de variáveis, nunca valores.
  logger.fatal(error instanceof Error ? error.message : 'Falha no arranque', 'Bootstrap');
  process.exit(1);
});
