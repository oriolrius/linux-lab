// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// Helpers of the AWS pages: JSON POST, money, lease status and budget use.
import type { LeaseView } from './types'

export async function post<T = unknown>(url: string, body: unknown = {}): Promise<T> {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (!r.ok) throw new Error((await r.text()).trim() || `HTTP ${r.status}`)
  return (r.status === 204 ? undefined : await r.json()) as T
}

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const money = (v?: number | null) => (v == null || !Number.isFinite(v) ? '—' : usd.format(v))

export const statusLabel: Record<string, string> = {
  PendingApproval: 'Pending approval', ApprovalDenied: 'Denied', Active: 'Active', Frozen: 'Frozen', Expired: 'Expired',
  BudgetExceeded: 'Budget exceeded', ManuallyTerminated: 'Terminated', AccountQuarantined: 'Quarantined', Ejected: 'Ejected',
}
export const live = (l: LeaseView) => l.status === 'Active' || l.status === 'Frozen'

/** Share of the lease budget spent, 0..1+ (NaN without a budget). */
export const used = (l: LeaseView) => (l.maxSpend > 0 ? l.cost / l.maxSpend : NaN)
export const level = (u: number) => (!Number.isFinite(u) ? '' : u >= 0.9 ? 'bad' : u >= 0.7 ? 'warn' : 'ok')
export const accountHref = (id: string) => `#/aws/${id}`
/** A role's name without its prefix: the sandbox names its permission sets <namespace>_<name>. */
export const roleName = (r?: string) => r?.replace(/^[^_]*_(?=.)/, '') ?? ''
