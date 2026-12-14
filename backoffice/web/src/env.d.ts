// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
/// <reference types="vite/client" />
interface ImportMetaEnv { readonly VITE_VERSION?: string }
declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const c: DefineComponent
  export default c
}
// @brand is the brand pack (vite.config.ts). Its logo.svg and backoffice.css have the types of
// vite/client; this is its backoffice.json.
declare module '@brand/backoffice.json' {
  const pack: {
    /** The product's name, in the header. */
    product: string
    /** The document's title (index.html), before the page sets its own. */
    title: string
    /** The browser tab's title; {page} is the name of the open page. */
    pageTitle: string
    /** The accessible name of the header's link to the live overview. */
    homeLabel: string
    /** The Docs link of the navigation; empty: no link. */
    docsUrl?: string
    /** The asciinema link of the navigation (the server's admin page); empty: no link. */
    asciinemaUrl?: string
    /** The LiteLLM proxy's host name, printed on the LLM page; empty: not printed. */
    litellmHost?: string
  }
  export default pack
}
