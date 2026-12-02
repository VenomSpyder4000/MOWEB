# Interop notes

Mystery Online Web speaks the desktop client's IRC payload protocol directly. This file records
what has been checked and what still needs a real desktop run.

## Protocol parser parity

The upstream Python message classes were imported with their GUI-only dependencies stubbed
(Kivy, `irc`, `jaraco.stream`, and the Mystery Online screens). The resulting
`MessageFactory.build_from_irc` then parsed representative payloads in this client's wire format:

| Payload | Upstream result |
| --- | --- |
| `Hakuryou#Aqua1#RedHerring#3#center#0#1#0#Hello # world` | `ChatMessage`, content `Hello # world` |
| `sc#Hakuryou#Aqua1#RedHerring#3#left#0#True` | `IconMessage`, dance `True` |
| `c#Narrator##` | `CharacterMessage`, empty link/version |
| `OOC#hello everyone` | `OOCMessage` |
| `LOOC#Hakuryou#only here` | `LOOCMessage` |
| `m#stop#0` | `MusicMessage`, no URL |
| `l#Hakuryou` | `LocationMessage` |
| `r#2 d6 (3, 5) + 0 = 8` | `RollMessage` |
| `i#Key#A rusty key#https://example.com/key.png#Alice` | `ItemMessage` |
| `cl#Hakuryou` | `ClearMessage` |
| `ch#Pick one#A\;B;C#@Bob, @Carol` | `ChoiceMessage`, options/recipients intact |
| `ch2#Alice#True#Yes` | `ChoiceReturnMessage` |

These are the same payloads covered by `tests/protocol.test.ts`, so the web parser/serializer and
the upstream parser agree on the message types exercised there.

Handshake parity was checked by reading upstream `irc_mo.py`: on a JOIN it broadcasts `l#`,
`c#`, and `sc#`; the web client does the same in `App.onJoined`, and responds to another user's
JOIN with the same three messages in `App.onJoin`.

## Real IRC network

Not yet run. The dev stack uses `scripts/dev-irc.mjs` and the WebSocket gateway on
`127.0.0.1`. The gateway supports TCP and TLS (`IRC_TLS=1`, port 6697) and the client supports
the `text.ircv3.net` WebSocket subprotocol with a plain-WebSocket fallback. A real-network run
should use a private channel and a dedicated test nick.

## Desktop client

Not yet run on this machine: Python 3.14 is available, but Kivy and `irc` are not installed, and
the upstream client also expects its downloaded assets. The intended check is:

1. Start a private IRC channel and the desktop client against it.
2. Join with the web client and confirm both directions: IC text, nullposts/dance, colors,
   SFX, LOOC, rolls, items and choices.
3. Record any mismatch here and fix the web side first.

## Deliberate wire difference

Free-text fields in OOC/LOOC/items/choices replace `#` with the full-width `＃` before sending.
The upstream dispatcher treats any payload with eight or more hashes as IC chat, so an
unsanitized free-text `#` can make the desktop client misparse a message. The replacement keeps
the message readable and parseable; it is the only intentional content transformation beyond
Kivy markup escaping.
