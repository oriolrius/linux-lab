// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
export interface LiveUser {
  email: string
  tabs: number
  visibleTabs: number
  ips: string[]
  userAgent: string
  since: string
  lastSeen: string
}
export interface Seen { email: string; lastSeen: string; online: boolean }
export interface KCSession { username: string; userId: string; ip: string; start: string; lastAccess: string }
export interface KCUser { username: string; email: string; firstName: string; lastName: string; created: string; enabled: boolean }
export interface Choice { id: number; email: string; name: string; practice: string; tab: string; ip: string; userAgent: string; at: string }
export interface Status {
  now: string
  since: string
  viewer: string
  live: { users: LiveUser[] | null; count: number; tabs: number }
  seen: Seen[] | null
  keycloak: { sessions: KCSession[] | null; users: KCUser[] | null; error?: string; at: string }
  keycloakEnabled: boolean
  practices: string[]
  choices: { latest: Choice[] | null; recent: Choice[] | null; error?: string }
  streams: StreamView[] | null
  streamsEnabled: boolean
  desktops: DesktopView[] | null
  desktopsEnabled: boolean
}
export interface DesktopView {
  id: number; email: string; name: string; tab: string; practice: string; title: string; ip: string; userAgent: string
  created: string; connected?: string; ended?: string; bytes: number; duration: number
  status: 'live' | 'ended' | 'failed'; error?: string; live: boolean; viewers: number; clips: DesktopClip[]
}
/** A recording of a desktop session: sessions are cut into clips of at most 6 h, kept in object storage. */
export interface DesktopClip {
  id: number; sessionId: number; seq: number; started: string; ended?: string; bytes: number; duration: number
  status: 'recording' | 'pending' | 'processing' | 'stored' | 'failed' | 'empty'; attempts: number; error?: string; video?: string
}
export interface Recording { id: number; streamId: number; duration: number; cols: number; rows: number; at: string }
export interface StreamView {
  id: number; email: string; name: string; tab: string; term: number; termName: string; practice: string
  streamId: number; title: string; ip: string; userAgent: string; created: string; connected?: string; ended?: string
  connections: number; streaming: boolean; live: boolean; viewers: number; url: string; recordings: Recording[]
}
export interface StudentRow {
  email: string; name: string; practice: string; streams: number; desktops: number; answers: number; last?: string; online: boolean; asciinema?: string
}
export interface StudentDetail {
  email: string; name: string; firstName: string; online: boolean
  asciinema: { username: string; userId: number; created: boolean } | null; asciinemaUrl: string
  choices: Choice[]; groups: { practice: string; streams: StreamView[]; desktops: DesktopView[]; seconds: number }[] | null
  aws?: { leases: LeaseView[]; withoutAccess: number } | null
  recordings?: { sessions: number; clips: number; bytes: number; seconds: number; last?: string } | null
}

export interface ScanInfo {
  at: string; active: number; resources: number; services: string[] | null; mtd?: number; last1?: number
  costAt: string; running: boolean; errors: number
}
export interface LeaseView {
  leaseId: string; uuid: string; email: string; name?: string; workshop: boolean; template: string; templateMine: boolean
  status: string; accountId?: string; accountName?: string; roles?: string[]; access: boolean; cost: number; maxSpend: number
  hours: number; created: string; start?: string; expiration?: string; end?: string; lastChecked?: string
  approvedBy?: string; comments?: string; scan?: ScanInfo | null
}
export interface AwsOverview {
  enabled: boolean
  session?: { connected: boolean; user: { displayName: string; userName: string; email: string; roles: string[] }; loginAt: string; error: string; nextTry?: string }
  portal?: string; accessPortal?: string
  leasesAt?: string; leasesError?: string; accountsAt?: string; accountsError?: string; accounts?: number
  config?: { maxBudget: number; maxDurationHours: number; maxLeasesPerUser: number } | null
  pending?: LeaseView[]; leases?: LeaseView[]; withoutAccess?: number; regions?: string[]
  templates?: { uuid: string; name: string; mine: boolean; requiresApproval: boolean; maxSpend: number; hours: number }[] | null
}
export interface AwsResource {
  service: string; type: string; id: string; name?: string; region: string; state?: string; detail?: string; created?: string; active: boolean
}
export interface CostLine { key: string; mtd: number; last30: number; last1?: number }
export interface AccountScan {
  account: string; role: string; regions: string[]; at: string; resources: AwsResource[] | null
  activity: { time: string; name: string; source: string; user: string; region: string; resource?: string; error?: string }[] | null
  errors?: Record<string, string> | null
  cost?: { start: string; end: string; currency: string; mtd: number; last30: number; byService: CostLine[] | null; byRegion: CostLine[] | null; daily: { date: string; amount: number }[] | null } | null
  costAt: string; costErr?: string; running: boolean
}
export interface AwsAccountDetail {
  account: { id: string; name: string; email: string; roles: string[] }
  leases: LeaseView[] | null; scan: AccountScan | null; costHistory: { at: string; cost: number }[] | null
  audit: { at: string; who: string; action: string; target: string; detail: string }[] | null
  costEvery: string; scanEvery: string
}

export interface Group { id: number; name: string; members: string[] }
/** added: known only from the instructor's list, so it can be deleted from it. */
export interface RosterStudent { email: string; name: string; online: boolean; added: boolean }
export interface Poll {
  id: number; deck: string; key: string; question: string; answers: { text: string; html?: string }[]; multiple: boolean; correct: number[]
  groupId: number; group: string; opened: string; closed?: string; sent: number; answered: number; counts: number[]
}
/** An attendance session (attendance.go); counts: the marks by state (the list only). */
export interface Attendance {
  id: number; name: string; groupId: number; group: string
  startsAt: string; presentUntil: string; lateUntil: string; endsAt: string
  counts?: Record<string, number>
}
/** state: present, late, absent or excused; empty: no mark yet. marked: when the student sent the form. */
export interface AttendanceMark {
  email: string; name: string; state: string; marked: string; photo: boolean; changedBy?: string; changed: string
  /** verifiedBy: the instructor who confirmed the student's identity; photoGone: verified or expired. */
  verifiedBy?: string; verified: string; photoGone?: string
  /** retakeBy: the instructor who asked for a new photo, which has not come yet (retake: when). */
  retakeBy?: string; retake?: string
}
/** A deck's broadcast of its slides (slides.go). */
export interface Broadcast {
  id: string; deck: string; groupId: number; group: string; page: number; clicks: number
  live: boolean; created: string; started?: string; ended?: string; peak: number
}
/** state: watching (the slides show in the lab), online (the lab is open, the slides do not show), offline. */
export interface SlideStudent { email: string; name?: string; state: 'watching' | 'online' | 'offline'; since?: string }
export interface LiveBroadcast extends Broadcast { students: SlideStudent[] }
/** One run of a deck for a group (presentations.go): its broadcasts, its polls and the attendance sessions of its time. */
export interface Presentation { id: number; deck: string; groupId: number; group: string; started: string; last: string; live: boolean }
export interface ClassAttendance { id: number; name: string; startsAt: string; endsAt: string; counts?: Record<string, number> }
export interface LivePresentation extends Presentation { broadcast: LiveBroadcast | null; polls: Poll[]; attendance: ClassAttendance[] }
export interface PastPresentation extends Presentation { broadcasts: Broadcast[]; polls: Poll[]; attendance: ClassAttendance[] }
