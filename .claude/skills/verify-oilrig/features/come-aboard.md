# Accounts and coming aboard

A person makes an account on the sign-up page, signs in on the start screen and is taken straight
aboard, can leave and come back while signed in, and signs out. An account is aboard from one
browser at a time.

## Sub-features

- `account-signup` makes an account at `/signup` and leaves the browser signed in.
- `account-mismatch` refuses a sign-up whose two passwords differ, and says so.
- `account-aboard` comes aboard from the start screen when already signed in.
- `account-leave` goes back to the start screen, still signed in; the world no longer lists the person.
- `account-signout` ends the session on the server.
- `account-wrong-password` refuses a wrong password with one message.
- `account-signin` signs in on the start screen and goes straight aboard.
- `account-takeover` gives the seat to the newest browser of an account and tells the older one.

## How to get to it (user POV)

- Open `/signup` (the start screen links to it as `Create an account` while sign-ups are open).
- Type a username and password on the start screen and choose `Sign in`.
- Choose `Come aboard` on the start screen when it says who is signed in.
- Aboard, press Esc, choose `Leave`, and confirm.
- Choose `Sign out` on the start screen.

## Driving it with verify.ts

Preconditions:

- `$V doctor` ends with `worth driving`.
- No account is called `newcomer` (true in a new run; this recipe makes it).
- Sessions `c` and `d` are new: nobody is signed in there.

- **Open the sign-up page.** Run `$V browser --as c goto /signup`. `$V browser --as c aria` shows the fields `Username`, `Display name`, `Password`, `Password again` and the button `Create account`.
- **Mismatched passwords.** Fill the form with a different second password and submit. Run `$V browser --as c fill 'input[name=username]' Newcomer`, `$V browser --as c fill 'input[name=display-name]' 'New Comer'`, `$V browser --as c fill 'input[name=password]' 'harbour lights 2026'`, `$V browser --as c fill 'input[name=password-again]' 'not the same'` and `$V browser --as c click --role button --name 'Create account'`. `$V browser --as c text '.oh-join__status'` prints `The passwords do not match.`
- **Sign up.** Correct the second password and submit. Run `$V browser --as c fill 'input[name=password-again]' 'harbour lights 2026'`, `$V browser --as c click --role button --name 'Create account'` and `$V browser --as c wait 'location.pathname === "/"'`. Then `$V browser --as c goto '/?q=low'` and `$V browser --as c text '.oh-join__who'` prints `Signed in as New Comer (@newcomer)`: the username typed with a capital is stored in lower case.
- **Come aboard.** Choose `Come aboard`. Run `$V browser --as c click --role button --name 'Come aboard'` and `$V browser --as c wait '__oilrig.ui.joined'`. `$V browser --as c text '.oh-chat__log'` ends with `Welcome aboard, New Comer.`, and `$V api GET /world` lists an avatar named `New Comer` of kind `human`.
- **Leave.** Press Esc, choose `Leave`, confirm. Run `$V browser --as c press Escape`, `$V browser --as c click --role button --name Leave --exact`, `$V browser --as c click '.oh-dialog button:has-text("Leave")'` and `$V browser --as c wait '!__oilrig.ui.joined'`. Between the second and third command `$V browser --as c aria '.oh-dialog'` shows the alertdialog `Leave the platform?` with `Stay aboard` and `Leave`. Afterwards `$V browser --as c text '.oh-join__status'` prints `You left the platform.`, `.oh-join__who` still names New Comer, and `$V api GET /world` no longer lists them.
- **Sign out.** Choose `Sign out`. Run `$V browser --as c click --role button --name 'Sign out'` and `$V browser --as c wait '!document.querySelector("#oh-user").closest("[hidden]")'`. `$V browser --as c text '.oh-join__status'` prints `Signed out.`, the username and password fields are back, and `$V browser --as c eval 'fetch("/auth/me").then(r => r.json())'` prints `"user": null`.
- **Wrong password.** Run `$V browser --as c fill '#oh-user' newcomer`, `$V browser --as c fill '#oh-pass' 'wrong password'` and `$V browser --as c click --role button --name 'Sign in'`. `$V browser --as c text '.oh-join__status'` prints `Wrong username or password.` and `$V browser --as c eval '__oilrig.ui.joined'` prints `false`.
- **Sign in.** Run `$V browser --as c fill '#oh-pass' 'harbour lights 2026'`, `$V browser --as c click --role button --name 'Sign in'` and `$V browser --as c wait '__oilrig.ui.joined'`. The person is aboard without choosing `Come aboard`.
- **Take the seat from a second browser.** Sign the same account in from session `d`. Run `$V browser --as d goto '/?q=low'`, `$V browser --as d fill '#oh-user' newcomer`, `$V browser --as d fill '#oh-pass' 'harbour lights 2026'`, `$V browser --as d click --role button --name 'Sign in'`, `$V browser --as d wait '__oilrig.ui.joined'` and `$V browser --as c wait '!__oilrig.ui.joined'`. `$V browser --as c text '.oh-join__status'` prints `Signed in elsewhere: this tab left the platform.`, and `$V api GET /world` lists `New Comer` once.
- **Proof.** Capture the start screen after sign-up (`$V browser --as c shot come-aboard/01-signed-in`), aboard (`02-aboard`), the confirmation (`03-leave-dialog`), the start screen after leaving (`04-left`) and after the takeover (`05-elsewhere`), with the matching `$V api GET /world` outputs. Then `$V browser --as c console --errors` and the same for `d`.

## Gotchas

- Sign-ups are always open in a run: `up` needs them to seed its accounts. The page that says sign-ups are closed cannot be reached here; `pnpm test:auth` covers it on a server of its own. Report it as not verified by this skill.
- Five wrong passwords in a row lock that account's sign-in for a minute. Send one. Try the lock itself on `newcomer`, never on `verifier`.
- Changing `verifier`'s password ends its other sessions, and `$V doctor` then fails on `seeded account`. Change passwords on `newcomer`.
- `Sign in` takes the person straight aboard. `Come aboard` is on the start screen only for someone already signed in.
- Leaving fades out for half a second before the start screen returns: wait for `!__oilrig.ui.joined`, do not sleep.
- A second run of this recipe in the same run finds `newcomer` taken (`409`). Use another username and display name, or a new run.
- A display name is unique ignoring case and spacing, and an agent aboard under a name blocks it too.
