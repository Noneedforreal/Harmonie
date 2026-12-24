# harmonie search helper

A tiny Cloudflare Worker that lets Chorus search the whole web and read the pages it finds.

Browsers don't let one website read another website's pages. That protects you, but it also means harmonie can't search the web or open a page by itself. This Worker can. For each question, it asks Marginalia Search, an independent search engine, through its official API, reads the top pages, and hands them to harmonie. Your device then reads them and picks out the answer.

Without it, Chorus still works. It answers from Wikipedia, Wikidata, Wiktionary, research papers and Hacker News, which it asks straight from your device.

## What it does

- It searches with [Marginalia Search's API](https://about.marginalia-search.com/article/api), the official way for a program to search it: search engines don't allow programs to read their result pages, so the helper doesn't. **No sign-up and no card:** without a key of your own, it uses Marginalia's shared key, `public`. Everyone shares that one, so it's often busy. Your own key is free, by email (see below).
- Marginalia is small and independent, and favours sites with real text over big commercial ones. Chorus still asks Wikipedia and its other sources for every question, so everyday questions get answers either way.
- Before it reads a page, it reads the site's `robots.txt`, as search engines do, and leaves the page alone if the site asks programs not to read it (the rules for `harmonie-search`, or else for every program). It follows the standard, [RFC 9309](https://www.rfc-editor.org/rfc/rfc9309): a site whose `robots.txt` can't be read right now is left alone too, and the rules are kept for a day.
- It reads the top 6 pages, up to 180 KB of each, in under 8 seconds. It skips sites that show little to a program, such as YouTube, Facebook, Instagram, TikTok and X. Those still appear in the results.
- It sends harmonie the results and the pages as the sites sent them. Your device keeps only each page's text. Nothing on a page runs, and no picture or script on it loads.
- It keeps nothing: no questions, no results, no pages. Your device keeps only your last 8 questions.
- It only answers harmonie's page (`https://noneedforreal.github.io`, plus `localhost` for testing). One internet address can search at most 30 times a minute.
- It tells sites who it is: its name, `harmonie-search`, and a link to harmonie, so a site can write rules for it.
- The sites see the Worker, not you. Marginalia sees the question, but not who asked. Cloudflare can see the question and which pages were read.
- Cloudflare's free plan allows 100,000 requests a day. Each question is one request, and one search.

## Set it up (about 10 minutes)

Use the same Cloudflare account as your **harmonie-push** Worker. harmonie finds the helper from the push relay's address, so the two must share the same `workers.dev` subdomain.

1. Sign in at [dash.cloudflare.com](https://dash.cloudflare.com).
2. In the menu on the left, open **Workers & Pages**. You can also search for it at the top.
3. Select **Create application**, then **Start with Hello World!**, then **Get started**.
4. Name it exactly `harmonie-search`, and select **Deploy**.
5. Select **Edit code**. Delete all the code in the editor.
6. Paste in [worker.js](worker.js) from this folder. On GitHub, use the **Copy raw file** button at the top right of the file. Then select **Deploy**.
7. Open `https://harmonie-search.<your-subdomain>.workers.dev/check`. It searches for "How tall is Mount Everest?", reads three pages, and ends with **It works: Chorus can search the web.** To try another question, add it to the address: `/check?q=who painted the mona lisa`. If it says Marginalia is busy, that's the shared key: try again in a minute.

That's all. harmonie starts using it straight away: ask Chorus something, and its sources include web pages. **How Chorus works**, under an answer, says whether the helper is on.

**Already have the helper from version 17 to 21?** Open your **harmonie-search** Worker, select **Edit code**, replace everything with the new [worker.js](worker.js), and select **Deploy**. Then open `/check` as in step 7. Nothing else is needed. (Version 22's helper reads each site's robots.txt in a single pass: before it, a robots.txt made to be slow could stop every search that found that site.)

Button names in Cloudflare's dashboard change from time to time, so yours may differ a little.

If harmonie ever moves to another address, add it to `PAGES` at the top of `worker.js`.

### Your own key (free, optional)

With the shared key, searches sometimes wait for everyone else's. Your own key has its own limit:

1. Email contact@marginalia-search.com. Say it's for harmonie, a free messaging app with no ads, and ask for a free non-commercial API key. The email is Marginalia's way of keeping out mass sign-ups.
2. When it arrives, open your **harmonie-search** Worker in Cloudflare, then **Settings**, then **Variables and Secrets**, then **Add**. Choose the type **Secret**, name it exactly `MARGINALIA_KEY`, paste the key as its value, and select **Deploy**. A secret can't be read back, not even by you, and it never leaves Cloudflare.
3. Open `/check` again: it no longer says "the shared key".

Marginalia also sells keys, a one-time payment that skips the queue, and paid keys for companies. harmonie doesn't need either.

### Marginalia's terms

Marginalia's results are under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/): they can be used without making money from them, naming where they come from and their license. Chorus names Marginalia Search under every answer that used web pages, with a link to the license, and nothing stores the results. harmonie is free and has no ads. If it ever made money, it would need Marginalia's paid key for companies instead.

### If the check says something else

- **Marginalia Search is busy right now:** the shared key is used by everyone. Try again in a minute, or get your own free key.
- **Marginalia Search refused the key (401 or 403):** check the `MARGINALIA_KEY` secret, or delete it to go back to the shared key.
- **The search engine couldn't be reached:** Marginalia may be down for a while. Until it's back, Chorus answers from its other sources and tries the web again later.

### A Brave Search key (optional)

If you ever have a key for [Brave's Search API](https://brave.com/search/api/), add it as a secret named exactly `BRAVE_KEY`. Brave then goes first, and Marginalia steps in when Brave doesn't answer. Brave asks for a card when you sign up, and charges for each search beyond its monthly free credit, so harmonie doesn't need it.

## Testing

`worker.js` is a plain [module Worker](https://developers.cloudflare.com/workers/runtime-apis/handlers/fetch/). It was tested in Cloudflare's own runtime, [workerd](https://github.com/cloudflare/workerd), through Miniflare, with stand-in search engines and sites:

- Marginalia's answers, with the shared key and with your own, and when Marginalia is busy (429 or 503), down, slow, or refuses the key;
- Brave first when it has a key, and Marginalia stepping in when Brave refuses or finds nothing;
- `robots.txt`: rules for `harmonie-search` and for every program, the longest rule winning, `*` and `$`, a `robots.txt` that can't be read, and a page that moves to a site that says no;
- reading pages: size limits, time limits, redirects (each one checked, and never into a home network), pages that aren't web pages, and character sets;
- only harmonie's page can use it, and the limit of 30 searches a minute;
- nothing the helper sends can run in a browser that opens it directly.

Marginalia couldn't be reached from where it was tested, so the `/check` page above is the first real test.
