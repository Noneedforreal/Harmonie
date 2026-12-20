# harmonie push relay

A tiny Cloudflare Worker that lets harmonie wake a friend's phone or computer when you message or call them while their harmonie is closed.

Phones pause web apps soon after you switch away. The only way to wake one is through the browser's push service: Apple's for iPhones, iPads and Macs, Google's for Android and Chrome, Microsoft's for Edge, and Mozilla's for Firefox. Apple's, Google's and Microsoft's push services only take requests from a server, never straight from a web page. This Worker is that server.

## What it does

- It passes each push on to the push service and returns the answer. Nothing else.
- It only sends to the browsers' push services, and only for harmonie's page (`https://pinkbingojam-hub.github.io`, plus `localhost` for testing).
- It keeps nothing, and needs no keys, settings or storage.
- It can't read what it passes on. harmonie encrypts each push for the device it goes to.
- Cloudflare can see that a push went from one internet address to a push address, and when, but not what it says.
- The free plan allows 100,000 requests a day, far more than harmonie needs.

## Set it up (about 5 minutes, free)

1. Make a free account at [dash.cloudflare.com/sign-up](https://dash.cloudflare.com/sign-up), and confirm your email. If Cloudflare asks you to add a website or domain, skip that.
2. In the menu on the left, open **Workers & Pages**. You can also search for it at the top.
3. Select **Create application**, then **Start with Hello World!**, then **Get started**.
4. Name it `harmonie-push`, and select **Deploy**. If Cloudflare asks you to choose a `workers.dev` subdomain, any name works.
5. Select **Edit code**. Delete all the code in the editor.
6. Paste in [worker.js](worker.js) from this folder. On GitHub, use the **Copy raw file** button at the top right of the file. Then select **Deploy**.
7. Open your Worker's address, `https://harmonie-push.<your-subdomain>.workers.dev`. It should say **harmonie push relay: ready**.

Button names in Cloudflare's dashboard change from time to time, so yours may differ a little.

If harmonie ever moves to another address, add it to `PAGES` at the top of `worker.js`.

## Testing

`worker.js` is a plain [module Worker](https://developers.cloudflare.com/workers/runtime-apis/handlers/fetch/). It was tested in Cloudflare's own runtime, [workerd](https://github.com/cloudflare/workerd), through Miniflare. A Chromium page sent pushes through it to a stand-in push service.
