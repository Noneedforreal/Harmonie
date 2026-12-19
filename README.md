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
- **Invites** by link or QR code.
- **Installs as an app** from the browser, with notifications while it runs in the background.

## How it works

- Every device creates its own key pair the first time harmonie opens. Your ID is made from your public key.
- An *introduction server* only helps two devices find each other. By default this is the free public [PeerJS](https://peerjs.com) server.
- After that, messages, files and calls travel **directly between the two devices** over WebRTC, which encrypts everything in transit.
- Each time two devices connect, both prove they own the key behind their ID. The proof is tied to that connection's encryption, so the introduction server can't pretend to be your friend or listen in.
- Messages are stored only on the devices in the conversation, in the browser's storage.
- If a friend is offline, your message waits on your device and goes out the next time you are both online.
- If a direct connection is impossible (for example, some mobile networks or strict office Wi-Fi), traffic passes through a *relay* (TURN) server. It stays encrypted.

## Try it on one computer

harmonie is plain files with no build step. Serve the folder:

```sh
python3 -m http.server 8080
```

Then open <http://localhost:8080> in two different browsers, or in a normal window and a private window. Each one becomes its own person. To connect them, copy the invite link from one and open it in the other.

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
| `js/ui.js`, `js/store.js` | Small helpers, storage and keys |
| `sw.js`, `manifest.webmanifest`, `icons/` | Offline support and installing as an app |
| `vendor/` | [PeerJS](https://github.com/peers/peerjs) 1.5.5 and [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator), both MIT licensed |
