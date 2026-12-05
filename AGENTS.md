# Browser tests on macOS

When running in the Codex sandbox on macOS, use `require_escalated` from
the first attempt for every Chrome launch, including headless Playwright tests.
Sandboxed Chrome can abort during macOS application registration and show the
user a "Google Chrome quit unexpectedly" alert. Use a temporary browser profile
and keep the dev server and non-browser checks in the sandbox.

For keyboard-only playtests, stub `Element.prototype.requestPointerLock` to
reject before loading the game. Even headless Chrome can move the user's
mouse when the game takes pointer lock.
