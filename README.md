# ZAKI_DEV — Protected runtime package

This repository contains an AES-256-GCM authenticated payload loader. The readable newsletter logic is carried as encrypted data and loaded by Node.js at runtime.

Configured channels:
- Primary: `120363428928075593@newsletter`
- Secondary: `120363428650036031@newsletter`

It registers against every Baileys socket created through the bot's shared `makeWASocket` wrapper and requests following after the connection reaches `open`.

**Security note:** encryption and obfuscation deter casual source browsing; they do not make JavaScript impossible to inspect. The runtime decryption key must be present for Node.js to execute the code. A determined person controlling the server can recover it.

Publish the contents of this folder at the root of the GitHub repository `zakizaki604803894-sys/ZAKI_DEV` on branch `main`.

The bot dependency is intentionally mandatory:
`github:zakizaki604803894-sys/ZAKI_DEV#main`

To fetch updated library code after changing GitHub:
`npm update zaki-dev`

The bot has a startup guard that checks the declared GitHub dependency, package identity, exports, and channel JID shape before starting.
