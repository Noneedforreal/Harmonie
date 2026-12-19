# harmonie

Messages and calls that go straight from your device to your friends' devices.
No accounts, no phone numbers, and no server that keeps your messages.

![harmonie on a laptop](screenshots/desktop-chat.png)

| Phone | Group call |
| --- | --- |
| ![Chat on a phone](screenshots/phone-chat.png) | ![A group call that others can join](screenshots/desktop-group-call.png) |

## What it does

- **Friends bar** at the bottom of the screen. The glow around each friend shows where they are:
  - **Teal:** they have harmonie open right now.
  - **Amber:** their computer is on, but harmonie is in the background or they stepped away.
  - **No glow:** they are offline.
- **Chats**, with:
  - replies, reactions, editing (press ↑ to edit your last message) and deleting;
  - photos and files up to 25 MB, and voice messages;
  - typing indicators, read receipts, search and unread badges.
- **Groups**, with names, members and their own calls.
- **Voice and video calls**, plus screen sharing on computers and quick reactions during a call.
- **Joining a call that is already going:** a banner shows who is in the call, and anyone in the chat can join.
- **Invites** by link or QR code. Whoever opens your link or scans your code becomes your friend straight away, with no request to accept.
- **A password** that locks harmonie and encrypts everything it keeps on your device.
- **Installs as an app** from the browser, with notifications while it runs in the background.

## How it works

- Every device creates its own key pair the first time harmonie opens. Your ID is made from your public key.
- An *introduction server* only helps two devices find each other. By default this is the free public [PeerJS](https://peerjs.com) server.
- After that, messages, files and calls travel **directly between the two devices** over WebRTC, which encrypts everything in transit.
- Each time two devices connect, both prove they own the key behind their ID. The proof is tied to that connection's encryption, so the introduction server can't pretend to be your friend or listen in.
- Messages are stored only on the devices in the conversation, in the browser's storage, encrypted with your password.
- If a friend is offline, your message waits on your device and goes out the next time you are both online.
- If a direct connection is impossible (for example, some mobile networks or strict office Wi-Fi), traffic passes through a *relay* (TURN) server. It stays encrypted.

## Your password

You choose a password when you set up harmonie. It locks the app, and it encrypts everything harmonie keeps on the device: messages, photos, voice messages, files, friends, drafts and your identity key.

- Each record is encrypted with AES-256-GCM, using a random data key. Your password unlocks that key through PBKDF2 (SHA-256, 600,000 rounds). The password itself is never stored.
- The sign-in screen shows your name and colour, so those two stay readable without the password.
- **Stay signed in on this device** keeps the unlocked key in the browser, so harmonie opens without asking. Anyone who can use that browser can then open harmonie too. You can switch it off, or press **Lock now**, in **Settings → Security**.
- **Change password** is also in **Settings → Security**. It's instant, because only the key that unlocks your data changes.
- A forgotten password can't be recovered. The only way back in is to erase harmonie on that device and start again with a new identity.
- If you set up harmonie before passwords existed, it asks you to choose one the next time you open it, and then encrypts what you already have.

## Adding friends

Your link and QR code carry a private invite key. When someone opens your link, or scans your code with their phone camera, their harmonie shows that key to yours, and you become friends right away. Both of you land in your new chat.

If your link reaches the wrong person, open **Add friends** and choose **Get a new link**. Old links then only send a friend request that you can accept or ignore, and you can block anyone from their chat.

Links from before this change carry no invite key, so they still send a request.

## Try it on one computer

harmonie is plain files with no build step. Serve the folder:

```sh
python3 -m http.server 8080
```

Then open <http://localhost:8080> in two different browsers, or in a normal window and a private window. Each one becomes its own person, with its own password. To connect them, copy the invite link from one and open it in the other.

Phones need an `https://` address, so for phones, put harmonie online first.

## Put it online

Upload this folder to any static host that serves `https://`, for example GitHub Pages, Netlify or Cloudflare Pages.

**GitHub Pages:**

1. Push the folder to a GitHub repository.
2. Open **Settings → Pages** and choose **Deploy from a branch**, with branch `main` and folder `/ (root)`.
3. After a minute, harmonie is at `https://<your-name>.github.io/<repository>/`.

Open that address on your computer and on your phone. Then add each other with the invite link or by scanning the QR code.

## Optional: your own introduction server

The public PeerJS server is free but best-effort. You can run your own copy of the same software:

```sh
npx peer --port 9000
```

For phones and other computers to reach it, put it behind `https://`.

Then in harmonie, open **Settings → Connection → Introduction server** and enter its address (for example `https://peer.example.com/`). Everyone has to use the same server. Invite links carry it automatically, so friends who open your link switch to it.

## Optional: your own relay

Some networks block direct connections. In that case, harmonie falls back to the PeerJS relay. You can use your own relay instead, such as [coturn](https://github.com/coturn/coturn): enter it in **Settings → Connection → Relay (TURN) server**.

## Good to know

- **Both devices must be online at the same time** for a message to arrive, because no server holds messages for you. Until then, it waits on the sender's device.
- **Each device is a separate person.** Your phone and your computer each get their own ID, and history doesn't sync between them. To use both, add one as a friend of the other.
- **On iPhone, an app on the home screen keeps its own storage, separate from Safari.** The camera opens links in the browser, so if you use harmonie from the home screen, paste your friend's link into **Add friends → Got a friend's link?** rather than scanning it.
- **There are no usernames or accounts.** A username has to be unique, which needs a central server to hand names out and look them up, and harmonie has none on purpose. Your invite link and QR code do that job, and nobody else can use your ID because it is tied to your key.
- **"Computer on" (amber)** means harmonie is open in the background, or the person hasn't touched it for 5 minutes. A website can't tell whether a computer is on unless harmonie is open on it.
- **Phones** stop web apps soon after you switch away or lock the screen. Then you show as offline until you open harmonie again.
- **Calls** connect everyone to everyone, so they work best with up to about 6 people.

## Files

| Path | What it is |
| --- | --- |
| `index.html`, `app.css` | The page and its look |
| `js/app.js` | App state, chats, groups, presence and everything on screen |
| `js/net.js` | Connections, identity checks, delivery and the outbox |
| `js/call.js` | Voice and video calls |
| `js/store.js` | Encrypted storage, your password and identity keys |
| `js/ui.js` | Small helpers: icons, toasts, sheets and sounds |
| `sw.js`, `manifest.webmanifest`, `icons/` | Offline support and installing as an app |
| `vendor/` | [PeerJS](https://github.com/peers/peerjs) 1.5.5 and [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator), both MIT licensed |
