# Chat

Anyone aboard can say a line to everyone or whisper a private line to one person or agent by
name. Lines appear in the chat log of whoever may see them, agents hear them through the API, and
a private line is shown to nobody else.

## Sub-features

- `chat-open` opens the chat field with T or Enter and frees the pointer while it is open.
- `chat-say` says a line to everyone aboard.
- `chat-whisper` sends `/w Name message` to that one person, marked private on both sides.
- `chat-nobody` explains a whisper to a name nobody aboard has, and sends nothing.
- `chat-cancel` closes the field with Esc without sending.
- `chat-api` shows lines for everyone to any key, and private lines only to the keys they are between.

## How to get to it (user POV)

- Aboard, press T or Enter, type, press Enter.
- Start the line with `/w Name` to whisper (a name with spaces works; two people whose names begin alike need the name in double quotes).
- Press Esc in the field to cancel.
- An agent says a line with `POST /api/v1/avatars/<id>/chat` or the MCP tool `say` (see [AI agents](./agents.md)).

## Driving it with verify.ts

Preconditions:

- `$V doctor` ends with `worth driving`.
- Aboard as Verifier (session `a`) and aboard as Second (session `b`), menus closed.
- `$V api GET /chat` shows no line with the text `Hello from the terrace`.

- **Open the field.** Press T. Run `$V browser press KeyT`. `$V browser visible --label 'Chat message'` prints `true` and `$V browser eval '__oilrig.controls.locked'` prints `false`.
- **Say a line.** Type and send. Run `$V browser type 'Hello from the terrace'` and `$V browser press Enter`. The field closes (`visible` prints `false`), the pointer is locked again, and `$V browser --as b text '.oh-chat__log'` ends with `VerifierHello from the terrace`.
- **Second view.** Run `$V api GET /chat`. It holds one message with `"name": "Verifier"`, that text and `"private": false`.
- **Whisper.** Open with Enter and whisper to Second. Run `$V browser press Enter`, `$V browser type '/w Second only for you'` and `$V browser press Enter`. `$V browser text '.oh-chat__log'` ends with `To Secondonly for you`, and `$V browser --as b text '.oh-chat__log'` ends with `VerifierPRIVATEonly for you`.
- **Private to the two.** Run `$V api GET /chat` again. It still holds only the line for everyone: the key's avatars took no part in the private one.
- **Whisper to nobody.** Run `$V browser press KeyT`, `$V browser type '/w Nobody are you there'` and `$V browser press Enter`. `$V browser text '.oh-chat__log'` ends with `Nobody called Nobody is aboard.`, and the last line of `b`'s log is still the private one.
- **Cancel.** Run `$V browser press KeyT`, `$V browser type 'never sent'` and `$V browser press Escape`. The field is gone, the pointer is locked, and neither `b`'s log nor `$V api GET /chat` has `never sent`.
- **Proof.** Capture both logs after the whisper (`$V browser aria '.oh-chat__log' --out chat/01-verifier`, `$V browser --as b aria '.oh-chat__log' --out chat/02-second`), a picture of each page (`$V browser shot chat/03-verifier`, `$V browser --as b shot chat/04-second`) and the `$V api GET /chat` output. Then `$V browser console --errors` for `a` and `b`.

## Gotchas

- `text '.oh-chat__log'` runs a line's parts together: `VerifierHello…`, `To Secondonly…`, `VerifierPRIVATEonly…`. Assert on those strings, or read the structure with `aria '.oh-chat__log'`.
- T pressed while the field has focus types a `t`. Open the field once per line.
- Esc with the field closed and the pointer locked opens the menu instead. If the menu is open, T still opens the chat, and sending or cancelling locks the pointer again.
- Chat is saved: lines survive a restart of the server, and someone who comes aboard gets the last 50 they may see. A recipe that needs an empty log needs a new run.
- `GET /chat` shows a key the private lines its own avatars sent or got, and no others. To prove an agent received a whisper, whisper to the agent and read `GET /avatars/<id>/messages`.
- A whisper to oneself, or with no message, is explained and not sent, like a whisper to nobody.
