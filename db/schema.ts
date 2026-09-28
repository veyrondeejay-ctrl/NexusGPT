// Persistent cross-device trade records and one automation controller per account.
import { sqliteTable, text, integer, primaryKey } from 'drizzle-orm/sqlite-core';

export const sharedTrades = sqliteTable('shared_trades', {
  scope: text('scope').notNull(), platform: text('platform').notNull(), account: text('account').notNull(), environment: text('environment').notNull(),
  id: text('id').notNull(), status: text('status').notNull(), payload: text('payload').notNull(), updatedAt: integer('updated_at').notNull(),
}, (t) => [primaryKey({ columns: [t.scope, t.platform, t.account, t.environment, t.id] })]);

export const controllers = sqliteTable('controllers', {
  scope: text('scope').notNull(), platform: text('platform').notNull(), account: text('account').notNull(), environment: text('environment').notNull(),
  owner: text('owner').notNull(), expiresAt: integer('expires_at').notNull(),
}, (t) => [primaryKey({ columns: [t.scope, t.platform, t.account, t.environment] })]);

export const derivBinding = sqliteTable('deriv_binding', { scope: text('scope').primaryKey(), anchor: text('anchor').notNull() });
export const derivState = sqliteTable('deriv_state', {
  scope: text('scope').notNull(), kind: text('kind').notNull(), payload: text('payload').notNull(), updatedAt: integer('updated_at').notNull(),
}, (t) => [primaryKey({ columns: [t.scope, t.kind] })]);
