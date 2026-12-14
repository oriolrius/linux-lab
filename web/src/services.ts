// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// The workshop services of a deployment with a backoffice (__KW_STUDENT__ set
// at build time, vite.config.ts), for the boot screen (boot.ts): the signed-in
// student (welcome.ts asks the backoffice), the terminal stream to asciinema
// (recorder.ts), the desktop stream to Kurento (screencast.ts) and the
// workshop's tailnet, WireGuard through headscale (tailscale.ts), and the
// coding agent's LiteLLM key (codewhale.ts). Each source
// reports its state here; boot.ts writes a line for each report while the
// machine boots, and lists the last state of each in its summary.
// `deployment` is false in other builds, and nothing reports.

export type ServiceId = "student" | "asciinema" | "kurento" | "tailnet" | "codewhale";
export type ServiceState = "ok" | "warn" | "busy";

export interface ServiceReport {
	id: ServiceId;
	state: ServiceState;
	/** The boot line, as a sentence ("Connected …"). */
	msg: string;
	/** The value in the summary ("asciinema · live"). */
	short: string;
}

/** A build with a backoffice, in the top-level page: the boot screen tells about the workshop's services. */
export const deployment = !!__KW_STUDENT__ && typeof window !== "undefined" && window.top === window;

/** The lab's name at the top of the boot screen: the brand pack's (vite.config.ts KW_BRAND). */
export const labName = __KW_BRAND__.name;
/** The deployment's version (KW_VERSION: v1.0.0, or v1.0.0-3-g1a2b3c4 after the tag), after the lab's name; empty where unknown. */
export const labVersion = __KW_VERSION__;

const last = new Map<ServiceId, ServiceReport>();
const listeners = new Set<(r: ServiceReport) => void>();

/** Report a service's state; a report the same as the last one of that service is ignored. */
export function report(r: ServiceReport): void {
	if (!deployment) return;
	const p = last.get(r.id);
	if (p && p.state === r.state && p.msg === r.msg) return;
	last.set(r.id, r);
	for (const f of listeners) f(r);
}

/** Calls `f` for each report from now on, after the last report of each service so far. */
export function onService(f: (r: ServiceReport) => void): () => void {
	for (const r of last.values()) f(r);
	listeners.add(f);
	return () => listeners.delete(f);
}

/** The last report of a service, or undefined. */
export const serviceState = (id: ServiceId): ServiceReport | undefined => last.get(id);
