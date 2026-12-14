// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// The brand pack of this build (BRAND_DIR, default ./brand): the names the page prints and its
// logo. The pack's colours and fonts are in its backoffice.css (main.ts loads it).
import pack from '@brand/backoffice.json'
import logo from '@brand/logo.svg?no-inline'

export const brand = pack
export const brandLogo = logo

/** The browser tab's title for a page of the backoffice. */
export const pageTitle = (page: string) => pack.pageTitle.replace('{page}', () => page)
