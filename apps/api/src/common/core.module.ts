import { Global, Module } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { DatabaseService } from '../database/database.service';
import { SupabaseAdminService } from '../supabase/supabase-admin.service';
import { EmailService } from '../email/email.service';
import { ENV, type Env } from '../config/env';
import { objectStoreFactory, OBJECT_STORE, type SupabaseStorage } from '../uploads/object-store';
import { SupabaseAuthService } from '../supabase/supabase-auth.service';
import { AlertService } from './alerts';
import { CsrfService } from './csrf';
import { RequestMonitor } from './request-monitor';
import { SessionService } from './session.service';

/**
 * Armazenamento dos uploads (regra 8): o Supabase Storage, ou o disco com `UPLOADS_DRIVER=local`
 * (ADR-0030). Fica aqui, e não no módulo dos uploads, porque a rota que serve as imagens locais está no
 * módulo público e precisa do mesmo objeto.
 */
const objectStore = {
  provide: OBJECT_STORE,
  useFactory: (env: Env, supabase: SupabaseStorage) => objectStoreFactory(env, supabase),
  inject: [ENV, SupabaseAdminService],
};

const SHARED = [
  SupabaseAuthService,
  SupabaseAdminService,
  SessionService,
  DatabaseService,
  CsrfService,
  AuditService,
  EmailService,
  AlertService,
  RequestMonitor,
];

/** Serviços base disponíveis em toda a aplicação (sessão, CSRF, Supabase, base de dados, email e alertas). */
@Global()
@Module({ providers: [...SHARED, objectStore], exports: [...SHARED, OBJECT_STORE] })
export class CoreModule {}
