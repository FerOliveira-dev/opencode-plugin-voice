# tts-normalize (WebAssembly)

Vendored from `tts-normalize-wasm-0.1.6.tar.gz`, published by
[paradoxe35/pocket-tts-server](https://github.com/paradoxe35/pocket-tts-server/releases/tag/v0.1.6).

- Upstream: https://github.com/paradoxe35/pocket-tts-server/tree/main/crates/tts-normalize
- Version: 0.1.6
- License: MIT (see `LICENSE`)
- Files: `tts_normalize.js`, `tts_normalize.d.ts`, `tts_normalize.wasm`, `VERSION`

`tts-normalize` rewrites numbers, dates, times, money and abbreviations as words in the
text's language. The plugin uses it for `pt-BR`; it does not process Markdown.

Third-party data in the normalizer: the `short_words` lists in the seven Kyutai languages,
including Portuguese, were selected from Tatoeba sentence frequencies (CC BY 2.0 FR,
© Tatoeba contributors). The Rust crate also inherits the licences of its dependencies;
see the upstream repository and its `THIRD_PARTY.md`.
